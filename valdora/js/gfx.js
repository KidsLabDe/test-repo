// Renderer: global atmosphere + cascaded shadows for every material, HDR pipeline, sky, time of day.
import * as THREE from '../vendor/three.module.min.js';
import { clamp, lerp, smooth, loadImage, makeNoise, NOISE_N } from './util.js';
import { W } from './world.js';

const V3 = THREE.Vector3, C3 = (r, g, b) => new V3(r, g, b);
/* ---------- quality ---------- */
const touch = matchMedia('(pointer:coarse)').matches || navigator.maxTouchPoints > 1 && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
export const TIERS = {
  low:    { px: 1,    msaa: 0, shadow: 1024, casc: 2, cr: [20, 95],      grid: 16, grass: 26, grassN: .4,  tree0: 22, tree1: 85,  ssr: 0,  ssao: 0, bloom: 4, rays: 0, mb: 0, tex: 512,  traffic: 9,  ped: 6 },
  medium: { px: 1.25, msaa: 2, shadow: 1024, casc: 2, cr: [22, 120],     grid: 16, grass: 36, grassN: .65, tree0: 30, tree1: 110, ssr: 14, ssao: 0, bloom: 5, rays: 1, mb: 0, tex: 512,  traffic: 14, ped: 12 },
  high:   { px: 1.5,  msaa: 4, shadow: 2048, casc: 3, cr: [13, 52, 230], grid: 32, grass: 52, grassN: 1,   tree0: 46, tree1: 150, ssr: 22, ssao: 0, bloom: 6, rays: 1, mb: 1, tex: 1024, traffic: 22, ped: 22 },
  ultra:  { px: 2,    msaa: 4, shadow: 2048, casc: 3, cr: [14, 60, 270], grid: 32, grass: 68, grassN: 1.3, tree0: 62, tree1: 190, ssr: 30, ssao: 1, bloom: 6, rays: 1, mb: 1, tex: 1024, traffic: 28, ped: 30 },
};
export const Q = { name: 'high', touch, ...TIERS.high };
export function setTier(n) { Object.assign(Q, TIERS[n], { name: n }); }

/* ---------- uniforms shared by all materials ---------- */
const U = v => ({ value: v });
export const G = {
  uTime: U(0), uSunDir: U(C3(.5, .5, .5)), uSunEl: U(.5), uHorW: U(C3(1, 0, 0)), uHor: U(null), uCtl: U(null), uLamp: U(null), uNoise: U(null), uHalf: U(3072),
  uFog: U(new THREE.Vector4(.002, .02, .0001, 0)), uFogC: U(C3(.6, .7, .8)), uFogS: U(C3(1, .8, .5)), uWet: U(.6), uNight: U(0), uWind: U(1), uRain: U(0),
  uPrev: U(null), uPrevVP: U(new THREE.Matrix4()), uPrevOn: U(0), uPrevCam: U(new V3()), uHeadP: U([new V3(), new V3()]), uHeadD: U(new V3(0, 0, 1)), uHeadI: U(0), uSurr: U(new THREE.Vector4(0, 0, 0, 0)), uSkyAmb: U(C3(1, 1, 1)),
};
const GDECL = `uniform float uTime,uSunEl,uHalf,uWet,uNight,uWind,uRain,uPrevOn,uHeadI;uniform vec3 uSunDir,uHorW,uFogC,uFogS,uPrevCam,uHeadD,uSkyAmb;uniform vec3 uHeadP[2];uniform vec4 uFog,uSurr;uniform sampler2D uHor,uCtl,uLamp,uNoise,uPrev;uniform mat4 uPrevVP;`;
export const bindG = sh => { for (const k in G) sh.uniforms[k] = G[k]; return sh; };
THREE.Material.prototype.onBeforeCompile = function (sh) { bindG(sh); };

export const GLSL_ATMOS = `
vec3 gInscatter(vec3 V){ float s=max(dot(V,uSunDir),0.); return mix(uFogC,uFogS,.40*s*s*s+.40*pow(s,24.)); }
vec3 gFog(vec3 c,vec3 wp){ vec3 V=wp-cameraPosition; float d=length(V); V/=max(d,1e-4); float b=uFog.y,k=b*V.y*d; float o=uFog.x*exp(-b*max(cameraPosition.y-uFog.w,-20.))*(abs(k)<1e-3?d:d*(1.-exp(-k))/k)+uFog.z*d; return mix(gInscatter(V),c,exp(-min(o,14.))); }
`;
/* screen-space reflections against last frame (half-res colour + linear depth) */
export const GLSL_SSR = n => `
vec4 gSSR(vec3 wp,vec3 R,float jitter,float st){ ${n ? `
  if(uPrevOn<.5||R.y<-.35) return vec4(0.); float dt=st,t=st*(.6+.9*jitter),hit=0.,t0=0.; vec2 uv; 
  for(int i=0;i<${n};i++){ vec4 q=uPrevVP*vec4(wp+R*t,1.); if(q.w<.1)break; uv=q.xy/q.w*.5+.5; if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))break; float z=textureLod(uPrev,uv,0.).a; float e=q.w-z; if(e>0.&&e<.6+dt*1.7&&z<9000.){hit=1.;break;} t0=t; t+=dt; dt*=${n > 20 ? '1.24' : '1.42'}; }
  if(hit<.5){ return vec4(0.);} float a=t0,b=t; for(int i=0;i<4;i++){ float m=(a+b)*.5; vec4 q=uPrevVP*vec4(wp+R*m,1.); uv=q.xy/q.w*.5+.5; if(q.w>textureLod(uPrev,uv,0.).a) b=m; else a=m; }
  vec2 ed=smoothstep(vec2(0.),vec2(.09),uv)*smoothstep(vec2(0.),vec2(.09),1.-uv); return vec4(min(textureLod(uPrev,uv,0.).rgb,vec3(12.)),ed.x*ed.y);` : 'return vec4(0.);'} }
`;

