"""Draws the extension icon (a five-coloured star) and writes icon-source.png and icons/icon*.png.

    python extensions/imdb/make-icons.py            # overwrite the files in this folder
    python extensions/imdb/make-icons.py --out DIR  # write DIR/icon-source.png and DIR/icons/ instead

Needs Python 3 and Pillow (pip install pillow). The icon is drawn mathematically, so the sizes
are sharp at every resolution. How the star is constructed (see "Icon" in README.md):

  * The five long lines of a pentagram (tip -> tip two further on) are each drawn as ONE arc,
    bent away from the centre. The star's flank, the white centre's edge and the flank of the
    next tip are three parts of the same arc, so the edge flows from tip to tip.
  * The armpits (inner corners) are where two arcs cross; they stay sharp.
  * Only the five tips are rounded (see the opening step below).
  * Each tip is coloured by a wedge from the centre; the white centre is the area enclosed by
    the arcs between the armpits.

Tune the look with the constants below.
"""
import argparse
import math
import os

from PIL import Image, ImageChops, ImageDraw, ImageFilter

# --- Design parameters -----------------------------------------------------------------------
BEND = 0.05  # bend of each long line, as a fraction of its length (0 = straight pentagram).
#              Higher values bend more and also make the star fatter (armpits move outwards).
TIP_RADIUS = 0.50  # distance from the icon centre to a tip, as a fraction of the icon size
TIP_ROUNDING = 0.010  # blur sigma of the tip rounding (fraction of the size); 0.010 = soft tips
CENTRE_SHIFT = 0.035  # the star sits slightly lower than the middle (optical centre), fraction
BACKGROUND = (28, 30, 36, 255)  # dark anthracite squircle
SQUIRCLE_EXPONENT = 3.8  # |x|^n + |y|^n = 1: 2 would be a circle, large values a square
WHITE = (255, 255, 255, 255)
# One colour per tip, clockwise from the top: orchid purple, yellow, red, blue, green
TIP_COLOURS = [(202, 97, 255, 255), (255, 204, 51, 255), (250, 50, 10, 255), (46, 130, 255, 255), (60, 200, 90, 255)]

SIZES = (16, 32, 48, 128, 512)  # icons/icon<size>.png (manifest uses 16, 32, 48, 128)
SOURCE_SIZE = 512  # icon-source.png
CANVAS = 4096  # everything is drawn at this fixed size and scaled down: this is the antialiasing
#               (PIL draws hard-edged shapes; the many sub-pixels per target pixel give the soft edge)
SAMPLES = 400  # points per arc


def _blur_threshold(mask, sigma, level):
    return mask.filter(ImageFilter.GaussianBlur(sigma)).point(lambda v: 255 if v > level else 0)


def _segment_intersection(p1, p2, p3, p4):
    """(t, u) if segment p1-p2 crosses p3-p4 (t = position along the first), else None."""
    d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0])
    if abs(d) < 1e-12:
        return None
    t = ((p3[0] - p1[0]) * (p4[1] - p3[1]) - (p3[1] - p1[1]) * (p4[0] - p3[0])) / d
    u = ((p3[0] - p1[0]) * (p2[1] - p1[1]) - (p3[1] - p1[1]) * (p2[0] - p1[0])) / d
    return (t, u) if 0 <= t <= 1 and 0 <= u <= 1 else None


def _squircle(w):
    """Polygon of the background shape (superellipse filling the canvas)."""
    half = w / 2
    pts = []
    for i in range(720):
        a = 2 * math.pi * i / 720
        c, s = math.cos(a), math.sin(a)
        pts.append((half + half * math.copysign(abs(c) ** (2 / SQUIRCLE_EXPONENT), c),
                    half + half * math.copysign(abs(s) ** (2 / SQUIRCLE_EXPONENT), s)))
    return pts


