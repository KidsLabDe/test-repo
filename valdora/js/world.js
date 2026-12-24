// World data: heightmap, road network, spatial queries for physics, collision shapes.
import { gunzip, clamp, lerp, smooth } from './util.js';
import { ROAD, FLAG } from './roadtypes.js';

export const W = { ready: false };
const undelta = (b, n, ch) => { const o = new Uint8Array(n * n * ch); let q = 0; for (let c = 0; c < ch; c++) { let p = 0; for (let k = 0; k < n * n; k++) { p = (p + b[q++]) & 255; o[k * ch + c] = p; } } return o; };

export async function loadWorld(base) {
  const [hb, cb, ob, fb, tb, wb] = await Promise.all(['height', 'ctl', 'horizon', 'far', 'trees', 'world'].map(n => gunzip(base + n + '.bin')));
  const w = JSON.parse(new TextDecoder().decode(wb)); Object.assign(W, w); const N = w.n; W.half = w.size / 2;
  const q = new Uint16Array(N * N), H = W.H = new Float32Array(N * N); let k = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++, k++) { const z = hb[k] | hb[N * N + k] << 8, d = (z >>> 1) ^ -(z & 1); const a = i ? q[k - 1] : 0, b = j ? q[k - N] : 0, c = i && j ? q[k - N - 1] : 0; q[k] = (i && j ? a + b - c : i ? a : b) + d; H[k] = w.h0 + q[k] * w.hs; }
  W.ctlMap = undelta(cb, w.ctl, 4); W.horMap = undelta(ob, w.hor, 4); W.farH = new Int16Array(fb.buffer, fb.byteOffset, w.far[0] ** 2);
  const n = tb.length / 8, u16 = new Uint16Array(tb.buffer.slice(tb.byteOffset, tb.byteOffset + n * 4)); W.trees = { n, x: u16.subarray(0, n), z: u16.subarray(n, 2 * n), t: tb.subarray(n * 4, n * 5), s: tb.subarray(n * 5, n * 6), r: tb.subarray(n * 6, n * 7), c: tb.subarray(n * 7, n * 8) };
  prepareRoads(); buildColliders(); W.ready = true;
}

/* ---------- terrain height ---------- */
// fine bumps away from roads; the terrain shader adds exactly the same noise
export function bumps(x, z) { const n = W.noise; if (!n) return 0; const N = W.n, i = clamp((x + W.half) / W.cell | 0, 0, N - 1), j = clamp((z + W.half) / W.cell | 0, 0, N - 1), rd = W.roadDist[j * N + i] / 10; if (rd < 5) return 0; const m = smooth(5, 20, rd) * (1 - ctlAt(x, z, 2)); if (m <= 0) return 0; const u = ((x / 88 * 256 - .5) % 256 + 256) % 256, v = ((z / 88 * 256 - .5) % 256 + 256) % 256, a = u | 0, b = v | 0, c = (a + 1) & 255, d = (b + 1) & 255, f = u - a, g = v - b, q = (p, r) => n[(r * 256 + p) * 4 + 1]; return m * 1.1 * (lerp(lerp(q(a, b), q(c, b), f), lerp(q(a, d), q(c, d), f), g) / 255 - .5); }
export const terrainY = (x, z) => baseY(x, z) + bumps(x, z);
export function baseY(x, z) { const N = W.n, u = clamp((x + W.half) / W.cell, 0, N - 1.001), v = clamp((z + W.half) / W.cell, 0, N - 1.001), i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * N + i, H = W.H; return (H[k] * (1 - a) + H[k + 1] * a) * (1 - b) + (H[k + N] * (1 - a) + H[k + N + 1] * a) * b; }
export function ctlAt(x, z, c) { const M = W.ctl, i = clamp((x + W.half) / 8 | 0, 0, M - 1), j = clamp((z + W.half) / 8 | 0, 0, M - 1); return W.ctlMap[(j * M + i) * 4 + c] / 255; }
export function lakeE(x, z) { const l = W.lake; return Math.hypot((x - l.x) / l.a, (z - l.z) / l.b); }
export function waterY(x, z) { // water level at a spot, -1e9 when dry land
  const h = terrainY(x, z); if (h < W.lake.level && lakeE(x, z) < 1.3) return W.lake.level; const R = W.river; for (let i = 1; i < R.length; i++) { const a = R[i - 1], b = R[i], dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)); if (Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) < 22) { const y = lerp(a[2], b[2], t); return h < y ? y : -1e9; } } return h < 0 ? 0 : -1e9;
}

