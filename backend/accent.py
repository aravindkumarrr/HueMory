from collections import Counter

import numpy as np
from sqlalchemy import func, select

from .colors import hex_lab, rgb_hex
from .db import AccentPreference, Photo, PhotoDetails
from .groups import grouped_areas

DEFAULT_ACCENT = "#B03020"
A_LMS = np.array([[0.4122214708, 0.5363325363, 0.0514459929],
                  [0.2119034982, 0.6806995451, 0.1073969566],
                  [0.0883024619, 0.2817188376, 0.6299787005]])
LMS_LAB = np.array([[0.2104542553, 0.793617785, -0.0040720468],
                    [1.9779984951, -2.428592205, 0.4505937099],
                    [0.0259040371, 0.7827717662, -0.808675766]])
LAB_LMS = np.linalg.inv(LMS_LAB)
LMS_RGB = np.linalg.inv(A_LMS)


def linear_rgb(color):
    rgb = np.array([int(color[i:i + 2], 16) for i in (1, 3, 5)]) / 255
    return np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)


def white_contrast(color):
    return 1.05 / (0.05 + linear_rgb(color) @ [0.2126, 0.7152, 0.0722])


def accessible_accent(color):
    if white_contrast(color) >= 4.5:
        return color
    lightness, a, b = LMS_LAB @ np.cbrt(A_LMS @ linear_rgb(color))
    # Scaling a and b reduces OKLCH chroma while preserving the hue angle.
    for candidate in np.arange(lightness, 0, -0.005):
        for scale in np.linspace(1, 0, 21):
            linear = LMS_RGB @ (LAB_LMS @ [candidate, a * scale, b * scale]) ** 3
            if np.any(linear < 0) or np.any(linear > 1):
                continue
            srgb = np.where(linear <= 0.0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - 0.055)
            hex_value = rgb_hex(srgb)
            if white_contrast(hex_value) >= 4.5:
                return hex_value
    return DEFAULT_ACCENT


def accent_dict(preference):
    return {"hex": preference.hex, "locked": preference.locked} if preference else {
        "hex": DEFAULT_ACCENT, "locked": False,
    }


def refresh_accent(db, user_id, *, reset=False):
    preference = db.get(AccentPreference, user_id)
    if preference and preference.locked and not reset:
        return preference
    if preference is None:
        preference = AccentPreference(user_id=user_id, hex=DEFAULT_ACCENT, locked=False)
        db.add(preference)
    if reset:
        preference.locked = False
        preference.group_id = None
    count = db.scalar(select(func.count(Photo.id)).where(Photo.user_id == user_id,
        ~Photo.details.has(PhotoDetails.deleted_at.is_not(None))))
    if count < 5:
        preference.hex = DEFAULT_ACCENT
        preference.group_id = None
        return preference
    areas, groups = grouped_areas(db, user_id)
    active_ids = set(db.scalars(select(Photo.id).where(Photo.user_id == user_id,
        ~Photo.details.has(PhotoDetails.deleted_at.is_not(None)))))
    areas = {identifier: shares for identifier, shares in areas.items() if identifier in active_ids}
    chromatic = {key for key, group in groups.items() if np.linalg.norm(hex_lab([group.hex])[0, 1:]) >= 15}
    frequency = Counter(group for photo in areas.values() for group, share in photo.items()
                        if share >= 0.05 and group in chromatic)
    if not frequency:
        preference.hex = DEFAULT_ACCENT
        preference.group_id = None
        return preference
    leader = min(frequency, key=lambda key: (-frequency[key], groups[key].ordinal))
    current = preference.group_id
    if not current or (leader != current and frequency[leader] >= frequency[current] + 2):
        preference.group_id = leader
        preference.hex = accessible_accent(groups[leader].hex)
    return preference
