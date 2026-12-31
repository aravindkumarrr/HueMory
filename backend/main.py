import asyncio
import base64
import binascii
import hashlib
import json
import logging
import os
import re
import secrets
import time
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Annotated, Literal
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile
from uuid import NAMESPACE_URL, uuid5

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator
from PIL import Image
from skimage.color import deltaE_ciede2000
from sqlalchemy import case, create_engine, delete, event, func, or_, select
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, load_only, raiseload, selectinload
from starlette.background import BackgroundTask

from .colors import UPLOAD_LIMIT, extract_palette, hex_lab, jpeg_bytes, normalize_photo
from .backup import ArchiveError, MAX_ARCHIVE, archive_from_bytes, read_archive
from .accent import accent_dict, refresh_accent
from .db import (
    AccentPreference, Base, Collection, CollectionSettings, ColorGroup, DropReceipt, JournalControls, JournalEntry, JournalGate, JournalGrant, JournalSettings, LoginSession, PaletteColor, PasswordReset,
    PendingPhotoDeletion, Photo, PhotoDetails, PhotoRevision, PhotoSearch, Profile, SavedSearch, SwatchGroup, Tag, User, new_id, now,
)
from .graph import dictionary, related
from .groups import ColorIndex, RULE_VERSION, grouped_areas, lock_user, missing_swatches, update_index
from .journal import automatic_title, color_name, date_string, entry_has_photo, index_photo, mood_key, summary
from .migrations import upgrade
from .recovery import RESET_SECONDS, digest, email_sender, replace_password, request_reset
from .storage import BucketPhotos, LocalPhotos

log = logging.getLogger(__name__)
COOKIE = "huemory_session"
SESSION_SECONDS = 14 * 24 * 60 * 60
SESSION_RENEW_WINDOW = SESSION_SECONDS - 24 * 60 * 60
PASSWORDS = PasswordHasher()
DUMMY_HASH = PASSWORDS.hash(secrets.token_urlsafe(32))
ENCODED_LIMIT = 4 * ((UPLOAD_LIMIT + 2) // 3)
Mood = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
Family = Literal["black", "white", "grey", "brown", "pink", "red", "orange", "yellow", "green", "teal", "blue", "purple"]
Caught = Literal["Colors", "Light", "Texture", "Layout"]
Hex = Annotated[str, StringConstraints(pattern=r"^#[0-9A-Fa-f]{6}$")]
TagName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Credentials(Input):
    email: Annotated[str, StringConstraints(strip_whitespace=True, max_length=254)]
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def email_address(cls, value):
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter a valid email address.")
        return value.lower()


class ProfileChange(Input):
    name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] = ""
    email: Annotated[str, StringConstraints(strip_whitespace=True, max_length=254)]
    current_password: str = Field(default="", max_length=128)
    new_password: str | None = Field(default=None, min_length=12, max_length=128)

    @field_validator("email")
    @classmethod
    def email_address(cls, value):
        return Credentials.email_address(value)


class AccountDeletion(Input):
    current_password: str = Field(min_length=1, max_length=128)


class ResetRequest(Input):
    email: Annotated[str, StringConstraints(strip_whitespace=True, max_length=254)]

    @field_validator("email")
    @classmethod
    def email_address(cls, value):
        return Credentials.email_address(value)


class ResetPassword(Input):
    token: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{48}$")]
    password: str = Field(min_length=12, max_length=128)


class AccentChange(Input):
    action: Literal["lock", "reset", "custom"]
    hex: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")


class Swatch(Input):
    hex: Hex
    share: float = Field(gt=0, le=1, allow_inf_nan=False)


class PhotoContext(Input):
    location: str = Field(default="", max_length=120)
    weather: str = Field(default="", max_length=80)
    time_of_day: str = Field(default="", max_length=80)
    device: str = Field(default="", max_length=100)
    include_in_backup: bool = False


class PaletteInput(Input):
    title: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] = ""
    note: str = Field(default="", max_length=4000)
    description: str | None = Field(default=None, max_length=1000)
    context: PhotoContext | None = None
    favorite: bool | None = None
    category: Annotated[str, StringConstraints(strip_whitespace=True, max_length=60)] = ""
    moods: list[Mood] = Field(default_factory=list, max_length=8)
    caught: list[Caught] = Field(default_factory=list, max_length=4)
    tags: list[TagName] = Field(default_factory=list, max_length=20)
    collection_ids: list[Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]] = Field(
        default_factory=list, max_length=50
    )
    colors: list[Swatch] = Field(min_length=1, max_length=12)
    entry_at: datetime | None = None
    image: str | None = Field(default=None, max_length=ENCODED_LIMIT)

    @model_validator(mode="after")
    def areas(self):
        if abs(sum(color.share for color in self.colors) - 1) > 0.0001:
            raise ValueError("Swatch shares must add up to 100%.")
        return self


class EntryChange(Input):
    private_memory: bool | None = None
    forget: Literal["now", "tomorrow", "cancel"] | None = None


class PreferenceInput(Input):
    after_photo: Literal["save", "ask", "editor"] = "ask"
    pinned: list[Literal["tags", "collections", "title", "category", "caught"]] = Field(default_factory=list, max_length=5)


class FeelingPreferences(Input):
    hidden_feelings: list[Mood] = Field(max_length=100)
    pinned_feelings: list[Mood] = Field(max_length=24)


Pin = Annotated[str, StringConstraints(pattern=r"^[0-9]{4,8}$")]


class PinCheck(Input):
    pin: Pin


class PinChange(Input):
    current_pin: Pin | None = None
    new_pin: Pin | None = None


class BulkChange(Input):
    ids: list[Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]] = Field(min_length=1, max_length=100)
    action: Literal["add_collection", "remove_collection", "add_tag", "remove_tag", "exclude", "trash"]
    value: str = Field(default="", max_length=60)


class EntryAction(Input):
    action: Literal["trash", "restore", "favorite", "unfavorite"]


class LockTimeout(Input):
    minutes: Literal[0, 1, 5, 15, 30, 60]


class PinRecovery(Input):
    password: str = Field(min_length=1, max_length=128)
    new_pin: Pin


class CollectionInput(Input):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class CollectionCustomize(Input):
    pinned: bool | None = None
    rank: int | None = Field(default=None, ge=-10000, le=10000)
    cover_id: str | None = None


class SearchPreset(Input):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
    settings: dict[str, str] = Field(max_length=16)

    @field_validator("settings")
    @classmethod
    def supported(cls, values):
        keys = {"q", "color", "family", "date_from", "date_to", "collection", "tag", "category",
                "feeling", "kind", "notes", "memory", "sort"}
        if any(key not in keys or len(value) > 200 for key, value in values.items()):
            raise ValueError("Invalid search settings.")
        return values


class CollectionItems(Input):
    photo_ids: list[Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]] = Field(
        min_length=1, max_length=100
    )


