// Bakes the VALDORA open world: terrain, road network, buildings, trees, rocks, minimap relief.
// Run: node tools/bake-world.mjs [debug.png]   (needs `sharp` only for the images)
import fs from 'fs'; import path from 'path'; import { packBytes } from './pack.mjs'; import { createRequire } from 'module'; import { ROAD, LAND } from '../js/roadtypes.js';
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), '../assets/world/');
let sharp = null; for (const p of [import.meta.url, process.env.SHARP_FROM || '']) { try { sharp = createRequire(p)('sharp'); break; } catch {} }
const T0 = Date.now(), log = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(1) + 's', ...a);

/* ---------- helpers ---------- */
let seed = 1337; const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const rr = (a, b) => a + (b - a) * rnd(), clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x, lerp = (a, b, t) => a + (b - a) * t;
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const P = new Uint8Array(512); { const p = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = rnd() * (i + 1) | 0; [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) P[i] = p[i & 255]; }
const G = [...Array(16)].map((_, i) => [Math.cos(i * Math.PI / 8), Math.sin(i * Math.PI / 8)]);
function noise(x, y) { const X = Math.floor(x), Y = Math.floor(y), u = x - X, v = y - Y, f = t => t * t * t * (t * (t * 6 - 15) + 10); const g = (i, j) => { const q = G[P[P[(X + i) & 255] + ((Y + j) & 255)] & 15]; return q[0] * (u - i) + q[1] * (v - j); }; const a = f(u), b = f(v); return 1.55 * lerp(lerp(g(0, 0), g(1, 0), a), lerp(g(0, 1), g(1, 1), a), b); }
const fbm = (x, y, o = 5, l = 2.03, g = .5) => { let s = 0, a = 1, n = 0; for (let i = 0; i < o; i++) { s += a * noise(x + i * 17.3, y - i * 9.1); n += a; a *= g; x *= l; y *= l; } return s / n; };
const ridge = (x, y, o = 6) => { let s = 0, a = .5, w = 1; for (let i = 0; i < o; i++) { let n = 1 - Math.abs(noise(x + i * 31.7, y + i * 11.9)); n *= n; s += n * a * w; w = clamp(n * 1.6); a *= .52; x *= 2.07; y *= 2.07; } return s; };
const table = (T, x) => { if (x <= T[0][0]) return T[0][1]; for (let i = 1; i < T.length; i++) if (x <= T[i][0]) { const a = T[i - 1], b = T[i]; return lerp(a[1], b[1], ss(0, 1, (x - a[0]) / (b[0] - a[0]))); } return T.at(-1)[1]; };

/* ---------- macro terrain ---------- */
const N = 1536, CELL = 4, HALF = 3072, LAKE = 58, LC = { x: -1250, z: -450, a: 720, b: 470 };
const COAST = [[-6000, 1900], [-3072, 1750], [-2500, 1490], [-2000, 1650], [-1500, 1700], [-1000, 1700], [-500, 1632], [1000, 1632], [1250, 1705], [1550, 1745], [1950, 1850], [2300, 1790], [2600, 1590], [2900, 1480], [3072, 1500], [6000, 1900]];
const RIVER = [[-830, -120], [-720, 60], [-700, 220], [-770, 450], [-850, 700], [-800, 960], [-740, 1250], [-790, 1480], [-800, 1760]];
const riverDist = (x, z) => { let d = 1e9, T = 0; for (let i = 1; i < RIVER.length; i++) { const [ax, az] = RIVER[i - 1], [bx, bz] = RIVER[i], dx = bx - ax, dz = bz - az; const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)); const q = Math.hypot(x - ax - dx * t, z - az - dz * t); if (q < d) { d = q; T = (i - 1 + t) / (RIVER.length - 1); } } return [d, T]; };
const lakeE = (x, z) => Math.hypot((x - LC.x) / LC.a, (z - LC.z) / LC.b) + .13 * noise(x * .0021 + 4, z * .0021) + .035 * noise(x * .009, z * .009);
const inCity = (x, z) => ss(-760, -560, x) * (1 - ss(1060, 1260, x)) * ss(560, 680, z);
const coastAt = x => table(COAST, x) + 22 * noise(x * .006, 3.3) * (1 - ss(-900, -600, x) * (1 - ss(1050, 1250, x)));
function macro(x, z) {
  const d = coastAt(x) - z; // distance inland
  const cliff = ss(1250, 1650, x) * (1 - ss(2950, 3300, x)) * 23 + ss(-3300, -2500, -x) * 0;
  let h;
  if (d < 0) h = Math.max(-46, d * .055 - .4 - cliff * .5 * ss(0, 40, -d));
  else { h = 3.2 * ss(0, 60, d) + cliff * ss(4, 46, d) + 13 * ss(80, 900, d) + 45 * ss(700, 2050, d); }
  const land = ss(20, 260, d), city = inCity(x, z);
  const hills = fbm(x * .0016, z * .0016, 5) * 34 + fbm(x * .006, z * .006, 4) * 7;
  h += hills * land * (1 - city) * ss(-400, 1500, Math.abs(x - 250) + Math.max(0, 500 - z));
  // countryside hills east and forest hills north-east
  h += ss(1100, 1700, x) * ss(150, 500, d) * (18 + 26 * fbm(x * .0023 + 9, z * .0023, 4));
  h += ss(700, 1400, x) * ss(-100, -900, z) * (34 + 55 * fbm(x * .0019 - 4, z * .0019 + 3, 5));
  // northern alps
  const r = ridge(x * .00092 + 3.1, z * .00092 - 1.7), saddle = Math.exp(-(((x - 380) / 420) ** 2 + ((z + 2260) / 420) ** 2));
  h += ss(-1000, -2750, z) * (330 + 820 * r * (1 - .72 * saddle));
  h += ss(-2650, -3300, z) * 260;
  // western wall above the lake, lower towards the sea, eastern border hills
  h += ss(-2130, -2900, x) * (90 + 520 * ridge(x * .0011 - 7, z * .0011)) * lerp(.42, 1, 1 - ss(200, 900, z)) * ss(60, 500, d);
  h += ss(2680, 3150, x) * (60 + 260 * ridge(x * .0014, z * .0014 + 5)) * ss(60, 420, d);
  // flat areas: race track, airfield
  const tr = 1 - ss(560, 800, Math.hypot((x - 2000) * .95, (z - 890) * 1.25)); h = lerp(h, 40 + 7 * fbm(x * .0035, z * .0035 + 40, 3), tr);
  const af = 1 - ss(0, 170, Math.max(Math.abs(x + 1735) - 660, Math.abs(z - 1062) - 170)); h = lerp(h, 21, af);
  h = lerp(h, 3.2 + 13 * ss(80, 900, d), city * ss(30, 80, d));
  // lake basin
  const e = lakeE(x, z); h = lerp(h, LAKE + 5, (1 - ss(1.12, 1.42, e)) * .92);
  if (e < 1.12) h = e < 1 ? Math.min(h, LAKE - 1 - 26 * (1 - e * e)) : lerp(LAKE - 1, h, ss(1, 1.12, e));
  if (d > 70 && e > 1.05) h = Math.max(h, 2.4 + 2 * noise(x * .01, z * .01));
  // river valley
  const [rd, rt] = riverDist(x, z), inL = ss(1.0, 1.10, lakeE(x, z)); if (rd < 150 && inL > 0) { const h00 = h; const lvl = riverLevel(rt); const bank = lvl + 3.2; h = lerp(Math.min(h, bank + 6), h, ss(40, 150, rd)); if (d < 40 && rd < 40) h = Math.min(h, lerp(-1.8, h, ss(8, 34, rd))); if (rd < 40) h = lerp(lvl - 1.7, d > 8 ? Math.max(h, lvl + 1.2) : h, ss(9, 26, rd)); h = lerp(Math.min(h00, h), h, inL); }
  return h;
}
const riverLevel = t => lerp(LAKE - .25, .1, clamp(ss(0, .95, t) * .55 + t * .45 / .95));

