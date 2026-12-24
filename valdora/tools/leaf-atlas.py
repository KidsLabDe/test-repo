# Rebuilds assets/tex/leaf.webp: airy, irregular leaf sprays from scanned twigs (Poly Haven, CC0).
# usage: python3 tools/leaf-atlas.py <source leaf atlas png/webp> <out.webp>
import sys, math, random
import numpy as np
from PIL import Image, ImageFilter, ImageEnhance
src = Image.open(sys.argv[1]).convert('RGBA'); S = 512; random.seed(5)
cell = [src.crop(b) for b in ((0, 0, 512, 440), (512, 0, 1024, 440), (0, 512, 512, 1024), (512, 512, 1024, 1024))]
def blobmask(w, seed): # leaf-sized holes, more of them towards the rim
    rs = np.random.RandomState(seed); m = max(4, w // 11); f = np.asarray(Image.fromarray((rs.rand(m, m) * 255).astype('uint8')).resize((w, w), Image.BILINEAR)) / 255.
    n = np.asarray(Image.fromarray((rs.rand(5, 5) * 255).astype('uint8')).resize((w, w), Image.BICUBIC)) / 255.; y, x = np.mgrid[0:w, 0:w]; r = np.hypot(x - w / 2, (y - w / 2) * rs.uniform(1, 1.7)) / (w / 2)
    return Image.fromarray((np.clip((f + .28 - (r * .85 + n * .35) ** 1.6) * 12, 0, 1) * 255 * (r < 1)).astype('uint8'))
def twig(srcs, w, k):
    c = random.choice(srcs)
    for _ in range(60):
        x, y = random.randint(0, c.width - w), random.randint(0, c.height - w); p = c.crop((x, y, x + w, y + w)); a = np.asarray(p)[..., 3]
        if a.mean() > 120: break
    m = Image.fromarray((np.asarray(blobmask(w, random.randint(0, 9999))).astype(float) * a / 255).astype('uint8')); p.putalpha(m); q = max(12, int(w * k)); return p.resize((q, q), Image.LANCZOS).rotate(random.uniform(-70, 70), Image.BICUBIC, expand=True)
def spray(srcs, seed, narrow):
    random.seed(seed); out = Image.new('RGBA', (S, S)); arms = []
    for i in range(9): # little branches fan out from the bottom centre
        a = (i / 8 - .5) * (1.9 if narrow else 2.5) + random.uniform(-.12, .12); L = S * random.uniform(.62, .86) * (1 - .42 * abs(a) / 1.3); arms.append((a, L))
    from PIL import ImageDraw
    d = ImageDraw.Draw(out)
    for a, L in arms:
        pts = [(S / 2 + math.sin(a * (.5 + .5 * t)) * L * t, S * .985 - math.cos(a * (.5 + .5 * t)) * L * t) for t in [k / 8 for k in range(9)]]; d.line(pts, fill=(62, 48, 34, 255), width=3)
    spots = []
    for a, L in arms:
        for k in range(15): t = .20 + .84 * k / 14; j = 20 + 26 * (1 - t); spots.append((S / 2 + math.sin(a * (.5 + .5 * t)) * L * t + random.gauss(0, j), S * .985 - math.cos(a * (.5 + .5 * t)) * L * t + random.gauss(0, j), t))
    for layer in (0, 1, 2):
        random.shuffle(spots)
        for x, y, t in spots:
            if random.random() < (.30, .42, .55)[layer]: continue
            w = random.randint(70, 130); p = twig(srcs, w, random.uniform(.50, .74)); p = Image.merge('RGBA', (*ImageEnhance.Brightness(p.convert('RGB')).enhance((.62, random.uniform(.8, 1.05), random.uniform(1.0, 1.3))[layer]).split(), p.split()[3]))
            q = layer * 5; px, py = int(x - p.width / 2 + random.gauss(0, 7)), int(y - p.height / 2 - q); px = max(3, min(S - p.width - 3, px)); py = max(3, min(S - p.height - 1, py)); out.alpha_composite(p, (px, py))
    return out
at = Image.new('RGBA', (1024, 1024)); at.paste(spray(cell[:2], 1, 0), (0, 0)); at.paste(spray(cell[:2], 2, 0), (512, 0)); at.paste(spray(cell[2:], 3, 1), (0, 512)); at.paste(spray(cell[2:] + cell[:1], 4, 1), (512, 512))
A = np.asarray(at).astype(float); al = A[..., 3:] / 255; c = A[..., :3] * al; w = al.copy(); acc = c.copy(); ww = w.copy() # bleed colour into the transparent part
for r in (2, 4, 8, 16, 32):
    f = lambda z: np.asarray(Image.fromarray(np.clip(z, 0, 255).astype('uint8')).filter(ImageFilter.GaussianBlur(r))).astype(float)
    cb, wb = f(c), f(np.repeat(al * 255, 3, 2))[..., :1] / 255; k = np.clip(1 - ww, 0, 1) * (wb > .004); acc += cb / np.maximum(wb, .004) * k; ww += k
rgb = np.where(al > .02, A[..., :3], acc / np.maximum(ww, .01)); mean = (c.sum((0, 1)) / al.sum()); rgb = np.where(ww > .02, rgb, mean); a2 = np.where(A[..., 3] > 110, 255, A[..., 3] * 1.0)
Image.fromarray(np.dstack([np.clip(rgb, 0, 255), a2]).astype('uint8'), 'RGBA').save(sys.argv[2], quality=86, alpha_quality=90, method=6, exact=True); print('coverage', (al > .4).mean())
