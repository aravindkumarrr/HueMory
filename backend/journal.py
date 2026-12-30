import json
from datetime import timezone
from functools import lru_cache

from skimage.color import deltaE_ciede2000
from sqlalchemy import select

from .colors import hex_lab
from .db import Photo, PhotoSearch

NAMED_COLORS = {
    "black": "#151515", "charcoal": "#333438", "slate": "#526270", "grey": "#818183",
    "silver": "#B9BDC3", "white": "#FCFCFA", "ivory": "#F4EDDB", "cream": "#EBD7AD",
    "sand": "#C8AE88", "taupe": "#998677", "walnut": "#6C4A36", "espresso": "#3B271E",
    "cocoa": "#825944", "terracotta": "#BC674E", "clay": "#A65C48", "rust": "#A74D28",
    "brick red": "#9C3D35", "scarlet": "#D5362F", "burgundy": "#662B3D", "coral": "#EA7969",
    "peach": "#F5AC86", "apricot": "#EEA25C", "orange": "#EE751E", "ochre": "#B4852F",
    "mustard": "#CBA133", "gold": "#E7B743", "lemon": "#F2DC48", "olive": "#777840",
    "moss": "#5F743C", "lime": "#A8C143", "sage": "#9AA78C", "fern": "#588353",
    "forest green": "#27543D", "emerald": "#23936C", "mint": "#A1D7BF", "pine": "#285D56",
    "teal": "#318783", "turquoise": "#4CB6B2", "aqua": "#95DADE", "sky blue": "#86B7D2",
    "denim": "#557A9C", "navy": "#273952", "cobalt": "#2C55AC", "indigo": "#444678",
    "periwinkle": "#9299D7", "lavender": "#AEA0CB", "lilac": "#C6A2CC", "plum": "#684061",
    "violet": "#8153A8", "mauve": "#A07592", "rose": "#C88092", "blush": "#E8B3B4",
    "pink": "#E98CA8", "magenta": "#BE3984",
}
NAME_LABS = hex_lab(list(NAMED_COLORS.values()))
NAMES = list(NAMED_COLORS)


@lru_cache(maxsize=8192)
def color_name(value):
    distances = deltaE_ciede2000(hex_lab([value]), NAME_LABS)
    return NAMES[int(distances.argmin())]


def date_string(value):
    return (value if value.tzinfo else value.replace(tzinfo=timezone.utc)).isoformat()


def entry_has_photo(photo):
    return not photo.entry or photo.entry.has_photo


def entry_date(photo):
    return photo.entry.entry_at if photo.entry and photo.entry.entry_at else photo.created_at


def summary(photo):
    has_photo = entry_has_photo(photo)
    revision = f"?v={photo.entry.revision}" if photo.entry and photo.entry.revision else ""
    return {
        "id": photo.id, "title": photo.title, "moods": photo.moods,
        "description": photo.details.description if photo.details else "",
        "favorite": bool(photo.details and photo.details.favorite),
        "collection_ids": [item.id for item in photo.collections],
        "colors": [{"hex": color.hex, "share": color.share} for color in photo.colors],
        "color_names": {color.hex: color_name(color.hex) for color in photo.colors},
        "created_at": date_string(photo.created_at),
        "entry_at": date_string(entry_date(photo)),
        "private_memory": bool(photo.entry and photo.entry.private_memory),
        "image_url": f"/api/photos/{photo.id}/image{revision}" if has_photo else None,
        "thumbnail_url": f"/api/photos/{photo.id}/thumbnail{revision}" if has_photo else None,
    }


def mood_key(mood):
    return json.dumps(mood.casefold(), ensure_ascii=False)


def index_photo(db, photo):
    entry = db.get(PhotoSearch, photo.id)
    if entry is None:
        entry = PhotoSearch(photo_id=photo.id)
        db.add(entry)
    entry.terms = " ".join([photo.title, photo.note, photo.category, *photo.moods, *photo.caught,
                            *(tag.name for tag in photo.tags),
                            *(color_name(color.hex) for color in photo.colors)]).casefold()
    entry.moods = "\n".join(mood_key(mood) for mood in photo.moods)
    entry.category = photo.category.casefold()


def automatic_title(db, photo, data):
    main = max(data.colors, key=lambda swatch: swatch.share)
    # A sufficiently large chromatic accent can be more descriptive than a neutral background.
    dominant = hex_lab([main.hex])[0]
    if (dominant[1] ** 2 + dominant[2] ** 2) ** .5 < 10:
        candidates = []
        for swatch, lab in zip(data.colors, hex_lab([color.hex for color in data.colors])):
            chroma = (lab[1] ** 2 + lab[2] ** 2) ** .5
            if swatch.share >= .1 and chroma >= 22:
                candidates.append((swatch.share * chroma, swatch))
        if candidates:
            main = max(candidates, key=lambda item: item[0])[1]
    name = color_name(main.hex.upper())
    base = f"{data.moods[0]} · {name}" if data.moods else name.capitalize()
    existing = set(db.scalars(select(Photo.title).where(
        Photo.user_id == photo.user_id, Photo.id != photo.id, Photo.title.startswith(base, autoescape=True),
    )))
    if base not in existing:
        return base
    dated = f"{base} · {entry_date(photo):%Y-%m-%d}"
    candidate, suffix = dated, 2
    while candidate in existing:
        candidate = f"{dated} ({suffix})"
        suffix += 1
    return candidate