log('macro'); let H = new Float32Array(N * N); const X = i => -HALF + i * CELL;
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) H[j * N + i] = macro(X(i), X(j));
const at = (A, x, z) => { const u = clamp((x + HALF) / CELL, 0, N - 1.001), v = clamp((z + HALF) / CELL, 0, N - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * N + i; return lerp(lerp(A[k], A[k + 1], a), lerp(A[k + N], A[k + N + 1], a), b); };

/* ---------- droplet erosion on the steep parts ---------- */
log('erosion'); {
  const n = 420000, HC = H; for (let q = 0; q < n; q++) {
    let x, y; if (rnd() < .72) { x = rnd() * (N - 3) + 1; y = rnd() * N * .4 + 1; } else { x = rnd() * N * .22 + 1; y = rnd() * N * .6 + 1; }
    let dx = 0, dy = 0, v = 1, w = 1, s = 0; for (let k = 0; k < 46; k++) {
      const i = x | 0, j = y | 0, u = x - i, t = y - j, c = j * N + i, a = HC[c], b = HC[c + 1], e = HC[c + N], f = HC[c + N + 1];
      const gx = (b - a) * (1 - t) + (f - e) * t, gy = (e - a) * (1 - u) + (f - b) * u; dx = dx * .08 - gx * .92; dy = dy * .08 - gy * .92; const l = Math.hypot(dx, dy); if (l < 1e-6) break; dx /= l; dy /= l;
      const nx = x + dx, ny = y + dy; if (nx < 1 || ny < 1 || nx >= N - 2 || ny >= N - 2) break; const h0 = a * (1 - u) * (1 - t) + b * u * (1 - t) + e * (1 - u) * t + f * u * t;
      const I = nx | 0, J = ny | 0, U = nx - I, V = ny - J, C = J * N + I, h1 = HC[C] * (1 - U) * (1 - V) + HC[C + 1] * U * (1 - V) + HC[C + N] * (1 - U) * V + HC[C + N + 1] * U * V, dh = h1 - h0;
      const cap = Math.max(-dh, .04) * v * w * 2.2; if (s > cap || dh > 0) { const dep = dh > 0 ? Math.min(dh, s) : (s - cap) * .3; s -= dep; HC[c] += dep * (1 - u) * (1 - t); HC[c + 1] += dep * u * (1 - t); HC[c + N] += dep * (1 - u) * t; HC[c + N + 1] += dep * u * t; }
      else { const er = Math.min((cap - s) * .22, -dh) * .8; s += er; HC[c] -= er * (1 - u) * (1 - t); HC[c + 1] -= er * u * (1 - t); HC[c + N] -= er * (1 - u) * t; HC[c + N + 1] -= er * u * t; }
      v = Math.sqrt(Math.max(.01, v * v - dh * .35)); w *= .975; x = nx; y = ny;
    }
  }
}

/* ---------- road network ---------- */
const nodes = {}, edges = [], node = (id, x, z, o = {}) => (nodes[id] = { id, x, z, ...o }, id);
const lakeP = (deg, k = 1.16) => { const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180); let q = 1.5; for (let i = 0; i < 60 && lakeE(LC.x + LC.a * q * c, LC.z + LC.b * q * s) > k - .02; i++) q -= .012; return [LC.x + LC.a * q * c, LC.z + LC.b * q * s]; }; // follows the real shore line
const edge = (a, b, type, pts = [], o = {}) => edges.push({ a, b, type, pts, ...o });
const CX = [-500, -250, 0, 250, 500, 750, 1000], CZ = [700, 880, 1060, 1240, 1420];
for (let i = 0; i < 7; i++) { for (let j = 0; j < 5; j++) { const av = i === 3 || j === 2 || i === 0 || i === 6; node(`c${i}${j}`, CX[i] + (av ? 0 : rr(-14, 14)), CZ[j] + (j === 2 || i === 3 ? 0 : rr(-12, 12))); } node(`p${i}`, CX[i], 1566); }
for (let i = 0; i < 7; i++) for (let j = 0; j < 5; j++) {
  const old = i < 3 && j >= 3; if (i < 6) edge(`c${i}${j}`, `c${i + 1}${j}`, j === 2 ? 'avenue' : old && i < 2 ? 'village' : 'city');
  const n = j < 4 ? `c${i}${j + 1}` : `p${i}`; edge(`c${i}${j}`, n, i === 3 ? 'avenue' : old && i > 0 ? 'village' : 'city');
}
for (let i = 0; i < 6; i++) edge(`p${i}`, `p${i + 1}`, 'prom');
node('h1', -1080, 470); node('h2', 250, 430); node('h3', 1060, 380); node('hW', -2250, 620); node('E1', 2380, 240);
node('L1', ...lakeP(88)); node('L0', ...lakeP(2)); node('FM', 1140, -70); node('M1', 330, -560); node('L2', ...lakeP(-73)); node('L3b', ...lakeP(-108)); node('L3', ...lakeP(-138)); node('L4', ...lakeP(168));
node('v3', 380, -690); node('v4', 560, -600); node('v1', -1930, -1060); node('v2', -1560, -1130); node('P1', 380, -2230, { h: 418 }); node('F1', 1500, -900); node('F2', 2300, -650); node('E2', 2650, 900); node('C1', 1550, 1655); node('C2', 2610, 1470); node('A1', -1500, 1560); node('A2', -1500, 1062); node('R0', -2300, 1062); node('R1', -1170, 1062); node('W1', -2420, 1250); node('T0', 2430, 1080);
edge('hW', 'h1', 'highway', [[-1700, 570]]); edge('h1', 'h2', 'highway', [[-600, 415], [-200, 440]]); edge('h2', 'h3', 'highway', [[650, 400]]); edge('h3', 'E1', 'highway', [[1500, 345], [1950, 245]]);
edge('c30', 'h2', 'avenue'); edge('c00', 'h1', 'main', [[-680, 640], [-860, 560]]); edge('h1', 'L1', 'main', [[-1190, 330]]);
edge('L1', 'L0', 'pass', [70, 50, 32, 16].map((a, i) => lakeP(a, 1.16 + .03 * Math.sin(i * 2.1)))); edge('L0', 'L2', 'pass', [-14, -32, -54].map((a, i) => lakeP(a, 1.16 + .03 * Math.sin(i * 2.1)))); edge('L2', 'L3b', 'pass', [lakeP(-90, 1.17)]); edge('L3b', 'L3', 'pass', [lakeP(-122, 1.155)]);
edge('L3', 'L4', 'pass', [-158, -176].map(a => lakeP(a, 1.17))); edge('L4', 'L1', 'pass', [150, 132, 110].map((a, i) => lakeP(a, 1.16 + .03 * (i % 2)))); edge('L3', 'v1', 'village'); edge('v1', 'v2', 'village', [[-1760, -1130]]); edge('v2', 'L3b', 'village');
{ const z = [[-900, -1105]]; for (let i = 0; i < 8; i++) z.push([i % 2 ? -860 + rr(-20, 30) : -90 + rr(-30, 20), -1190 - i * 118]); z.push([-60, -2120], [160, -2215]); edge('L2', 'P1', 'pass', z, { fillet: 21, linear: 1, wob: 9 }); }
edge('P1', 'F1', 'pass', [[640, -2215], [960, -2090], [1270, -1900], [960, -1640], [1420, -1500], [1700, -1330], [1300, -1130]], { fillet: 42, linear: 1, wob: 8 });
edge('F1', 'F2', 'main', [[1720, -790], [1950, -820], [2120, -700]]); edge('F2', 'E1', 'main', [[2420, -430], [2330, -180], [2430, 30]]); edge('c60', 'h3', 'main', [[1010, 560]]); edge('h3', 'FM', 'main', [[1190, 180]]); edge('FM', 'F1', 'main', [[1280, -290], [1230, -520], [1400, -720]]); edge('h2', 'M1', 'main', [[300, 210], [130, -20], [230, -300]]); edge('M1', 'L0', 'main', [[90, -640], [-150, -500]]); edge('M1', 'FM', 'main', [[560, -480], [780, -230], [960, -160]]); edge('M1', 'v3', 'village'); edge('v3', 'v4', 'village', [[520, -700]]); edge('v4', 'M1', 'village');
edge('F2', 'F1', 'dirt', [[2360, -900], [2150, -1130], [1880, -1180], [1700, -1060]]);
edge('E1', 'E2', 'main', [[2530, 430], [2600, 660]]); edge('E2', 'C2', 'main', [[2690, 1180]]); edge('c62', 'C1', 'main', [[1240, 1100], [1380, 1270], [1420, 1500]]);
edge('p6', 'C1', 'main', [[1240, 1620]]); edge('C1', 'C2', 'pass', [[1760, 1740], [1960, 1765], [2140, 1700], [2320, 1700], [2480, 1610]]);
edge('p0', 'A1', 'main', [[-800, 1590], [-1150, 1610]]); edge('A1', 'W1', 'main', [[-1850, 1560], [-2150, 1470]]); edge('W1', 'hW', 'main', [[-2490, 900]]); edge('hW', 'L4', 'main', [[-2330, 300], [-2230, -20]]);
edge('A1', 'A2', 'main', [[-1510, 1300]]); edge('R0', 'A2', 'runway'); edge('A2', 'R1', 'runway'); edge('E2', 'T0', 'main', [[2530, 960]]);
const TRK = [[2380, 960], [2220, 930], [2150, 820], [2270, 700], [2190, 590], [2000, 575], [1885, 680], [1930, 820], [1820, 925], [1650, 860], [1545, 950], [1570, 1120], [1720, 1190], [2000, 1200], [2280, 1190]]; edge('T0', 'T0', 'track', TRK);