function installChunks() {
  const K = THREE.ShaderChunk;
  K.fog_pars_vertex = '#ifdef USE_FOG\nvarying vec3 vGW;\n#endif';
  K.fog_vertex = '#ifdef USE_FOG\nvGW=mvPosition.xyz*mat3(viewMatrix)+cameraPosition;\n#endif';
  K.fog_pars_fragment = `#ifdef USE_FOG
varying vec3 vGW; ${GDECL} ${GLSL_ATMOS}
float gVis,gFar,gForest; vec3 gLamp;
void gPrep(){ vec2 uv=(vGW.xz+uHalf)/(2.*uHalf); vec4 h=texture2D(uHor,uv); vec4 c=texture2D(uCtl,uv); vec2 iq=abs(uv-.5); float in_=1.-smoothstep(.485,.499,max(iq.x,iq.y)); h=mix(vec4(0.,0.,0.,1.),h,in_); gForest=c.r*in_; float hz=dot(h.rgb,uHorW)*1.2; gFar=smoothstep(hz-.015,hz+.05,uSunEl); gVis=mix(1.,h.a,.85)*(1.-.34*gForest); vec4 l=texture2D(uLamp,uv); gLamp=vec3(1.,.62,.3)*l.r*uNight*exp(-abs(vGW.y-l.g*255.*4.)*.0); }
#endif`;
  K.fog_fragment = '#ifdef USE_FOG\n{ vec3 gc=gl_FragColor.rgb; if(!(gc.r+gc.g+gc.b<1e4))gc=vec3(.05); gl_FragColor.rgb=gFog(min(gc,vec3(60.)),vGW); }\n#endif';
  K.shadowmap_pars_fragment = K.shadowmap_pars_fragment + `
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
float gT(sampler2D m,vec2 uv,float z){return step(z,unpackRGBAToDepth(texture2D(m,uv)));}
float gPCF(sampler2D m,vec3 p,float n){ vec2 uv=p.xy*n-.5,f=fract(uv),b=(floor(uv)+.5)/n; float e=1./n;
#ifdef G_SOFT
 vec4 wx=vec4(1.-f.x,1.,1.,f.x),wy=vec4(1.-f.y,1.,1.,f.y); float s=0.; for(int y=0;y<4;y++)for(int x=0;x<4;x++)s+=wx[x]*wy[y]*gT(m,b+vec2(float(x)-1.,float(y)-1.)*e,p.z); return s/9.;
#else
 return mix(mix(gT(m,b,p.z),gT(m,b+vec2(e,0.),p.z),f.x),mix(gT(m,b+vec2(0.,e),p.z),gT(m,b+vec2(e),p.z),f.x),f.y);
#endif
}
float gIn(vec3 p){ vec2 q=abs(p.xy*2.-1.); return p.z>1.?0.:1.-smoothstep(.86,.98,max(q.x,q.y)); }
float gCascade(float far){ vec3 p; float w=1.,s=0.,a; 
 p=vDirectionalShadowCoord[0].xyz; a=gIn(p); if(a>0.){ p.z+=directionalLightShadows[0].shadowBias; s+=a*gPCF(directionalShadowMap[0],p,directionalLightShadows[0].shadowMapSize.x); w-=a; }
#if NUM_DIR_LIGHT_SHADOWS > 1
 if(w>0.){ p=vDirectionalShadowCoord[1].xyz; a=gIn(p); if(a>0.){ p.z+=directionalLightShadows[1].shadowBias; s+=w*a*gPCF(directionalShadowMap[1],p,directionalLightShadows[1].shadowMapSize.x); w-=w*a; } }
#endif
#if NUM_DIR_LIGHT_SHADOWS > 2
 if(w>0.){ p=vDirectionalShadowCoord[2].xyz; a=gIn(p); if(a>0.){ p.z+=directionalLightShadows[2].shadowBias; s+=w*a*gPCF(directionalShadowMap[2],p,directionalLightShadows[2].shadowMapSize.x); w-=w*a; } }
#endif
 return s+w*far; }
#endif`;
  const src = K.lights_fragment_begin, a = src.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )'), b = src.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  K.lights_fragment_begin = src.slice(0, a) + `
#ifdef USE_FOG
 gPrep();
