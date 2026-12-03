"""Build the contest photograph from the team's saved tree and bundled artwork."""

from collections import Counter
from functools import lru_cache
from io import BytesIO
from math import hypot
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageOps

from .draw import DRAW_ITEMS


ASSETS = Path(__file__).resolve().with_name("assets")
WIDTH, HEIGHT = 1000, 600  # Matches the editor's normalized light-cord viewBox.
ORNAMENT_ASSETS = {item["ornamentId"]: item["asset"] for item in DRAW_ITEMS if "ornamentId" in item}
PRESENTS = (
    "images/season-present.png", "images/parcel-green.png", "images/parcel-blue.png",
    "images/parcel-burgundy.png", "images/parcel-gold.png",
)
TREE_RISE = (33, 49, 63, 73, 81)
# Desktop sprite sizes from demo.css at the canonical gallery scale.
SPRITE_SIZES = {
    "1": (60, 60), "2": (43, 43), "4": (43, 43), "6": (135, 68),
    "7": (136, 85), "10": (73, 68), "11": (81, 106), "13": (60, 60),
    "14": (36, 36), "16": (36, 36), "17": (36, 36),
}
STAR_POINTS = (
    (.09, .17), (.15, .47), (.22, .31), (.26, .68), (.33, .17), (.39, .37),
    (.48, .08), (.62, .23), (.73, .15), (.76, .58), (.86, .38), (.92, .12), (.94, .63),
)


@lru_cache(maxsize=72)
def _sprite(asset, width, height):
    with Image.open(ASSETS / asset) as source:
        return ImageOps.contain(source.convert("RGBA"), (width, height), Image.Resampling.LANCZOS)


def _landscape(asset, centering):
    with Image.open(ASSETS / asset) as source:
        return ImageOps.fit(source.convert("RGBA"), (WIDTH, HEIGHT), Image.Resampling.LANCZOS, centering=centering)


def _haze(image, box, color, blur):
    # Draw only the small affected area (moonlight and diffuse patches of snow).
    x, y, right, bottom = map(round, box)
    margin = blur * 2
    layer = Image.new("RGBA", (right - x + 2 * margin + 1, bottom - y + 2 * margin + 1))
    ImageDraw.Draw(layer).ellipse((margin, margin, margin + right - x, margin + bottom - y), fill=color)
    image.alpha_composite(layer.filter(ImageFilter.GaussianBlur(blur)), (x - margin, y - margin))


@lru_cache(maxsize=1)
def _moon():
    # The editor lights the disc from its upper-left quadrant.
    gradient = Image.radial_gradient("L").crop((69, 72, 229, 232))
    disc = ImageOps.colorize(gradient, "#fffce8", "#a4b8e5", mid="#dde4ff", midpoint=110).convert("RGBA")
    mask = Image.new("L", disc.size)
    ImageDraw.Draw(mask).ellipse((0, 0, 159, 159), fill=255)
    disc.putalpha(mask)
    return disc.resize((80, 80), Image.Resampling.LANCZOS)


def _background(effects):
    indoor = "indoor" in effects
    if indoor:
        canvas = _landscape("images/winter-cottage.jpg", (.5, .72))
        for effect in ("window", "fireplace"):
            if effect in effects:
                canvas.alpha_composite(_landscape(f"images/cottage-{effect}.png", (.5, .72)))
    elif "santa-miku" in effects:
        canvas = _landscape("images/draw/santa-miku.webp", (.7, .5))
    else:
        canvas = _landscape("images/winter-glade.jpg", (.5, .72))

    if "night" in effects:
        canvas = ImageEnhance.Color(canvas).enhance(.9 if indoor else .74)
        canvas = ImageEnhance.Brightness(canvas).enhance(.68 if indoor else .57)
    if "moon" in effects and not indoor:
        _haze(canvas, (758, 88, 841, 171), (181, 204, 255, 150), 19)
        canvas.alpha_composite(_moon(), (761, 90))
    draw = ImageDraw.Draw(canvas)
    if not indoor:
        for x, y, radius in ((215, 185, 8), (826, 327, 5)):
            draw.polygon([(x, y-radius), (x+2, y-2), (x+radius, y), (x+2, y+2),
                          (x, y+radius), (x-2, y+2), (x-radius, y), (x-2, y-2)], fill="#f0e3b6")
    if "stars" in effects:
        for x, y in STAR_POINTS:
            cx, cy = round(x * WIDTH), round(y * HEIGHT * .82)
            draw.ellipse((cx - 2, cy - 2, cx + 2, cy + 2), fill="#ffebc1")
    if "snowcover" in effects:
        _haze(canvas, (155, 520, 795, 605), (218, 235, 239, 205), 21)
        _haze(canvas, (390, 525, 850, 570), (243, 253, 237, 160), 17)
    elif not indoor:
        _haze(canvas, (245, 528, 775, 560), (176, 200, 209, 74), 13)
    return canvas