// centre lines
function catmull(p, step = 1.5) { const o = []; for (let i = 0; i < p.length - 1; i++) { const a = p[i - 1] || [2 * p[0][0] - p[1][0], 2 * p[0][1] - p[1][1]], b = p[i], c = p[i + 1], d = p[i + 2] || [2 * c[0] - b[0], 2 * c[1] - b[1]]; const kn = (q, r) => Math.sqrt(Math.hypot(q[0] - r[0], q[1] - r[1])) || 1e-3; const t0 = 0, t1 = kn(a, b), t2 = t1 + kn(b, c), t3 = t2 + kn(c, d), n = Math.max(2, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / step)); for (let k = 0; k < n; k++) { const t = lerp(t1, t2, k / n), L = (u, v, A, B) => [0, 1].map(q => ((v - t) * A[q] + (t - u) * B[q]) / (v - u)); const A1 = L(t0, t1, a, b), A2 = L(t1, t2, b, c), A3 = L(t2, t3, c, d), B1 = L(t0, t2, A1, A2), B2 = L(t1, t3, A2, A3); o.push(L(t1, t2, B1, B2)); } } o.push(p.at(-1)); return o; }
function filleted(p, R) { const o = [p[0]]; for (let i = 1; i < p.length - 1; i++) { const [a, b, c] = [p[i - 1], p[i], p[i + 1]]; let u = [a[0] - b[0], a[1] - b[1]], v = [c[0] - b[0], c[1] - b[1]]; const lu = Math.hypot(...u), lv = Math.hypot(...v); u = u.map(x => x / lu); v = v.map(x => x / lv); const ang = Math.acos(clamp(u[0] * v[0] + u[1] * v[1], -1, 1)); let r = R * (ang > 1.4 ? 3 : 1), t = r / Math.tan(ang / 2); const m = Math.min(lu, lv) * .47; if (t > m) { t = m; r = t * Math.tan(ang / 2); } const p1 = [b[0] + u[0] * t, b[1] + u[1] * t], p2 = [b[0] + v[0] * t, b[1] + v[1] * t]; const bl = Math.hypot(u[0] + v[0], u[1] + v[1]), cd = r / Math.sin(ang / 2), C = [b[0] + (u[0] + v[0]) / bl * cd, b[1] + (u[1] + v[1]) / bl * cd]; const a1 = Math.atan2(p1[1] - C[1], p1[0] - C[0]); let da = Math.atan2(p2[1] - C[1], p2[0] - C[0]) - a1; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; const n = Math.max(3, Math.ceil(Math.abs(da) * r / 2)); const q = o.at(-1), sl = Math.hypot(p1[0] - q[0], p1[1] - q[1]), sn = Math.ceil(sl / 8); for (let k = 1; k < sn; k++) o.push([lerp(q[0], p1[0], k / sn), lerp(q[1], p1[1], k / sn)]); for (let k = 0; k <= n; k++) o.push([C[0] + r * Math.cos(a1 + da * k / n), C[1] + r * Math.sin(a1 + da * k / n)]); } o.push(p.at(-1)); return o; }
function resample(p, step) { const s = [0]; for (let i = 1; i < p.length; i++) s.push(s[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])); const L = s.at(-1), n = Math.max(2, Math.round(L / step)), o = []; let k = 0; for (let i = 0; i <= n; i++) { const t = L * i / n; while (k < p.length - 2 && s[k + 1] < t) k++; const f = clamp((t - s[k]) / Math.max(1e-6, s[k + 1] - s[k])); o.push([lerp(p[k][0], p[k + 1][0], f), lerp(p[k][1], p[k + 1][1], f)]); } return [o, L]; }
const smoothPath = (p, it) => { for (let k = 0; k < it; k++) { const q = p.map(a => a.slice()); for (let i = 1; i < p.length - 1; i++) for (const c of [0, 1]) q[i][c] = (p[i - 1][c] + 2 * p[i][c] + p[i + 1][c]) / 4; p = q; } return p; };
let total = 0; for (const e of edges) {
  const a = nodes[e.a], b = nodes[e.b]; let p = [[a.x, a.z], ...e.pts, [b.x, b.z]]; p = e.fillet ? filleted(p, e.fillet) : e.pts.length ? catmull(p) : p; [p] = resample(p, 4);
  if (e.wob) p = p.map(([x, z], i) => { const f = ss(0, 12, i) * ss(0, 12, p.length - 1 - i); return [x + f * e.wob * noise(x * .009, z * .009), z + f * e.wob * noise(x * .009 + 50, z * .009)]; });
  if (e.fillet) p = smoothPath(p, 4); const [q, L] = resample(p, 4); e.p = q; e.len = L; e.ds = L / (q.length - 1); total += L;
}
log('roads', edges.length, 'edges', (total / 1000).toFixed(1) + ' km');
for (const n of Object.values(nodes)) n.e = []; edges.forEach((e, k) => { nodes[e.a].e.push([k, 0]); nodes[e.b].e.push([k, 1]); });
// junction trim distance
for (const n of Object.values(nodes)) {
  const arms = n.e.map(([k, end]) => { const e = edges[k], p = end ? [...e.p].reverse() : e.p, q = p[Math.min(4, p.length - 1)]; return { k, end, a: Math.atan2(q[1] - n.z, q[0] - n.x), hw: ROAD[e.type].hw, sw: ROAD[e.type].sw }; }).sort((x, y) => x.a - y.a); n.arms = arms;
  for (let i = 0; i < arms.length; i++) { const A = arms[i]; let t = 0; if (arms.length > 1) for (const B of [arms[(i + 1) % arms.length], arms[(i + arms.length - 1) % arms.length]]) { let th = Math.abs(A.a - B.a); if (th > Math.PI) th = 2 * Math.PI - th; if (th > 2.75 && arms.length === 2) continue; const c = Math.cos(th), s = Math.max(.25, Math.sin(th)); if (th < 2.6) t = Math.max(t, (B.hw + A.hw * c) / s); } const e = edges[A.k], fil = ROAD[e.type].sw ? 5 : 9; A.t = Math.min(arms.length < 2 ? 0 : t + fil, e.len * .42, 46); if (arms.length === 2 && t === 0) A.t = 4; e[A.end ? 't1' : 't0'] = A.t; }
}
// heights: relax towards terrain with limited curvature and grade
for (const n of Object.values(nodes)) { let s = 0; for (let a = 0; a < 12; a++) s += at(H, n.x + 14 * Math.cos(a), n.z + 14 * Math.sin(a)); n.y = n.h ?? s / 12; if (/^p\d/.test(n.id)) n.y = 4.2; n.y = Math.max(n.y, 4); }
for (const id of ['L0', 'L1', 'L2', 'L3', 'L3b', 'L4']) nodes[id].y = LAKE + 5.5; for (const id of ['A2', 'R0', 'R1']) nodes[id].y = 21; nodes.T0.y = 41; nodes.E1.y = 68; nodes.F2.y = 104;
for (const e of edges) { const n = e.p.length, a = nodes[e.a].y, b = nodes[e.b].y; e.t = e.p.map(([x, z], i) => { let t = e.linear ? lerp(a, b, i / (n - 1)) : at(H, x, z); if (!e.linear) { const [rd, rt] = riverDist(x, z); if (rd < 60) t = Math.max(t, riverLevel(rt) + 6.5); t = Math.max(t, e.type === 'runway' ? 21 : 3.6); if (lakeE(x, z) < 1.3 && x < -600) t = clamp(t, LAKE + 3.6, LAKE + 14); } return t; }); e.h = e.t.slice(); }
for (let it = 0; it < 900; it++) {
  for (const e of edges) { const h = e.h, n = h.length, n0 = Math.ceil((e.t0 + 5) / e.ds), n1 = Math.ceil((e.t1 + 5) / e.ds), g = ROAD[e.type].grade * e.ds, w = e.linear ? .0004 : e.type === 'highway' ? .004 : .012; for (let i = 0; i < n; i++) { if (i <= n0) { h[i] = nodes[e.a].y; continue; } if (i >= n - 1 - n1) { h[i] = nodes[e.b].y; continue; } const m = (h[i - 1] + h[i + 1]) / 2; let v = m + (e.t[i] - m) * w; v = clamp(v, h[i - 1] - g, h[i - 1] + g); h[i] = v; } for (let i = n - 2 - n1; i > n0; i--) h[i] = clamp((h[i - 1] + h[i + 1]) / 2 * .5 + h[i] * .5, h[i + 1] - g, h[i + 1] + g); }
  if (it % 10 === 0 && it < 700) for (const n of Object.values(nodes)) { if (n.h || /^(p|A2|R|L|E1|F2)/.test(n.id)) continue; let s = 0, w = 0; for (const [k, end] of n.e) { const e = edges[k], n0 = Math.ceil((e.t0 + 5) / e.ds) + 2, n1 = Math.ceil((e.t1 + 5) / e.ds) + 2; s += end ? e.h[Math.max(0, e.h.length - 1 - n1)] : e.h[Math.min(n0, e.h.length - 1)]; w++; } n.y = lerp(n.y, s / w, .5); }
}
{ let gm = 0, ge; for (const e of edges) for (let i = 1; i < e.h.length; i++) { const g = Math.abs(e.h[i] - e.h[i - 1]) / e.ds; if (g > gm) { gm = g; ge = e; } } log('max grade', gm.toFixed(3), ge.a, ge.b); }

