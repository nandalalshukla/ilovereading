"""Writes the OCR quality corpus: five image-only PDFs, their ground truth, and a rotation check.

    python fixtures/ocr/generate.py [output directory]

The text below is original and authored first. Every page is rendered from it, so
ground-truth.json is exact rather than corrected OCR output. The font is Foxit Serif
from the pinned pdfjs-dist package (see its LICENSE_FOXIT). Needs Pillow only.
"""

import json
import math
import random
import sys
import zlib
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
FONT = ROOT / "apps/web/node_modules/pdfjs-dist/standard_fonts/FoxitSerif.pfb"
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent
MASTER_DPI = 300

BOOK_TITLE = "The Harbour Ledger"
BOOK = [
    "Every evening at six, Marta Quill unlocked the harbour office and lit the lamp above "
    "the ledger. The book was older than the pier. Its first page recorded a cargo of "
    "wool, eleven barrels of salt, and a goat that had refused to leave the ship. Nobody "
    "had ever crossed the goat out.",
    "“You could start a new one,” said her brother, shaking rain from his coat. “There are "
    "machines for this now.”",
    "“There were machines for it in 1962,” Marta replied. “They rusted. The ledger did "
    "not.” She turned to a clean line and wrote the date, the wind, and the height of the "
    "tide: 4.7 metres, rising. Outside, the ferry sounded its horn twice, which meant fog "
    "beyond the breakwater.",
    "They waited together without speaking. Water ticked in the gutter. A gull walked "
    "along the sill, looked in at them with one yellow eye, and moved on as if the room "
    "had disappointed it. When the ferry finally slid out of the grey, its deck lights "
    "were blurred to small gold coins, and only three passengers stood at the rail.",
    "Marta counted them down the gangway. An old man carried a birdcage with no bird. A "
    "girl held a letter against her chest. The third passenger, tall and quite dry "
    "despite the weather, walked straight to the office window, tapped the glass, and "
    "pointed at the ledger.",
    "“Page one,” the stranger said. “I have come about the goat.”",
]
BOOK_FOLIO = "17"

COLUMNS_TITLE = "Measuring Quiet Streets"
COLUMNS = [
    [
        "Residents often describe a street as quiet, yet few can say what the word "
        "means. We placed small microphones on forty lamp posts and recorded sound "
        "levels for six weeks. The devices stored one number per second and never kept "
        "speech, so no conversation could be recovered later.",
        "The median level at night was 38 decibels. During the morning rush it reached "
        "61 decibels, with short peaks near schools. Streets lined with mature trees "
        "were not quieter on average, although people who lived there rated them so.",
        "This gap between measurement and opinion was the most useful result. Listeners "
        "seem to judge a place by its loudest event rather than by its usual state. One "
        "delivery van at dawn outweighs an hour of calm.",
    ],
    [
        "We tested the idea with a simple survey. Each household received two short "
        "recordings of equal average level. The first was steady traffic. The second "
        "was near silence broken by a single horn. Seven in ten people called the "
        "second recording noisier.",
        "Planners may therefore gain more from removing rare, sharp sounds than from "
        "lowering the background. Rubber bin lids, later delivery hours and smoother "
        "drain covers cost little. A new road surface costs a great deal and changes "
        "the average by only two or three decibels.",
        "Our sample was small and came from one town, so the numbers should be treated "
        "with care. The recordings, the survey form and the full method are available "
        "to anyone who wishes to repeat the work elsewhere.",
    ],
]


def wrap(paragraph, font, width, indent):
    lines, current = [], []
    for word in paragraph.split():
        limit = width - (indent if not lines else 0)
        if current and font.getlength(" ".join([*current, word])) > limit:
            lines.append(current)
            current = []
        current.append(word)
    return [*lines, current]


def draw_paragraphs(draw, paragraphs, size, leading, left, top, width):
    """Justified text with a first-line indent. All measures are in points."""
    scale = MASTER_DPI / 72
    font = ImageFont.truetype(str(FONT), round(size * scale))
    indent = size * 1.4 * scale
    y = top * scale
    for paragraph in paragraphs:
        lines = wrap(paragraph, font, width * scale, indent)
        for number, words in enumerate(lines):
            x = left * scale + (indent if number == 0 else 0)
            available = width * scale - (indent if number == 0 else 0)
            gap = font.getlength(" ")
            if number < len(lines) - 1 and len(words) > 1:
                gap = (available - sum(map(font.getlength, words))) / (len(words) - 1)
            for word in words:
                draw.text((round(x), round(y)), word, font=font, fill=0, anchor="ls")
                x += font.getlength(word) + gap
            y += leading * scale


def new_page(width, height):
    scale = MASTER_DPI / 72
    page = Image.new("L", (round(width * scale), round(height * scale)), 255)
    return page, ImageDraw.Draw(page)


def draw_centered(draw, text, size, x, y):
    scale = MASTER_DPI / 72
    font = ImageFont.truetype(str(FONT), round(size * scale))
    draw.text((x * scale, y * scale), text, font=font, fill=0, anchor="ms")


def book_page():
    page, draw = new_page(396, 612)
    draw_centered(draw, BOOK_TITLE, 17, 198, 78)
    draw_paragraphs(draw, BOOK, 11, 15, 54, 116, 288)
    draw_centered(draw, BOOK_FOLIO, 10, 198, 580)
    return page