#endif
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
 DirectionalLight directionalLight=directionalLights[0]; getDirectionalLightInfo(directionalLight,directLight); float gSh=1.;
 #ifdef USE_FOG
 gSh=gFar;
 #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
 if(receiveShadow&&gSh>.01) gSh*=gCascade(1.-.60*gForest);
 #endif
 #endif
 #ifdef G_SHADOW_HOOK
 G_SHADOW_HOOK
 #endif
 directLight.color*=gSh; RE_Direct(directLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
 #ifdef G_LEAF
 { float bk=saturate(-dot(geometryNormal,directLight.direction)*.55+.3),vs=pow(saturate(dot(-geometryViewDir,directLight.direction)),5.); reflectedLight.directDiffuse+=directLight.color*diffuseColor.rgb*vec3(1.02,1.2,.45)*(bk*.42+vs*1.4)*G_LEAF*.318; }
 #endif
 #ifdef USE_FOG
 if(uHeadI>0.){ for(int i=0;i<2;i++){ vec3 L=uHeadP[i]-vGW; float d=length(L); L/=d; float c=dot(-L,uHeadD); float att=smoothstep(.70,.975,c)*(.35+.65*smoothstep(.95,.995,c))*uHeadI*.42*(.25+.75*smoothstep(1.,14.,d))/(1.+d*d*.0016)*smoothstep(170.,40.,d)*(.10+.90*smoothstep(.05,-.012,-L.y)); if(att>.002){ directLight.direction=normalize((viewMatrix*vec4(L+vec3(0.,.32,0.),0.)).xyz); directLight.color=vec3(1.,.95,.86)*att*38.; RE_Direct(directLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight); } } }
 #endif
#endif
` + src.slice(b);
  K.lights_fragment_maps = K.lights_fragment_maps + `
#ifdef USE_FOG
 #ifdef RE_IndirectDiffuse
 iblIrradiance*=gVis; irradiance+=gLamp*(2.2+1.4*(geometryNormal*mat3(viewMatrix)).y);
 #endif
 #ifdef RE_IndirectSpecular
 radiance*=mix(1.,gVis,.75); clearcoatRadiance*=mix(1.,gVis,.35);
 #ifdef G_SSR
 if(gSsrK>.01){ vec3 gV=normalize(vGW-cameraPosition),gR=reflect(gV,gWN); vec4 q=gSSR(vGW,gR,fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))),max(.5,length(vGW-cameraPosition)*G_SSR)); radiance=mix(radiance,q.rgb,q.a*gSsrK); }
 #endif
 #endif
#endif`;
}
installChunks();

/* ---------- time of day ---------- */
// az: direction of the sun on the ground plane. M/sunU come from the sky baker.
const PRE = {
  morning: { sky: 'morning', sunU: .5933, M: 8, el: 13, az: [.93, -.36], hor: [1, 0, 0], sun: [1, .74, .47], I: 7.4, amb: 1.10, fogC: [.50, .60, .72], fogS: [1.12, .86, .60], fog: [.0010, .013, .00005, 20], exp: .96, night: 0 },
  day:     { sky: 'day', sunU: .595, M: 8, el: 46, az: [.2, .98], hor: [0, 1, 0], sun: [1, .95, .86], I: 9.6, amb: 1.12, fogC: [.60, .74, .94], fogS: [1.15, 1.08, .98], fog: [.0007, .012, .000075, 10], exp: .66, night: 0 },
  sunset:  { sky: 'sunset', sunU: .5997, M: 12, el: 6.5, az: [-.94, .34], hor: [0, 0, 1], sun: [1, .50, .22], I: 8, amb: .62, fogC: [.62, .50, .60], fogS: [2.5, 1.2, .55], fog: [.0010, .013, .00007, 15], exp: .72, night: .25 },
  night:   { sky: 'night', sunU: .6228, M: 7, el: 24, az: [.93, -.36], hor: [1, 0, 0], sun: [.55, .68, 1], I: .46, amb: .085, fogC: [.030, .042, .066], fogS: [.07, .10, .14], fog: [.0014, .014, .00008, 15], exp: 1.5, night: 1 },
  rain:    { sky: 'rain', sunU: .5917, M: 8, el: 32, az: [.2, .98], hor: [0, 1, 0], sun: [.9, .95, 1], I: 2.0, amb: .72, fogC: [.58, .64, .70], fogS: [.72, .76, .80], fog: [.0034, .008, .00026, 30], exp: .84, night: .12 },
};
const KEYS = [[0, 'night'], [4.8, 'night'], [6.6, 'morning'], [10.5, 'morning'], [12, 'day'], [16.6, 'day'], [18.4, 'sunset'], [20.4, 'sunset'], [21.8, 'night'], [24, 'night']];

const FS = { pos: 'out vec2 vUv;void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));vUv=p;gl_Position=vec4(p*2.-1.,1.,1.);}' };
const triGeo = new THREE.BufferGeometry(); triGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)); triGeo.setDrawRange(0, 3);
const passMat = (frag, uniforms, o = {}) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: FS.pos, fragmentShader: 'precision highp float;in vec2 vUv;out vec4 o;\n' + frag, uniforms, depthTest: false, depthWrite: false, ...o });

