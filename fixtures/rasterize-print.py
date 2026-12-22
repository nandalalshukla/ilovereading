"""Regenerate the grayscale input for the clean OCR fixtures."""

from gzip import compress
from pathlib import Path
import argparse

from PIL import Image, ImageDraw, ImageFont


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("font", type=Path, help="Path to DejaVuSans.ttf, version 2.37")
    args = parser.parse_args()

    font = ImageFont.truetype(str(args.font), 64, layout_engine=ImageFont.Layout.BASIC)
    image = Image.new("L", (912, 232), 255)
    draw = ImageDraw.Draw(image)
    draw.text((28, 81), "THE RIVER IS CALM", font=font, fill=0, anchor="ls")
    draw.text((28, 173), "THE BRIDGE IS CLEAR", font=font, fill=0, anchor="ls")

    output = Path(__file__).with_name("clean-print.pgm.gz")
    header = f"P5\n{image.width} {image.height}\n255\n".encode("ascii")
    output.write_bytes(compress(header + image.tobytes(), mtime=0))


if __name__ == "__main__":
    main()