/* ---------- roads ---------- */
const GC = 24; let GN = 0; const key = (x, z) => ((z + W.half) / GC | 0) * GN + ((x + W.half) / GC | 0);
function prepareRoads() {
  GN = Math.ceil(W.size / GC); const grid = W.grid = new Map(), RD = W.roadDist = new Uint8Array(W.n * W.n).fill(255); // distance to asphalt edge, 0.1 m steps
  W.nodeById = Object.fromEntries(W.nodes.map((n, i) => (n.i = i, [n.id, n])));
  W.edges.forEach((e, k) => {
    const n = e.p.length / 3; e.k = k; e.n = n; e.ds = e.len / (n - 1); e.R = ROAD[e.t]; e.tx = new Float32Array(n); e.tz = new Float32Array(n); e.cv = new Float32Array(n);
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); let dx = e.p[b * 3] - e.p[a * 3], dz = e.p[b * 3 + 2] - e.p[a * 3 + 2]; const l = Math.hypot(dx, dz) || 1; e.tx[i] = dx / l; e.tz[i] = dz / l; }
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 3), b = Math.min(n - 1, i + 3); e.cv[i] = (e.tx[a] * e.tz[b] - e.tz[a] * e.tx[b]) / ((b - a) * e.ds); }
    const r = e.R.hw + e.R.sw + 2.2; for (let i = 0; i < n - 1; i++) { const x0 = Math.min(e.p[i * 3], e.p[i * 3 + 3]) - r, x1 = Math.max(e.p[i * 3], e.p[i * 3 + 3]) + r, z0 = Math.min(e.p[i * 3 + 2], e.p[i * 3 + 5]) - r, z1 = Math.max(e.p[i * 3 + 2], e.p[i * 3 + 5]) + r; for (let gz = (z0 + W.half) / GC | 0; gz <= ((z1 + W.half) / GC | 0); gz++) for (let gx = (x0 + W.half) / GC | 0; gx <= ((x1 + W.half) / GC | 0); gx++) { const q = gz * GN + gx; let c = grid.get(q); if (!c) grid.set(q, c = []); c.push(k, i); } }
    const hw = e.R.hw, C = W.cell; for (let i = 0; i < n; i++) { const x = e.p[i * 3], z = e.p[i * 3 + 2], R = hw + 22, i0 = Math.max(0, Math.ceil((x - R + W.half) / C)), i1 = Math.min(W.n - 1, (x + R + W.half) / C | 0), j0 = Math.max(0, Math.ceil((z - R + W.half) / C)), j1 = Math.min(W.n - 1, (z + R + W.half) / C | 0); for (let b = j0; b <= j1; b++) for (let a = i0; a <= i1; a++) { const d = (Math.hypot(a * C - W.half - x, b * C - W.half - z) - hw) * 10, q = b * W.n + a; if (d < RD[q]) RD[q] = d < 0 ? 0 : d; } }
  });
  // junction outlines (used for meshes and for driving over the corners)
  for (const n of W.nodes) {
    const A = n.arms.map(([k, end, a, t]) => { const e = W.edges[k], N = e.n; const s = t / e.ds, i = Math.min(N - 2, s | 0), f = s - i, g = j => end ? N - 1 - j : j; const p = j => [e.p[g(j) * 3], e.p[g(j) * 3 + 2]], sg = end ? -1 : 1; const P = p(i), Q = p(i + 1), c = [lerp(P[0], Q[0], f), lerp(P[1], Q[1], f)], ti = g(i); const d = [e.tx[ti] * sg, e.tz[ti] * sg]; return { e, end, t, c, d, hw: e.R.hw, sw: e.R.sw, L: [c[0] + d[1] * e.R.hw, c[1] - d[0] * e.R.hw], Rr: [c[0] - d[1] * e.R.hw, c[1] + d[0] * e.R.hw] }; });
    n.A = A; n.corners = []; n.poly = []; if (A.length < 2) continue;
    // arms are sorted by angle; walk from the +angle side of one arm to the -angle side of the next
    for (let i = 0; i < A.length; i++) { const a = A[i], b = A[(i + 1) % A.length], p = a.Rr, q = b.L; const cr = a.d[0] * b.d[1] - a.d[1] * b.d[0]; let m; const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2; if (Math.abs(cr) > .2) { const s = ((q[0] - p[0]) * b.d[1] - (q[1] - p[1]) * b.d[0]) / cr; m = [p[0] + a.d[0] * s, p[1] + a.d[1] * s]; if (s > 2 || Math.hypot(m[0] - mx, m[1] - mz) > 40) m = [mx, mz]; } else m = [mx, mz]; const pts = []; for (let k = 0; k <= 10; k++) { const t = k / 10, u = 1 - t; pts.push([u * u * p[0] + 2 * u * t * m[0] + t * t * q[0], u * u * p[1] + 2 * u * t * m[1] + t * t * q[1]]); } n.corners.push({ a, b, pts, sw: Math.min(a.sw, b.sw), walk: a.sw > 0 && b.sw > 0 }); n.poly.push(...pts); }
    n.rad = Math.max(...n.poly.map(p => Math.hypot(p[0] - n.x, p[1] - n.z)));
  }
}
const inPoly = (P, x, z) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if (P[i][1] > z !== P[j][1] > z && x < (P[j][0] - P[i][0]) * (z - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };

// nearest road point: fills `o` with edge, index, lateral offset, along distance
export function nearestRoad(x, z, o = {}, yRef = 1e9) {
  o.e = null; o.d = 1e9; const c = W.grid.get(key(x, z)); if (!c) return o;
  for (let q = 0; q < c.length; q += 2) { const e = W.edges[c[q]], i = c[q + 1], p = e.p, a = i * 3, dx = p[a + 3] - p[a], dz = p[a + 5] - p[a + 2], l2 = dx * dx + dz * dz, t = clamp(((x - p[a]) * dx + (z - p[a + 2]) * dz) / l2), px = x - p[a] - dx * t, pz = z - p[a + 2] - dz * t, d = Math.hypot(px, pz), y = lerp(p[a + 1], p[a + 4], t); if (y > yRef + 1.6) continue; const dd = d - e.R.hw * .001; if (dd < o.d) { o.d = dd; o.e = e; o.i = i; o.t = t; o.y = y; o.lat = (dx * pz - dz * px) / Math.sqrt(l2); o.s = (i + t) * e.ds; o.sl = (p[a + 4] - p[a + 1]) / Math.sqrt(l2); o.tx = dx / Math.sqrt(l2); o.tz = dz / Math.sqrt(l2); } }
  return o;
}
const tmp = {};
// ground under a point. mat: 0 asphalt 1 paving 2 dirt/verge 3 grass 4 sand 5 rock 6 snow 7 water bed
export function ground(x, z, y, out) {
  const c = W.grid.get(key(x, z)); let best = -1e9; out.mat = 3; out.road = null; out.deck = null; const lim = y + 1.3;
  if (c) for (let q = 0; q < c.length; q += 2) {
    const e = W.edges[c[q]], i = c[q + 1], p = e.p, a = i * 3, dx = p[a + 3] - p[a], dz = p[a + 5] - p[a + 2], l2 = dx * dx + dz * dz; let t = ((x - p[a]) * dx + (z - p[a + 2]) * dz) / l2; if (t < -.12 || t > 1.12) continue; t = clamp(t); const l = Math.sqrt(l2), lat = Math.abs((dx * (z - p[a + 2]) - dz * (x - p[a])) / l), hw = e.R.hw, sw = e.R.sw; if (lat > hw + (sw || 1.7)) continue;
    let h = lerp(p[a + 1], p[a + 4], t), m = e.t === 'dirt' ? 2 : 0; if (lat > hw) { if (sw) { const s = (i + t) * e.ds; if (s < e.t0 || s > e.len - e.t1) continue; h += .15 * clamp((lat - hw) / .12); m = 1; } else { h -= (lat - hw) * .28; m = 2; } } if (h > lim) continue; if (h > best) { best = h; out.mat = m; out.road = e; const s = (p[a + 4] - p[a + 1]) / l; const nl = 1 / Math.sqrt(1 + s * s); out.nx = -s * dx / l * nl; out.nz = -s * dz / l * nl; out.ny = nl; }
  }
  if (best < -1e8 || out.mat) for (const n of nodesNear(x, z)) if (n.y <= lim && Math.hypot(x - n.x, z - n.z) < n.rad && n.y > best - .2 && inPoly(n.poly, x, z)) { best = n.y; out.mat = 0; out.nx = out.nz = 0; out.ny = 1; out.road = n.A[0].e; }
  const ty = terrainY(x, z); if (ty > best + .02 || best < -1e8) { if (ty > best + .02 && !(best > -1e8 && ty < best + .25)) { best = ty; out.road = null; const s = 1.6, gx = terrainY(x + s, z) - terrainY(x - s, z), gz = terrainY(x, z + s) - terrainY(x, z - s), nl = 1 / Math.hypot(gx / (2 * s), 1, gz / (2 * s)); out.nx = -gx / (2 * s) * nl; out.nz = -gz / (2 * s) * nl; out.ny = nl; out.mat = ctlAt(x, z, 2) > .5 ? 1 : ctlAt(x, z, 3) > .4 ? 4 : ty > 520 ? 6 : nl < .72 ? 5 : ctlAt(x, z, 0) > .5 ? 2 : 3; } }
  for (const d of W.decks) { const ux = x - d.x, uz = z - d.z; if (ux * ux + uz * uz > d.r2) continue; const a = ux * d.c - uz * d.s, b = ux * d.s + uz * d.c; if (Math.abs(a) > d.hw || Math.abs(b) > d.hl) continue; const h = lerp(d.y0, d.y1, (b / d.hl + 1) / 2); if (h > best && h < y + (d.step || .9)) { best = h; const m = (d.y1 - d.y0) / (2 * d.hl), nl = 1 / Math.sqrt(1 + m * m); out.nx = -m * d.s * nl; out.nz = -m * d.c * nl; out.ny = nl; out.mat = d.mat; out.road = null; out.deck = d; } }
  out.y = best; return out;
}
// drivable platforms: piers, jetties, stunt ramps. Local z (length 2*hl) runs along (s,c); y0 at -hl, y1 at +hl
W.decks = []; export function addDeck(x, z, rot, hw, hl, y0, y1, mat = 1, step = .9) { const d = { x, z, c: Math.cos(rot), s: Math.sin(rot), rot, hw, hl, y0, y1, mat, step, r2: hw * hw + hl * hl + 1 }; W.decks.push(d); return d; }
let nodeGrid; function nodesNear(x, z) { if (!nodeGrid) { nodeGrid = new Map(); for (const n of W.nodes) if (n.poly.length) for (let gz = (n.z - 48 + W.half) / GC | 0; gz <= ((n.z + 48 + W.half) / GC | 0); gz++) for (let gx = (n.x - 48 + W.half) / GC | 0; gx <= ((n.x + 48 + W.half) / GC | 0); gx++) { const q = gz * GN + gx; let c = nodeGrid.get(q); if (!c) nodeGrid.set(q, c = []); c.push(n); } } return nodeGrid.get(key(x, z)) || none; } const none = [];

/* ---------- static colliders: circles and oriented boxes / segments in a hash grid ---------- */
const CC = 16; let CN; export const colliders = new Map();
export function addCollider(c) { // {x,z,r} circle  |  {x,z,hx,hz,c,s} box  |  {ax,az,bx,bz} wall ; y0,y1 vertical extent
  let x0, x1, z0, z1; if (c.r != null) { x0 = c.x - c.r; x1 = c.x + c.r; z0 = c.z - c.r; z1 = c.z + c.r; } else if (c.hx != null) { const a = Math.abs(c.c) * c.hx + Math.abs(c.s) * c.hz, b = Math.abs(c.s) * c.hx + Math.abs(c.c) * c.hz; x0 = c.x - a; x1 = c.x + a; z0 = c.z - b; z1 = c.z + b; } else { x0 = Math.min(c.ax, c.bx); x1 = Math.max(c.ax, c.bx); z0 = Math.min(c.az, c.bz); z1 = Math.max(c.az, c.bz); }
  for (let gz = (z0 - 1 + W.half) / CC | 0; gz <= ((z1 + 1 + W.half) / CC | 0); gz++) for (let gx = (x0 - 1 + W.half) / CC | 0; gx <= ((x1 + 1 + W.half) / CC | 0); gx++) { const q = gz * CN + gx; let l = colliders.get(q); if (!l) colliders.set(q, l = []); l.push(c); } return c;
}
export function removeCollider(c) { c.dead = true; }
const seen = new Set();
export function forColliders(x, z, r, fn) { seen.clear(); for (let gz = (z - r + W.half) / CC | 0; gz <= ((z + r + W.half) / CC | 0); gz++) for (let gx = (x - r + W.half) / CC | 0; gx <= ((x + r + W.half) / CC | 0); gx++) { const l = colliders.get(gz * CN + gx); if (l) for (const c of l) if (!c.dead && !seen.has(c)) { seen.add(c); fn(c); } } }
function buildColliders() {
  CN = Math.ceil(W.size / CC); for (const b of W.buildings) addCollider({ x: b[0], z: b[1], hx: b[4] / 2, hz: b[5] / 2, c: Math.cos(b[3]), s: Math.sin(b[3]), y0: b[9] - 3, y1: b[2] + b[6] * 3.3 + 2, kind: 'wall' });
  const T = W.trees, rad = [.42, .4, .2, .3, .26, .34, .3, .26, 0]; for (let i = 0; i < T.n; i++) { const t = T.t[i]; if (t === 8) continue; const x = T.x[i] / 10 - W.half, z = T.z[i] / 10 - W.half, y = terrainY(x, z); addCollider({ x, z, r: rad[t] * T.s[i] / 100, y0: y - 1, y1: y + 6, kind: 'tree' }); }
  for (const r of W.rocks) { if (r[3] >= 3) { if (r[4] > .7) addCollider({ x: r[0], z: r[2], r: r[4] * .85, y0: r[1] - 2, y1: r[1] + r[4] * .9, kind: 'rock' }); } else { const w = [19, 10, 5][r[3]] * r[4] * .46, d = [2.4, 2.4, 1.3][r[3]] * r[4]; addCollider({ x: r[0], z: r[2], hx: w, hz: d, c: Math.cos(r[5]), s: Math.sin(r[5]), y0: r[1] - 2, y1: r[1] + 7 * r[4], kind: 'rock' }); } }
  for (const e of W.edges) for (const [fl, g] of [[FLAG.railL, -1], [FLAG.railR, 1]]) { const o = (e.R.hw + .62) * g; for (let i = 0; i < e.n - 1; i++) if (e.f[i] & fl && e.f[i + 1] & fl) { const a = i * 3; addCollider({ ax: e.p[a] - e.tz[i] * o, az: e.p[a + 2] + e.tx[i] * o, bx: e.p[a + 3] - e.tz[i + 1] * o, bz: e.p[a + 5] + e.tx[i + 1] * o, y0: e.p[a + 1] - .6, y1: e.p[a + 1] + .95, kind: 'rail' }); } }
}

/* ---------- route finding on the road graph (for GPS, police, missions) ---------- */
export function route(ax, az, bx, bz) {
  const A = nearAny(ax, az), B = nearAny(bx, bz); if (!A || !B) return null; const dist = new Map(), prev = new Map(), open = []; const push = (n, d, p) => { if (d < (dist.get(n) ?? 1e9)) { dist.set(n, d); prev.set(n, p); open.push([d, n]); } };
  const cost = e => e.len / Math.max(6, e.R.v || 5); const na = [W.nodeById[A.e.a], W.nodeById[A.e.b]], nb = [W.nodeById[B.e.a], W.nodeById[B.e.b]]; if (A.e === B.e) { const p = [], s = A.i <= B.i ? 1 : -1; for (let i = A.i; i !== B.i + s; i += s) p.push([A.e.p[i * 3], A.e.p[i * 3 + 2]]); p.push([bx, bz]); return p; }
  push(na[0], cost(A.e) * A.s / A.e.len, null); push(na[1], cost(A.e) * (1 - A.s / A.e.len), null);
  while (open.length) { let m = 0; for (let i = 1; i < open.length; i++) if (open[i][0] < open[m][0]) m = i; const [d, n] = open.splice(m, 1)[0]; if (d > dist.get(n)) continue; for (const [k, end] of n.arms) { const e = W.edges[k]; if (e.t === 'track' || e.a === e.b) continue; push(W.nodeById[end ? e.a : e.b], d + cost(e), [n, e, end]); } }
  const f0 = (dist.get(nb[0]) ?? 1e9) + cost(B.e) * B.s / B.e.len, f1 = (dist.get(nb[1]) ?? 1e9) + cost(B.e) * (1 - B.s / B.e.len); let n = f0 < f1 ? nb[0] : nb[1]; const legs = []; let q = prev.get(n); const first = []; while (q) { legs.unshift([q[1], q[2]]); n = q[0]; q = prev.get(n); }
  const out = []; const seg = (e, i0, i1) => { const s = i0 <= i1 ? 1 : -1; for (let i = i0; i !== i1 + s; i += s) out.push([e.p[i * 3], e.p[i * 3 + 2]]); }; seg(A.e, A.i, n === na[0] ? 0 : A.e.n - 1); for (const [e, end] of legs) end ? seg(e, e.n - 1, 0) : seg(e, 0, e.n - 1); seg(B.e, f0 < f1 ? 0 : B.e.n - 1, B.i); out.push([bx, bz]); return out;
}
export function nearAny(x, z, types) { let b = 1e18, r = null; for (const e of W.edges) { if (types ? !types.includes(e.t) : e.t === 'track') continue; for (let i = 0; i < e.n; i += 2) { const d = (e.p[i * 3] - x) ** 2 + (e.p[i * 3 + 2] - z) ** 2; if (d < b) { b = d; r = { e, i, s: i * e.ds, d: 0 }; } } } if (r) r.d = Math.sqrt(b); return r; }
export function placeName(x, z) {
  if (ctlAt(x, z, 2) > .5 && z > 640 && x > -620 && x < 1120) return x > 150 && x < 800 && z < 1240 ? 'Centro' : x < -60 && z > 1200 ? 'Porto Vecchio' : z > 1480 ? 'Lungomare' : 'Porto Valdora';
  if (z > 1500 && x < -700) return 'Spiaggia Ovest'; if (z > 1400 && x > 1100) return 'Costa Alta'; if (x < -980 && z > 860 && z < 1300 && x > -2420) return 'Aeroclub Valdora'; if (Math.hypot(x - 2000, (z - 890) * 1.25) < 640) return 'Autodromo Valdora';
  if (z < -1900) return 'Passo del Falco'; if (z < -1120) return 'Monte Corno'; if (x < -1400 && z < -780) return 'Bellano al Lago'; if (lakeE(x, z) < 1.4) return 'Lago Chiaro'; if (x > 850 && z < -60) return 'Bosco Vecchio'; if (x > 1100) return 'Colline del Sole'; if (Math.hypot(x - 420, z + 620) < 330) return 'Borgo San Marco'; if (x < -1900) return 'Valle Ovest'; return 'Campagna';
}
