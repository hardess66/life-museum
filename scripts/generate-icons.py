"""绘制原生 tabBar 的 81px 图标；不依赖远程图片或图片生成服务。"""
from pathlib import Path
from PIL import Image, ImageDraw

out = Path(__file__).resolve().parents[1] / 'miniprogram' / 'assets'
out.mkdir(parents=True, exist_ok=True)
scale = 4
for name in ['life', 'museum', 'relations', 'mine']:
    for active in [False, True]:
        im = Image.new('RGBA', (81 * scale, 81 * scale))
        d = ImageDraw.Draw(im)
        color = '#171717' if active else '#8A8A8A'
        def line(points):
            d.line([(int(x * scale), int(y * scale)) for x, y in points], fill=color, width=3 * scale, joint='curve')
        def circle(box):
            d.ellipse(tuple(int(v * scale) for v in box), outline=color, width=3 * scale)
        if name == 'life':
            line([(25, 13), (25, 68)])
            for y in [22, 41, 60]:
                circle((19, y - 6, 31, y + 6))
                line([(39, y), (62, y)])
        elif name == 'museum':
            line([(12, 29), (40, 12), (69, 29), (12, 29)])
            for x in [23, 40, 57]:
                line([(x, 35), (x, 59)])
            line([(14, 65), (67, 65)])
            line([(10, 71), (71, 71)])
        elif name == 'relations':
            circle((29, 10, 51, 32))
            circle((8, 48, 30, 70))
            circle((51, 48, 73, 70))
            line([(40, 32), (40, 42), (19, 42), (19, 48)])
            line([(40, 42), (62, 42), (62, 48)])
        else:
            circle((27, 12, 54, 39))
            d.arc((14 * scale, 43 * scale, 67 * scale, 92 * scale), 180, 360, fill=color, width=3 * scale)
            line([(14, 67), (67, 67)])
        im.resize((81, 81), Image.Resampling.LANCZOS).save(out / (name + ('-active' if active else '') + '.png'))
print('已生成 8 个 tabBar 图标')