class ApiGuards:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope["path"].startswith("/api/"):
            await self.app(scope, receive, send)
            return

        async def private_send(message):
            if message["type"] == "http.response.start":
                if not any(name == b"cache-control" for name, _ in message["headers"]):
                    message["headers"].append((b"cache-control", b"no-store"))
                message["headers"].append((b"x-content-type-options", b"nosniff"))
                cookie = scope.get("state", {}).get("journal_renewal")
                if cookie and not any(name == b"set-cookie" for name, _ in message["headers"]):
                    message["headers"].append(cookie)
            await send(message)

        if scope["method"] in {"POST", "PATCH", "DELETE"}:
            headers = dict(scope["headers"])
            if headers.get(b"x-huemory-request") != b"1":
                await JSONResponse({"detail": "Request header required."}, 403)(scope, receive, private_send)
                return
            if headers.get(b"sec-fetch-site") not in {None, b"same-origin", b"none"}:
                await JSONResponse({"detail": "Cross-origin request rejected."}, 403)(scope, receive, private_send)
                return
            limit = {
                "/api/normalize": UPLOAD_LIMIT,
                "/api/extract": UPLOAD_LIMIT,
                "/api/photos": ENCODED_LIMIT + 64 * 1024,
                "/api/photos/drop": UPLOAD_LIMIT,
                "/api/journal/restore": MAX_ARCHIVE,
            }.get(scope["path"], ENCODED_LIMIT + 64 * 1024 if scope["method"] == "PATCH"
                  and re.fullmatch(r"/api/photos/[a-f0-9]{32}", scope["path"]) else 64 * 1024)
            body = bytearray()
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                chunk = message.get("body", b"")
                if len(body) + len(chunk) > limit:
                    await JSONResponse({"detail": "Upload or request is too large."}, 413)(
                        scope, receive, private_send
                    )
                    return
                body.extend(chunk)
                if not message.get("more_body", False):
                    break

            async def read_body():
                if body:
                    data = bytes(body)
                    body.clear()
                    return {"type": "http.request", "body": data}
                return {"type": "http.request", "body": b""}

            await self.app(scope, read_body, private_send)
            return
        await self.app(scope, receive, private_send)


def purge_pending(db, storage):
    for pending in db.scalars(select(PendingPhotoDeletion)).all():
        try:
            storage.delete(pending.key)
        except Exception:
            log.exception("Could not delete a stored photo. The queued deletion will be retried.")
            continue
        db.delete(pending)
    db.commit()


def photo_key(photo, thumbnail=False):
    suffix = "-thumb" if thumbnail else ""
    revision = f"-{photo.entry.revision}" if photo.entry and photo.entry.revision else ""
    return f"{photo.user_id}/{photo.id}{revision}{suffix}.jpg"


def make_thumbnail(photo):
    thumbnail = photo.copy()
    thumbnail.thumbnail((600, 600), Image.Resampling.LANCZOS)
    return jpeg_bytes(thumbnail)


def queue_photo_deletion(db, photo):
    if entry_has_photo(photo):
        db.add_all(PendingPhotoDeletion(key=photo_key(photo, thumbnail)) for thumbnail in (False, True))


def serialize_photo(photo):
    return {
        **summary(photo),
        "note": photo.note,
        "category": photo.category,
        "context": photo.details.context if photo.details else {},
        "caught": photo.caught,
        "tags": sorted(tag.name for tag in photo.tags),
        "forget_at": date_string(photo.entry.forget_at) if photo.entry and photo.entry.forget_at else None,
    }


def active_photo():
    return ~Photo.details.has(PhotoDetails.deleted_at.is_not(None))


def record_revision(db, photo):
    fields = {"title": photo.title, "note": photo.note, "moods": photo.moods, "category": photo.category,
              "caught": photo.caught, "tags": [tag.name for tag in photo.tags],
              "description": photo.details.description if photo.details else ""}
    latest = db.scalars(select(PhotoRevision).where(PhotoRevision.photo_id == photo.id)
                       .order_by(PhotoRevision.recorded_at.desc(), PhotoRevision.id)).all()
    if not latest or latest[0].fields != fields:
        db.add(PhotoRevision(photo_id=photo.id, fields=fields))
        for old in latest[9:]:
            db.delete(old)


def forget_history(db, photo):
    for revision in db.scalars(select(PhotoRevision).where(PhotoRevision.photo_id == photo.id)):
        if revision.fields.get("note"):
            revision.fields = {**revision.fields, "note": ""}


def owned(db, model, user, identifier, *options, trashed=False):
    statement = select(model).options(*options).where(model.id == identifier, model.user_id == user.id)
    if model is Photo:
        statement = statement.where(~active_photo() if trashed else active_photo())
    row = db.scalar(statement)
    if row is None:
        raise HTTPException(404, "This item could not be found.")
    return row


def apply_palette(db, user, photo, data):
    collection_ids = set(data.collection_ids)
    collections = db.scalars(
        select(Collection).where(Collection.user_id == user.id, Collection.id.in_(collection_ids))
    ).all()
    if len(collections) != len(collection_ids):
        raise HTTPException(404, "A selected collection could not be found.")
    names = {name.lower() for name in data.tags}
    tags = {tag.name: tag for tag in db.scalars(
        select(Tag).where(Tag.user_id == user.id, Tag.name.in_(names))
    )}
    if any(value is not None for value in (data.description, data.context, data.favorite)):
        if photo.details is None:
            photo.details = PhotoDetails()
        if data.description is not None:
            photo.details.description = data.description.strip()
        if data.context is not None:
            photo.details.context = data.context.model_dump()
        if data.favorite is not None:
            photo.details.favorite = data.favorite
    photo.title, photo.note, photo.category = data.title or automatic_title(db, photo, data), data.note, data.category
    moods = {}
    for mood in data.moods:
        moods.setdefault(mood.casefold(), mood)
    photo.moods = list(moods.values())
    photo.caught = list(dict.fromkeys(data.caught))
    photo.tags = [tags.get(name) or Tag(user_id=user.id, name=name) for name in sorted(names)]
    photo.collections = list(collections)
    photo.colors = [
        PaletteColor(position=index, hex=swatch.hex.upper(), share=swatch.share)
        for index, swatch in enumerate(data.colors)
    ]


def checked_photo(data):
    try:
        return normalize_photo(data)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


def require_entry(photo):
    if photo.entry is None:
        photo.entry = JournalEntry(has_photo=True)
    return photo.entry


def entry_instant(value):
    return value.astimezone(timezone.utc) if value and value.tzinfo else value


def capture_time(data):
    try:
        with Image.open(BytesIO(data)) as image:
            exif = image.getexif()
            sub = exif.get_ifd(34665)
            stamp = sub.get(36867) or exif.get(36867) or exif.get(306)
            if stamp:
                return datetime.strptime(stamp, "%Y:%m:%d %H:%M:%S").replace(tzinfo=timezone.utc)
    except (ValueError, TypeError, OSError):
        pass
    return None


def decode_upload(image):
    try:
        return checked_photo(base64.b64decode(image, validate=True))
    except (binascii.Error, ValueError) as error:
        raise HTTPException(422, "The photo could not be read.") from error


def commit_photo(db, storage, photo, image=None):
    keys = []
    try:
        if image is not None:
            keys.append(photo_key(photo))
            storage.put(keys[-1], jpeg_bytes(image))
            keys.append(photo_key(photo, True))
            storage.put(keys[-1], make_thumbnail(image))
        db.commit()
    except Exception:
        for key in keys:
            try:
                storage.delete(key)
            except Exception:
                log.exception("Could not remove an object after a failed palette save.")
        raise


def forget_due(db, user_id=None):
    due = select(Photo).join(JournalEntry).where(JournalEntry.forget_at <= now())
    if user_id:
        due = due.where(Photo.user_id == user_id)
    owners = db.scalars(due.with_only_columns(Photo.user_id).distinct()).all()
    for owner in owners:
        lock_user(db, owner)
        for photo in db.scalars(due.where(Photo.user_id == owner)).all():
            photo.note = ""
            photo.entry.forget_at = None
            forget_history(db, photo)
            index_photo(db, photo)
        db.commit()