/* ---------- fit terrain to roads ---------- */
log('carve'); const rd = new Float32Array(N * N).fill(1e9), rh = new Float32Array(N * N), rt = new Uint8Array(N * N); // distance to road edge, road height, type
const typeId = Object.fromEntries(Object.keys(ROAD).map((k, i) => [k, i])); const W = new Float32Array(N * N), D = new Float32Array(N * N), DM = new Float32Array(N * N).fill(1e9);
const samples = []; for (const e of edges) { const R = ROAD[e.type]; for (let i = 0; i < e.p.length; i++) samples.push([e.p[i][0], e.p[i][1], e.h[i], R.hw + (R.sw || 0), typeId[e.type], e, i]); }
for (const [x, z, y] of samples) { const r = 168, d0 = y - at(H, x, z), i0 = Math.max(0, Math.ceil((x - r + HALF) / CELL)), i1 = Math.min(N - 1, (x + r + HALF) / CELL | 0), j0 = Math.max(0, Math.ceil((z - r + HALF) / CELL)), j1 = Math.min(N - 1, (z + r + HALF) / CELL | 0); for (let j = j0; j <= j1; j += 1) for (let i = i0; i <= i1; i++) { const q = (X(i) - x) ** 2 + (X(j) - z) ** 2; if (q > r * r) continue; const k = j * N + i, w = 1 / (q + 60) ** 1.5; W[k] += w; D[k] += w * d0; if (q < DM[k]) DM[k] = q; } }
for (let k = 0; k < N * N; k++) if (W[k]) { const x = X(k % N), z = X(k / N | 0), wet = lakeE(x, z) < 1.03 ? 0 : 1, rv = riverDist(x, z)[0]; H[k] += D[k] / W[k] * (1 - ss(18, 165, Math.sqrt(DM[k]))) * wet * ss(24, 60, rv); }
for (const [x, z, y, hw, t, e, i] of samples) { const r = hw + 44; for (let j = Math.ceil((z - r + HALF) / CELL); j <= (z + r + HALF) / CELL; j++) for (let q = Math.ceil((x - r + HALF) / CELL); q <= (x + r + HALF) / CELL; q++) { if (j < 0 || q < 0 || j >= N || q >= N) continue; const a = e.p[Math.max(0, i - 1)], b = e.p[Math.min(e.p.length - 1, i + 1)], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz), ux = X(q) - x, uz = X(j) - z, along = (ux * dx + uz * dz) / l; if (Math.abs(along) > 3.2 && !(i === 0 || i === e.p.length - 1)) continue; const d = Math.hypot(Math.max(0, Math.abs(along) - 2), (ux * dz - uz * dx) / l) - hw; const k = j * N + q; if (d < rd[k]) { rd[k] = d; rh[k] = y + along * ((e.h[Math.min(e.h.length - 1, i + 1)] - e.h[Math.max(0, i - 1)]) / l); rt[k] = t; } } }
// node discs so junction centres are always covered
for (const n of Object.values(nodes)) { const R = Math.max(...n.arms.map(a => a.t)) * .8; for (let j = Math.ceil((n.z - 40 + HALF) / CELL); j <= (n.z + 40 + HALF) / CELL; j++) for (let q = Math.ceil((n.x - 40 + HALF) / CELL); q <= (n.x + 40 + HALF) / CELL; q++) { const d = Math.hypot(X(q) - n.x, X(j) - n.z) - R, k = j * N + q; if (d < rd[k]) { rd[k] = d; rh[k] = n.y; } } }
const water = new Uint8Array(N * N); let maxFill = 0;
for (let k = 0; k < N * N; k++) {
  const x = X(k % N), z = X(k / N | 0), d = rd[k]; const [rvd, rvt] = riverDist(x, z); if (rvd < 22 && x > -1000) water[k] = 1; if (d > 1e8) continue; const T = Object.keys(ROAD)[rt[k]], R = ROAD[T], h = H[k], y = rh[k], fill = y - h, city = R.sw ? 1 : 0;
  const sw = R.sw || 0; let tgt, blend;
  if (city) { const inner = d + sw; tgt = inner < .6 ? y - .4 : lerp(y - .4, y + .07, ss(.6, 3.1, inner)); blend = 1 - ss(16, 42, d); }
  else { tgt = y - (d < 0 ? .42 : lerp(.36, .5, ss(0, 3, d))); const cut = -fill; blend = cut > 0 ? 1 - ss(2.2, 5 + clamp(cut, 0, 14) * .85, d) : 1 - ss(3, 7 + clamp(fill, 0, 14) * 1.5, d); }
  if ((rvd < 26 && y > riverLevel(rvt) + 3) || (fill > 11 && !city)) { if (d < 12) { water[k] |= 2; maxFill = Math.max(maxFill, fill); } blend = 0; if (h > y - 1.2 && d < 6) H[k] = y - 1.2; }
  H[k] = lerp(h, tgt, blend);
}
log('viaduct max fill', maxFill.toFixed(1));
// guard: terrain may never rise above a road surface
for (const [x, z, y, hw] of samples) { const r = Math.ceil((hw + 3) / CELL) + 1, ci = Math.round((x + HALF) / CELL), cj = Math.round((z + HALF) / CELL); for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) { const d = Math.hypot(X(i) - x, X(j) - z); if (d < hw + 1.5 - (0)) { const k = j * N + i, lim = y - .3 + Math.max(0, d - hw) * .05; if (rt[k] !== typeId.city && ROAD[Object.keys(ROAD)[rt[k]]].sw === 0 && H[k] > lim) H[k] = lim; } } }

