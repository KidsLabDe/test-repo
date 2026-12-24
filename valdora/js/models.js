// GLB loading. Embedded pictures go through <img>, because strict page rules (CSP connect-src) forbid fetching blob: URLs.
import { TextureLoader } from 'three'; import { GLTFLoader } from '../vendor/GLTFLoader.js'; import { loadBuffer } from './util.js';
const L = new GLTFLoader(); L.register(parser => { parser.textureLoader = new TextureLoader(); return { name: 'valdora_images' }; });
export const loadModel = url => loadBuffer(url).then(b => L.parseAsync(b, ''));
