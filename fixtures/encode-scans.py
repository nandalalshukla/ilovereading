"""Encode the clean OCR raster in the formats of real scanners. Node has no encoder for them."""

from gzip import decompress
from io import BytesIO
from pathlib import Path

from PIL import Image

# A4 at 600 dots per inch, the size that readers have to open.
LARGE = (4960, 7016)


def group4(image):
    """The bare CCITT Group 4 data of a picture, with black ink on white paper."""
    image = image.point(lambda value: 0 if value > 127 else 255, "1")
    output = BytesIO()
    image.save(output, "TIFF", compression="group4", tiffinfo={278: image.height})
    tags = Image.open(BytesIO(output.getvalue())).tag_v2
    (start,), (length,) = tags[273], tags[279]
    return output.getvalue()[start : start + length]


def main():
    here = Path(__file__).parent
    raster = decompress((here / "clean-print.pgm.gz").read_bytes())
    clean = Image.open(BytesIO(raster))
    output = here / "scans"
    output.mkdir(exist_ok=True)

    clean.save(output / "clean-print.jp2", "JPEG2000", irreversible=True, quality_mode="rates", quality_layers=[20])
    (output / "clean-print.g4").write_bytes(group4(clean))

    page = Image.new("L", LARGE, 255)
    page.paste(clean.resize((clean.width * 4, clean.height * 4), Image.Resampling.LANCZOS), (600, 800))
    (output / "clean-print-600dpi.g4").write_bytes(group4(page))


if __name__ == "__main__":
    main()
