import warnings
from io import BytesIO

import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError
from sklearn.cluster import KMeans
from sklearn.exceptions import ConvergenceWarning
from skimage.color import deltaE_ciede2000, lab2rgb, rgb2lab
from threadpoolctl import threadpool_limits

UPLOAD_LIMIT = 12 * 1024 * 1024
PHOTO_EDGE = 2000
FORMATS = {"JPEG", "PNG", "WEBP"}


def normalize_photo(data: bytes) -> Image.Image:
    if len(data) > UPLOAD_LIMIT:
        raise ValueError("Choose a photo under 12 MB.")
    try:
        with Image.open(BytesIO(data)) as source:
            if source.format not in FORMATS or getattr(source, "is_animated", False):
                raise ValueError("Choose a still JPEG, PNG or WebP photo.")
            if source.width * source.height > 32_000_000:
                raise ValueError("Choose a photo under 32 megapixels.")
            oriented = ImageOps.exif_transpose(source)
            oriented.thumbnail((PHOTO_EDGE, PHOTO_EDGE), Image.Resampling.LANCZOS)
            rgba = oriented.convert("RGBA")
            clean = Image.new("RGB", rgba.size, "white")
            clean.paste(rgba, mask=rgba.getchannel("A"))
            return clean
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise ValueError("This image could not be read. Choose a JPEG, PNG or WebP photo.") from error


def jpeg_bytes(photo: Image.Image) -> bytes:
    output = BytesIO()
    photo.save(output, "JPEG", quality=93, subsampling=0, optimize=True)
    return output.getvalue()


def rgb_hex(rgb):
    return "#" + "".join(f"{value:02X}" for value in np.rint(rgb * 255).astype(int))


def hex_lab(colors):
    rgb = [[int(color[index:index + 2], 16) / 255 for index in (1, 3, 5)] for color in colors]
    return rgb2lab(np.asarray(rgb, dtype=float))


def extract_palette(photo: Image.Image):
    width, height = photo.size
    scale = 150 / max(width, height)
    sample = photo.resize((max(1, round(width * scale)), max(1, round(height * scale))),
                          Image.Resampling.LANCZOS)
    pixels = rgb2lab(np.asarray(sample) / 255).reshape(-1, 3)
    model = KMeans(n_clusters=min(10, len(pixels)), random_state=42, n_init=10)
    # Avoid oversubscribing CPU threads for these small, potentially concurrent jobs.
    with warnings.catch_warnings(), threadpool_limits(limits=1, user_api="openmp"):
        warnings.simplefilter("ignore", ConvergenceWarning)
        labels = model.fit_predict(pixels)
    centers = model.cluster_centers_
    counts = np.bincount(labels, minlength=len(centers))
    scores = counts / len(pixels) * (1 + np.linalg.norm(centers[:, 1:], axis=1) / 15)
    selected = []
    for index in np.argsort(-scores, kind="stable"):
        if not counts[index]:
            continue
        if selected and np.min(deltaE_ciede2000(centers[selected], centers[index:index + 1])) < 9:
            continue
        selected.append(index)
        if len(selected) == 6:
            break

    # Assign omitted cluster areas to their nearest kept swatch.
    nearest = np.argmin(deltaE_ciede2000(centers[:, None, :], centers[None, selected, :]), axis=1)
    areas = np.bincount(nearest, weights=counts, minlength=len(selected)) / len(pixels)
    return [
        {"hex": rgb_hex(rgb), "share": float(share)}
        for rgb, share in zip(lab2rgb(centers[selected]), areas, strict=True)
    ]
