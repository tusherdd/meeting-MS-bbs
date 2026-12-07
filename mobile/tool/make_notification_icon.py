"""v1.26: white status-bar icon (ic_stat_bbs) from the BBS logo's central pie chart.

Android draws small notification icons from the ALPHA channel only (white on transparent), so the
full logo (text, wreath) would be a blur at 24 dp. This keeps the four pie segments with their gaps.
Run from mobile/ after changing the logo:  python3 tool/make_notification_icon.py  (needs Pillow).
"""
from pathlib import Path

from PIL import Image

LOGO = Path("tool/brand/bbs-logo.png")
RES = Path("android/app/src/main/res")
# The pie in the 480 x 480 logo: centre and a radius that excludes the wreath and the red ring.
CX, CY, R = 245, 237, 100
SIZES = {"mdpi": 24, "hdpi": 36, "xhdpi": 48, "xxhdpi": 72, "xxxhdpi": 96}


def is_ink(px):
    r, g, b, a = px
    return a > 128 and min(r, g, b) < 200  # green or red, not white / transparent


def main():
    logo = Image.open(LOGO).convert("RGBA")
    side = 2 * R
    mask = Image.new("L", (side, side), 0)
    for y in range(side):
        for x in range(side):
            lx, ly = CX - R + x, CY - R + y
            if (lx - CX) ** 2 + (ly - CY) ** 2 <= R * R and is_ink(logo.getpixel((lx, ly))):
                mask.putpixel((x, y), 255)
    # 2 dp padding on every side (Android's guideline: 20 dp artwork in a 24 dp icon).
    canvas = Image.new("L", (int(side * 24 / 20),) * 2, 0)
    off = (canvas.width - side) // 2
    canvas.paste(mask, (off, off))
    for density, px in SIZES.items():
        alpha = canvas.resize((px, px), Image.LANCZOS)
        icon = Image.new("RGBA", (px, px), (255, 255, 255, 0))
        icon.putalpha(alpha)
        out = RES / f"drawable-{density}" / "ic_stat_bbs.png"
        icon.save(out, optimize=True)
        print(out)


if __name__ == "__main__":
    main()
