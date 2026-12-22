"""Rebuilds the two card fonts and coverage.txt. Issue #118.

Not run by the build: the subsets are committed, so the image never downloads a font.
This file is how they were made, so they can be made again and checked with cmp.

    python3 -m venv /tmp/ft && /tmp/ft/bin/pip install fonttools==4.55.3
    curl -sSLo NotoSansSC-Bold.otf \
      https://github.com/notofonts/noto-cjk/raw/Sans2.004/Sans/SubsetOTF/SC/NotoSansSC-Bold.otf
    # sha256 c6cb5a93abaa9edc8ee7463b7ebb7f42d618d40e6ed2f7a5371c97b0b64767c0
    curl -sSLO https://github.com/notofonts/latin-greek-cyrillic/releases/download/NotoSans-v2.015/NotoSans-v2.015.zip
    unzip NotoSans-v2.015.zip NotoSans/unhinted/otf/NotoSans-Bold.otf
    # sha256 ad862ec2c77ce672bd9013dc756d058e77b8b49f0a70f6c3be5148017c99c5ed
    /tmp/ft/bin/python -I assets/og/subset.py NotoSans/unhinted/otf/NotoSans-Bold.otf \
      NotoSansSC-Bold.otf assets/og
    # output sha256
    #   NotoSans-Bold-subset.otf    8cb78ff43cc59b98b242c87cfc5470fe8736c5aebfbda43bf4c2fcef31e4405d
    #   NotoSansSC-Bold-subset.otf  cdb7d57703c051050c04f289c665960278f39dc4e2303d4ebec5d1f3189b613c

WHY TWO FONTS. A CJK font draws Latin punctuation at CJK widths: with Noto Sans SC
alone, "Your Name's Blog" (with a curly apostrophe) rendered as "Yu' s", a full-width
gap after the apostrophe.

⛔ THE RANGES BELOW ARE WHAT FIXES THAT, not the order fonts are listed in. Latin and
general punctuation go ONLY into the Noto Sans subset, so the CJK subset has no ' to
offer. Measured: swapping the font order in src/og/card.tsx, either way, changed
nothing. With Latin put back into the CJK subset, the order in the card's style then
decides instead (card.tsx says what was measured); the card test measures the result.

WHY A SUBSET. The full CJK font is 8.5 MB and 31,036 glyphs, read into memory on every
publish inside a 384 MB container (Part 10). This keeps GB2312's 6,763 hanzi, the
characters of everyday Simplified Chinese, plus CJK punctuation and fullwidth forms.

WHY coverage.txt. Tofu is not an error: a character no font holds renders as nothing,
the PNG is valid, and the card is unreadable. coverage.txt is read back from the
SUBSETS' own cmaps, not from the lists asked for, so it says what the fonts actually
hold, and a title with a character outside it gets no card (src/og/card.tsx).
"""

import sys
from os.path import join

from fontTools import subset
from fontTools.ttLib import TTFont

latin_source, cjk_source, out_dir = sys.argv[1:4]


def chars(ranges):
    return {chr(c) for lo, hi in ranges for c in range(lo, hi + 1)}


LATIN = chars([
    (0x20, 0x7E),  # ASCII
    (0xA0, 0x17F),  # Latin-1 and Latin Extended-A: é, ü, ł, ·
    (0x2010, 0x2027),  # dashes, curly quotes, ellipsis
    (0x2030, 0x205E),
    (0x20AC, 0x20AC),  # €
])

CJK = chars([
    (0x3000, 0x303F),  # CJK punctuation: 。、「」
    (0xFF01, 0xFF5E),  # fullwidth forms: ，！？
])
for lead in range(0xB0, 0xF8):  # GB2312 levels 1 and 2: the hanzi rows
    for trail in range(0xA1, 0xFF):
        try:
            CJK.add(bytes([lead, trail]).decode("gb2312"))
        except UnicodeDecodeError:
            pass


def make(source, wanted, out):
    options = subset.Options()
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    options.notdef_outline = True
    options.hinting = False
    # ⚠️ recalcTimestamp off, so the same input gives the same bytes and a rebuild
    # can be checked with cmp rather than trusted.
    font = TTFont(source, recalcTimestamp=False)
    subsetter = subset.Subsetter(options)
    subsetter.populate(text="".join(sorted(wanted)))
    subsetter.subset(font)
    font.save(out)
    return set(TTFont(out).getBestCmap())


latin = make(latin_source, LATIN, join(out_dir, "NotoSans-Bold-subset.otf"))
cjk = make(cjk_source, CJK, join(out_dir, "NotoSansSC-Bold-subset.otf"))

with open(join(out_dir, "coverage.txt"), "w", encoding="utf-8") as f:
    f.write("".join(chr(c) for c in sorted(latin | cjk)))

print(f"latin {len(latin)} · cjk {len(cjk)} · hanzi {sum(0x4E00 <= c <= 0x9FFF for c in cjk)} · together {len(latin | cjk)}")