/* ---------- levelled yards for landmarks ---------- */
const land = []; for (const [k, a, bb, t, side, w, d] of LAND) { const e = edges.find(q => q.a === a && q.b === bb || q.a === bb && q.b === a); if (!e) { log('no edge', a, bb); continue; } const n = e.p.length; let i = clamp(Math.round((e.a === a ? t : 1 - t) * (n - 1)), 2, n - 3); if (e.type === 'track') { let m = 1e9; e.p.forEach((p, q) => { const l = Math.hypot(p[0] - 2000, p[1] - 1200); if (l < m) { m = l; i = q; } }); }
  const A = e.p[i - 2], C = e.p[i + 2], l = Math.hypot(C[0] - A[0], C[1] - A[1]), nx = -(C[1] - A[1]) / l, nz = (C[0] - A[0]) / l, [px, pz] = e.p[i], hw = ROAD[e.type].hw + (ROAD[e.type].sw || 0); let g = side; if (side === 'lake') g = nx * (LC.x - px) + nz * (LC.z - pz) > 0 ? 1 : -1; const c = hw + 1.4 + d / 2, x = px + nx * g * c, z = pz + nz * g * c, rot = Math.atan2(-nx * g, -nz * g), y = e.h[i] - (ROAD[e.type].sw ? .02 : .24), co = Math.cos(rot), si = Math.sin(rot);
  const R = Math.hypot(w, d) / 2 + 26; for (let j = Math.ceil((z - R + HALF) / CELL); j <= (z + R + HALF) / CELL; j++) for (let q = Math.ceil((x - R + HALF) / CELL); q <= (x + R + HALF) / CELL; q++) { const kk = j * N + q, ux = X(q) - x, uz = X(j) - z, lx = ux * co - uz * si, lz = ux * si + uz * co, o = Math.hypot(Math.max(0, Math.abs(lx) - w / 2 - 3), Math.max(0, Math.abs(lz) - d / 2 - 3)); if (o > 24) continue; const near = clamp(rd[kk], 0, 1e3), f = (1 - ss(0, 24, o)) * ss(-1, 5, near); const yy = lz > 0 ? y : y + (at(H, x, z) > y ? .15 : 0); H[kk] = lerp(H[kk], yy, f); }
  land.push({ k, x, z, y, rot, w, d }); }
const inLand = (x, z, m = 0) => land.some(l => { const ux = x - l.x, uz = z - l.z, c = Math.cos(l.rot), s = Math.sin(l.rot); return Math.abs(ux * c - uz * s) < l.w / 2 + m && Math.abs(ux * s + uz * c) < l.d / 2 + m; });
log(land.map(l => l.k + ' ' + l.x.toFixed(0) + ',' + l.z.toFixed(0) + ',' + l.y.toFixed(1)).join(' | '));