export class Gfx {
  constructor(canvas) {
    const r = this.r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false, stencil: false }); r.autoClear = true; r.info.autoReset = false; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.toneMapping = THREE.NoToneMapping;
    this.scene = new THREE.Scene(); this.scene.fog = new THREE.FogExp2(0xffffff, .001); this.camera = new THREE.PerspectiveCamera(58, 1, .12, 16000); this.camera.layers.enableAll();
    this.maxAniso = r.capabilities.getMaxAnisotropy(); this.scale = 1; this.hour = 8.2; this.auto = true; this.rain = 0; this.rainT = 0; this.wet = .75; this.baseWet = .75;
    this.phase = { main: 1, shadow: -1 }; this.initPhases(); this.initPost(); this.skies = {};
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; });
  }
  /* Objects can opt out of the main view or of single shadow cascades: `layers` objects below are asked by three.js once per traversal. */
  initPhases() {
    const self = this; this.cur = 0; this.walking = false; this.order = [];
    const mk = fn => { const o = new THREE.Object3D(); o.layers = { mask: 1, test: fn }; o.matrixAutoUpdate = false; return o; }; const head = mk(() => { self.cur++; self.walking = true; return false; }), tail = mk(() => { self.walking = false; return false; }); this.scene.add(head);
    this.scene.onBeforeRender = () => { this.cur = 0; const c = this.scene.children, i = c.indexOf(tail); if (i !== c.length - 1) { if (i >= 0) c.splice(i, 1); c.push(tail); } }; // traversal 1 = main view, 2.. = shadow cascades listed in this.order
    this.layerFn = fn => ({ mask: 1, test: () => fn(!self.walking || self.cur <= 1 ? -1 : self.order[self.cur - 2] ?? 0), isEnabled: () => true });
    this.L = { main: this.layerFn(c => c < 0), shadow: this.layerFn(c => c >= 0), near: this.layerFn(c => c < 2), far: this.layerFn(c => c !== 0), sh0: this.layerFn(c => c === 0 || c === 1), noFar: this.layerFn(c => c < 1) };
  }
  initLights() {
    this.lights = []; for (let i = 0; i < Q.casc; i++) { const l = new THREE.DirectionalLight(0xffffff, 1); l.castShadow = true; l.shadow.mapSize.set(Q.shadow, Q.shadow); const c = l.shadow.camera, R = Q.cr[i]; c.left = c.bottom = -R; c.right = c.top = R; c.near = 1; c.far = 900; c.updateProjectionMatrix(); l.shadow.bias = [-.00004, -.00016, -.0007][i]; l.shadow.normalBias = [.018, .06, .28][i] * (2048 / Q.shadow); l.shadow.autoUpdate = false; this.scene.add(l, l.target); this.lights.push(l); }
    this.frame = 0;
  }
  updateShadows(focus, fwd) {
    const d = G.uSunDir.value, up = Math.abs(d.y) > .98 ? C3(1, 0, 0) : C3(0, 1, 0), rx = new V3().crossVectors(up, d).normalize(), ry = new V3().crossVectors(d, rx); this.order.length = 0;
    this.lights.forEach((l, i) => { const every = i === 0 ? 1 : i === 1 ? 2 : 6; const due = this.forceShadow || (this.frame + i) % every === 0; if (!due) return; l.shadow.needsUpdate = true; this.order.push(i); const R = Q.cr[i], c = new V3().copy(focus).addScaledVector(fwd, i === 0 ? R * .18 : R * .62), tx = 2 * R / Q.shadow; const a = Math.round(c.dot(rx) / tx) * tx, b = Math.round(c.dot(ry) / tx) * tx, e = c.dot(d); c.set(0, 0, 0).addScaledVector(rx, a).addScaledVector(ry, b).addScaledVector(d, e); l.target.position.copy(c); l.position.copy(c).addScaledVector(d, 450); l.target.updateMatrixWorld(); l.updateMatrixWorld(); }); this.frame++; this.forceShadow = false;
  }

  /* ---------- textures ---------- */
  tex(img, o = {}) { const t = new THREE.Texture(img); t.flipY = false; t.wrapS = t.wrapT = o.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping; t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = o.aniso ?? Math.min(8, this.maxAniso); if (o.nomip) { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; } t.needsUpdate = true; return t; }
  data(arr, w, h, fmt = THREE.RGBAFormat, o = {}) { const t = new THREE.DataTexture(arr, w, h, fmt, o.type || THREE.UnsignedByteType); t.minFilter = o.mip ? THREE.LinearMipmapLinearFilter : o.near ? THREE.NearestFilter : THREE.LinearFilter; t.magFilter = o.near ? THREE.NearestFilter : THREE.LinearFilter; t.generateMipmaps = !!o.mip; t.wrapS = t.wrapT = o.rep ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; t.anisotropy = o.aniso || 1; t.needsUpdate = true; return t; }
  async initShared() {
    this.noise = W.noise = makeNoise(); G.uNoise.value = this.data(this.noise, NOISE_N, NOISE_N, THREE.RGBAFormat, { mip: 1, rep: 1, aniso: 4 }); G.uHalf.value = W.half; G.uHor.value = this.data(W.horMap, W.hor, W.hor); G.uCtl.value = this.data(W.ctlMap, W.ctl, W.ctl); G.uLamp.value = this.data(new Uint8Array(4), 1, 1);
  }

  /* ---------- sky ---------- */
  async loadSky(n) { if (this.skies[n]) return this.skies[n]; return this.skies[n] = loadImage(`assets/tex/sky_${n}.webp`, Q.touch ? [2048, 512] : null).then(i => { const t = this.tex(i, { nomip: 1, aniso: 1 }); t.wrapT = THREE.ClampToEdgeWrapping; this.skies[n] = t; return t; }); }
  initSky() {
    const frag = `${GDECL} ${GLSL_ATMOS} uniform sampler2D sA,sB; uniform vec4 pA,pB; uniform float uMix,uEnv; uniform vec3 uSunC; varying vec3 vD;
      vec3 one(sampler2D s,vec4 p,vec3 d){ float az=atan(d.z,d.x); vec2 uv=vec2(p.x+(az-p.y)/6.2831853,(90.-degrees(asin(clamp(d.y,-1.,1.))))/96.); vec3 c=p.z*pow(textureLod(s,uv,0.).rgb,vec3(2.6)); return mix(vec3(dot(c,vec3(.25,.6,.15))),c,.80); }
      void main(){ vec3 d=normalize(vD),q=d; q.y=max(q.y,-.02); vec3 c=vec3(0.); if(uMix<1.)c+=(1.-uMix)*pA.w*one(sA,pA,q); if(uMix>0.)c+=uMix*pB.w*one(sB,pB,q);
        if(uEnv>.5){ float g=smoothstep(.0,-.12,d.y); c=mix(c,uSkyAmb*vec3(.20,.20,.17),g); gl_FragColor=vec4(min(c,vec3(24.)),1.); return; }
        float s=dot(d,uSunDir); c+=uSunC*(smoothstep(.99985,.99996,s)*60.*(1.-uNight)+smoothstep(.99990,.99994,s)*6.*uNight*step(.5,uNight)); c+=uSunC*.018*pow(max(s,0.),350.);
        if(uNight>.5&&d.y>0.){ vec3 g=floor(d*260.); float h=fract(sin(dot(g,vec3(12.9,78.2,37.7)))*43758.5); c+=vec3(.8,.9,1.)*step(.9975,h)*fract(h*991.)*.5*(uNight-.5)*smoothstep(.02,.25,d.y); }
        c=mix(c,gInscatter(d),exp(-max(d.y+.012,0.)*mix(17.,6.,uRain))*.92); gl_FragColor=vec4(c,1.); }`;
    const u = this.skyU = { sA: U(null), sB: U(null), pA: U(new THREE.Vector4()), pB: U(new THREE.Vector4()), uMix: U(0), uEnv: U(0), uSunC: U(C3(1, 1, 1)), uInvP: U(new THREE.Matrix4()), uCamW: U(new THREE.Matrix4()) }; for (const k in G) u[k] = G[k];
    this.sky = new THREE.Mesh(triGeo, new THREE.ShaderMaterial({ uniforms: u, depthWrite: false, fog: false, vertexShader: 'uniform mat4 uInvP,uCamW;varying vec3 vD;void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.-1.;vec4 v=uInvP*vec4(p,1.,1.);vD=mat3(uCamW)*(v.xyz/v.w);gl_Position=vec4(p,.9999999,1.);}', fragmentShader: frag })); this.sky.frustumCulled = false; this.sky.renderOrder = 900; this.sky.layers = this.L.main; this.scene.add(this.sky);
    this.envScene = new THREE.Scene(); this.envU = { ...u, uEnv: U(1) }; this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({ uniforms: this.envU, side: THREE.BackSide, depthWrite: false, fog: false, vertexShader: 'varying vec3 vD;void main(){vD=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: frag })));
    this.pmrem = new THREE.PMREMGenerator(this.r); this.envKey = '';
  }
  preset(name) { const p = PRE[name]; if (p.amb0) return p; p.amb0 = C3(1, 1, 1); return p; }
  setTime(h) { this.hour = ((h % 24) + 24) % 24; this.tick(0, true); }
  async preload() { const [a, b] = this.keyAt(this.hour); await Promise.all([this.loadSky(PRE[a].sky), this.loadSky(PRE[b].sky)]); for (const n of ['day', 'sunset', 'night', 'morning', 'rain']) this.loadSky(n).catch(() => {}); }
  keyAt(h) { for (let i = 1; i < KEYS.length; i++) if (h <= KEYS[i][0]) { const [t0, a] = KEYS[i - 1], [t1, b] = KEYS[i]; return [a, b, a === b ? 0 : smooth(0, 1, (h - t0) / (t1 - t0))]; } return ['night', 'night', 0]; }
  tick(dt, force) {
    G.uTime.value += dt; if (this.auto) this.hour = (this.hour + dt / 75) % 24; // one in-game hour = 75 s
    this.rain += clamp(this.rainT - this.rain, -dt * .12, dt * .12); this.wet += clamp((this.rainT > .3 ? 1 : this.baseWet) - this.wet, -dt * .015, dt * .05); G.uWet.value = this.wet; G.uRain.value = this.rain;
    let [a, b, m] = this.keyAt(this.hour); const rain = this.rain; let A = PRE[a], B = PRE[b]; const tA = this.skies[A.sky], tB = this.skies[B.sky]; const mix = (f, g = x => x) => lerp(g(A[f]), g(B[f]), m), mv = f => A[f].map((v, i) => lerp(v, B[f][i], m));
    const R = PRE.rain, nightK = mix('night'), rk = rain, dim = 1 - .93 * smooth(.3, 1, nightK); const mr = (v, w) => lerp(v, w, rk); const mrv = (v, w) => v.map((x, i) => mr(x, w[i]));
    // the sun swings between presets; it dips below the horizon while switching to the moon
    let el = mix('el'); const az0 = Math.atan2(A.az[1], A.az[0]), az1 = Math.atan2(B.az[1], B.az[0]); let da = az1 - az0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; const flip = (a === 'night') !== (b === 'night'); let az = flip ? (m < .5 ? az0 : az1) : az0 + da * m; let I = mix('I'); if (flip) { const q = Math.abs(m - .5) * 2; el = Math.max(2.5, (m < .5 ? A : B).el * (.35 + .65 * q)); I = (m < .5 ? A : B).I * smooth(0, .8, q); }
    const e = el * Math.PI / 180; G.uSunDir.value.set(Math.cos(az) * Math.cos(e), Math.sin(e), Math.sin(az) * Math.cos(e)); G.uSunEl.value = e; const hw = mv('hor'); G.uHorW.value.set(...hw);
    I = mr(I, R.I * dim) * (1 - .85 * rk * smooth(.5, 1, nightK)); const sc = mrv(flip ? (m < .5 ? A : B).sun : mv('sun'), R.sun); this.lights?.forEach((l, i) => { l.color.setRGB(...sc, THREE.LinearSRGBColorSpace); l.intensity = i ? 0 : I; });
    const fc = mrv(mv('fogC'), R.fogC.map(v => v * dim)), fs = mrv(mv('fogS'), R.fogS.map(v => v * dim)), f = mrv(mv('fog'), R.fog); G.uFogC.value.set(...fc); G.uFogS.value.set(...fs); G.uFog.value.set(...f); this.exposure = mr(mix('exp'), lerp(R.exp, 1.5, smooth(.3, 1, nightK))); G.uNight.value = Math.max(nightK, rk * .15); this.sunI = I;
    if (!this.skyU || !tA?.isTexture || !tB?.isTexture) return;
    const u = this.skyU, azs = p => Math.atan2(p.az[1], p.az[0]); let sB = B, mm = m, tb = tB; if (rk > .01 && this.skies.rain?.isTexture) { if (m < .5) { sB = R; tb = this.skies.rain; mm = rk; } else { A = R; mm = 1 - rk; u.sA.value = this.skies.rain; } } u.sA.value = A === R ? this.skies.rain : tA; u.sB.value = tb; u.uMix.value = mm; const pv = (v, p) => v.set(p.sunU, azs(p), p.M, p === R ? R.amb * dim : p.amb); pv(u.pA.value, A); pv(u.pB.value, sB); u.uSunC.value.set(...sc).multiplyScalar(I / 8 * (1 - rk));
    const amb = lerp(A.amb, sB.amb, mm); G.uSkyAmb.value.set(amb, amb, amb);
    const key = [a, b, Math.round(m * 14), Math.round(rk * 8)].join(); if (key !== this.envKey || force && !this.env) { this.envKey = key; const old = this.env; this.env = this.pmrem.fromScene(this.envScene, 0, 1, 100); this.scene.environment = this.env.texture; old && old.dispose(); }
  }

  /* ---------- post processing ---------- */
  initPost() {
    this.cam2 = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); this.fsq = new THREE.Mesh(triGeo, null); this.fsq.frustumCulled = false; this.sc2 = new THREE.Scene(); this.sc2.add(this.fsq);
    this.mCopy = passMat('uniform sampler2D tC,tD;uniform vec2 nf;void main(){ivec2 s=textureSize(tC,0);vec2 e=.5/vec2(s);vec3 c=(textureLod(tC,vUv+e*vec2(-1.,-1.),0.).rgb+textureLod(tC,vUv+e*vec2(1.,-1.),0.).rgb+textureLod(tC,vUv+e*vec2(-1.,1.),0.).rgb+textureLod(tC,vUv+e,0.).rgb)*.25; float d=textureLod(tD,vUv,0.).r; float z=2.*nf.x*nf.y/(nf.y+nf.x-(d*2.-1.)*(nf.y-nf.x)); o=vec4(min(c,vec3(60.)),min(z,60000.));}', { tC: U(null), tD: U(null), nf: U(new THREE.Vector2()) });
    this.mDown = passMat('uniform sampler2D t;uniform float first;void main(){vec2 e=1./vec2(textureSize(t,0));vec3 a=textureLod(t,vUv,0.).rgb*4.;float w=4.;for(int i=0;i<4;i++){vec2 k=vec2(i%2==0?-1.:1.,i<2?-1.:1.);a+=textureLod(t,vUv+k*e,0.).rgb*2.;a+=textureLod(t,vUv+k*e*vec2(2.,0.)*(i<2?1.:0.)+k*e*vec2(0.,2.)*(i<2?0.:1.),0.).rgb;w+=3.;}a/=w;if(first>.5){float l=max(a.r,max(a.g,a.b));a*=smoothstep(.75,2.6,l);a=min(a,vec3(18.));}o=vec4(a,1.);}', { t: U(null), first: U(0) });
    this.mUp = passMat('uniform sampler2D t;uniform float k;void main(){vec2 e=1.2/vec2(textureSize(t,0));vec3 a=textureLod(t,vUv,0.).rgb*4.;a+=2.*(textureLod(t,vUv+vec2(e.x,0.),0.).rgb+textureLod(t,vUv-vec2(e.x,0.),0.).rgb+textureLod(t,vUv+vec2(0.,e.y),0.).rgb+textureLod(t,vUv-vec2(0.,e.y),0.).rgb);a+=textureLod(t,vUv+e,0.).rgb+textureLod(t,vUv-e,0.).rgb+textureLod(t,vUv+vec2(e.x,-e.y),0.).rgb+textureLod(t,vUv+vec2(-e.x,e.y),0.).rgb;o=vec4(a/16.*k,1.);}', { t: U(null), k: U(1) }, { blending: THREE.AdditiveBlending, transparent: true });
    this.mRays = passMat('uniform sampler2D t;uniform vec2 sun;uniform float asp;void main(){vec2 d=(sun-vUv)/26.;float n=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));vec2 p=vUv+d*n;vec3 a=vec3(0.);float w=1.;for(int i=0;i<26;i++){vec4 s=textureLod(t,clamp(p,0.,1.),0.);if(s.a>4000.)a+=min(s.rgb,vec3(5.))*w;w*=.955;p+=d;}vec2 q=(vUv-sun)*vec2(asp,1.);o=vec4(a/26.*exp(-dot(q,q)*1.7),1.);}', { t: U(null), sun: U(new THREE.Vector2()), asp: U(1) });
    this.mAO = passMat(`uniform sampler2D t;uniform vec2 pr;uniform float asp;vec3 P(vec2 u){float z=textureLod(t,u,0.).a;return vec3((u*2.-1.)*pr*z,z);}
      void main(){vec3 p=P(vUv);if(p.z>160.){o=vec4(1.);return;}vec2 e=1./vec2(textureSize(t,0));vec3 a=P(vUv+vec2(e.x,0.))-p,b=p-P(vUv-vec2(e.x,0.)),c=P(vUv+vec2(0.,e.y))-p,d=p-P(vUv-vec2(0.,e.y));vec3 n=normalize(cross(abs(a.z)<abs(b.z)?a:b,abs(c.z)<abs(d.z)?c:d));if(n.z>0.)n=-n;
      float r=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))*6.283,s=0.;float R=clamp(.75/(p.z*pr.y),.004,.16);for(int i=0;i<10;i++){float f=(float(i)+.5)/10.,g=r+f*15.08;vec2 u=vUv+vec2(cos(g)/asp,sin(g))*R*sqrt(f);vec3 v=P(u)-p;float l=dot(v,v);s+=max(0.,dot(n,v)/sqrt(l+1e-5)-.12)*smoothstep(1.6,.1,l);}o=vec4(vec3(clamp(1.-s*.24,0.,1.)),1.);}`, { t: U(null), pr: U(new THREE.Vector2()), asp: U(1) });
    this.mOut = passMat(`uniform sampler2D tC,tH,tB,tR,tA;uniform float exp_,kB,kR,kA,uT,kM,vig,sat,flash,hurt;uniform mat4 iVP,pVP;uniform vec3 cam;uniform vec2 px;
      vec3 aces(vec3 v){v=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777)*v;vec3 a=v*(v+.0245786)-.000090537,b=v*(.983729*v+.4329510)+.238081;v=a/b;return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*v,0.,1.);}
      void main(){ vec3 c=textureLod(tC,vUv,0.).rgb;
        if(kM>0.){ float z=textureLod(tH,vUv,0.).a; float k=smoothstep(9.,26.,z)*kM; if(k>.01){ vec4 h=iVP*vec4(vUv*2.-1.,1.,1.); vec3 w=cam+normalize(h.xyz/h.w-cam)*z; vec4 q=pVP*vec4(w,1.); vec2 v=(vUv-(q.xy/q.w*.5+.5))*k; float l=length(v),mvp=length(v/px); v*=min(1.,.035/max(l,1e-5)); vec3 c0=c; float n=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5; float a=1.; for(int i=1;i<8;i++){ vec2 u=vUv+v*((float(i)+n)/8.-.5); vec4 s=textureLod(tH,u,0.); float g=step(8.,s.a); c+=s.rgb*g; a+=g; } c=mix(c0,c/a,smoothstep(1.2,5.,mvp)); } if(k<.5) { vec3 b=textureLod(tC,vUv+vec2(px.x,0.),0.).rgb+textureLod(tC,vUv-vec2(px.x,0.),0.).rgb+textureLod(tC,vUv+vec2(0.,px.y),0.).rgb+textureLod(tC,vUv-vec2(0.,px.y),0.).rgb; c=max(c+(c-b*.25)*.22,c*.6); } }
        if(kA>0.){ vec2 e=1.5/vec2(textureSize(tA,0)); float a=(textureLod(tA,vUv+e,0.).r+textureLod(tA,vUv-e,0.).r+textureLod(tA,vUv+vec2(e.x,-e.y),0.).r+textureLod(tA,vUv+vec2(-e.x,e.y),0.).r)*.25; c*=mix(1.,a,kA); }
        c+=textureLod(tB,vUv,0.).rgb*kB; if(kR>0.)c+=textureLod(tR,vUv,0.).rgb*kR; c*=exp_; vec2 q=vUv-.5; c*=1.-vig*dot(q,q)*1.35; c=aces(c*1.55);
        float l=dot(c,vec3(.2126,.7152,.0722)); c=mix(vec3(l),c,sat); c=mix(c,c*c*(3.-2.*c),.16); c=mix(c,vec3(1.),flash); c=mix(c,vec3(.5,0.,0.)*l*2.,hurt*smoothstep(.1,.6,dot(q,q)*1.6));
        c=mix(c*12.92,1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055,step(.0031308,c)); float n=fract(sin(dot(gl_FragCoord.xy+fract(uT)*61.,vec2(12.9898,78.233)))*43758.5453); o=vec4(c+(n-.5)*.018,1.); }`,
      { tC: U(null), tH: U(null), tB: U(null), tR: U(null), tA: U(null), exp_: U(1), kB: U(.055), kR: U(0), kA: U(0), kM: U(0), uT: U(0), vig: U(.75), sat: U(1.06), flash: U(0), hurt: U(0), iVP: U(new THREE.Matrix4()), pVP: U(new THREE.Matrix4()), cam: U(new V3()), px: U(new THREE.Vector2()) });
  }
  rt(w, h, o = {}) { return new THREE.WebGLRenderTarget(Math.max(1, w | 0), Math.max(1, h | 0), { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, ...o }); }
  resize() {
    const w = innerWidth, h = innerHeight; if (!w || !h) return; const pr = Math.min(devicePixelRatio || 1, Q.px) * this.scale; const pw = Math.max(2, Math.round(w * pr)), ph = Math.max(2, Math.round(h * pr)); const k = pw + 'x' + ph + Q.msaa + Q.bloom + Q.ssao; this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); if (k === this.sizeKey) return; this.sizeKey = k; this.r.setPixelRatio(1); this.r.setSize(pw, ph, false);
    for (const t of [this.main, this.half, this.rays, this.ao, ...(this.chain || [])]) t && t.dispose(); const dt = new THREE.DepthTexture(pw, ph, THREE.UnsignedIntType); this.main = this.rt(pw, ph, { depthBuffer: true, samples: Q.msaa, depthTexture: dt }); this.half = this.rt(pw / 2, ph / 2); this.chain = []; for (let i = 0, a = pw / 4, b = ph / 4; i < Q.bloom && a > 3 && b > 3; i++, a /= 2, b /= 2) this.chain.push(this.rt(a, b)); this.rays = this.rt(pw / 4, ph / 4); this.ao = Q.ssao ? this.rt(pw / 2, ph / 2, { type: THREE.UnsignedByteType }) : null; G.uPrevOn.value = 0; this.pw = pw; this.ph = ph;
  }
  pass(m, rt, clear = false) { this.fsq.material = m; this.r.setRenderTarget(rt); this.r.autoClear = clear; this.r.render(this.sc2, this.cam2); this.r.autoClear = true; }
  render(focus, fx = {}) {
    const r = this.r, cam = this.camera; if (this.lost) return; r.info.reset(); cam.updateMatrixWorld(); const fwd = new V3(0, 0, -1).applyQuaternion(cam.quaternion); const flat = new V3(fwd.x, 0, fwd.z).normalize(); this.updateShadows(focus, flat);
    this.skyU.uInvP.value.copy(cam.projectionMatrixInverse); this.skyU.uCamW.value.copy(cam.matrixWorld); r.setRenderTarget(this.main); r.render(this.scene, cam); this.stats = { calls: r.info.render.calls, tris: r.info.render.triangles };
    const VP = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); this.mCopy.uniforms.tC.value = this.main.texture; this.mCopy.uniforms.tD.value = this.main.depthTexture; this.mCopy.uniforms.nf.value.set(cam.near, cam.far); this.pass(this.mCopy, this.half);
    const ch = this.chain; ch.forEach((t, i) => { this.mDown.uniforms.t.value = (i ? ch[i - 1] : this.half).texture; this.mDown.uniforms.first.value = i ? 0 : 1; this.pass(this.mDown, t); }); for (let i = ch.length - 1; i > 0; i--) { this.mUp.uniforms.t.value = ch[i].texture; this.mUp.uniforms.k.value = 1; this.pass(this.mUp, ch[i - 1]); }
    const o = this.mOut.uniforms; let kr = 0; if (Q.rays) { const p = new V3().copy(cam.position).addScaledVector(G.uSunDir.value, 1000).project(cam); const facing = fwd.dot(G.uSunDir.value); if (facing > .15 && Math.abs(p.x) < 1.7 && Math.abs(p.y) < 1.9) { const u = this.mRays.uniforms; u.t.value = this.half.texture; u.sun.value.set(p.x * .5 + .5, p.y * .5 + .5); u.asp.value = cam.aspect; this.pass(this.mRays, this.rays); kr = .26 * smooth(.15, .55, facing) * (1 - this.rain) * (1 - .8 * G.uNight.value); } }
    if (this.ao) { const u = this.mAO.uniforms, t = Math.tan(cam.fov * Math.PI / 360); u.t.value = this.half.texture; u.pr.value.set(t * cam.aspect, t); u.asp.value = cam.aspect; this.pass(this.mAO, this.ao); }
    o.tC.value = this.main.texture; o.tH.value = this.half.texture; o.tB.value = ch[0].texture; o.tR.value = this.rays.texture; o.kR.value = kr; o.tA.value = this.ao?.texture || null; o.kA.value = this.ao ? .85 : 0; { const fc = smooth(.55, 1, fwd.dot(G.uSunDir.value)) * (1 - G.uNight.value); this.eye = lerp(this.eye ?? 1, 1 - .30 * fc, fx.cut ? 1 : .06); } o.exp_.value = this.exposure * this.eye * (fx.exp ?? 1); o.uT.value = G.uTime.value; o.kM.value = Q.mb ? (fx.mb ?? 1) : 0; o.flash.value = fx.flash || 0; o.hurt.value = fx.hurt || 0; o.sat.value = fx.sat ?? 1.06; o.px.value.set(1 / this.pw, 1 / this.ph); o.iVP.value.copy(VP).invert(); o.pVP.value.copy(G.uPrevVP.value); o.cam.value.copy(cam.position); if (!G.uPrevOn.value || fx.cut) o.kM.value = 0;
    this.pass(this.mOut, null); G.uPrev.value = this.half.texture; G.uPrevVP.value.copy(VP); G.uPrevCam.value.copy(cam.position); G.uPrevOn.value = Q.ssr ? 1 : 0;
  }
}
