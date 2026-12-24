// Writes game data in formats every web server and every viewer hands out: JSON and WebP.
//   node tools/pack.mjs <model.glb> <out dir>    -> <model>.json (glTF, geometry as base64) + <model>_<n>.webp
import fs from 'fs'; import path from 'path'; import { pathToFileURL } from 'url';

// runs of zeros become [0, length], the rest stays as it is; see unpack() in js/util.js
export function packBytes(b) { const o = []; for (let i = 0; i < b.length;) { if (b[i]) { o.push(b[i++]); continue; } let n = 0; while (n < 255 && i < b.length && !b[i]) { n++; i++; } o.push(0, n); } return JSON.stringify({ n: b.length, z: Buffer.from(o).toString('base64') }); }

export function packModel(file, out) {
  const d = fs.readFileSync(file), jl = d.readUInt32LE(12), g = JSON.parse(d.subarray(20, 20 + jl)), bin = d.subarray(28 + jl, 28 + jl + d.readUInt32LE(20 + jl)), name = path.basename(file, '.glb'), pic = new Map();
  (g.images || []).forEach((im, i) => { const v = g.bufferViews[im.bufferView], f = `${name}_${i}.webp`; fs.writeFileSync(path.join(out, f), bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength)); pic.set(im.bufferView, 1); g.images[i] = { uri: f, mimeType: im.mimeType }; });
  const parts = [], id = []; let at = 0; g.bufferViews = g.bufferViews.filter((v, i) => { if (pic.has(i)) return false; id[i] = parts.length; const p = bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength), pad = -v.byteLength & 3; parts.push(Buffer.concat([p, Buffer.alloc(pad)])); v.byteOffset = at; at += v.byteLength + pad; return true; });
  for (const a of g.accessors) if (a.bufferView !== undefined) a.bufferView = id[a.bufferView]; g.buffers = [{ byteLength: at }];
  fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify({ gltf: g, bin: Buffer.concat(parts).toString('base64') }));
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) packModel(process.argv[2], process.argv[3]);
