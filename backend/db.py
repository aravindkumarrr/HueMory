from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, ForeignKeyConstraint, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def now():
    return datetime.now(timezone.utc)


def new_id():
    return uuid4().hex


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    password_hash: Mapped[str] = mapped_column(Text)


class LoginSession(Base):
    __tablename__ = "login_sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires: Mapped[int] = mapped_column(Integer)


class Photo(Base):
    __tablename__ = "photos"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(100))
    note: Mapped[str] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(60))
    moods: Mapped[list] = mapped_column(JSON)
    caught: Mapped[list] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    colors: Mapped[list["PaletteColor"]] = relationship(
        order_by="PaletteColor.position", cascade="all, delete-orphan", lazy="selectin"
    )
    tags: Mapped[list["Tag"]] = relationship(secondary="photo_tags", lazy="selectin")
    collections: Mapped[list["Collection"]] = relationship(secondary="collection_photos", lazy="selectin")
    details: Mapped["PhotoDetails | None"] = relationship(lazy="selectin", cascade="all, delete-orphan")
    entry: Mapped["JournalEntry | None"] = relationship(lazy="selectin", cascade="all, delete-orphan")


class PaletteColor(Base):
    __tablename__ = "palette_colors"
    photo_id: Mapped[str] = mapped_column(ForeignKey("photos.id", ondelete="CASCADE"), primary_key=True)
    position: Mapped[int] = mapped_column(Integer, primary_key=True)
    hex: Mapped[str] = mapped_column(String(7))
    share: Mapped[float] = mapped_column(Float)


class Tag(Base):
    __tablename__ = "tags"
    __table_args__ = (UniqueConstraint("user_id", "name"),)
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(60))


class PhotoTag(Base):
    __tablename__ = "photo_tags"
    photo_id: Mapped[str] = mapped_column(ForeignKey("photos.id", ondelete="CASCADE"), primary_key=True)
    tag_id: Mapped[str] = mapped_column(ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True)


class Collection(Base):
    __tablename__ = "collections"
    __table_args__ = (UniqueConstraint("user_id", "name"),)
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    settings: Mapped["CollectionSettings | None"] = relationship(lazy="selectin", cascade="all, delete-orphan")


class CollectionSettings(Base):
    __tablename__ = "collection_settings"
    collection_id: Mapped[str] = mapped_column(ForeignKey("collections.id", ondelete="CASCADE"), primary_key=True)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    rank: Mapped[int] = mapped_column(Integer, default=0)
    cover_id: Mapped[str | None] = mapped_column(ForeignKey("photos.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class CollectionPhoto(Base):
    __tablename__ = "collection_photos"
    collection_id: Mapped[str] = mapped_column(ForeignKey("collections.id", ondelete="CASCADE"), primary_key=True)
    photo_id: Mapped[str] = mapped_column(ForeignKey("photos.id", ondelete="CASCADE"), primary_key=True)


class PendingPhotoDeletion(Base):
    __tablename__ = "pending_photo_deletions"
    key: Mapped[str] = mapped_column(String(80), primary_key=True)


class Profile(Base):
    __tablename__ = "profiles"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    name: Mapped[str] = mapped_column(String(80), default="")


class ColorGroup(Base):
    __tablename__ = "color_groups"
    __table_args__ = (UniqueConstraint("user_id", "version", "ordinal"),)
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    version: Mapped[int] = mapped_column(Integer)
    ordinal: Mapped[int] = mapped_column(Integer)
    hex: Mapped[str] = mapped_column(String(7))
    family: Mapped[str] = mapped_column(String(12))


class SwatchGroup(Base):
    __tablename__ = "swatch_groups"
    __table_args__ = (
        ForeignKeyConstraint(["photo_id", "position"], ["palette_colors.photo_id", "palette_colors.position"],
                             ondelete="CASCADE"),
    )
    photo_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    position: Mapped[int] = mapped_column(Integer, primary_key=True)
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    group_id: Mapped[str] = mapped_column(ForeignKey("color_groups.id", ondelete="CASCADE"), index=True)
    swatch_hex: Mapped[str] = mapped_column(String(7))


class AccentPreference(Base):
    __tablename__ = "accent_preferences"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    group_id: Mapped[str | None] = mapped_column(ForeignKey("color_groups.id", ondelete="SET NULL"))
    hex: Mapped[str] = mapped_column(String(7))
    locked: Mapped[bool] = mapped_column(Boolean, default=False)


class PhotoSearch(Base):
    __tablename__ = "photo_search"
    photo_id: Mapped[str] = mapped_column(ForeignKey("photos.id", ondelete="CASCADE"), primary_key=True)
    terms: Mapped[str] = mapped_column(Text)
    moods: Mapped[str] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(120))


class PasswordReset(Base):
    __tablename__ = "password_resets"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    digest: Mapped[str] = mapped_column(String(64), unique=True)
    issued_at: Mapped[int] = mapped_column(Integer)


class JournalEntry(Base):
    __tablename__ = "journal_entries"
    photo_id: Mapped[str] = mapped_column(ForeignKey("photos.id", ondelete="CASCADE"), primary_key=True)
    entry_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    has_photo: Mapped[bool] = mapped_column(Boolean, default=True)
    revision: Mapped[str] = mapped_column(String(32), default="")
    private_memory: Mapped[bool] = mapped_column(Boolean, default=False)
    forget_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)