/* ---------- per-side roadside info ---------- */
const FL = { railL: 1, railR: 2, wallL: 4, wallR: 8, bridge: 16, chevL: 32, chevR: 64 };
for (const e of edges) {
  const R = ROAD[e.type], n = e.p.length; e.f = new Uint8Array(n); const nor = e.p.map((_, i) => { const a = e.p[Math.max(0, i - 1)], b = e.p[Math.min(n - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; }); e.n = nor;
  const raw = [new Uint8Array(n), new Uint8Array(n)]; for (let i = 0; i < n; i++) { const [x, z] = e.p[i]; if (e.h[i] - at(H, x, z) > 1.1) e.f[i] |= FL.bridge; if (R.rails) for (const s of [0, 1]) { const g = s ? 1 : -1, off = d => at(H, x + nor[i][0] * g * (R.hw + d), z + nor[i][1] * g * (R.hw + d)); if (e.h[i] - Math.min(off(9), off(15)) > (R.rails > 1 ? 1.6 : 2.6)) raw[s][i] = 1; if (off(9) - e.h[i] > 3.4) e.f[i] |= s ? FL.wallR : FL.wallL; } if (e.f[i] & FL.bridge) raw[0][i] = raw[1][i] = 1; }
  for (const s of [0, 1]) { const g = new Uint8Array(n); for (let i = 0; i < n; i++) if (raw[s][i] && !inLand(e.p[i][0] + nor[i][0] * (s ? 1 : -1) * (R.hw + 6), e.p[i][1] + nor[i][1] * (s ? 1 : -1) * (R.hw + 6), 1)) for (let k = -4; k <= 4; k++) if (i + k >= 0 && i + k < n) g[i + k] = 1; const m0 = (e.t0 + 7) / e.ds, m1 = n - 1 - (e.t1 + 7) / e.ds; for (let i = 0; i < n; i++) if (g[i] && i > m0 && i < m1) { if (inLand(e.p[i][0] + nor[i][0] * (s ? 1 : -1) * (R.hw + 6), e.p[i][1] + nor[i][1] * (s ? 1 : -1) * (R.hw + 6), -4)) continue; e.f[i] |= s ? FL.railR : FL.railL; e.f[i] &= ~(s ? FL.wallR : FL.wallL); } }
  e.k = e.p.map((_, i) => { const w = 3, a = nor[Math.max(0, i - w)], b = nor[Math.min(n - 1, i + w)]; return (a[0] * b[1] - a[1] * b[0]) / (e.ds * (Math.min(n - 1, i + w) - Math.max(0, i - w))); });
  if (R.rails) for (let i = 0; i < n; i++) if (Math.abs(e.k[i]) > .0125) e.f[i] |= e.k[i] > 0 ? FL.chevL : FL.chevR;
}

/* ---------- control map (forest, field, paving, sand) ---------- */
log('biomes'); const M = 768, ctl = new Uint8Array(M * M * 4), dens = new Float32Array(M * M);
const slope = (x, z) => { const s = 6; return Math.hypot(at(H, x + s, z) - at(H, x - s, z), at(H, x, z + s) - at(H, x, z - s)) / (2 * s); };
const rdAt = (x, z) => rd[clamp(Math.round((z + HALF) / CELL), 0, N - 1) * N + clamp(Math.round((x + HALF) / CELL), 0, N - 1)];
for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
  const x = -HALF + (i + .5) * 8, z = -HALF + (j + .5) * 8, h = at(H, x, z), s = slope(x, z), d = coastAt(x) - z, c = inCity(x, z) * ss(0, 40, d) * (z < 1640 ? 1 : 0), k = j * M + i;
  let f = fbm(x * .0024 + 20, z * .0024, 4) * 1.1; const bosco = ss(700, 1250, x) * ss(150, -350, z), alp = ss(-950, -1250, z), wst = ss(-2050, -2250, x) * ss(900, 500, z), lake = (lakeE(x, z) < 1.7 ? .45 : 0); f += bosco * 1.15 + alp * 1.05 + wst * .95 + lake - .18; f *= 1 - ss(470, 640, h + 60 * noise(x * .01, z * .01)); f *= 1 - ss(.85, 1.25, s);
  const tr = 1 - ss(520, 700, Math.hypot((x - 2000) * .95, (z - 890) * 1.25)), af = 1 - ss(0, 60, Math.max(Math.abs(x + 1735) - 660, Math.abs(z - 1062) - 150)); f *= (1 - c) * (1 - af) * (1 - .85 * tr) * ss(2, 9, h); if (h < LAKE + 1 && lakeE(x, z) < 1.05) f = 0; if (riverDist(x, z)[0] < 24) f = 0; f = clamp(f); dens[k] = f;
  const field = ss(.05, .3, noise(x * .0031 + 3, z * .0031)) * (1 - f) * (1 - c) * ss(.22, .1, s) * ss(1150, 1500, x) * ss(-100, 250, z) * (1 - tr); const sand = ss(5.5, 3, h) * (d < 160 ? 1 : 0) * (d > -400 ? 1 : 1);
  ctl[k * 4] = inLand(x, z, 3) ? 0 : 255 * f; ctl[k * 4 + 1] = 255 * field; if (inLand(x, z, 3)) f = dens[k] = 0; ctl[k * 4 + 2] = inLand(x, z, 2) ? 255 : 255 * c; ctl[k * 4 + 3] = 255 * sand;
}
const densAt = (x, z) => dens[clamp((z + HALF) / 8 | 0, 0, M - 1) * M + clamp((x + HALF) / 8 | 0, 0, M - 1)], fieldAt = (x, z) => ctl[(clamp((z + HALF) / 8 | 0, 0, M - 1) * M + clamp((x + HALF) / 8 | 0, 0, M - 1)) * 4 + 1] / 255;

/* ---------- buildings ---------- */
log('buildings'); const OC = 2, ON = HALF * 2 / OC, occ = new Uint8Array(ON * ON); const oi = v => clamp((v + HALF) / OC | 0, 0, ON - 1);
for (const e of edges) { const R = ROAD[e.type], w = R.hw + (R.sw || 1); for (const [x, z] of e.p) for (let a = -w; a <= w; a += 1.6) for (let b = -w; b <= w; b += 1.6) if (a * a + b * b < w * w) occ[oi(z + b) * ON + oi(x + a)] = 1; }
const obb = (x, z, r, w, d, fn) => { const c = Math.cos(r), s = Math.sin(r); for (let a = -w / 2; a <= w / 2 + .01; a += Math.min(1.5, w / 2)) for (let b = -d / 2; b <= d / 2 + .01; b += Math.min(1.5, d / 2)) if (fn(x + a * c + b * s, z - a * s + b * c) === false) return false; return true; };
const free = (x, z, r, w, d) => obb(x, z, r, w, d, (p, q) => !occ[oi(q) * ON + oi(p)]), take = (x, z, r, w, d) => obb(x, z, r, w, d, (p, q) => { occ[oi(q) * ON + oi(p)] = 1; });
const B = []; // x,z,y,rot,w,d,floors,style,seed   style: 0 mediterranean 1 apartment 2 glass tower 3 office 4 villa 5 hall
const reserve = [[375, 1330, 95, 70], [-125, 1330, 60, 60]]; for (const l of land) obb(l.x, l.z, l.rot, l.w + 6, l.d + 6, (p, q) => { occ[oi(q) * ON + oi(p)] = 1; }); for (const [x, z, w, d] of reserve) for (let a = -w; a < w; a += 2) for (let b = -d; b < d; b += 2) { const k = oi(z + b) * ON + oi(x + a); if (!occ[k]) occ[k] = 2; }
function place(e, side, s0, s1, pick) { const R = ROAD[e.type]; let s = s0; while (s < s1) { const c = pick(); if (!c) { s += 8; continue; } const m = s + c.w / 2; if (m + c.w / 2 > s1) break; const i = clamp(Math.round(m / e.ds), 0, e.p.length - 1), n = e.n[i], g = side, off = R.hw + (R.sw || 0) + c.set + c.d / 2, x = e.p[i][0] + n[0] * g * off, z = e.p[i][1] + n[1] * g * off; const r = Math.atan2(-n[0] * g, -n[1] * g); // local +z faces the street
  let lo = 1e9, hi = -1e9; obb(x, z, r, c.w, c.d, (p, q) => { const h = at(H, p, q); lo = Math.min(lo, h); hi = Math.max(hi, h); }); if (hi - lo < (c.slope || 1.6) && free(x, z, r, c.w - 1, c.d - 1)) { take(x, z, r, c.w + (c.gap || 0), c.d); B.push([x, z, hi, r, c.w, c.d, c.f, c.st, rnd() * 65535 | 0, lo]); s += c.w + (c.gap || 0) + (rnd() < .12 ? 5 : 0); } else s += 5; } }
for (const e of edges) { const mx = (nodes[e.a].x + nodes[e.b].x) / 2, mz = (nodes[e.a].z + nodes[e.b].z) / 2, R = ROAD[e.type]; if (!['city', 'avenue', 'village', 'prom'].includes(e.type)) continue;
  const dt = Math.exp(-(((mx - 480) / 330) ** 2 + ((mz - 1010) / 210) ** 2)), old = e.type === 'village' || (mx < -60 && mz > 1230), a = e.t0 + 5, b = e.len - e.t1 - 5;
  for (const g of [-1, 1]) { if (e.type === 'prom' && g === (e.n[0][1] > 0 ? 1 : -1)) continue; place(e, g, a, b, () => { const q = rnd();
    if (mx < -1000 || mz < 0) return q < .25 ? null : { w: rr(9, 14), d: rr(9, 12), f: rr(2, 4.4) | 0, st: q < .6 ? 0 : 4, set: rr(.5, 3), gap: rr(1, 7), slope: 5 };
    if (old) return { w: rr(9, 17), d: rr(11, 14), f: rr(3, 6) | 0, st: 0, set: 0, gap: 0 };
    if (e.type === 'prom') return q < .1 ? null : { w: rr(18, 34), d: rr(15, 19), f: rr(4, 9) | 0, st: q < .4 ? 0 : 1, set: 3, gap: 4 };
    if (dt > .42 && q < .62) { const w = rr(24, 38); return { w, d: rr(24, 34), f: rr(11, 30) * dt + 5 | 0, st: rnd() < .72 ? 2 : 3, set: rr(1, 4), gap: 6 }; }
    if (dt > .2) return { w: rr(18, 32), d: rr(15, 20), f: rr(5, 11) | 0, st: q < .5 ? 3 : 1, set: 0, gap: q < .8 ? 0 : 6 };
    if (mz < 760 && q < .3) return { w: rr(28, 44), d: rr(20, 28), f: 2, st: 5, set: 4, gap: 6 };
    return q < .08 ? null : { w: rr(14, 28), d: rr(13, 17), f: rr(3, 7) | 0, st: q < .55 ? 1 : 0, set: 0, gap: q < .7 ? 0 : 5 }; }); } }
// farms and villas along the country roads
for (const e of edges) if (['main', 'pass', 'highway'].includes(e.type)) for (const g of [-1, 1]) place(e, g, e.t0 + 20, e.len - e.t1 - 20, () => { if (rnd() < .93) return null; return { w: rr(10, 17), d: rr(9, 12), f: rr(1.6, 3.4) | 0, st: rnd() < .7 ? 4 : 0, set: rr(9, 26), gap: 20, slope: 3.2 }; });
for (const b of B) { // level the ground under each house
  const [x, z, , r, w, d] = b, y = b[2]; }
log(B.length, 'buildings');

// courtyards: grass and gardens inside the city blocks, paving only near streets and yards
for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { const x = -HALF + (i + .5) * 8, z = -HALF + (j + .5) * 8, k = j * M + i; if (ctl[k * 4 + 2] < 128 && z < 1560 && rdAt(x, z) > 13 && !inLand(x, z, 12)) { ctl[k * 4 + 2] = 0; continue; } if (ctl[k * 4 + 2] < 128 || z > 1500 || inLand(x, z, 12) || Math.abs(x + 125) < 62 && Math.abs(z - 1330) < 62) continue; if (rdAt(x, z) > (x < -512 || x > 1014 || z < 688 ? 5 : 27)) { ctl[k * 4 + 2] = 0; ctl[k * 4] = 40; } }

/* ---------- trees, bushes rows ---------- */
log('trees'); const TR = []; // x,z,type,scale,rot,tint   0 oak 1 oak2 2 birch 3 fir 4 fir2 5 umbrella pine 6 cypress 7 palm 8 vine
const occAt = (x, z) => occ[oi(z) * ON + oi(x)], clearOf = (x, z, r) => { for (let a = 0; a < 6; a++) if (occAt(x + r * Math.cos(a), z + r * Math.sin(a)) === 1) return false; return occAt(x, z) !== 1; };
const S = 8.4; for (let z = -HALF + 4; z < HALF - 4; z += S) for (let x = -HALF + 4; x < HALF - 4; x += S) {
  const px = x + rr(-3.6, 3.6), pz = z + rr(-3.6, 3.6), f = densAt(px, pz), q = rnd(); const d = rdAt(px, pz); if (d < 3.2) continue; const near = d < 45 ? 1 : .62; if (q > f * near * .92 + (f > .02 ? 0 : 0)) { if (!(f < .05 && rnd() < .006 && inCity(px, pz) < .1)) continue; }
  const h = at(H, px, pz), s = slope(px, pz); if (h < 4 || s > 1.05 || (lakeE(px, pz) < 1.04) || riverDist(px, pz)[0] < 20 || !clearOf(px, pz, 2.5)) continue; if (Math.max(Math.abs(px + 1735) - 660, Math.abs(pz - 1062) - 80) < 0) continue; if (Math.hypot((px - 2000) * .95, (pz - 890) * 1.25) < 520 && d < 24) continue;
  const alt = h + 70 * noise(px * .004, pz * .004), fir = ss(120, 260, alt) * .97 + .06, u = rnd(), pat = noise(px * .008 + 9, pz * .008); let t; if (u < fir) t = rnd() < .5 ? 3 : 4; else if (h < 45 && coastAt(px) - pz < 520) t = 5; else if (pat > .28) t = 2; else t = rnd() < .5 ? 0 : 1;
  const sc = (t === 3 || t === 4 ? rr(.75, 1.35) * (1 - .35 * ss(380, 560, alt)) : rr(.75, 1.2)); TR.push([px, pz, t, sc, rnd(), t < 3 && noise(px * .012, pz * .012 + 80) > .18 ? rr(.35, 1) : rr(0, .25)]);
}
const rowAlong = (e, side, off, step, t, sc, skip = 0) => { for (let s = e.t0 + 8; s < e.len - e.t1 - 8; s += step) { if (rnd() < skip) continue; const i = clamp(Math.round(s / e.ds), 0, e.p.length - 1), x = e.p[i][0] + e.n[i][0] * side * off, z = e.p[i][1] + e.n[i][1] * side * off; TR.push([x, z, t, sc * rr(.88, 1.12), rnd(), rnd() * .2]); } };
for (const e of edges) { const R = ROAD[e.type]; if (e.type === 'prom') { rowAlong(e, 1, R.hw + 1.3, 15, 7, 1); rowAlong(e, -1, R.hw + 1.3, 15, 7, 1); } if (e.type === 'avenue') { rowAlong(e, 1, R.hw + 1.4, 17, e.a === 'c30' || e.b[0] === 'p' ? 7 : 1, .62); rowAlong(e, -1, R.hw + 1.4, 17, e.b[0] === 'p' ? 7 : 1, .62); } if (e.type === 'city' && rnd() < .5) rowAlong(e, rnd() < .5 ? 1 : -1, R.hw + 1.1, 21, 0, .45, .2); if (e.type === 'main' && (/^E|^c62/.test(e.a) || e.a === 'A1') && e.b !== 'T0') for (const g of [-1, 1]) rowAlong(e, g, R.hw + 4.2, 13, 6, 1, .12); }
for (const [cx, cz, w, d] of reserve) for (let k = 0; k < 46; k++) { const x = cx + rr(-w, w), z = cz + rr(-d, d); if (cx < 0 ? 0 : occAt(x, z) === 2) TR.push([x, z, rnd() < .3 ? 5 : rnd() * 3 | 0, rr(.6, .9), rnd(), rnd() * .4]); }
for (let z = 690; z < 1500; z += 11) for (let x = -520; x < 1010; x += 11) { const px = x + rr(-4, 4), pz = z + rr(-4, 4); if (ctl[(clamp((pz + HALF) / 8 | 0, 0, M - 1) * M + clamp((px + HALF) / 8 | 0, 0, M - 1)) * 4] !== 40 || rnd() < .45 || !clearOf(px, pz, 3.5) || rdAt(px, pz) < 27) continue; TR.push([px, pz, rnd() < .16 ? 6 : rnd() * 3 | 0, rr(.55, .9), rnd(), rnd() * .6]); }
// vineyards: rows on the field patches
for (let z = 150; z < 1500; z += 2.6 * 1) for (let x = 1150; x < 2900; x += 2.2) { if (Math.round(z / 2.6) % 1) continue; if (fieldAt(x, z) < .55 || rdAt(x, z) < 7 || occAt(x, z) === 1) continue; TR.push([x, z, 8, rr(.85, 1.15), .25, rnd() * .5]); }
log(TR.length, 'trees', [...Array(9)].map((_, t) => TR.filter(q => q[2] === t).length).join(' '));

/* ---------- rocks and cliffs ---------- */
const RK = []; // x,y,z,type,scale,rot,tilt   0 cliffA 1 cliffB 2 cliffC 3.. boulders
for (const e of edges) { const R = ROAD[e.type]; if (!R.rails) continue; for (const g of [-1, 1]) { let s = e.t0 + 14; while (s < e.len - e.t1 - 14) { const i = Math.round(s / e.ds), fl = e.f[i], wall = fl & (g > 0 ? FL.wallR : FL.wallL); const [x, z] = e.p[i], n = e.n[i], o = d => [x + n[0] * g * (R.hw + d), z + n[1] * g * (R.hw + d)];
  if (wall) { const bank = at(H, ...o(12)) - e.h[i]; if (bank > 4.2 && rnd() < .8) { const t = bank > 7.5 ? (rnd() < .55 ? 0 : 1) : 2, wd = [19, 10, 5][t], hgt = [7, 10, 3.6][t], sc = clamp(bank / hgt * rr(.9, 1.15), .7, t === 2 ? 2.1 : 1.45), p = o([3.6, 4.4, 2.4][t] * sc + 1); RK.push([p[0], e.h[i] - .8, p[1], t, sc, Math.atan2(-n[0] * g, -n[1] * g) + rr(-.18, .18), 0]); s += wd * sc * .72; continue; } const p = o(rr(2.6, 6)); RK.push([p[0], at(H, ...p) - .15, p[1], 3 + (rnd() * 6 | 0), rr(.5, 1.5), rnd() * 6.28, rr(-.3, .3)]); s += rr(4, 11); } else { if (rnd() < .22 && e.type === 'pass') { const p = o(rr(2.8, 9)); RK.push([p[0], at(H, ...p) - .15, p[1], 3 + (rnd() * 6 | 0), rr(.4, 1.1), rnd() * 6.28, rr(-.3, .3)]); } s += 9; } } } }
for (let k = 0; k < 9000; k++) { const x = rr(-HALF + 20, HALF - 20), z = rr(-HALF + 20, HALF - 20), s = slope(x, z), h = at(H, x, z), d = rdAt(x, z), shore = h > -.5 && h < 3 && x > 1200 || Math.abs(h - LAKE) < 1 && lakeE(x, z) < 1.15; if (d < 5 || inCity(x, z) > .05 || h < -1 || occAt(x, z)) continue; if (shore ? rnd() < .9 : s > .42 && s < 1.5 && rnd() < .5) RK.push([x, h - .3, z, 3 + (rnd() * 6 | 0), shore ? rr(.8, 2.4) : rr(.7, 2.8), rnd() * 6.28, rr(-.3, .3)]); }
log(RK.length, 'rocks');

/* ---------- horizon maps for far shadows, ambient occlusion ---------- */
const HM = 512, hor = new Uint8Array(HM * HM * 4); { const dirs = [[.93, -.36], [.2, .98], [-.94, .34]]; for (let j = 0; j < HM; j++) for (let i = 0; i < HM; i++) { const x = -HALF + (i + .5) * 12, z = -HALF + (j + .5) * 12, h = at(H, x, z) + 1.5; for (let q = 0; q < 3; q++) { let m = 0; for (let d = 14; d < 1500; d *= 1.12) { const s = (at(H, x + dirs[q][0] * d, z + dirs[q][1] * d) - h) / d; if (s > m) m = s; } hor[(j * HM + i) * 4 + q] = clamp(Math.atan(m) / 1.2) * 255; } let a = 0; for (let k = 0; k < 8; k++) { const cx = Math.cos(k * .785), cz = Math.sin(k * .785); let m = 0; for (const d of [10, 24, 50, 100]) m = Math.max(m, (at(H, x + cx * d, z + cz * d) - h) / d); a += Math.atan(m); } hor[(j * HM + i) * 4 + 3] = 255 * clamp(1 - a / 8 / 1.1); } }

/* ---------- distant backdrop 24 km ---------- */
const FN = 257, far = new Int16Array(FN * FN); for (let j = 0; j < FN; j++) for (let i = 0; i < FN; i++) { const x = -14000 + i * 28000 / (FN - 1), z = -14000 + j * 28000 / (FN - 1); let h; const inside = Math.abs(x) < HALF - 90 && Math.abs(z) < HALF - 90; const sea = ss(1500, 2600, z - ss(3000, 7000, Math.abs(x)) * 5200 * (x < 0 ? .9 : 1)); const R = Math.max(Math.abs(x), Math.abs(z)); h = 60 + 1900 * ss(2600, 9000, R) * ridge(x * .00021 + 5, z * .00021 + 2, 7) + 300 * fbm(x * .0005, z * .0005, 5) * ss(3000, 6000, R) + 180 * ss(3000, 5000, -z) + 700 * ridge(x * .0008, z * .0008) * ss(3200, 5200, Math.max(-z, Math.abs(x) - 800)); h = lerp(h, -60, sea); const od = Math.max(Math.abs(x) - HALF, Math.abs(z) - HALF); if (!inside && od < 2600) { let e = 0, w = 0; const rr = Math.max(0, od) * .55; for (let a = -4; a <= 4; a++) for (let c = -1; c <= 1; c++) { const q = 1 - Math.abs(a) / 5; e += q * at(H, clamp(x + a * rr * .25, -HALF, HALF - 5), clamp(z + (Math.abs(x) > HALF ? a : c) * rr * .25, -HALF, HALF - 5)); w += q; } h = lerp(e / w + ss(0, 700, od) * 220 * (ridge(x * .0012 + 3, z * .0012 + 9) - .35) * ss(90, 300, e / w), h, ss(150, 2600, od)); } far[j * FN + i] = inside ? -400 : h; }

/* ---------- write ---------- */
log('write'); fs.mkdirSync(OUT, { recursive: true }); const put = (n, b) => { const z = typeof b === 'string' ? b : packBytes(b); fs.writeFileSync(OUT + n + '.json', z); log(n, (z.length / 1024 | 0) + ' KB'); };
{ const q = new Uint16Array(N * N); for (let k = 0; k < N * N; k++) q[k] = clamp(Math.round((H[k] + 64) / .025), 0, 65535); const o = Buffer.alloc(N * N * 2); let k = 0; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++, k++) { const a = i ? q[k - 1] : 0, b = j ? q[k - N] : 0, c = i && j ? q[k - N - 1] : 0, d = (q[k] - (i && j ? a + b - c : i ? a : b)) & 65535, zz = ((d << 1) ^ (d & 32768 ? 65535 : 0)) & 65535; o[k] = zz & 255; o[N * N + k] = zz >> 8; } put('height', o); }
put('ctl', Buffer.from([0, 1, 2, 3].flatMap(c => { const o = new Uint8Array(M * M); let p = 0; for (let k = 0; k < M * M; k++) { const v = ctl[k * 4 + c]; o[k] = v - p; p = v; } return [...o]; })));
put('horizon', Buffer.from([0, 1, 2, 3].flatMap(c => { const o = new Uint8Array(HM * HM); let p = 0; for (let k = 0; k < HM * HM; k++) { const v = hor[k * 4 + c]; o[k] = v - p; p = v; } return [...o]; })));
put('far', Buffer.from(far.buffer));
TR.sort((a, b) => ((a[1] / 128 | 0) - (b[1] / 128 | 0)) || a[0] - b[0]); { const n = TR.length, o = Buffer.alloc(n * 8); TR.forEach(([x, z, t, s, r, c], i) => { o.writeUInt16LE(clamp(Math.round((x + HALF) * 10), 0, 65535), i * 2); o.writeUInt16LE(clamp(Math.round((z + HALF) * 10), 0, 65535), n * 2 + i * 2); o[n * 4 + i] = t; o[n * 5 + i] = clamp(s * 100, 0, 255); o[n * 6 + i] = r * 255; o[n * 7 + i] = clamp(c) * 255; }); put('trees', o); }
const r1 = v => +v.toFixed(1), r2 = v => +v.toFixed(2), r3 = v => +v.toFixed(3);
const world = { size: HALF * 2, n: N, cell: CELL, h0: -64, hs: .025, ctl: M, hor: HM, far: [FN, 28000], lake: { level: LAKE, x: LC.x, z: LC.z, a: LC.a, b: LC.b }, river: RIVER.map((p, i) => [...p, r2(riverLevel(i / (RIVER.length - 1)))]),
  nodes: Object.values(nodes).map(n => ({ id: n.id, x: r2(n.x), z: r2(n.z), y: r2(n.y), arms: n.arms.map(a => [a.k, a.end, r3(a.a), r2(a.t)]) })),
  edges: edges.map(e => ({ a: e.a, b: e.b, t: e.type, len: r2(e.len), t0: r2(e.t0), t1: r2(e.t1), p: e.p.flatMap(([x, z], i) => [r2(x), r2(e.h[i]), r2(z)]), f: [...e.f] })), buildings: B.map(b => [r1(b[0]), r1(b[1]), r2(b[2]), r3(b[3]), r1(b[4]), r1(b[5]), b[6], b[7], b[8], r2(b[9])]), land: land.map(l => ({ ...l, x: r2(l.x), z: r2(l.z), y: r2(l.y), rot: r3(l.rot) })), rocks: RK.filter(r => !inLand(r[0], r[2], 5)).map(r => [r1(r[0]), r1(r[1]), r1(r[2]), r[3], r2(r[4]), r2(r[5]), r2(r[6])]) };
