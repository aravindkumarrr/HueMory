from collections import Counter

import numpy as np
from skimage.color import deltaE_ciede2000
from sqlalchemy import and_, delete, exists, select, update

from .colors import hex_lab
from .db import AccentPreference, ColorGroup, PaletteColor, Photo, SwatchGroup, User, new_id

RULE_VERSION = 1
GROUP_DISTANCE = 10


def lock_user(db, user_id):
    # SQLite serializes writes. PostgreSQL locks this account row until commit.
    db.execute(update(User).where(User.id == user_id).values(id=User.id))


def broad_family(lab):
    lightness, a, b = lab
    chroma = np.hypot(a, b)
    hue = np.degrees(np.arctan2(b, a)) % 360
    if chroma < 8:
        if lightness < 20:
            return "black"
        return "white" if lightness > 85 else "grey"
    if 20 <= hue < 105 and lightness < 55:
        return "brown"
    if 20 <= hue < 45 and lightness > 70:
        return "pink"
    for start, end, family in (
        (20, 45, "red"), (45, 75, "orange"), (75, 105, "yellow"), (105, 180, "green"),
        (180, 230, "teal"), (230, 310, "blue"), (310, 345, "purple"),
    ):
        if start <= hue < end:
            return family
    return "pink"


def group_dict(group):
    return {"id": group.id, "hex": group.hex, "family": group.family}


class ColorIndex:
    def __init__(self, db, user_id):
        self.db = db
        self.user_id = user_id
        self.groups = list(db.scalars(select(ColorGroup).where(
            ColorGroup.user_id == user_id, ColorGroup.version == RULE_VERSION,
        ).order_by(ColorGroup.ordinal)))
        self.labs = hex_lab([group.hex for group in self.groups]) if self.groups else np.empty((0, 3))

    def match(self, color, lab):
        if self.groups:
            distances = deltaE_ciede2000(self.labs, lab[None, :])
            closest = int(np.argmin(distances))
            if distances[closest] <= GROUP_DISTANCE:
                return self.groups[closest]
        group = ColorGroup(id=new_id(), user_id=self.user_id, version=RULE_VERSION, hex=color,
                           ordinal=self.groups[-1].ordinal + 1 if self.groups else 1, family=broad_family(lab))
        self.db.add(group)
        self.groups.append(group)
        self.labs = np.vstack((self.labs, lab))
        return group

    def assign(self, photo):
        existing = {assignment.position: assignment for assignment in self.db.scalars(select(SwatchGroup).where(
            SwatchGroup.photo_id == photo.id, SwatchGroup.version == RULE_VERSION,
        ))}
        for swatch, lab in zip(photo.colors, hex_lab([swatch.hex for swatch in photo.colors]), strict=True):
            assignment = existing.get(swatch.position)
            if assignment and assignment.swatch_hex == swatch.hex:
                continue
            group = self.match(swatch.hex, lab)
            self.db.flush()
            if assignment is None:
                self.db.add(SwatchGroup(photo_id=photo.id, position=swatch.position, version=RULE_VERSION,
                                        group_id=group.id, swatch_hex=swatch.hex))
            else:
                assignment.group_id = group.id
                assignment.swatch_hex = swatch.hex


def missing_swatches():
    return exists(select(PaletteColor.photo_id).where(
        PaletteColor.photo_id == Photo.id,
        ~exists(select(SwatchGroup.photo_id).where(
            SwatchGroup.photo_id == PaletteColor.photo_id, SwatchGroup.position == PaletteColor.position,
            SwatchGroup.version == RULE_VERSION, SwatchGroup.swatch_hex == PaletteColor.hex,
        )),
    ))


def update_index(db, user_id, *, rebuild=False):
    lock_user(db, user_id)
    if rebuild:
        db.execute(delete(ColorGroup).where(ColorGroup.user_id == user_id, ColorGroup.version == RULE_VERSION))
        preference = db.get(AccentPreference, user_id)
        if preference:
            preference.group_id = None
    statement = select(Photo).where(Photo.user_id == user_id).order_by(Photo.created_at, Photo.id)
    if not rebuild:
        statement = statement.where(missing_swatches())
    index = ColorIndex(db, user_id)
    for photo in db.scalars(statement).all():
        index.assign(photo)


def grouped_areas(db, user_id):
    statement = select(SwatchGroup.photo_id, ColorGroup, PaletteColor.share).join(
        ColorGroup, SwatchGroup.group_id == ColorGroup.id
    ).join(PaletteColor, and_(SwatchGroup.photo_id == PaletteColor.photo_id,
                             SwatchGroup.position == PaletteColor.position)).join(
        Photo, SwatchGroup.photo_id == Photo.id
    ).where(Photo.user_id == user_id, ColorGroup.user_id == user_id,
            ColorGroup.version == RULE_VERSION, SwatchGroup.version == RULE_VERSION)
    areas = {}
    groups = {}
    for photo_id, group, share in db.execute(statement):
        areas.setdefault(photo_id, Counter())[group.id] += share
        groups[group.id] = group
    return areas, groups