class JournalSettings(Base):
    __tablename__ = "journal_settings"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    after_photo: Mapped[str] = mapped_column(String(12), default="ask")
    pinned: Mapped[list] = mapped_column(JSON, default=list)


class JournalControls(Base):
    __tablename__ = "journal_controls"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    hidden_feelings: Mapped[list] = mapped_column(JSON, default=list)
    pinned_feelings: Mapped[list] = mapped_column(JSON, default=list)
    pin_hash: Mapped[str | None] = mapped_column(Text)
    pin_failures: Mapped[int] = mapped_column(Integer, default=0)
    pin_retry_at: Mapped[int] = mapped_column(Integer, default=0)


class SavedSearch(Base):
    __tablename__ = "saved_searches"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(60))
    settings: Mapped[dict] = mapped_column(JSON)


class DropReceipt(Base):
    __tablename__ = "drop_receipts"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    client_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    photo_id: Mapped[str | None] = mapped_column(ForeignKey("photos.id", ondelete="SET NULL"))


class PhotoDetails(Base):
    __tablename__ = "photo_details"
    photo_id: Mapped[str] = mapped_column(ForeignKey("photos.id", ondelete="CASCADE"), primary_key=True)
    description: Mapped[str] = mapped_column(Text, default="")
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    viewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    favorite: Mapped[bool] = mapped_column(Boolean, default=False)
    fingerprint: Mapped[str | None] = mapped_column(String(64), index=True)
    context: Mapped[dict] = mapped_column(JSON, default=dict)


class PhotoRevision(Base):
    __tablename__ = "photo_revisions"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    photo_id: Mapped[str] = mapped_column(ForeignKey("photos.id", ondelete="CASCADE"), index=True)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    fields: Mapped[dict] = mapped_column(JSON)


class JournalGate(Base):
    __tablename__ = "journal_gates"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    idle_minutes: Mapped[int] = mapped_column(Integer, default=0)


class JournalGrant(Base):
    __tablename__ = "journal_grants"
    token_hash: Mapped[str] = mapped_column(ForeignKey("login_sessions.token_hash", ondelete="CASCADE"), primary_key=True)
    version: Mapped[int] = mapped_column(Integer)
    seen_at: Mapped[int] = mapped_column(Integer)


class SchemaChange(Base):
    __tablename__ = "schema_changes"
    version: Mapped[str] = mapped_column(String(30), primary_key=True)
