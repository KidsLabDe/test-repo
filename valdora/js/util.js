// Small maths, noise and loading helpers.
export const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
export const wrapPi = a => { a = (a + Math.PI) % (2 * Math.PI); return a < 0 ? a + Math.PI : a - Math.PI; };
export function rng(seed) { let s = seed | 0; return () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export const hash2 = (x, y) => { let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };

// tileable value noise, 256x256, four octave mixes in RGBA. Used by shaders and by the CPU alike.
export const NOISE_N = 256;
export function makeNoise() {
  const N = NOISE_N, out = new Uint8Array(N * N * 4), R = rng(77);
  for (let c = 0; c < 4; c++) {
    const acc = new Float32Array(N * N); let amp = 1, sum = 0;
    for (let f = [4, 8, 16, 32][c], o = 0; o < 4 && f <= 128; o++, f *= 2) {
      const g = Float32Array.from({ length: f * f }, () => R()), st = N / f;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const u = x / st, v = y / st, i = u | 0, j = v | 0, a = u - i, b = v - j, A = a * a * (3 - 2 * a), B = b * b * (3 - 2 * b), I = (i + 1) % f, J = (j + 1) % f; acc[y * N + x] += amp * lerp(lerp(g[j * f + i], g[j * f + I], A), lerp(g[J * f + i], g[J * f + I], A), B); }
      sum += amp; amp *= .55;
    }
    let mn = 1e9, mx = -1e9; for (const v of acc) { if (v < mn) mn = v; if (v > mx) mx = v; }
    for (let k = 0; k < N * N; k++) out[k * 4 + c] = (acc[k] - mn) / (mx - mn) * 255;
  }
  return out;
}

/* ---- loading with progress ---- */
export const progress = { done: 0, total: 1, cb: null, add(n) { this.done += n; this.cb && this.cb(this.done / this.total); } };
async function loadJson(url) { const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); const t = await r.text(); progress.add(t.length); return JSON.parse(t); }
const base64 = s => { if (Uint8Array.fromBase64) return Uint8Array.fromBase64(s); const b = atob(s), o = new Uint8Array(b.length); for (let i = 0; i < o.length; i++) o[i] = b.charCodeAt(i); return o; };
export async function loadBytes(url) { // written by packBytes() in tools/pack.mjs
  const d = await loadJson(url), z = base64(d.z), o = new Uint8Array(d.n); for (let i = 0, k = 0; i < z.length; i++) if (z[i]) o[k++] = z[i]; else k += z[++i]; return o;
}
export async function loadImage(url, size) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); const b = await r.blob(); progress.add(b.size);
  const o = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }; if (size) { o.resizeWidth = size[0]; o.resizeHeight = size[1]; o.resizeQuality = 'high'; }
  return createImageBitmap(b, o);
}
export { loadJson, base64 };