def create_app(*, database_url=None, data_dir=None, photo_storage=None, secure_cookies=None, reset_sender=None):
    directory = Path(data_dir or os.environ.get("HUEMORY_DATA_DIR", ".data")).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    database_url = make_url(database_url or os.environ.get("DATABASE_URL", f"sqlite:///{directory / 'huemory.sqlite3'}"))
    if database_url.drivername in {"postgres", "postgresql"}:
        database_url = database_url.set(drivername="postgresql+psycopg")
    engine = create_engine(database_url, pool_pre_ping=True)
    if engine.dialect.name == "sqlite":
        @event.listens_for(engine, "connect")
        def sqlite_foreign_keys(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")

    storage = photo_storage
    if storage is None:
        bucket = os.environ.get("S3_BUCKET")
        storage = BucketPhotos(bucket, os.environ.get("S3_ENDPOINT_URL") or None) if bucket else LocalPhotos(directory / "photos")
    if secure_cookies is None:
        secure_cookies = os.environ.get("HUEMORY_SECURE_COOKIES", "0") == "1"
    send_reset = reset_sender or email_sender()

    def clear_deleted(db):
        cutoff = now() - timedelta(days=30)
        expired = select(Photo).join(PhotoDetails).where(PhotoDetails.deleted_at <= cutoff)
        for owner in db.scalars(expired.with_only_columns(Photo.user_id).distinct()).all():
            lock_user(db, owner)
            for photo in db.scalars(expired.where(Photo.user_id == owner)):
                queue_photo_deletion(db, photo)
                db.delete(photo)
            db.commit()
        purge_pending(db, storage)

    @asynccontextmanager
    async def lifespan(_):
        migrated = {"schema_changes", "journal_entries", "journal_settings", "journal_controls", "journal_gates", "journal_grants", "photo_details", "drop_receipts", "photo_revisions", "collection_settings", "saved_searches"}
        Base.metadata.create_all(engine, tables=[table for table in Base.metadata.sorted_tables if table.name not in migrated])
        upgrade(engine)
        with Session(engine) as db:
            purge_pending(db, storage)
            for user_id in db.scalars(select(Photo.user_id).where(missing_swatches()).distinct()).all():
                update_index(db, user_id)
                refresh_accent(db, user_id)
                db.commit()
            while missing := db.scalars(select(Photo).where(
                ~select(PhotoSearch.photo_id).where(PhotoSearch.photo_id == Photo.id).exists()
            ).limit(200)).all():
                for photo in missing:
                    index_photo(db, photo)
                db.commit()
            forget_due(db)
            clear_deleted(db)

        def clear_due():
            with Session(engine) as db:
                forget_due(db)
                clear_deleted(db)

        async def clear_regularly():
            while True:
                await asyncio.sleep(30)
                try:
                    await asyncio.to_thread(clear_due)
                except Exception:
                    log.exception("Could not run scheduled note deletion.")

        worker = asyncio.create_task(clear_regularly())
        try:
            yield
        finally:
            worker.cancel()
            with suppress(asyncio.CancelledError):
                await worker
            engine.dispose()

    app = FastAPI(title="HueMory", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(ApiGuards)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_request, error):
        return JSONResponse({"detail": [
            {"loc": item["loc"], "msg": item["msg"]} for item in error.errors()
        ]}, status_code=422)

    def get_db():
        with Session(engine) as db:
            yield db

    DB = Annotated[Session, Depends(get_db)]

    def token_hash(request):
        return hashlib.sha256(request.cookies.get(COOKIE, "").encode()).hexdigest()

    def journal_locked(db, user_id, token):
        controls = db.get(JournalControls, user_id)
        if not controls or not controls.pin_hash:
            return False
        gate = db.get(JournalGate, user_id)
        grant = db.get(JournalGrant, token)
        return (not gate or not grant or gate.version != grant.version or
                bool(gate.idle_minutes and grant.seen_at + gate.idle_minutes * 60 <= time.time()))

    def current_user(request: Request, db: DB):
        session = db.get(LoginSession, token_hash(request))
        current = int(time.time())
        if session is None or session.expires <= current:
            raise HTTPException(401, "Log in to open your journal.")
        user_id = session.user_id
        path = request.url.path
        if path not in {"/api/me", "/api/logout", "/api/profile/pin/verify", "/api/profile/pin/recover"}:
            if journal_locked(db, user_id, session.token_hash):
                raise HTTPException(423, "Unlock your journal to continue.")
        if not path.endswith(("/image", "/thumbnail")):
            if session.expires - current <= SESSION_RENEW_WINDOW:
                session.expires = current + SESSION_SECONDS
                db.commit()
                cookie = Response()
                cookie.set_cookie(COOKIE, request.cookies[COOKIE], max_age=SESSION_SECONDS, httponly=True,
                                  secure=secure_cookies, samesite="strict", path="/api")
                request.state.journal_renewal = cookie.raw_headers[-1]
            forget_due(db, user_id)
        return db.get(User, user_id)

    Account = Annotated[User, Depends(current_user)]

    def profile_data(db, user, token=None):
        profile = db.get(Profile, user.id)
        journal = db.get(JournalSettings, user.id)
        controls = db.get(JournalControls, user.id)
        gate = db.get(JournalGate, user.id)
        return {
            "id": user.id, "email": user.email, "name": profile.name if profile else "",
            "controls": {
                "pin_set": bool(controls and controls.pin_hash),
                "journal_locked": journal_locked(db, user.id, token) if token else False,
                "idle_minutes": gate.idle_minutes if gate else 0,
                "hidden_feelings": controls.hidden_feelings if controls else [],
                "pinned_feelings": controls.pinned_feelings if controls else [],
            },
            "accent": accent_dict(db.get(AccentPreference, user.id)),
            "journal": {"after_photo": journal.after_photo, "pinned": journal.pinned} if journal else {
                "after_photo": "ask", "pinned": [],
            },
        }

    def verify_password(user, password):
        try:
            PASSWORDS.verify(user.password_hash, password)
        except VerifyMismatchError as error:
            raise HTTPException(403, "Check your current password.") from error

    def start_session(db, request, response, user):
        token = secrets.token_urlsafe(32)
        db.execute(delete(LoginSession).where(
            (LoginSession.token_hash == token_hash(request)) | (LoginSession.expires <= int(time.time()))
        ))
        digest_value = hashlib.sha256(token.encode()).hexdigest()
        db.add(LoginSession(token_hash=digest_value, user_id=user.id, expires=int(time.time()) + SESSION_SECONDS))
        controls = db.get(JournalControls, user.id)
        if controls and controls.pin_hash:
            lock_user(db, user.id)
            db.flush()
            grant_journal(db, user.id, digest_value)
        db.commit()
        response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True,
                            secure=secure_cookies, samesite="strict", path="/api")
        return profile_data(db, user, digest_value)

    @app.get("/api/health")
    def health():
        return {"status": "ok"}

    @app.post("/api/signup", status_code=201)
    def signup(data: Credentials, request: Request, response: Response, db: DB):
        if len(data.password) < 12:
            raise HTTPException(422, "Use at least 12 characters for your password.")
        user = User(email=data.email, password_hash=PASSWORDS.hash(data.password))
        db.add(user)
        try:
            db.flush()
        except IntegrityError as error:
            raise HTTPException(409, "An account already uses this email.") from error
        return start_session(db, request, response, user)

    @app.post("/api/login")
    def login(data: Credentials, request: Request, response: Response, db: DB):
        user = db.scalar(select(User).where(User.email == data.email))
        try:
            PASSWORDS.verify(user.password_hash if user else DUMMY_HASH, data.password)
        except VerifyMismatchError as error:
            raise HTTPException(401, "Check your email and password.") from error
        if user is None:
            raise HTTPException(401, "Check your email and password.")
        if PASSWORDS.check_needs_rehash(user.password_hash):
            user.password_hash = PASSWORDS.hash(data.password)
        return start_session(db, request, response, user)

    @app.post("/api/forgot-password", status_code=202)
    def forgot_password(data: ResetRequest, tasks: BackgroundTasks):
        if send_reset is None:
            raise HTTPException(503, "Email recovery is unavailable on this server. Contact the journal administrator.")
        tasks.add_task(request_reset, engine, data.email, send_reset)
        return {"message": "If an account uses that email, you will receive a reset link."}

    @app.post("/api/reset-password", status_code=204)
    def reset_password(data: ResetPassword, response: Response, db: DB):
        hashed_token = digest(data.token)
        user_id = db.scalar(select(PasswordReset.user_id).where(PasswordReset.digest == hashed_token))
        if user_id:
            lock_user(db, user_id)
            reset = db.get(PasswordReset, user_id)
            if reset and reset.digest == hashed_token and reset.issued_at + RESET_SECONDS > time.time():
                user = db.get(User, user_id)
                replace_password(db, user, PASSWORDS.hash(data.password))
                db.commit()
                response.delete_cookie(COOKIE, path="/api", secure=secure_cookies, httponly=True, samesite="strict")
                return
        raise HTTPException(422, "This password reset link is invalid or has expired.")

    @app.post("/api/logout", status_code=204)
    def logout(request: Request, response: Response, db: DB, user: Account):
        db.execute(delete(LoginSession).where(LoginSession.token_hash == token_hash(request),
                                              LoginSession.user_id == user.id))
        db.commit()
        response.delete_cookie(COOKIE, path="/api", secure=secure_cookies, httponly=True, samesite="strict")

    @app.get("/api/profile")
    @app.get("/api/me")
    def me(request: Request, db: DB, user: Account):
        return profile_data(db, user, token_hash(request))

    @app.patch("/api/profile")
    def edit_profile(data: ProfileChange, request: Request, db: DB, user: Account):
        lock_user(db, user.id)
        db.refresh(user)
        if user.email != data.email or data.new_password:
            verify_password(user, data.current_password)
        profile = db.get(Profile, user.id)
        if profile is None:
            profile = Profile(user_id=user.id)
            db.add(profile)
        profile.name = data.name
        if user.email != data.email or data.new_password:
            db.execute(delete(PasswordReset).where(PasswordReset.user_id == user.id))
        user.email = data.email
        if data.new_password:
            user.password_hash = PASSWORDS.hash(data.new_password)
            db.execute(delete(LoginSession).where(LoginSession.user_id == user.id,
                                                   LoginSession.token_hash != token_hash(request)))
        try:
            db.commit()
        except IntegrityError as error:
            raise HTTPException(409, "An account already uses this email.") from error
        return profile_data(db, user)

    @app.patch("/api/profile/accent")
    def change_accent(data: AccentChange, db: DB, user: Account):
        lock_user(db, user.id)
        preference = refresh_accent(db, user.id, reset=data.action == "reset")
        if data.action == "custom":
            if not data.hex:
                raise HTTPException(422, "Choose a color for the accent.")
            preference.hex = data.hex.upper()
            preference.group_id = None
        preference.locked = data.action != "reset"
        db.commit()
        return profile_data(db, user)

    @app.patch("/api/profile/journal")
    def change_journal_settings(data: PreferenceInput, db: DB, user: Account):
        lock_user(db, user.id)
        journal = db.get(JournalSettings, user.id)
        if not journal:
            journal = JournalSettings(user_id=user.id)
            db.add(journal)
        journal.after_photo = data.after_photo
        journal.pinned = list(dict.fromkeys(data.pinned))
        db.commit()
        return profile_data(db, user)

    def journal_controls(db, user_id):
        lock_user(db, user_id)
        controls = db.get(JournalControls, user_id)
        if controls is None:
            controls = JournalControls(user_id=user_id)
            db.add(controls)
            db.flush()
        return controls

    @app.patch("/api/profile/feelings")
    def change_feelings(data: FeelingPreferences, db: DB, user: Account):
        controls = journal_controls(db, user.id)
        pinned = {name.casefold(): name for name in data.pinned_feelings}
        hidden = {name.casefold(): name for name in data.hidden_feelings if name.casefold() not in pinned}
        controls.hidden_feelings = list(hidden.values())
        controls.pinned_feelings = list(pinned.values())
        db.commit()
        return profile_data(db, user)

    def check_pin(db, controls, pin):
        current = int(time.time())
        if controls.pin_retry_at > current:
            raise HTTPException(429, "Too many attempts. Try again in one minute.")
        try:
            PASSWORDS.verify(controls.pin_hash, pin or "")
        except VerifyMismatchError as error:
            controls.pin_failures += 1
            if controls.pin_failures >= 5:
                controls.pin_retry_at = current + min(900, 60 * 2 ** min(controls.pin_failures - 5, 4))
            db.commit()
            raise HTTPException(403, "Check your PIN and try again.") from error
        controls.pin_failures = 0
        controls.pin_retry_at = 0

    def rotate_gate(db, user_id):
        gate = db.get(JournalGate, user_id)
        if gate is None:
            gate = JournalGate(user_id=user_id, version=1)
            db.add(gate)
        else:
            gate.version += 1
        db.flush()
        return gate.version

    def grant_journal(db, user_id, token):
        gate = db.get(JournalGate, user_id)
        version = gate.version if gate else rotate_gate(db, user_id)
        db.merge(JournalGrant(token_hash=token, version=version, seen_at=int(time.time())))

    @app.patch("/api/profile/pin/timeout")
    def change_timeout(data: LockTimeout, request: Request, db: DB, user: Account):
        controls = journal_controls(db, user.id)
        if not controls.pin_hash:
            raise HTTPException(409, "Create a PIN first.")
        gate = db.get(JournalGate, user.id)
        gate.idle_minutes = data.minutes
        grant_journal(db, user.id, token_hash(request))
        db.commit()
        return profile_data(db, user, token_hash(request))

    @app.post("/api/profile/pin/activity", status_code=204)
    def journal_activity(request: Request, db: DB, user: Account):
        gate = db.get(JournalGate, user.id)
        grant = db.get(JournalGrant, token_hash(request))
        if gate and grant and gate.idle_minutes:
            grant.seen_at = int(time.time())
            db.commit()

    @app.post("/api/profile/pin/lock", status_code=204)
    def lock_journal(db: DB, user: Account):
        controls = journal_controls(db, user.id)
        if not controls.pin_hash:
            raise HTTPException(409, "Create a PIN first.")
        rotate_gate(db, user.id)
        db.commit()

    @app.patch("/api/profile/pin")
    def change_pin(data: PinChange, request: Request, db: DB, user: Account):
        controls = journal_controls(db, user.id)
        if controls.pin_hash:
            check_pin(db, controls, data.current_pin)
        elif not data.new_pin:
            raise HTTPException(409, "Create a PIN first.")
        controls.pin_hash = PASSWORDS.hash(data.new_pin) if data.new_pin else None
        rotate_gate(db, user.id)
        if controls.pin_hash:
            grant_journal(db, user.id, token_hash(request))
        db.commit()
        return profile_data(db, user, token_hash(request))

    @app.post("/api/profile/pin/verify", status_code=204)
    def unlock_journal(data: PinCheck, request: Request, db: DB, user: Account):
        controls = journal_controls(db, user.id)
        if not controls.pin_hash:
            raise HTTPException(409, "A PIN is no longer set. Sign in again to open your journal.")
        check_pin(db, controls, data.pin)
        grant_journal(db, user.id, token_hash(request))
        db.commit()

    @app.post("/api/profile/pin/recover", status_code=204)
    def recover_journal_pin(data: PinRecovery, request: Request, db: DB, user: Account):
        controls = journal_controls(db, user.id)
        if controls.pin_retry_at > int(time.time()):
            raise HTTPException(429, "Too many attempts. Try again later.")
        try:
            verify_password(user, data.password)
        except HTTPException:
            controls.pin_failures += 1
            if controls.pin_failures >= 5:
                controls.pin_retry_at = int(time.time()) + min(900, 60 * 2 ** min(controls.pin_failures - 5, 4))
            db.commit()
            raise
        controls.pin_hash = PASSWORDS.hash(data.new_pin)
        controls.pin_failures = controls.pin_retry_at = 0
        rotate_gate(db, user.id)
        grant_journal(db, user.id, token_hash(request))
        db.commit()

    @app.delete("/api/profile", status_code=204)
    def delete_profile(data: AccountDeletion, response: Response, db: DB, user: Account):
        lock_user(db, user.id)
        db.refresh(user)
        verify_password(user, data.current_password)
        for photo in db.scalars(select(Photo).where(Photo.user_id == user.id)):
            queue_photo_deletion(db, photo)
        db.delete(user)
        db.commit()
        purge_pending(db, storage)
        response.delete_cookie(COOKIE, path="/api", secure=secure_cookies, httponly=True, samesite="strict")

    async def image_body(request: Request):
        return await request.body()

    PhotoBody = Annotated[bytes, Depends(image_body)]

    @app.post("/api/normalize")
    def normalize(user: Account, body: PhotoBody):
        return Response(jpeg_bytes(checked_photo(body)), media_type="image/jpeg")

    @app.post("/api/extract")
    def extract(user: Account, body: PhotoBody):
        colors = extract_palette(checked_photo(body))
        return [{**color, "name": color_name(color["hex"])} for color in colors]

    def collection_json(item):
        settings = item.settings
        return {"id": item.id, "name": item.name, **({
            "pinned": settings.pinned, "rank": settings.rank, "cover_id": settings.cover_id,
            "created_at": date_string(settings.created_at),
        } if settings else {})}

    @app.get("/api/search-presets")
    def get_presets(db: DB, user: Account):
        return [{"id": item.id, "name": item.name, "settings": item.settings} for item in db.scalars(
            select(SavedSearch).where(SavedSearch.user_id == user.id).order_by(SavedSearch.name))]

    @app.post("/api/search-presets", status_code=201)
    def add_preset(data: SearchPreset, db: DB, user: Account):
        lock_user(db, user.id)
        rows = list(db.scalars(select(SavedSearch).where(SavedSearch.user_id == user.id)))
        item = next((row for row in rows if row.name.casefold() == data.name.casefold()), None)
        if item is None:
            if len(rows) >= 30:
                raise HTTPException(422, "Remove a saved search before adding another.")
            item = SavedSearch(user_id=user.id, name=data.name)
            db.add(item)
        item.settings = data.settings
        db.commit()
        return {"id": item.id, "name": item.name, "settings": item.settings}

    @app.delete("/api/search-presets/{identifier}", status_code=204)
    def remove_preset(identifier: str, db: DB, user: Account):
        db.delete(owned(db, SavedSearch, user, identifier))
        db.commit()

    @app.get("/api/collections")
    def collections(db: DB, user: Account):
        return [collection_json(item) for item in db.scalars(
            select(Collection).where(Collection.user_id == user.id).order_by(Collection.name)
        )]

    @app.post("/api/collections", status_code=201)
    def create_collection(data: CollectionInput, db: DB, user: Account):
        lock_user(db, user.id)
        collection = Collection(name=data.name, user_id=user.id, settings=CollectionSettings())
        db.add(collection)
        try:
            db.commit()
        except IntegrityError as error:
            raise HTTPException(409, "You already have a collection with that name.") from error
        return collection_json(collection)

    @app.get("/api/collections/{collection_id}")
    def get_collection(collection_id: str, db: DB, user: Account):
        collection = owned(db, Collection, user, collection_id)
        return collection_json(collection)

    @app.patch("/api/collections/{collection_id}")
    def edit_collection(collection_id: str, data: CollectionInput, db: DB, user: Account):
        lock_user(db, user.id)
        collection = owned(db, Collection, user, collection_id)
        collection.name = data.name
        try:
            db.commit()
        except IntegrityError as error:
            raise HTTPException(409, "You already have a collection with that name.") from error
        return collection_json(collection)

    @app.patch("/api/collections/{collection_id}/customize")
    def customize_collection(collection_id: str, data: CollectionCustomize, db: DB, user: Account):
        lock_user(db, user.id)
        collection = owned(db, Collection, user, collection_id)
        if collection.settings is None:
            collection.settings = CollectionSettings()
        settings = collection.settings
        if "cover_id" in data.model_fields_set:
            if data.cover_id:
                photo = owned(db, Photo, user, data.cover_id)
                if collection not in photo.collections:
                    raise HTTPException(422, "Choose a palette from this collection.")
            settings.cover_id = data.cover_id
        if data.pinned is not None:
            settings.pinned = data.pinned
        if data.rank is not None:
            settings.rank = data.rank
        db.commit()
        return collection_json(collection)

    @app.delete("/api/collections/{collection_id}", status_code=204)
    def delete_collection(collection_id: str, db: DB, user: Account):
        lock_user(db, user.id)
        db.delete(owned(db, Collection, user, collection_id))
        db.commit()

    @app.post("/api/collections/{collection_id}/photos", status_code=204)
    def add_collection_photos(collection_id: str, data: CollectionItems, db: DB, user: Account):
        lock_user(db, user.id)
        collection = owned(db, Collection, user, collection_id)
        identifiers = set(data.photo_ids)
        photos = db.scalars(select(Photo).where(Photo.user_id == user.id, Photo.id.in_(identifiers), active_photo())).all()
        if len(photos) != len(identifiers):
            raise HTTPException(404, "A selected palette could not be found.")
        for photo in photos:
            if collection in photo.collections:
                continue
            if len(photo.collections) >= 50:
                raise HTTPException(422, f"{photo.title} already belongs to 50 collections.")
            photo.collections.append(collection)
        db.commit()

    def journal_photos(user):
        return select(Photo).where(Photo.user_id == user.id, active_photo())

    def in_date_order(statement):
        return statement.outerjoin(JournalEntry).order_by(func.coalesce(JournalEntry.entry_at, Photo.created_at).desc(), Photo.id)

    @app.get("/api/photos/index")
    def photo_index(db: DB, user: Account):
        statement = in_date_order(journal_photos(user).options(
            load_only(Photo.id, Photo.created_at, Photo.title, Photo.moods), raiseload(Photo.tags)
        ))
        return [{**summary(photo), "note_preview": snippet}
                for photo, snippet in db.execute(statement.add_columns(func.substr(Photo.note, 1, 120)))]

    @app.post("/api/photos/bulk")
    def bulk_change(data: BulkChange, db: DB, user: Account):
        lock_user(db, user.id)
        ids = set(data.ids)
        photos = list(db.scalars(journal_photos(user).where(Photo.id.in_(ids))))
        if len(photos) != len(ids):
            raise HTTPException(404, "A selected palette is unavailable.")
        value = data.value.strip()
        collection = owned(db, Collection, user, value) if data.action.endswith("collection") else None
        tag = None
        if data.action in {"add_tag", "remove_tag"}:
            if not value:
                raise HTTPException(422, "Enter a tag.")
            value = value.lower()
            tag = db.scalar(select(Tag).where(Tag.user_id == user.id, Tag.name == value))
            if tag is None and data.action == "add_tag":
                tag = Tag(user_id=user.id, name=value)
                db.add(tag)
        for photo in photos:
            if data.action == "trash":
                if photo.details is None:
                    photo.details = PhotoDetails()
                photo.details.deleted_at = now()
            elif data.action == "exclude":
                require_entry(photo).private_memory = True
            elif data.action == "add_collection" and collection not in photo.collections:
                if len(photo.collections) >= 50:
                    raise HTTPException(422, "A palette already belongs to 50 collections.")
                photo.collections.append(collection)
            elif data.action == "remove_collection" and collection in photo.collections:
                photo.collections.remove(collection)
            elif data.action == "add_tag" and tag not in photo.tags:
                if len(photo.tags) >= 20:
                    raise HTTPException(422, "A palette already has 20 tags.")
                photo.tags.append(tag)
                index_photo(db, photo)
            elif data.action == "remove_tag" and tag in photo.tags:
                photo.tags.remove(tag)
                index_photo(db, photo)
        db.flush()
        if data.action == "trash":
            refresh_accent(db, user.id)
        db.commit()
        return {"changed": len(photos)}

    @app.get("/api/photos/trash")
    def trash_index(db: DB, user: Account):
        statement = select(Photo).join(PhotoDetails).where(Photo.user_id == user.id,
            PhotoDetails.deleted_at > now() - timedelta(days=30)).order_by(PhotoDetails.deleted_at.desc())
        return [{**summary(photo), "image_url": None, "thumbnail_url": None,
                 "recover_until": date_string(photo.details.deleted_at + timedelta(days=30))}
                for photo in db.scalars(statement)]

    @app.post("/api/photos/{photo_id}/manage")
    def manage_photo(photo_id: str, data: EntryAction, db: DB, user: Account):
        lock_user(db, user.id)
        photo = owned(db, Photo, user, photo_id, trashed=data.action == "restore")
        if photo.details is None:
            photo.details = PhotoDetails()
        if data.action == "restore":
            if entry_instant(photo.details.deleted_at).replace(tzinfo=timezone.utc) <= now() - timedelta(days=30):
                raise HTTPException(410, "The recovery window has passed.")
            photo.details.deleted_at = None
        elif data.action == "trash":
            photo.details.deleted_at = now()
        else:
            photo.details.favorite = data.action == "favorite"
        db.flush()
        refresh_accent(db, user.id)
        db.commit()
        return serialize_photo(photo)

    @app.delete("/api/photos/{photo_id}/trash", status_code=204)
    def delete_from_trash(photo_id: str, db: DB, user: Account):
        lock_user(db, user.id)
        photo = owned(db, Photo, user, photo_id, trashed=True)
        queue_photo_deletion(db, photo)
        db.delete(photo)
        db.commit()
        purge_pending(db, storage)

    @app.get("/api/journal/export")
    def export_journal(db: DB, user: Account,
                       ids: Annotated[str, Query(max_length=3300)] = ""):
        with NamedTemporaryFile(suffix=".zip", delete=False) as archive:
            path = Path(archive.name)
        try:
            with ZipFile(path, mode="w", allowZip64=True) as bundle:
                entries = []
                statement = journal_photos(user)
                if ids:
                    statement = statement.where(Photo.id.in_(ids.split(",")))
                exported_boards = set()
                for photo in db.scalars(statement.order_by(Photo.created_at, Photo.id)).yield_per(50):
                    filename = f"photos/{photo.id}.jpg" if entry_has_photo(photo) else None
                    image = storage.get(photo_key(photo)) if filename else None
                    if image is not None:
                        bundle.writestr(filename, image, compress_type=ZIP_STORED)
                    entry = serialize_photo(photo)
                    entry.pop("image_url")
                    entry.pop("thumbnail_url")
                    if not entry["context"].get("include_in_backup"):
                        entry.pop("context")
                    exported_boards.update(entry["collection_ids"])
                    entries.append({**entry, "file": filename, "sha256": hashlib.sha256(image).hexdigest() if image else None})
                boards = db.scalars(select(Collection).where(Collection.user_id == user.id).order_by(Collection.name))
                manifest = {"version": 2, "exported_at": now().isoformat(), "palettes": entries,
                            "collections": [collection_json(row) for row in boards if not ids or row.id in exported_boards]}
                bundle.writestr("journal.json", json.dumps(manifest, indent=2, ensure_ascii=False),
                                compress_type=ZIP_DEFLATED)
        except FileNotFoundError as error:
            path.unlink(missing_ok=True)
            raise HTTPException(409, "A photo was unavailable while exporting. Try again.") from error
        except Exception:
            path.unlink(missing_ok=True)
            raise
        return FileResponse(path, filename=f"huemory-{now():%Y-%m-%d}.zip", media_type="application/zip",
                            background=BackgroundTask(path.unlink, missing_ok=True))

    @app.post("/api/journal/restore")
    def restore_journal(body: PhotoBody, db: DB, user: Account,
                        mode: Literal["preview", "merge", "replace"] = "preview",
                        confirmation: str = ""):
        if mode == "replace" and confirmation != "REPLACE":
            raise HTTPException(422, "Confirm replacement before erasing the existing journal.")
        try:
            with archive_from_bytes(body) as bundle:
                version, boards, entries = read_archive(bundle, PaletteInput, checked_photo, UPLOAD_LIMIT)
                counts = {"version": version, "palettes": len(entries), "collections": len(boards),
                          "photos": sum(entry.file is not None for entry in entries),
                          "notes": sum(bool(entry.data.note) for entry in entries),
                          "tags": len({tag for entry in entries for tag in entry.data.tags}),
                          "feelings": len({mood for entry in entries for mood in entry.data.moods})}
                if mode == "preview":
                    own_ids = set(db.scalars(select(Photo.id).where(Photo.user_id == user.id)))
                    counts["duplicates"] = sum(entry.id in own_ids or imported_id(user.id, entry.id) in own_ids for entry in entries)
                    return counts
                return {**counts, **restore_entries(db, user, bundle, boards, entries, mode)}
        except ArchiveError as error:
            raise HTTPException(422, str(error)) from error

    def imported_id(user_id, source_id):
        return uuid5(NAMESPACE_URL, f"huemory:{user_id}:{source_id}").hex

    def restore_entries(db, user, bundle, boards, entries, mode):
        lock_user(db, user.id)
        fresh_keys = []
        added = duplicates = 0
        try:
            if mode == "replace":
                for current in db.scalars(select(Photo).where(Photo.user_id == user.id)):
                    queue_photo_deletion(db, current)
                    db.delete(current)
                db.flush()
                db.execute(delete(Collection).where(Collection.user_id == user.id))
                db.execute(delete(ColorGroup).where(ColorGroup.user_id == user.id))
            existing = {row.name.casefold(): row for row in db.scalars(
                select(Collection).where(Collection.user_id == user.id).order_by(Collection.id))}
            remap = {}
            for board in boards:
                name = board.name.strip()
                if name.casefold() not in existing:
                    row = Collection(id=new_id(), name=name, user_id=user.id, settings=CollectionSettings(
                        pinned=board.pinned, rank=board.rank, created_at=entry_instant(board.created_at) or now()))
                    db.add(row)
                    existing[name.casefold()] = row
                remap[board.id] = existing[name.casefold()]
            db.flush()

            own = {photo.id: photo for photo in db.scalars(select(Photo).where(Photo.user_id == user.id))}
            index = ColorIndex(db, user.id)
            restored_ids = {}
            for entry in entries:
                key = imported_id(user.id, entry.id)
                photo = own.get(entry.id) or own.get(key)
                memberships = [remap[identifier] for identifier in entry.data.collection_ids]
                if photo is not None:
                    restored_ids[entry.id] = photo.id
                    for collection in memberships:
                        if collection not in photo.collections:
                            photo.collections.append(collection)
                    duplicates += 1
                    continue

                photo = Photo(id=key, user_id=user.id, created_at=entry_instant(entry.created_at))
                restored_ids[entry.id] = key
                photo.entry = JournalEntry(entry_at=entry_instant(entry.data.entry_at), has_photo=entry.file is not None,
                                           revision=new_id(), private_memory=entry.private_memory,
                                           forget_at=entry_instant(entry.forget_at))
                data = entry.data.model_copy(update={"collection_ids": [row.id for row in memberships]})
                apply_palette(db, user, photo, data)
                if entry.forget_at and entry_instant(entry.forget_at).replace(tzinfo=timezone.utc) <= now():
                    photo.note, photo.entry.forget_at = "", None
                db.add(photo)
                db.flush()
                index_photo(db, photo)
                index.assign(photo)
                if entry.file:
                    image = checked_photo(bundle.read(entry.file))
                    for thumbnail, contents in ((False, jpeg_bytes(image)), (True, make_thumbnail(image))):
                        name = photo_key(photo, thumbnail)
                        fresh_keys.append(name)
                        storage.put(name, contents)
                added += 1
            for board in boards:
                collection = remap[board.id]
                cover = restored_ids.get(board.cover_id)
                if cover and collection.settings and not collection.settings.cover_id:
                    member = db.get(Photo, cover)
                    if collection in member.collections:
                        collection.settings.cover_id = cover
            refresh_accent(db, user.id)
            db.commit()
        except Exception:
            db.rollback()
            for key in fresh_keys:
                try:
                    storage.delete(key)
                except Exception:
                    log.exception("Could not clean up a photo after a failed restore.")
            raise
        if mode == "replace":
            purge_pending(db, storage)
        return {"restored": added, "skipped_duplicates": duplicates}

    @app.get("/api/photos")
    def list_photos(response: Response, db: DB, user: Account, q: Annotated[str, Query(max_length=200)] = "",
                    mood: Mood | None = None, category: Annotated[str, Query(max_length=60)] = "",
                    collection: str | None = None, color: Hex | None = None, family: Family | None = None,
                    without_feeling: bool = False, feeling: Annotated[str, Query(max_length=60)] = "",
                    tag: Annotated[str, Query(max_length=60)] = "",
                    kind: Literal["photo", "color"] | None = None, notes: Literal["present", "empty"] | None = None,
                    memory: Literal["included", "excluded"] | None = None,
                    sort: Literal["oldest", "title", "edited", "viewed"] | None = None,
                    date_from: datetime | None = None, date_to: datetime | None = None,
                    limit: Annotated[int, Query(ge=1, le=100)] = 24,
                    offset: Annotated[int, Query(ge=0)] = 0):
        statement = journal_photos(user).join(PhotoSearch, PhotoSearch.photo_id == Photo.id)
        if collection:
            owned(db, Collection, user, collection)
            statement = statement.where(Photo.collections.any(Collection.id == collection))
        if not color and re.fullmatch(r"#?[\da-fA-F]{6}", q.strip()):
            color = "#" + q.strip().lstrip("#")
            q = ""
        if mood:
            statement = statement.where(PhotoSearch.moods.contains(mood_key(mood), autoescape=True))
        if feeling.strip():
            statement = statement.where(PhotoSearch.moods.contains(mood_key(feeling.strip()), autoescape=True))
        if tag.strip():
            statement = statement.where(Photo.tags.any(Tag.name == tag.strip().lower()))
        if kind:
            statement = statement.where(Photo.entry.has(JournalEntry.has_photo.is_(False)) if kind == "color" else
                                        ~Photo.entry.has(JournalEntry.has_photo.is_(False)))
        if notes:
            statement = statement.where(Photo.note != "" if notes == "present" else Photo.note == "")
        if memory:
            excluded = Photo.entry.has(JournalEntry.private_memory.is_(True))
            statement = statement.where(excluded if memory == "excluded" else ~excluded)
        if without_feeling:
            statement = statement.where(PhotoSearch.moods == "")
        if category:
            statement = statement.where(PhotoSearch.category == category.casefold())
        if family:
            statement = statement.where(select(SwatchGroup.photo_id).join(ColorGroup).where(
                SwatchGroup.photo_id == Photo.id, SwatchGroup.version == RULE_VERSION,
                ColorGroup.user_id == user.id, ColorGroup.family == family,
            ).exists())
        for term in q.casefold().split():
            statement = statement.where(or_(PhotoSearch.terms.contains(term, autoescape=True),
                Photo.collections.any(func.lower(Collection.name).contains(term, autoescape=True))))
        if color:
            candidates = statement.with_only_columns(Photo.id)
            hexes = list(db.scalars(select(PaletteColor.hex).where(PaletteColor.photo_id.in_(candidates)).distinct()))
            matches = {}
            if hexes:
                distances = deltaE_ciede2000(hex_lab(hexes), hex_lab([color]))
                matches = {hex_value: float(distance) for hex_value, distance in zip(hexes, distances) if distance <= 15}
            if not matches:
                return []
            ranking = select(PaletteColor.photo_id.label("photo_id"),
                             func.min(case(matches, value=PaletteColor.hex)).label("distance")).where(
                PaletteColor.hex.in_(matches), PaletteColor.photo_id.in_(candidates)
            ).group_by(PaletteColor.photo_id).subquery()
            statement = statement.join(ranking, ranking.c.photo_id == Photo.id).order_by(ranking.c.distance)
        stamp = func.coalesce(JournalEntry.entry_at, Photo.created_at)
        statement = statement.outerjoin(JournalEntry)
        if date_from:
            statement = statement.where(stamp >= entry_instant(date_from))
        if date_to:
            statement = statement.where(stamp <= entry_instant(date_to))
        if sort == "title":
            statement = statement.order_by(func.lower(Photo.title))
        elif sort in {"edited", "viewed"}:
            statement = statement.outerjoin(PhotoDetails)
            field = PhotoDetails.edited_at if sort == "edited" else PhotoDetails.viewed_at
            statement = statement.order_by(field.desc().nulls_last())
        statement = statement.order_by(stamp.asc() if sort == "oldest" else stamp.desc(), Photo.id).offset(offset).limit(limit + 1)
        photos = db.scalars(statement).all()
        if len(photos) > limit:
            response.headers["X-Next-Offset"] = str(offset + limit)
        return [serialize_photo(photo) for photo in photos[:limit]]

    @app.post("/api/photos", status_code=201)
    def create_photo(data: PaletteInput, db: DB, user: Account):
        image = decode_upload(data.image) if data.image else None
        return save_photo(db, user, data, image)

    @app.post("/api/photos/drop", status_code=201)
    def quick_drop(body: PhotoBody, db: DB, user: Account,
                   x_capture_date: Annotated[datetime | None, Header()] = None,
                   x_drop_id: Annotated[str | None, Header(pattern=r"^[a-f0-9-]{36}$")] = None,
                   x_allow_duplicate: Annotated[bool, Header()] = False):
        image = checked_photo(body)
        data = PaletteInput(colors=extract_palette(image), entry_at=x_capture_date or capture_time(body))
        return save_photo(db, user, data, image, x_drop_id, x_allow_duplicate)

    def save_photo(db, user, data, image, client_id=None, allow_duplicate=False):
        lock_user(db, user.id)
        if client_id:
            receipt = db.get(DropReceipt, (user.id, client_id))
            if receipt:
                existing = db.get(Photo, receipt.photo_id) if receipt.photo_id else None
                if existing and not (existing.details and existing.details.deleted_at):
                    return serialize_photo(existing)
                raise HTTPException(410, "This drop was already saved and then removed.")
        fingerprint = hashlib.sha256(jpeg_bytes(image)).hexdigest() if image is not None else None
        if client_id and fingerprint and not allow_duplicate:
            match = db.scalar(journal_photos(user).join(PhotoDetails).with_only_columns(Photo.id)
                              .where(PhotoDetails.fingerprint == fingerprint).limit(1))
            if match:
                raise HTTPException(409, "This photograph is already in your journal.")
        photo = Photo(id=new_id(), user_id=user.id, created_at=now())
        if fingerprint:
            photo.details = PhotoDetails(fingerprint=fingerprint)
        if data.entry_at or image is None:
            photo.entry = JournalEntry(entry_at=entry_instant(data.entry_at), has_photo=image is not None)
        apply_palette(db, user, photo, data)
        db.add(photo)
        db.flush()
        if client_id:
            db.add(DropReceipt(user_id=user.id, client_id=client_id, photo_id=photo.id))
        index_photo(db, photo)
        ColorIndex(db, user.id).assign(photo)
        refresh_accent(db, user.id)
        commit_photo(db, storage, photo, image)
        return serialize_photo(photo)

    @app.get("/api/photos/{photo_id}")
    def get_photo(photo_id: str, db: DB, user: Account):
        return serialize_photo(owned(db, Photo, user, photo_id))

    @app.post("/api/photos/{photo_id}/viewed", status_code=204)
    def view_photo(photo_id: str, db: DB, user: Account):
        lock_user(db, user.id)
        photo = owned(db, Photo, user, photo_id)
        if photo.details is None:
            photo.details = PhotoDetails()
        photo.details.viewed_at = now()
        db.commit()

    @app.get("/api/photos/{photo_id}/image")
    @app.get("/api/photos/{photo_id}/thumbnail")
    def photo_image(photo_id: str, request: Request, db: DB, user: Account):
        size = request.url.path.rsplit("/", 1)[-1]
        options = (load_only(Photo.id, Photo.user_id), raiseload("*"), selectinload(Photo.entry))
        photo = owned(db, Photo, user, photo_id, *options)
        if not entry_has_photo(photo):
            raise HTTPException(404, "This entry does not have a photo.")
        key = photo_key(photo, size == "thumbnail")
        try:
            try:
                etag = storage.etag(key)
            except FileNotFoundError:
                if size != "thumbnail":
                    raise
                # Existing palettes get thumbnails lazily on first use. Lock against delete and other backfills.
                lock_user(db, user.id)
                photo = owned(db, Photo, user, photo_id, *options)
                key = photo_key(photo, True)
                try:
                    etag = storage.etag(key)
                except FileNotFoundError:
                    with Image.open(BytesIO(storage.get(photo_key(photo)))) as source:
                        storage.put(key, make_thumbnail(source))
                    etag = storage.etag(key)
            headers = {"Cache-Control": "private, no-cache", "ETag": etag, "Vary": "Cookie"}
            candidates = request.headers.get("If-None-Match", "").split(",")
            if any(item.strip().removeprefix("W/") in {"*", etag.removeprefix("W/")} for item in candidates):
                return Response(status_code=304, headers=headers)
            image = storage.get(key)
        except FileNotFoundError as error:
            raise HTTPException(404, "This photo could not be found.") from error
        return Response(image, media_type="image/jpeg", headers=headers)

    @app.patch("/api/photos/{photo_id}")
    def edit_photo(photo_id: str, data: PaletteInput, db: DB, user: Account):
        image = decode_upload(data.image) if data.image else None
        lock_user(db, user.id)
        photo = owned(db, Photo, user, photo_id)
        record_revision(db, photo)
        if "entry_at" in data.model_fields_set:
            require_entry(photo).entry_at = entry_instant(data.entry_at)
        if image is not None:
            queue_photo_deletion(db, photo)
            entry = require_entry(photo)
            entry.has_photo, entry.revision = True, new_id()
        apply_palette(db, user, photo, data)
        if photo.details is None:
            photo.details = PhotoDetails()
        photo.details.edited_at = now()
        if image is not None:
            photo.details.fingerprint = hashlib.sha256(jpeg_bytes(image)).hexdigest()
        db.flush()
        index_photo(db, photo)
        ColorIndex(db, user.id).assign(photo)
        refresh_accent(db, user.id)
        commit_photo(db, storage, photo, image)
        if image is not None:
            purge_pending(db, storage)
        return serialize_photo(photo)

    @app.patch("/api/photos/{photo_id}/privacy")
    def edit_entry_privacy(photo_id: str, data: EntryChange, db: DB, user: Account):
        lock_user(db, user.id)
        photo = owned(db, Photo, user, photo_id)
        entry = require_entry(photo)
        if data.private_memory is not None:
            entry.private_memory = data.private_memory
        if data.forget == "now":
            photo.note, entry.forget_at = "", None
            forget_history(db, photo)
            index_photo(db, photo)
        elif data.forget == "tomorrow":
            entry.forget_at = now() + timedelta(hours=24)
        elif data.forget == "cancel":
            entry.forget_at = None
        db.commit()
        return serialize_photo(photo)

    @app.get("/api/photos/{photo_id}/history")
    def palette_history(photo_id: str, db: DB, user: Account):
        photo = owned(db, Photo, user, photo_id)
        return [{"id": row.id, "at": date_string(row.recorded_at), "fields": row.fields} for row in db.scalars(
            select(PhotoRevision).where(PhotoRevision.photo_id == photo.id)
            .order_by(PhotoRevision.recorded_at.desc(), PhotoRevision.id))]

    @app.post("/api/photos/{photo_id}/history/{revision_id}")
    def restore_revision(photo_id: str, revision_id: str, db: DB, user: Account):
        lock_user(db, user.id)
        photo = owned(db, Photo, user, photo_id)
        revision = db.get(PhotoRevision, revision_id)
        if not revision or revision.photo_id != photo.id:
            raise HTTPException(404, "That revision is unavailable.")
        record_revision(db, photo)
        apply_palette(db, user, photo, PaletteInput(**revision.fields,
            collection_ids=[item.id for item in photo.collections],
            colors=[Swatch(hex=color.hex, share=color.share) for color in photo.colors]))
        if photo.details is None:
            photo.details = PhotoDetails()
        photo.details.edited_at = now()
        db.flush()
        index_photo(db, photo)
        ColorIndex(db, user.id).assign(photo)
        db.commit()
        return serialize_photo(photo)

    @app.delete("/api/photos/{photo_id}", status_code=204)
    def delete_photo(photo_id: str, db: DB, user: Account):
        lock_user(db, user.id)
        photo = owned(db, Photo, user, photo_id)
        queue_photo_deletion(db, photo)
        db.delete(photo)
        db.flush()
        refresh_accent(db, user.id)
        db.commit()
        purge_pending(db, storage)

    @app.get("/api/graph")
    def graph(db: DB, user: Account, photo: str | None = None, mood: Mood | None = None,
              family: Family | None = None):
        if bool(photo) == bool(mood):
            raise HTTPException(422, "Choose one palette or feeling to start from.")
        statement = in_date_order(journal_photos(user))
        if photo:
            statement = statement.where(or_(JournalEntry.private_memory.is_not(True), Photo.id == photo))
        else:
            statement = statement.where(JournalEntry.private_memory.is_not(True))
        photos = list(db.scalars(statement))
        areas, groups = grouped_areas(db, user.id)
        areas = {photo.id: areas[photo.id] for photo in photos if photo.id in areas}
        used_groups = {key for shares in areas.values() for key in shares}
        groups = {key: group for key, group in groups.items() if key in used_groups}
        seed = ("photo", photo) if photo else ("mood", mood.casefold())
        result = related(photos, areas, groups, seed, family)
        if result is None:
            raise HTTPException(404, "That palette or feeling could not be found.")
        return result

    @app.get("/api/graph/dictionary")
    def color_dictionary(db: DB, user: Account):
        photos = list(db.scalars(journal_photos(user)))
        return dictionary(photos, *grouped_areas(db, user.id))

    @app.get("/api/{unknown:path}")
    def unknown_api(unknown: str):
        raise HTTPException(404, "This endpoint could not be found.")

    dist = Path(__file__).resolve().parent.parent / "frontend" / "dist"
    if dist.is_dir():
        app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
    app.state.engine = engine
    return app
