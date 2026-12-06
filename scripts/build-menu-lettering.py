"""Rebuild the outlined menu artwork with fonttools and a copy of Yuji Boku.

Usage: python scripts/build-menu-lettering.py path/to/YujiBoku-Regular.ttf
Source: https://github.com/google/fonts/tree/807bf6c8eb6a18198f7944895bb8ec114ba5f381/ofl/yujiboku
Copyright 2021 The Yuji Project Authors. See assets/fonts/Yuji-OFL.txt.
"""

import argparse
import hashlib
import json
from pathlib import Path
from xml.sax.saxutils import escape

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.ttLib import TTFont


ROOT = Path(__file__).resolve().parents[1]
DESTINATION = ROOT / "assets/lettering"
FONT_HASH = "94fda16384f3bdac24376a000c57e99abfa314961bd89ef27badfb7410322003"
INK, GOLD, PAPER = "#692d24", "#f3d699", "#fff3d8"


def write_label(font, name, title, runs, height):
    """Lay out each run in thousandths of an em, then outline its brushed strokes."""
    glyphs = font.getGlyphSet()
    cmap = font.getBestCmap()
    shapes = []
    x = 12
    for text, color, width_scale, size, spread in runs:
        outlines = []
        for char in text:
            glyph_name = cmap[ord(char)]
            contour = SVGPathPen(glyphs)
            glyphs[glyph_name].draw(contour)
            # The katakana long sound mark and the centered dot occupy less
            # space optically. Center each mark in its own narrower advance.
            tracking = {"・": 0.42, "ー": 0.83}.get(char, 1.0)
            horizontal = width_scale * size
            shift = (1 - tracking) * 500 * horizontal
            position = x - shift
            baseline = 848 - (1 - size) * 370
            outlines.append(
                f'<path transform="translate({position:.1f} {baseline:.1f}) '
                f'scale({horizontal:.3f} {-size:.3f})" d="{contour.getCommands()}"/>'
            )
            x += 1000 * horizontal * tracking
        shapes.append(
            f'<g fill="{color}" stroke="{color}" stroke-width="{spread}" '
            f'stroke-linejoin="round">\n' + "\n".join(outlines) + "\n</g>"
        )
        x += 192
    # Allow the final brush flick to extend beyond its normal glyph advance.
    width = round(x - 192 + 60)
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width * height / 1000:.2f}" '
        f'height="{height}" viewBox="0 0 {width} 1000">\n'
        f'<title>{escape(title)}</title>\n' + "\n".join(shapes) + "\n</svg>\n"
    )
    (DESTINATION / (name + ".svg")).write_bytes(svg.encode("utf-8"))


def main():
    parser = argparse.ArgumentParser(description="Generate the Senki chapter-menu lettering")
    parser.add_argument("font", type=Path)
    filename = parser.parse_args().font
    if hashlib.sha256(filename.read_bytes()).hexdigest() != FONT_HASH:
        parser.error("Supply the pinned YujiBoku-Regular.ttf from the source linked above.")
    DESTINATION.mkdir(parents=True, exist_ok=True)
    source = (ROOT / "src/definitions/v9-opening-stage-source.js").read_text("utf-8")
    stages, _ = json.JSONDecoder().raw_decode(source.split("V9_OPENING_STAGE_SOURCE = freeze(", 1)[1])
    with TTFont(filename) as font:
        for name, label, color, height in [
            ("stage-select", "ステージ選択", INK, 30),
            ("load-select", "ロード選択", INK, 30),
            ("load-button", "ロード選択", PAPER, 21),
        ]:
            write_label(font, name, label, [(label, color, 0.97, 1, 35)], height)
        for stage in stages:
            number, title = stage["title"].split("　", 1)
            write_label(font, f'chapter-{stage["chapterNumber"]}', stage["title"], [
                (number, GOLD, 0.84, 0.89, 27),
                (title, PAPER, 0.85, 1.0, 23),
            ], 22)


if __name__ == "__main__":
    main()