put('world', JSON.stringify(world));

/* ---------- minimap relief ---------- */
if (sharp) {
  const Q = 1024, im = Buffer.alloc(Q * Q * 3); for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) { const x = -HALF + (i + .5) * 6, z = -HALF + (j + .5) * 6, h = at(H, x, z), sh = clamp(.5 + ((at(H, x - 6, z) - at(H, x + 6, z)) * .6 + (at(H, x, z - 6) - at(H, x, z + 6)) * .8) * .05, .15, 1); const lake = h < LAKE && lakeE(x, z) < 1.04, w = h < 0 || lake || riverDist(x, z)[0] < 13 && riverDist(x, z)[1] < 1; const f = densAt(x, z), c = inCity(x, z); let col = [52, 60, 62].map((v, q) => lerp(lerp(v, [38, 54, 46][q], f), [70, 74, 78][q], c)); col = col.map(v => v * (.55 + .95 * sh)); if (h > 480) col = col.map(v => lerp(v, 150, ss(480, 700, h) * .7)); const iv = 25, ct = Math.abs(((h / iv) % 1 + 1) % 1 - .5) > .5 - Math.min(.2, .7 / (slope(x, z) * 14 + 1.4)); if (ct && c < .3) col = col.map(v => v * 1.16 + 3); if (w) { const s = clamp(-(lake ? h - LAKE : h) / 20); col = [44 - 16 * s, 96 - 26 * s, 104 - 22 * s]; } im.set(col.map(v => clamp(v, 0, 255)), (j * Q + i) * 3); }
  await sharp(im, { raw: { width: Q, height: Q, channels: 3 } }).webp({ quality: 80 }).toFile(OUT + 'map.webp');
  if (process.argv[2]) { const col = { pass: '#ffd36b', main: '#fff', highway: '#ff8d4a', city: '#cde', avenue: '#fff', village: '#e8c8a0', prom: '#9ff', track: '#f55', dirt: '#b98', runway: '#aaa' }; const sc = Q / (HALF * 2), px = v => ((v + HALF) * sc).toFixed(1); const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Q}" height="${Q}">` + edges.map(e => `<polyline fill="none" stroke="${col[e.type]}" stroke-width="${ROAD[e.type].hw * 2 * sc + .8}" points="${e.p.map(p => px(p[0]) + ',' + px(p[1])).join(' ')}"/>` + e.p.map((p, i) => e.f[i] & 16 ? `<circle cx="${px(p[0])}" cy="${px(p[1])}" r="2" fill="#f0f"/>` : '').join('')).join('') + B.map(b => `<rect x="${-b[4] / 2 * sc}" y="${-b[5] / 2 * sc}" width="${b[4] * sc}" height="${b[5] * sc}" fill="${['#e9a', '#adf', '#3cf', '#9ab', '#fa6', '#777'][b[7]]}" transform="translate(${px(b[0])} ${px(b[1])}) rotate(${-b[3] * 57.3})"/>`).join('') + RK.filter(r => r[3] < 3).map(r => `<circle cx="${px(r[0])}" cy="${px(r[2])}" r="1.2" fill="#0f0"/>`).join('') + Object.values(nodes).map(n => `<text x="${px(n.x)}" y="${px(n.z)}" font-size="9" fill="#ff0">${/^[cp]\d/.test(n.id) ? '' : n.id + ' ' + n.y.toFixed(0)}</text>`).join('') + '</svg>'; await sharp(OUT + 'map.webp').composite([{ input: Buffer.from(svg) }]).png().toFile(process.argv[2]); }
}
log('done');
