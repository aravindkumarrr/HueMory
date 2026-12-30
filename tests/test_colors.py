from io import BytesIO

from PIL import Image, ImageDraw
import pytest
from skimage.color import deltaE_ciede2000

from backend.colors import extract_palette, hex_lab, jpeg_bytes, normalize_photo


def test_fixed_seed_retains_saturated_accent_and_accounts_for_full_area():
    photo = Image.new("RGB", (150, 100), "#DADADA")
    ImageDraw.Draw(photo).rectangle((144, 0, 149, 99), fill="#E40D20")
    colors = extract_palette(photo)
    assert colors == extract_palette(photo)
    assert {swatch["hex"]: swatch["share"] for swatch in colors} == pytest.approx({
        "#DADADA": 0.96, "#E40D20": 0.04,
    })


def test_near_duplicate_area_is_combined():
    photo = Image.new("RGB", (150, 100), "#DADADA")
    ImageDraw.Draw(photo).rectangle((75, 0, 149, 99), fill="#D5D5D5")
    colors = extract_palette(photo)
    assert len(colors) == 1
    assert colors[0]["hex"] in {"#DADADA", "#D5D5D5"}
    assert colors[0]["share"] == 1.0


def test_chroma_ranking_and_six_color_limit():
    stripes = ["#DADADA", "#E70011", "#F97800", "#FFEB00", "#02A11C",
               "#00A7AC", "#0739E1", "#9204BB", "#EC4BA6", "#111111"]
    photo = Image.new("RGB", (150, 100))
    draw = ImageDraw.Draw(photo)
    for index, color in enumerate(stripes):
        draw.rectangle((index * 15, 0, index * 15 + 14, 99), fill=color)
    colors = extract_palette(photo)
    assert len(colors) == 6
    assert colors[0]["hex"] != "#DADADA"
    assert sum(color["share"] for color in colors) == pytest.approx(1.0)
    labs = hex_lab([color["hex"] for color in colors])
    for index in range(1, len(labs)):
        assert min(deltaE_ciede2000(labs[:index], labs[index:index + 1])) >= 9


def test_rotates_and_strips_location_and_other_exif():
    original = Image.new("RGB", (12, 6), "#556677")
    exif = Image.Exif()
    exif[274] = 6
    exif[315] = "Private"
    exif[34853] = {1: "N", 2: (1, 2, 3), 3: "E", 4: (4, 5, 6)}
    input_bytes = BytesIO()
    original.save(input_bytes, format="JPEG", exif=exif)
    with Image.open(BytesIO(jpeg_bytes(normalize_photo(input_bytes.getvalue())))) as clean:
        assert clean.size == (6, 12)
        assert not clean.getexif()


def test_rejects_unsupported_and_invalid_images():
    bmp = BytesIO()
    Image.new("RGB", (1, 1)).save(bmp, format="BMP")
    with pytest.raises(ValueError, match="still JPEG"):
        normalize_photo(bmp.getvalue())
    with pytest.raises(ValueError, match="could not be read"):
        normalize_photo(b"invalid image")
