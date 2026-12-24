// Many static props: instances sit in a coarse grid, only those near the camera are uploaded.
import * as THREE from '../vendor/three.module.min.js';
import { W } from './world.js';
const C = 96;
export const scatters = [];
export class Scatter {
  constructor(scene, geo, mat, { R = 300, cast = true, receive = true, layers = null, cap = 0, color = false, attr = null, depth = null } = {}) { Object.assign(this, { scene, geo, mat, R, cast, receive, layers, cap, color, depth }); this.m = []; this.c = []; this.cells = new Map(); this.n = 0; this.px = 1e9; this.pz = 1e9; scatters.push(this); }
  add(x, y, z, rot = 0, s = 1, col = null, tilt = 0, sy = s) { const e = new THREE.Euler(tilt, rot, 0, 'YXZ'), q = new THREE.Quaternion().setFromEuler(e); return this.addM(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(s, sy, s)), col); }
  addM(M, col) { const i = this.n++; for (let k = 0; k < 16; k++) this.m.push(M.elements[k]); if (this.color) this.c.push(...(col || [1, 1, 1])); const key = ((M.elements[14] + W.half) / C | 0) * 100 + ((M.elements[12] + W.half) / C | 0); let l = this.cells.get(key); if (!l) this.cells.set(key, l = []); l.push(i); return i; }
  done() { this.m = new Float32Array(this.m); let mx = 1; const r = Math.ceil(this.R / C); for (const k of this.cells.keys()) { let s = 0; for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) s += this.cells.get(k + j * 100 + i)?.length || 0; if (s > mx) mx = s; } this.mesh = new THREE.InstancedMesh(this.geo, this.mat, this.cap || Math.min(this.n || 1, mx + 4)); this.mesh.frustumCulled = false; this.mesh.castShadow = this.cast; this.mesh.receiveShadow = this.receive; if (this.layers) this.mesh.layers = this.layers; if (this.depth) this.mesh.customDepthMaterial = this.depth; if (this.color) this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.mesh.instanceMatrix.count * 3), 3); this.mesh.count = 0; this.scene.add(this.mesh); return this; }
  set(i, M) { M.toArray(this.m, i * 16); this.px = 1e9; }
  update(x, z, fx, fz, force) { // fx,fz: view direction, instances behind the camera are skipped unless close
    if (!this.mesh) return; const d = Math.hypot(x - this.px, z - this.pz), t = fx * (this.fx || 0) + fz * (this.fz || 0); if (!force && d < 6 && t > .985) return; this.px = x; this.pz = z; this.fx = fx; this.fz = fz; const R = this.R, a = this.mesh.instanceMatrix.array, c = this.mesh.instanceColor?.array, m = this.m, cap = this.mesh.instanceMatrix.count; let n = 0; const gx = (x + W.half) / C | 0, gz = (z + W.half) / C | 0, r = Math.ceil(R / C);
    for (let j = gz - r; j <= gz + r; j++) for (let i = gx - r; i <= gx + r; i++) { const l = this.cells.get(j * 100 + i); if (!l) continue; const cx = (i + .5) * C - W.half - x, cz = (j + .5) * C - W.half - z, cd = Math.hypot(cx, cz); if (cd > R + 70 || cd > 150 && (cx * fx + cz * fz) / cd < .25) continue; for (const q of l) { const o = q * 16; if (n >= cap) break; for (let k = 0; k < 16; k++) a[n * 16 + k] = m[o + k]; if (c) { c[n * 3] = this.c[q * 3]; c[n * 3 + 1] = this.c[q * 3 + 1]; c[n * 3 + 2] = this.c[q * 3 + 2]; } n++; } }
    this.mesh.count = n; this.mesh.visible = n > 0; this.mesh.instanceMatrix.clearUpdateRanges(); this.mesh.instanceMatrix.addUpdateRange(0, n * 16); this.mesh.instanceMatrix.needsUpdate = true; if (c) this.mesh.instanceColor.needsUpdate = true;
  }
}
