# Remove the flat sticker background (flood fill from the edges) and export webp + full png.
import sys, tempfile, os
from PIL import Image, ImageDraw, ImageFilter
src, name = sys.argv[1], sys.argv[2]
im = Image.open(src).convert("RGB"); w, h = im.size
m = im.copy()
for p in [(0,0),(w-1,0),(0,h-1),(w-1,h-1),(w//2,1),(1,h//2),(w-2,h//2),(w//2,h-2)]:
    ImageDraw.floodfill(m, p, (255,0,255), thresh=60)
a = Image.new("L", (w,h), 255); px = m.load(); ap = a.load()
for y in range(h):
    for x in range(w):
        if px[x,y] == (255,0,255): ap[x,y] = 0
a = a.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(0.8))
out = im.convert("RGBA"); out.putalpha(a); out = out.crop(out.getbbox())
out.save(f"brand/{name}.png")
s = out.copy(); s.thumbnail((640,640)); s.save(f"public/{name}.webp", quality=88, method=6)
bg = Image.new("RGBA", s.size, (226,58,30,255)); bg.alpha_composite(s); bg.convert("RGB").save(os.path.join(tempfile.gettempdir(), f"{name}_check.jpg"))
print(name, out.size)