def column_page():
    page, draw = new_page(612, 792)
    draw_centered(draw, COLUMNS_TITLE, 20, 306, 84)
    draw_paragraphs(draw, COLUMNS[0], 10, 13, 60, 130, 234)
    draw_paragraphs(draw, COLUMNS[1], 10, 13, 318, 130, 234)
    return page


def resample(page, dpi):
    factor = dpi / MASTER_DPI
    size = (round(page.width * factor), round(page.height * factor))
    return page.resize(size, Image.Resampling.LANCZOS)


def fade(page):
    """Grey ink on uneven paper, soft focus, sensor noise and dust. Seeded."""
    rng = random.Random(20261224)
    page = page.filter(ImageFilter.GaussianBlur(0.7))
    width, height = page.size
    source = page.tobytes()
    faded = bytearray(len(source))
    for y in range(height):
        paper = 205 + 30 * math.sin(math.pi * y / height)
        for x in range(width):
            ink = 1 - source[y * width + x] / 255
            value = paper - 18 * x / width - 95 * ink + rng.gauss(0, 20)
            if rng.random() < 0.0015:
                value -= 90
            faded[y * width + x] = max(0, min(255, round(value)))
    return Image.frombytes("L", page.size, bytes(faded))


def image_object(image, jpeg_quality=None):
    if jpeg_quality is None:
        bilevel = image.point(lambda value: 255 if value > 140 else 0).convert("1", dither=Image.Dither.NONE)
        data, encoding, depth = zlib.compress(bilevel.tobytes(), 9), "FlateDecode", 1
    else:
        buffer = BytesIO()
        image.save(buffer, "JPEG", quality=jpeg_quality, optimize=True)
        data, encoding, depth = buffer.getvalue(), "DCTDecode", 8
    return (f"<< /Type /XObject /Subtype /Image /Width {image.width} /Height {image.height} "
            f"/ColorSpace /DeviceGray /BitsPerComponent {depth} /Filter /{encoding} "
            f"/Length {len(data)} >>\nstream\n").encode() + data + b"\nendstream"


def write_pdf(path, image, pages):
    """Each page is (page dictionary entries, image matrix). All pages draw the same image."""
    kids = " ".join(f"{4 + 2 * index} 0 R" for index in range(len(pages)))
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        f"<< /Type /Pages /Kids [{kids}] /Count {len(pages)} >>".encode(),
        image,
    ]
    for entries, matrix in pages:
        content = f"q {' '.join(map(str, matrix))} cm /Scan Do Q".encode()
        objects.append(f"<< /Type /Page /Parent 2 0 R {entries} /Resources << /XObject << /Scan 3 0 R >> >> "
                       f"/Contents {len(objects) + 2} 0 R >>".encode())
        objects.append(f"<< /Length {len(content)} >>\nstream\n".encode() + content + b"\nendstream")
    out = bytearray(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for number, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{offset:010} 00000 n \n".encode() for offset in offsets)
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    path.write_bytes(out)


def rotated_pages(width, height):
    """The same upright-looking page stored with /Rotate 0, 90, 180 and 270 in an offset crop box."""
    left, bottom = 60, 40
    turned = {
        0: (width, height, (width, 0, 0, height, left, bottom)),
        90: (height, width, (0, width, -height, 0, left + height, bottom)),
        180: (width, height, (-width, 0, 0, -height, left + width, bottom + height)),
        270: (height, width, (0, -width, height, 0, left, bottom + width)),
    }
    return [
        (f"/MediaBox [0 0 {w + 100} {h + 100}] /CropBox [{left} {bottom} {left + w} {bottom + h}] /Rotate {angle}", matrix)
        for angle, (w, h, matrix) in turned.items()
    ]


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    book_text = "\n".join([BOOK_TITLE, *BOOK, BOOK_FOLIO])
    columns_text = "\n".join([COLUMNS_TITLE, *COLUMNS[0], *COLUMNS[1]])
    book, columns = book_page(), column_page()
    at_200 = resample(book, 200)
    skewed = at_200.rotate(-1.5, Image.Resampling.BICUBIC, fillcolor=255)
    cases = [
        ("clean-book", "300 dpi, black and white", book_text, book, (396, 612), None),
        ("low-resolution", "100 dpi grey JPEG", book_text, resample(book, 100), (396, 612), 70),
        ("noisy-faded", "200 dpi grey JPEG, faded ink, noise and dust", book_text, fade(at_200), (396, 612), 45),
        ("skewed", "200 dpi, black and white, turned 1.5 degrees clockwise", book_text, skewed, (396, 612), None),
        ("two-column", "300 dpi, black and white, 10 pt text", columns_text, columns, (612, 792), None),
    ]
    truth = []
    for name, description, text, image, (width, height), quality in cases:
        page = (f"/MediaBox [0 0 {width} {height}]", (width, 0, 0, height, 0, 0))
        write_pdf(OUT / f"{name}.pdf", image_object(image, quality), [page])
        truth.append({"name": name, "file": f"{name}.pdf", "description": description, "text": text})
        print(f"{name}: {len(text.split())} words, {(OUT / f'{name}.pdf').stat().st_size:,} bytes")
    write_pdf(OUT / "rotated-pages.pdf", image_object(at_200), rotated_pages(396, 612))
    (OUT / "ground-truth.json").write_text(
        json.dumps(truth, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")


main()
