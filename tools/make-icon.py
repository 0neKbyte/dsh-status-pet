"""Generate icon.png (256x256 RGBA) from the Xiaowu mother illustration.

Usage: python tools/make-icon.py
Requires: Pillow
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "assets" / "whale-girl.png"
OUTPUT = ROOT / "icon.png"

# 小雾头部特写：完整保留贝雷帽叶片/鲸尾纹，裁到肩部。
CROP_BOX = (120, 20, 920, 820)
CANVAS = 1024
MARGIN = 22


def build_icon() -> Image.Image:
    src = Image.open(SOURCE).convert("RGBA")
    canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))

    # 浅雾蓝竖向渐变圆底，在浅色与深色主题下都能看清深色贝雷帽。
    gradient = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    draw = ImageDraw.Draw(gradient)
    top, bottom = (240, 246, 255), (213, 228, 255)
    for y in range(CANVAS):
        t = y / (CANVAS - 1)
        rgb = tuple(round(top[k] + (bottom[k] - top[k]) * t) for k in range(3))
        draw.line([(0, y), (CANVAS, y)], fill=rgb + (255,))
    circle = Image.new("L", (CANVAS, CANVAS), 0)
    ImageDraw.Draw(circle).ellipse(
        (MARGIN, MARGIN, CANVAS - 1 - MARGIN, CANVAS - 1 - MARGIN), fill=255
    )
    gradient.putalpha(circle)
    canvas.alpha_composite(gradient)

    inner = CANVAS - 2 * MARGIN
    art = src.crop(CROP_BOX).resize((inner, inner), Image.LANCZOS)
    clip = Image.new("L", (CANVAS, CANVAS), 0)
    inset = MARGIN + 2
    ImageDraw.Draw(clip).ellipse(
        (inset, inset, CANVAS - 1 - inset, CANVAS - 1 - inset), fill=255
    )
    layer = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    layer.alpha_composite(art, (MARGIN, MARGIN))
    layer.putalpha(
        Image.composite(layer.getchannel("A"), Image.new("L", (CANVAS, CANVAS), 0), clip)
    )
    canvas.alpha_composite(layer)
    ImageDraw.Draw(canvas).ellipse(
        (MARGIN, MARGIN, CANVAS - 1 - MARGIN, CANVAS - 1 - MARGIN),
        outline=(199, 215, 254, 255),
        width=max(4, int(CANVAS * 0.012)),
    )
    # 预乘 alpha 缩放，避免圆形边缘出现暗边。
    return canvas.convert("RGBa").resize((256, 256), Image.LANCZOS).convert("RGBA")


if __name__ == "__main__":
    icon = build_icon()
    icon.save(OUTPUT, optimize=True, compress_level=9)
    print(f"saved {OUTPUT} ({OUTPUT.stat().st_size} bytes, {icon.size[0]}x{icon.size[1]} {icon.mode})")