def render(size, bend=BEND):
    w = CANVAS
    cx, cy = w / 2, w / 2 + w * CENTRE_SHIFT

    def polar(angle_deg, radius):  # 0 deg = up, clockwise
        a = math.radians(angle_deg)
        return (cx + radius * math.sin(a), cy - radius * math.cos(a))

    # 1. Five tips, every 72 degrees, and the five long lines tip i -> tip i+2 as bent arcs
    tips = [polar(72 * k, w * TIP_RADIUS) for k in range(5)]
    lines = []
    for i in range(5):
        p, q = tips[i], tips[(i + 2) % 5]
        mx, my = (p[0] + q[0]) / 2, (p[1] + q[1]) / 2
        dx, dy = q[0] - p[0], q[1] - p[1]
        length = math.hypot(dx, dy)
        nx, ny = -dy / length, dx / length  # normal of the chord, pointing away from the centre
        if nx * (mx - cx) + ny * (my - cy) < 0:
            nx, ny = -nx, -ny
        ctrl = (mx + nx * 2 * bend * length, my + ny * 2 * bend * length)  # quadratic Bezier
        lines.append([((1 - u) ** 2 * p[0] + 2 * (1 - u) * u * ctrl[0] + u * u * q[0],
                       (1 - u) ** 2 * p[1] + 2 * (1 - u) * u * ctrl[1] + u * u * q[1])
                      for u in (j / SAMPLES for j in range(SAMPLES + 1))])

    # 2. Armpit between tip t and t+1 = crossing of line t and line t-1.
    #    On line t the order is: tip t, armpit(t,t+1), armpit(t+1,t+2), tip t+2.
    def crossing(i, j):
        for a in range(SAMPLES):
            for b in range(SAMPLES):
                hit = _segment_intersection(lines[i][a], lines[i][a + 1], lines[j][b], lines[j][b + 1])
                if hit:
                    return a + hit[0]
        raise RuntimeError("the lines do not cross")

    pos = {}  # (line, armpit t) -> sample position of that armpit along the line
    for t in range(5):
        pos[(t, t)] = crossing(t, (t - 1) % 5)
        pos[((t - 1) % 5, t)] = crossing((t - 1) % 5, t)

    def part(i, k0, k1):  # points of line i between two sample positions (either order)
        reverse = k0 > k1
        lo, hi = (k1, k0) if reverse else (k0, k1)
        pts = [lines[i][j] for j in range(math.ceil(lo), math.floor(hi) + 1)]
        return pts[::-1] if reverse else pts

    # 3. Outline: for each tip, the flank into it and the flank out of it. White centre: the
    #    arc pieces between neighbouring armpits.
    outline, centre = [], []
    for t in range(5):
        i = (t - 2) % 5
        outline += part(i, pos[(i, (t - 1) % 5)], SAMPLES)  # armpit(t-1,t) -> tip t
        outline += part(t, 0, pos[(t, t)])  # tip t -> armpit(t,t+1)
        centre += part(t, pos[(t, t)], pos[(t, (t + 1) % 5)])  # armpit(t,t+1) -> armpit(t+1,t+2)

    # 4. Mask: round only the tips (opening = erode, then dilate), then clip with the exact
    #    outline so the armpits stay sharp and exactly where the arcs cross.
    mask = Image.new("L", (w, w), 0)
    ImageDraw.Draw(mask).polygon(outline, fill=255)
    sharp = mask.copy()
    mask = _blur_threshold(mask, TIP_ROUNDING * w, 215)
    mask = _blur_threshold(mask, TIP_ROUNDING * w, 40)
    mask = ImageChops.darker(mask, sharp)

    # 5. Colours: one wedge per tip (the wedge borders run through the armpits), white centre
    #    on top, everything cut out by the mask.
    layer = Image.new("RGBA", (w, w), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    for k in range(5):
        middle = -90 + 72 * k  # PIL angles: 0 = 3 o'clock, clockwise
        draw.pieslice((cx - w, cy - w, cx + w, cy + w), middle - 36, middle + 36, fill=TIP_COLOURS[k])
    draw.polygon(centre, fill=WHITE)
    layer.putalpha(ImageChops.multiply(layer.getchannel("A"), mask))

    # 6. Squircle background, star on top, then scale down (BOX = exact average of the
    #    sub-pixels = clean antialiasing; premultiplied so the transparent corners stay clean)
    img = Image.new("RGBA", (w, w), (0, 0, 0, 0))
    ImageDraw.Draw(img).polygon(_squircle(w), fill=BACKGROUND)
    img.alpha_composite(layer)
    return img.convert("RGBa").resize((size, size), Image.BOX).convert("RGBA")


if __name__ == "__main__":
    here = os.path.dirname(os.path.abspath(__file__))
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", default=here, help="output folder (default: this folder)")
    args = parser.parse_args()

    os.makedirs(os.path.join(args.out, "icons"), exist_ok=True)
    render(SOURCE_SIZE).save(os.path.join(args.out, "icon-source.png"))
    for s in SIZES:
        render(s).save(os.path.join(args.out, "icons", f"icon{s}.png"))
    print(f"Wrote icon-source.png and icons/ ({', '.join(map(str, SIZES))} px) to {args.out}")
