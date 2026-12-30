import base64
import binascii
import hashlib
import json
import logging
import os
import re
import secrets
import time
from contextlib import asynccontextmanager
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Annotated, Literal
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator
from PIL import Image
from skimage.color import deltaE_ciede2000
from sqlalchemy import case, create_engine, delete, event, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, load_only, raiseload
from starlette.background import BackgroundTask

from .colors import UPLOAD_LIMIT, extract_palette, hex_lab, jpeg_bytes, normalize_photo
from .accent import accent_dict, refresh_accent
from .db import (
    AccentPreference, Base, Collection, ColorGroup, LoginSession, PaletteColor, PasswordReset,
    PendingPhotoDeletion, Photo, PhotoSearch, Profile, SwatchGroup, Tag, User, new_id, now,
)
from .graph import dictionary, related
from .groups import ColorIndex, RULE_VERSION, grouped_areas, lock_user, missing_swatches, update_index
from .journal import automatic_title, color_name, index_photo, mood_key, summary
from .recovery import RESET_SECONDS, digest, email_sender, replace_password, request_reset
from .storage import BucketPhotos, LocalPhotos

log = logging.getLogger(__name__)
COOKIE = "huemory_session"
SESSION_SECONDS = 14 * 24 * 60 * 60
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
    action: Literal["lock", "reset"]


class Swatch(Input):
    hex: Hex
    share: float = Field(gt=0, le=1, allow_inf_nan=False)


class PaletteInput(Input):
    title: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] = ""
    note: str = Field(default="", max_length=4000)
    category: Annotated[str, StringConstraints(strip_whitespace=True, max_length=60)] = ""
    moods: list[Mood] = Field(default_factory=list, max_length=8)
    caught: list[Caught] = Field(default_factory=list, max_length=4)
    tags: list[TagName] = Field(default_factory=list, max_length=20)
    collection_ids: list[Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]] = Field(
        default_factory=list, max_length=50
    )
    colors: list[Swatch] = Field(min_length=1, max_length=12)

    @model_validator(mode="after")
    def areas(self):
        if abs(sum(color.share for color in self.colors) - 1) > 0.0001:
            raise ValueError("Swatch shares must add up to 100%.")
        return self


class NewPalette(PaletteInput):
    image: str = Field(max_length=ENCODED_LIMIT)


class CollectionInput(Input):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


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
            }.get(scope["path"], 64 * 1024)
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
    return f"{photo.user_id}/{photo.id}{suffix}.jpg"


def make_thumbnail(photo):
    thumbnail = photo.copy()
    thumbnail.thumbnail((600, 600), Image.Resampling.LANCZOS)
    return jpeg_bytes(thumbnail)


def queue_photo_deletion(db, photo):
    db.add_all(PendingPhotoDeletion(key=photo_key(photo, thumbnail)) for thumbnail in (False, True))


def serialize_photo(photo):
    return {
        **summary(photo),
        "note": photo.note,
        "category": photo.category,
        "caught": photo.caught,
        "tags": sorted(tag.name for tag in photo.tags),
    }


def owned(db, model, user, identifier, *options):
    row = db.scalar(select(model).options(*options).where(model.id == identifier, model.user_id == user.id))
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


