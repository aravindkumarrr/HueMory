import hashlib
import json
import re
from dataclasses import dataclass
from datetime import datetime
from io import BytesIO
from zipfile import BadZipFile, ZipFile

from pydantic import BaseModel, Field, ValidationError

MAX_ARCHIVE = 128 * 1024 * 1024
MAX_EXPANDED = 256 * 1024 * 1024
MAX_MANIFEST = 8 * 1024 * 1024
IDENTIFIER = re.compile(r"[a-f0-9]{32}")


class ArchiveError(ValueError):
    pass


class Board(BaseModel):
    id: str
    name: str = Field(min_length=1, max_length=80)
    pinned: bool = False
    rank: int = Field(default=0, ge=-10000, le=10000)
    cover_id: str | None = None
    created_at: datetime | None = None


@dataclass
class ArchivedPalette:
    id: str
    data: object
    created_at: datetime
    file: str | None
    private_memory: bool
    forget_at: datetime | None


class Dates(BaseModel):
    created_at: datetime
    entry_at: datetime | None = None
    forget_at: datetime | None = None
    private_memory: bool = False


def read_archive(bundle, palette_schema, check_photo, upload_limit):
    names = {item.filename: item for item in bundle.infolist()}
    if len(names) != len(bundle.infolist()) or len(names) > 10001 or "journal.json" not in names:
        raise ArchiveError("This ZIP does not contain a valid HueMory journal.")
    if names["journal.json"].file_size > MAX_MANIFEST or sum(item.file_size for item in names.values()) > MAX_EXPANDED:
        raise ArchiveError("The expanded backup is too large.")
    valid_files = {"journal.json"}
    try:
        manifest = json.loads(bundle.read("journal.json"))
        if manifest["version"] not in (1, 2):
            raise ArchiveError("This backup version is not supported.")
        boards = [Board.model_validate(row) for row in manifest["collections"]]
        board_ids = {board.id for board in boards}
        if len(boards) != len(board_ids) or len(boards) > 10000 or any(
            not IDENTIFIER.fullmatch(board.id) or not board.name.strip() for board in boards
        ):
            raise ArchiveError("The backup contains invalid collections.")
        entries = []
        ids = set()
        for row in manifest["palettes"]:
            key = row["id"]
            if not IDENTIFIER.fullmatch(key) or key in ids or len(entries) >= 10000:
                raise ArchiveError("The backup contains invalid palette IDs.")
            ids.add(key)
            dates = Dates.model_validate(row)
            data = palette_schema.model_validate({field: row[field] for field in palette_schema.model_fields
                                                   if field in row and field != "image"})
            if not set(data.collection_ids).issubset(board_ids):
                raise ArchiveError("A palette refers to a missing collection.")
            name = row.get("file")
            if name is not None:
                if name != f"photos/{key}.jpg" or name not in names or names[name].file_size > upload_limit:
                    raise ArchiveError("A photo is missing or exceeds the upload limit.")
                image = bundle.read(name)
                if manifest["version"] == 2 and row.get("sha256") != hashlib.sha256(image).hexdigest():
                    raise ArchiveError("A photo does not match its backup checksum.")
                check_photo(image)
                valid_files.add(name)
            entries.append(ArchivedPalette(key, data, dates.created_at, name, dates.private_memory, dates.forget_at))
        if names.keys() != valid_files:
            raise ArchiveError("The backup has unexpected files.")
        return manifest["version"], boards, entries
    except (KeyError, TypeError, ValidationError, UnicodeError, BadZipFile, RuntimeError, json.JSONDecodeError) as error:
        raise ArchiveError("The ZIP or its journal data is invalid.") from error


def archive_from_bytes(data):
    try:
        return ZipFile(BytesIO(data))
    except BadZipFile as error:
        raise ArchiveError("Choose a HueMory ZIP backup.") from error

