// Models: glTF with its geometry as base64 in one JSON file, pictures beside it (made by tools/pack.mjs).
// Pictures go through <img>, because strict page rules (CSP connect-src) forbid fetching blob: URLs.
import { TextureLoader } from '../vendor/three.module.min.js'; import { GLTFLoader } from '../vendor/GLTFLoader.js'; import { loadJson, base64 } from './util.js';
const L = new GLTFLoader(); L.register(parser => { const t = parser.textureLoader = new TextureLoader(); t.setCrossOrigin(undefined); return { name: 'valdora_images' }; });
export async function loadModel(url) {
  const { gltf, bin } = await loadJson(url), geo = base64(bin), txt = new TextEncoder().encode(JSON.stringify(gltf)), jl = txt.length + 3 & ~3, buf = new ArrayBuffer(28 + jl + geo.length), v = new DataView(buf), b = new Uint8Array(buf);
  [0x46546C67, 2, buf.byteLength, jl, 0x4E4F534A].forEach((x, i) => v.setUint32(i * 4, x, true)); b.fill(32, 20, 20 + jl); b.set(txt, 20); v.setUint32(20 + jl, geo.length, true); v.setUint32(24 + jl, 0x004E4942, true); b.set(geo, 28 + jl); // GLB container
  return L.parseAsync(buf, url.slice(0, url.lastIndexOf('/') + 1));
}