def _paint_tree(canvas, growth, effects):
    tree_height = HEIGHT * TREE_RISE[growth - 1] // 100
    tree = _sprite(f"images/tree-growth-{growth}.png", WIDTH, tree_height)
    x, y = (WIDTH - tree.width) // 2, round(HEIGHT * .91) - tree.height
    canvas.alpha_composite(tree, (x, y))
    if "snowcover" in effects:
        patches = ((.48, .63, .18, .04),) if growth == 1 else (
            (.48, .33, .1, .02), (.52, .48, .13, .018), (.35, .61, .13, .018),
            (.62, .67, .12, .02), (.39, .75, .16, .02), (.68, .82, .17, .02),
        )
        for cx, cy, rx, ry in patches:
            _haze(canvas, (x+(cx-rx)*tree.width, y+(cy-ry)*tree.height,
                           x+(cx+rx)*tree.width, y+(cy+ry)*tree.height), (239, 252, 246, 105), 5)
    if "snowfall" in effects:
        draw = ImageDraw.Draw(canvas)
        for tile, shift in ((228, 0), (262, 79)):
            for tx in range(-tile, WIDTH, tile):
                for ty in range(-179, HEIGHT, 179):
                    for fx, fy in ((.07, .27), (.37, .59), (.63, .87), (.82, .09)):
                        cx, cy = round(tx + fx * tile + shift), round(ty + fy * 179)
                        draw.ellipse((cx-1, cy-1, cx+1, cy+1), fill="#f2f6fa")


def _cord(canvas, placement):
    x1, y1 = placement["startX"] * WIDTH, placement["startY"] * HEIGHT
    x2, y2 = placement["x"] * WIDTH, placement["y"] * HEIGHT
    span = hypot(x2 - x1, y2 - y1)
    mid_y = min(HEIGHT, (y1 + y2) / 2 + min(85, span * .2))

    def point(t):
        return (round(x1 + (x2 - x1) * t), round((1-t)**2 * y1 + 2*(1-t)*t * mid_y + t**2 * y2))

    draw = ImageDraw.Draw(canvas)
    draw.line([point(i / 40) for i in range(41)], fill="#292537", width=2)
    led = placement["ornamentId"] == "9"
    count = min(24, max(2, round(span / 29))) if led else min(16, max(1, round(span / 48)))
    colors = ("#b8ebff", "#c9ffd6", "#fff1ab", "#ffb9ba") if led else ("#fff2b7", "#fff2b7", "#ffe2a1")
    r = 5 if led else 4
    for i in range(count):
        x, y = point((i + 1) / (count + 1))
        y = min(HEIGHT - r, y + 5)
        draw.ellipse((x-r, y-r, x+r, y+r), fill=colors[i % len(colors)], outline="#fff8e7" if led else "#775e43")


def render_tree_webp(snapshot):
    """Render a single static gallery frame from a persisted, validated team snapshot."""
    effects = set(snapshot["activeEffects"]).intersection(snapshot["purchasedEffects"])
    canvas = _background(effects)
    _paint_tree(canvas, snapshot["growth"], effects)
    remaining = Counter(snapshot["inventory"])
    sprites = []
    for placement in snapshot["placements"]:
        item = placement["ornamentId"]
        if item not in ORNAMENT_ASSETS or remaining[item] <= 0:
            continue
        remaining[item] -= 1
        if item in ("8", "9"):
            _cord(canvas, placement)
        else:
            sprites.append(placement)

    for placement in sprites:
        item = placement["ornamentId"]
        asset = PRESENTS[placement.get("presentColor", 0)] if item == "10" else ORNAMENT_ASSETS[item]
        size = SPRITE_SIZES.get(item, (61, 61) if item.startswith("doll-") else (45, 45))
        w, h = (round(v * placement["size"] / 100) for v in size)
        sprite = _sprite(asset, w, h)
        cx, cy = placement["x"] * WIDTH, placement["y"] * HEIGHT
        top = cy + h/2 - sprite.height if item in ("10", "11") else cy - sprite.height/2
        canvas.alpha_composite(sprite, (round(cx - sprite.width/2), round(top)))

    offsets = (0, -.21, .21, -.42, .42)
    for slot in range(min(snapshot["pendingGifts"], len(PRESENTS))):
        gift = _sprite(PRESENTS[slot], 73, 65)
        canvas.alpha_composite(gift, (round(WIDTH/2 + 440*offsets[slot] - gift.width/2),
                                      round(HEIGHT*.96) - gift.height))

    output = BytesIO()
    canvas.convert("RGB").save(output, "WEBP", quality=90)
    return output.getvalue()