def create_app(*, database_url=None, data_dir=None, photo_storage=None, secure_cookies=None, reset_sender=None):
    directory = Path(data_dir or os.environ.get("HUEMORY_DATA_DIR", ".data")).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    database_url = database_url or os.environ.get("DATABASE_URL", f"sqlite:///{directory / 'huemory.sqlite3'}")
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

    @asynccontextmanager
    async def lifespan(_):
        Base.metadata.create_all(engine)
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
        yield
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

    def current_user(request: Request, db: DB):
        session = db.get(LoginSession, token_hash(request))
        if session is None or session.expires <= time.time():
            raise HTTPException(401, "Log in to open your journal.")
        return db.get(User, session.user_id)

    Account = Annotated[User, Depends(current_user)]

    def profile_data(db, user):
        profile = db.get(Profile, user.id)
        return {
            "email": user.email, "name": profile.name if profile else "",
            "accent": accent_dict(db.get(AccentPreference, user.id)),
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
        db.add(LoginSession(token_hash=hashlib.sha256(token.encode()).hexdigest(), user_id=user.id,
                            expires=int(time.time()) + SESSION_SECONDS))
        db.commit()
        response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True,
                            secure=secure_cookies, samesite="strict", path="/api")
        return profile_data(db, user)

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
    def me(db: DB, user: Account):
        return profile_data(db, user)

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
        preference.locked = data.action == "lock"
        db.commit()
        return profile_data(db, user)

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

    @app.get("/api/collections")
    def collections(db: DB, user: Account):
        return [{"id": item.id, "name": item.name} for item in db.scalars(
            select(Collection).where(Collection.user_id == user.id).order_by(Collection.name)
        )]

    @app.post("/api/collections", status_code=201)
    def create_collection(data: CollectionInput, db: DB, user: Account):
        lock_user(db, user.id)
        collection = Collection(name=data.name, user_id=user.id)
        db.add(collection)
        try:
            db.commit()
        except IntegrityError as error:
            raise HTTPException(409, "You already have a collection with that name.") from error
        return {"id": collection.id, "name": collection.name}

    @app.get("/api/collections/{collection_id}")
    def get_collection(collection_id: str, db: DB, user: Account):
        collection = owned(db, Collection, user, collection_id)
        return {"id": collection.id, "name": collection.name}

    @app.patch("/api/collections/{collection_id}")
    def edit_collection(collection_id: str, data: CollectionInput, db: DB, user: Account):
        lock_user(db, user.id)
        collection = owned(db, Collection, user, collection_id)
        collection.name = data.name
        try:
            db.commit()
        except IntegrityError as error:
            raise HTTPException(409, "You already have a collection with that name.") from error
        return {"id": collection.id, "name": collection.name}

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
        photos = db.scalars(select(Photo).where(Photo.user_id == user.id, Photo.id.in_(identifiers))).all()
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
        return select(Photo).where(Photo.user_id == user.id)

    @app.get("/api/photos/index")
    def photo_index(db: DB, user: Account):
        statement = journal_photos(user).options(load_only(Photo.id, Photo.created_at, Photo.title, Photo.moods),
                                                raiseload(Photo.tags)).order_by(Photo.created_at.desc(), Photo.id)
        return [summary(photo) for photo in db.scalars(statement)]

    @app.get("/api/journal/export")
    def export_journal(db: DB, user: Account):
        with NamedTemporaryFile(suffix=".zip", delete=False) as archive:
            path = Path(archive.name)
        try:
            with ZipFile(path, mode="w", allowZip64=True) as bundle:
                entries = []
                for photo in db.scalars(journal_photos(user).order_by(Photo.created_at, Photo.id)).yield_per(50):
                    filename = f"photos/{photo.id}.jpg"
                    bundle.writestr(filename, storage.get(photo_key(photo)), compress_type=ZIP_STORED)
                    entry = serialize_photo(photo)
                    entry.pop("image_url")
                    entry.pop("thumbnail_url")
                    entries.append({**entry, "file": filename})
                boards = db.scalars(select(Collection).where(Collection.user_id == user.id).order_by(Collection.name))
                manifest = {"version": 1, "exported_at": now().isoformat(), "palettes": entries,
                            "collections": [{"id": row.id, "name": row.name} for row in boards]}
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

    @app.get("/api/photos")
    def list_photos(response: Response, db: DB, user: Account, q: Annotated[str, Query(max_length=200)] = "",
                    mood: Mood | None = None, category: Annotated[str, Query(max_length=60)] = "",
                    collection: str | None = None, color: Hex | None = None, family: Family | None = None,
                    without_feeling: bool = False,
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
        statement = statement.order_by(Photo.created_at.desc(), Photo.id).offset(offset).limit(limit + 1)
        photos = db.scalars(statement).all()
        if len(photos) > limit:
            response.headers["X-Next-Offset"] = str(offset + limit)
        return [serialize_photo(photo) for photo in photos[:limit]]

    @app.post("/api/photos", status_code=201)
    def create_photo(data: NewPalette, db: DB, user: Account):
        try:
            image = base64.b64decode(data.image, validate=True)
        except (binascii.Error, ValueError) as error:
            raise HTTPException(422, "The photo could not be read.") from error
        decoded = checked_photo(image)
        clean, thumbnail = jpeg_bytes(decoded), make_thumbnail(decoded)
        lock_user(db, user.id)
        photo = Photo(id=new_id(), user_id=user.id, created_at=now())
        apply_palette(db, user, photo, data)
        db.add(photo)
        db.flush()
        index_photo(db, photo)
        ColorIndex(db, user.id).assign(photo)
        refresh_accent(db, user.id)
        keys = (photo_key(photo), photo_key(photo, True))
        try:
            storage.put(keys[0], clean)
            storage.put(keys[1], thumbnail)
            db.commit()
        except Exception:
            for key in keys:
                try:
                    storage.delete(key)
                except Exception:
                    log.exception("Could not remove an object after a failed palette save.")
            raise
        return serialize_photo(photo)

    @app.get("/api/photos/{photo_id}")
    def get_photo(photo_id: str, db: DB, user: Account):
        return serialize_photo(owned(db, Photo, user, photo_id))

    @app.get("/api/photos/{photo_id}/{size}")
    def photo_image(photo_id: str, size: Literal["image", "thumbnail"], request: Request, db: DB, user: Account):
        options = (load_only(Photo.id, Photo.user_id), raiseload("*"))
        photo = owned(db, Photo, user, photo_id, *options)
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
        lock_user(db, user.id)
        photo = owned(db, Photo, user, photo_id)
        apply_palette(db, user, photo, data)
        db.flush()
        index_photo(db, photo)
        ColorIndex(db, user.id).assign(photo)
        refresh_accent(db, user.id)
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
        photos = list(db.scalars(select(Photo).where(Photo.user_id == user.id).order_by(
            Photo.created_at.desc(), Photo.id,
        )))
        areas, groups = grouped_areas(db, user.id)
        seed = ("photo", photo) if photo else ("mood", mood.casefold())
        result = related(photos, areas, groups, seed, family)
        if result is None:
            raise HTTPException(404, "That palette or feeling could not be found.")
        return result

    @app.get("/api/graph/dictionary")
    def color_dictionary(db: DB, user: Account):
        photos = list(db.scalars(select(Photo).where(Photo.user_id == user.id)))
        return dictionary(photos, *grouped_areas(db, user.id))

    @app.get("/api/{unknown:path}")
    def unknown_api(unknown: str):
        raise HTTPException(404, "This endpoint could not be found.")

    dist = Path(__file__).resolve().parent.parent / "frontend" / "dist"
    if dist.is_dir():
        app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
    app.state.engine = engine
    return app
