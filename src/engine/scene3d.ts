// Rendu des scènes 3D du compositing, avec three.js dans le même contexte WebGL que le reste du moteur.
// Les images entrent et sortent en lumière linéaire ACEScg, alpha prémultiplié : rien n'est écrêté et un reflet garde toute son énergie.
// Flou de bougé, profondeur de champ, ombres douces et bords lisses viennent tous de la même méthode : on photographie la scène plusieurs fois, en déplaçant un peu l'instant, l'objectif, la lampe et le pixel, puis on fait la moyenne.
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'
import { gamutMatrix } from './color'
import type { GL, Tex } from './gl'
import { HEAD } from './shaders'
import { at4, camDefault, dir4, disc, halton, I4, len, look, mul, mul4, projection, S35, scale4, sub, unbend, unit, add, cross, type Cam, type M4, type V3 } from './space'
import { solids } from './trace'

THREE.ColorManagement.enabled = false
const M709 = gamutMatrix('rec709', 'ap1'), glM = (m: number[]) => `mat3(${[0, 3, 6, 1, 4, 7, 2, 5, 8].map(i => m[i].toFixed(9)).join(',')})`
/** Couleur linéaire Rec.709 d'un modèle → lumière du moteur. */
export const toAp1 = (c: THREE.Color) => { const { r, g, b } = c; return c.setRGB(M709[0] * r + M709[1] * g + M709[2] * b, M709[3] * r + M709[4] * g + M709[5] * b, M709[6] * r + M709[7] * g + M709[8] * b) }
// Trois sortes d'images sur les surfaces : une image du moteur vue telle quelle (CARD), la même posée sur une couleur (DECAL), la texture d'un modèle (FROM709). PROJ la projette depuis une caméra au lieu de suivre la surface.
Object.assign(THREE.ShaderChunk, {
  map_pars_fragment: '#ifdef USE_MAP\nuniform sampler2D map;\n#endif\n#ifdef PROJ\nvarying vec4 vProj;\n#endif\n',
  map_fragment: `#ifdef USE_MAP
  #ifdef PROJ
    vec2 pq=vProj.xy/vProj.w*.5+.5; vec4 mapS=vProj.w>0.&&all(greaterThan(pq,vec2(0.)))&&all(lessThan(pq,vec2(1.)))?texture2D(map,vec2(pq.x,1.-pq.y)):vec4(0.);
  #else
    vec4 mapS=texture2D(map,vMapUv);
  #endif
  #ifdef CARD
    diffuseColor=vec4(mapS.a>1e-4?mapS.rgb/mapS.a*diffuseColor.rgb:vec3(0.),clamp(mapS.a,0.,1.)*diffuseColor.a);
  #elif defined(DECAL)
    diffuseColor.rgb=mapS.rgb+diffuseColor.rgb*(1.-clamp(mapS.a,0.,1.));
  #else
    #ifdef FROM709
      mapS.rgb=${glM(M709)}*mapS.rgb;
    #endif
    diffuseColor*=mapS;
  #endif
#endif\n`,
  emissivemap_fragment: `#ifdef USE_EMISSIVEMAP
  vec4 emissiveColor=texture2D(emissiveMap,vEmissiveMapUv);
  #ifdef FROM709
    emissiveColor.rgb=${glM(M709)}*emissiveColor.rgb;
  #endif
  totalEmissiveRadiance*=emissiveColor.rgb;
#endif\n`,
  project_vertex: THREE.ShaderChunk.project_vertex + '\n#ifdef PROJ\nvProj=uProj*(modelMatrix*vec4(transformed,1.));\n#endif\n',
  common: THREE.ShaderChunk.common,
})

export interface Model { id: string; root: THREE.Object3D; clips: THREE.AnimationClip[]; box: THREE.Box3; cams: THREE.Camera[]; tris: number; /** Caméra contenue dans le fichier, à un instant de son animation. */ camera?: (t: number) => { m: M4; fovy: number } | undefined }
export type ModelLoader = (id: string) => Model | undefined

export type Kind = 'image' | 'shape' | 'text' | 'relief' | 'model' | 'light' | 'camera' | 'env'
/** Un objet de la scène à un instant. `p` : ses réglages. `tex` : rang de son image parmi celles du rendu. */
export interface Item { key: string; kind: Kind; M: M4; p: Record<string, any>; tex?: number; aspect?: number; /** Caméra depuis laquelle son image est projetée. */ from?: M4; cam?: Cam }
export interface Shot {
  /** Les mêmes objets à chaque instant de l'obturation, du début à la fin. */ at: Item[][]
  tex: Tex[]; w: number; h: number; samples: number; view: 'image' | 'profondeur'; near: number; far: number; fog: number; fogColor: number[]; ambient: number; back?: Tex
  /** Autre point de vue, pour travailler autour de la scène. */ eye?: Cam
  /** Une seule prise, sans flou ni ombre douce : lecture que la machine ne suit pas. */ quick?: boolean
  /** Plan auquel appartient la scène. */ clip?: string
  linear: (hex: string) => number[]
}

const COPY = HEAD + 'uniform sampler2D uTex;void main(){o=texture(uTex,vUv);}'
/** Nombre de poses qui suffit aux bords et aux ombres douces quand rien ne file à l'écran. */
const LEAST = 16
/** Quatre poses ajoutées d'un coup : relire et réécrire le cumul coûte plus cher que lire les poses. */
const SUM = HEAD + 'uniform sampler2D uA,uB,uC,uD,uE;uniform float uK;void main(){o=texture(uA,vUv)+(texture(uB,vUv)+texture(uC,vUv)+texture(uD,vUv)+texture(uE,vUv))*uK;}'
const LAY = HEAD + `uniform sampler2D uTex,uBack;uniform bool uHas,uBend;uniform float uK1,uAsp,uOver;void main(){vec2 q=vec2(vUv.x,1.-vUv.y);
 if(uBend){vec2 d=(q*2.-1.)*vec2(1.,1./uAsp),a=d;for(int i=0;i<12;i++)a=d/(1.+uK1*dot(a,a));q=a*vec2(1.,uAsp)/uOver*.5+.5;}
 vec4 a=texture(uTex,q);o=uHas?a+texture(uBack,vUv)*(1.-clamp(a.a,0.,1.)):a;}`
const PLAIN = HEAD + 'uniform sampler2D uTex;void main(){vec4 a=texture(uTex,vec2(vUv.x,1.-vUv.y));o=vec4(a.rgb,1.);}'

const V = (m: number[]) => new THREE.Matrix4().fromArray(m)
interface Skin { mat: THREE.Material; used: number; shadow?: [THREE.Material, THREE.Material]; proj?: { value: THREE.Matrix4 }; depth?: THREE.Material }
interface Live { key: string; item: Item; obj?: THREE.Object3D; light?: THREE.Light; mixer?: THREE.AnimationMixer; card?: boolean; ground?: boolean }

export class Scene3D {
  r: THREE.WebGLRenderer
  private geo = new Map<string, { g: THREE.BufferGeometry; used: number }>()
  private skins = new Map<string, Skin>()
  private copies: { key: string; w: number; h: number; t: WebGLTexture; fbo: WebGLFramebuffer; x: THREE.ExternalTexture; busy: boolean; used: number }[] = []
  private envs = new Map<string, { rt: THREE.WebGLRenderTarget; used: number }>()
  private models = new Map<string, { o: THREE.Object3D; mixer: THREE.AnimationMixer; of: Model; used: number }>()
  private targets = new Map<string, THREE.WebGLRenderTarget>()
  private pmrem?: THREE.PMREMGenerator
  private tick = 0; private aniso: number
  loadModel: ModelLoader = () => undefined
  /** Caméra et scène du dernier rendu, pour les poignées de la visionneuse. */
  last?: { clip?: string; cam: Cam; items: Item[]; boxes: Map<string, { box: number[]; M: M4 }> }
  constructor(private g: GL) {
    const r = this.r = new THREE.WebGLRenderer({ canvas: g.canvas as HTMLCanvasElement, context: g.gl, antialias: false, alpha: false, depth: false })
    r.outputColorSpace = THREE.LinearSRGBColorSpace; r.toneMapping = THREE.NoToneMapping; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.autoClear = false; r.debug.checkShaderErrors = true
    const x = g.gl.getExtension('EXT_texture_filter_anisotropic'); this.aniso = x ? Math.min(8, g.gl.getParameter(x.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 1; this.leave()
  }
  /** Rend le contexte au moteur 2D, dans l'état qu'il attend. */
  private leave() { this.r.resetState(); const gl = this.g.gl; gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.PACK_ALIGNMENT, 1); gl.disable(gl.DITHER); this.g.forget() }

  // ——— Images
  /** Copie d'une image du moteur avec ses réductions, pour rester nette et calme vue de loin ou de biais. */
  private lift(t: Tex, flip = false): THREE.ExternalTexture {
    const g = this.g, gl = g.gl, key = `${t.w}x${t.h}`; let c = this.copies.find(q => !q.busy && q.key === key)
    if (!c) {
      const x = g.scratch(), n = Math.floor(Math.log2(Math.max(t.w, t.h))) + 1; gl.texStorage2D(gl.TEXTURE_2D, n, gl.RGBA16F, t.w, t.h); g.params(); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); const e = gl.getExtension('EXT_texture_filter_anisotropic'); if (e) gl.texParameteri(gl.TEXTURE_2D, e.TEXTURE_MAX_ANISOTROPY_EXT, this.aniso)
      const fbo = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x, 0)
      const y = new THREE.ExternalTexture(x); y.image = { width: t.w, height: t.h } as any; this.copies.push(c = { key, w: t.w, h: t.h, t: x, fbo, x: y, busy: false, used: 0 })
    }
    c.busy = true; c.used = this.tick; g.use(COPY).s('uTex', t).draw({ t: c.t, w: c.w, h: c.h, fbo: c.fbo, fmt: 'f16' }); gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D, c.t); gl.generateMipmap(gl.TEXTURE_2D)
    // La première ligne de nos images est celle du haut ; three.js compte depuis le bas.
    c.x.offset.set(0, flip ? 0 : 1); c.x.repeat.set(1, flip ? 1 : -1); return c.x
  }
  private target(w: number, h: number, float: boolean, ms: number, slot = 0) { const k = `${w}x${h}${float ? 'f' : 'h'}${ms}#${slot}`; let t = this.targets.get(k); if (!t) { if (this.targets.size > 7) { for (const x of this.targets.values()) x.dispose(); this.targets.clear() } this.targets.set(k, t = new THREE.WebGLRenderTarget(w, h, { type: float ? THREE.FloatType : THREE.HalfFloatType, format: THREE.RGBAFormat, colorSpace: THREE.NoColorSpace, samples: ms, depthBuffer: true, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })) } return t }

  // ——— Formes
  private shape(k: string, mk: () => THREE.BufferGeometry) { let e = this.geo.get(k); if (!e) { const g = mk(); g.computeBoundingBox(); this.geo.set(k, e = { g, used: 0 }) } e.used = this.tick; return e.g }
  private geometry(i: Item, s: Shot): THREE.BufferGeometry {
    const p = i.p
    if (i.kind === 'image') { const a = i.aspect ?? s.w / s.h, b = +p.bend * Math.PI / 180; return this.shape(`carte${a.toFixed(5)},${b.toFixed(4)}`, () => { const g = new THREE.PlaneGeometry(a, 1, Math.abs(b) > 1e-3 ? 96 : 1, 1); if (Math.abs(b) > 1e-3) { const q = g.attributes.position, R = a / b; for (let k = 0; k < q.count; k++) { const t = q.getX(k) / R; q.setXYZ(k, Math.sin(t) * R, q.getY(k), R - Math.cos(t) * R) } g.computeVertexNormals() } return g }) }
    if (i.kind === 'text') return this.shape(JSON.stringify(['texte', p.text, p.font, p.weight, p.italic, p.tracking, p.leading, p.align, p.depth, p.bevel]), () => letters(p))
    if (i.kind === 'relief') { const d = this.alpha(s.tex[i.tex!]), k = JSON.stringify(['relief', d.k, p.depth, p.bevel]); return this.shape(k, () => relief(d.a, d.w, d.h, d.h, +p.depth, +p.bevel)) }
    const [x, y, z] = (p.size as number[]).map(v => Math.max(1e-4, Math.abs(v))), r = Math.min(+p.round, Math.min(x, y, z) / 2 - 1e-4), k = String(p.shape)
    const base = () => { switch (k) {
      case 'sphère': return new THREE.SphereGeometry(0.5, 128, 64); case 'cylindre': return new THREE.CylinderGeometry(0.5, 0.5, 1, 128); case 'cône': return new THREE.CylinderGeometry(0, 0.5, 1, 128); case 'tore': return new THREE.TorusGeometry(0.375, 0.125, 48, 160); case 'capsule': return new THREE.CapsuleGeometry(0.25, 0.5, 24, 64); case 'pyramide': return new THREE.CylinderGeometry(0, Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4).toNonIndexed()
      case 'sol': return new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2); case 'mur': return new THREE.PlaneGeometry(1, 1); case 'dôme': return new THREE.SphereGeometry(0.5, 128, 64); default: return new THREE.BoxGeometry(1, 1, 1) } }
    return this.shape(JSON.stringify([k, x, y, z, k === 'cube' ? r : 0]), () => { if (k === 'cube' && r > 1e-3) return new RoundedBoxGeometry(x, y, z, 6, r); const g = base(); if (k === 'pyramide') g.computeVertexNormals(); g.scale(x, k === 'sol' ? 1 : y, k === 'mur' ? 1 : z); return g })
  }

  /** Opacité d'une image, ramenée à 1024 pixels de large au plus, et son empreinte. */
  private alpha(t: Tex) {
    const g = this.g, gl = g.gl, k = Math.min(1, 1024 / Math.max(t.w, t.h)), o = g.tex(t.w * k, t.h * k, 'u8'), d = new Uint8Array(o.w * o.h * 4); g.use(COPY).s('uTex', t).draw(o); gl.readPixels(0, 0, o.w, o.h, gl.RGBA, gl.UNSIGNED_BYTE, d); g.free(o); this.r.resetState()
    const a = new Float32Array(o.w * o.h); let h = 0; for (let i = 0; i < a.length; i++) { const v = d[i * 4 + 3]; a[i] = v / 255; h = (h * 31 + v) | 0 } return { a, w: o.w, h: o.h, k: `${o.w}x${o.h}:${h}` }
  }

  // ——— Matières
  private skin(k: string, mk: () => THREE.Material, o: { card?: boolean; map?: THREE.Texture; proj?: boolean; back?: boolean } = {}): Skin {
    let s = this.skins.get(k)
    if (!s) {
      const mat = mk(); mat.premultipliedAlpha = true; s = { mat, used: 0 }
      if (o.proj) { const u = s.proj = { value: new THREE.Matrix4() }; mat.defines = { ...mat.defines, PROJ: '' }; mat.onBeforeCompile = z => { z.uniforms.uProj = u; z.vertexShader = 'uniform mat4 uProj;varying vec4 vProj;\n' + z.vertexShader }; mat.customProgramCacheKey = () => 'proj' }
      if (o.card) { const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.BasicDepthPacking, alphaTest: 0.5, side: THREE.DoubleSide }), q = new THREE.MeshDistanceMaterial({ alphaTest: 0.5 } as any); q.side = THREE.DoubleSide; s.shadow = [d, q] }
      this.skins.set(k, s)
    }
    s.used = this.tick; if (o.map) { (s.mat as any).map = o.map; if (s.shadow) for (const d of s.shadow) (d as any).map = o.map } return s
  }
  private solid(i: Item, map: THREE.Texture | undefined, s: Shot): Skin {
    const p = i.p, col = s.linear(String(p.color)), op = Math.max(0, Math.min(1, +(p.opacity ?? 1)))
    if (p.catch) return this.skin(`ombre${op}`, () => new THREE.ShadowMaterial({ opacity: op, transparent: true }))
    return this.skin(JSON.stringify([i.key, 'solide', !!map, !!i.from, op < 1, p.shape === 'dôme', p.unlit]), () => p.unlit ? new THREE.MeshBasicMaterial({ transparent: op < 1, side: THREE.DoubleSide }) : new THREE.MeshPhysicalMaterial({ transparent: op < 1, side: THREE.DoubleSide }), { map, proj: !!i.from && !!map }).mat instanceof THREE.Material ? this.tune(JSON.stringify([i.key, 'solide', !!map, !!i.from, op < 1, p.shape === 'dôme', p.unlit]), m => {
      m.color.setRGB(col[0], col[1], col[2]); m.opacity = op; if (map && !m.defines?.DECAL) { m.defines = { ...m.defines, DECAL: '' }; m.needsUpdate = true }
      if (!p.unlit) { m.roughness = Math.max(0.02, +p.rough); m.metalness = +p.metal; m.clearcoat = +(p.coat ?? 0); m.clearcoatRoughness = 0.05; const g = +(p.glow ?? 0); m.emissive.setRGB(col[0], col[1], col[2]); m.emissiveIntensity = g }
    }) : null!
  }
  private tune(k: string, f: (m: any) => void) { const s = this.skins.get(k)!; f(s.mat); return s }

  // ——— Éclairage d'ambiance
  private env(i: Item | undefined, s: Shot): THREE.Texture | null {
    const t = i?.tex !== undefined ? s.tex[i.tex] : undefined
    if (!t) { let e = this.envs.get('studio'); if (!e) { this.pmrem ??= new THREE.PMREMGenerator(this.r); const rm = new RoomEnvironment(), rt = this.pmrem.fromScene(rm, 0.04); rm.dispose(); this.envs.set('studio', e = { rt, used: 0 }) } e.used = this.tick; return e.rt.texture }
    this.pmrem ??= new THREE.PMREMGenerator(this.r); const y = this.up(t); this.r.resetState(); const old = this.envs.get('image')?.rt, rt = this.pmrem.fromEquirectangular(y, (old ?? null) as any); this.envs.set('image', { rt, used: this.tick }); return rt.texture
  }
  /** Image panoramique remise dans le sens de three.js, sans réductions. */
  private pano?: { t: Tex; x: THREE.ExternalTexture }
  private up(t: Tex) {
    const g = this.g; if (this.pano && (this.pano.t.w !== t.w || this.pano.t.h !== t.h)) { g.drop(this.pano.t); this.pano = undefined }
    if (!this.pano) { const o = g.keep(g.tex(t.w, t.h, 'f16')), x = new THREE.ExternalTexture(o.t); x.image = { width: t.w, height: t.h } as any; x.mapping = THREE.EquirectangularReflectionMapping; this.pano = { t: o, x } }
    g.use(PLAIN).s('uTex', t).draw(this.pano.t); return this.pano.x
  }

  // ——— Rendu
  render(s: Shot): Tex {
    this.tick++; const g = this.g, r = this.r, mid = s.at[s.at.length >> 1], maps = s.tex.map((t, k) => mid.some(i => i.tex === k && i.kind !== 'env') ? this.lift(t) : undefined)
    const scene = new THREE.Scene(), items = mid.filter(i => i.kind !== 'camera'), cams = mid.filter(i => i.kind === 'camera' && i.p.on !== false), lives: Live[] = [], envItem = items.findLast(i => i.kind === 'env'), lamps = items.filter(i => i.kind === 'light'), bare = !lamps.length && !envItem
    const env = this.env(envItem, s), needsEnv = !!envItem || bare; r.resetState()
    if (needsEnv) { scene.environment = env; scene.environmentIntensity = envItem ? +envItem.p.power : 0.55; const q = envItem ? +envItem.p.rot * Math.PI / 180 : 0; scene.environmentRotation.set(0, q, 0) }
    if (envItem?.p.show && envItem.tex !== undefined) { scene.background = this.pano!.x; scene.backgroundIntensity = +envItem.p.power; scene.backgroundBlurriness = +envItem.p.blur; scene.backgroundRotation.set(0, +envItem.p.rot * Math.PI / 180, 0); if (+envItem.p.blur > 0) scene.background = env }
    if (s.ambient > 0) scene.add(new THREE.AmbientLight(0xffffff, s.ambient * Math.PI))
    if (s.fog > 0) { const c = s.fogColor; scene.fog = new THREE.FogExp2(0, s.fog); scene.fog.color.setRGB(c[0], c[1], c[2]) }

    let order = 0; for (const i of items) {
      if (i.kind === 'light' || i.kind === 'env') continue; const map = i.tex !== undefined ? maps[i.tex] : undefined, L: Live = { key: i.key, item: i }
      if (i.kind === 'image') {
        if (!map) continue; const op = Math.max(0, Math.min(1, +i.p.opacity)), k = JSON.stringify([i.key, 'carte', !!i.p.lit]), q = this.skin(k, () => { const m = i.p.lit ? new THREE.MeshLambertMaterial() : new THREE.MeshBasicMaterial(); m.side = THREE.DoubleSide; m.transparent = true; m.alphaTest = 0.002; m.defines = { ...m.defines, CARD: '' }; return m }, { card: true, map })
        const m = q.mat as THREE.MeshBasicMaterial, e = 2 ** +(i.p.gain ?? 0); m.opacity = op; m.color.setRGB(e, e, e); const o = new THREE.Mesh(this.geometry(i, s), m); o.customDepthMaterial = q.shadow![0]; o.customDistanceMaterial = q.shadow![1]; L.obj = o; L.card = true; o.castShadow = !!i.p.shadow && op > 0.01; o.receiveShadow = !!i.p.lit
      } else if (i.kind === 'model') {
        const M = this.loadModel(String(i.p.model)); if (!M) continue; let e = this.models.get(i.key); if (!e || e.of !== M) { const o = cloneSkinned(M.root); this.models.set(i.key, e = { o, mixer: new THREE.AnimationMixer(o), of: M, used: 0 }) } e.used = this.tick
        const uni = i.p.mat === 'unie' ? this.solid(i, map, s).mat : undefined; e.o.traverse(o => { const m = o as THREE.Mesh; if (!m.isMesh) return; m.userData.own ??= m.material; m.material = uni ?? m.userData.own; m.castShadow = !!i.p.shadow; m.receiveShadow = true; m.frustumCulled = false })
        L.obj = new THREE.Group(); L.obj.add(e.o); L.mixer = e.mixer; e.mixer.stopAllAction(); const n = Math.round(+i.p.anim); if (n > 0 && M.clips[n - 1]) { const a = e.mixer.clipAction(M.clips[n - 1]); a.setLoop(i.p.loop ? THREE.LoopRepeat : THREE.LoopOnce, i.p.loop ? Infinity : 1); a.clampWhenFinished = true; a.play() } else L.mixer = undefined
      } else { const q = this.solid(i, map, s), o = new THREE.Mesh(this.geometry(i, s), q.mat), flat = ['sol', 'mur', 'dôme'].includes(String(i.p.shape)); L.obj = o; L.ground = flat || !!i.p.catch; if (i.from && q.proj) q.proj.value.fromArray(i.from); o.castShadow = !!i.p.shadow && !i.p.catch; o.receiveShadow = !i.p.unlit; if (i.p.shape === 'dôme') { o.castShadow = false; o.receiveShadow = false } }
      L.obj!.matrixAutoUpdate = false; L.obj!.renderOrder = L.card || (i.p.opacity ?? 1) < 1 ? 0 : 0; void order++; scene.add(L.obj!); lives.push(L)
    }
    // Sans lampe ni ciel, un éclairage de studio : on voit toujours ce qu'on pose.
    const lights = bare ? [{ key: 'studio', kind: 'light', M: I4, p: { kind: 'soleil', target: [0, 0, 0], color: '#ffffff', power: 0.75, soft: 3, shadow: true, angle: 40, edge: 0.3, reach: 0, dir: [0.55, 1, 0.8] } } as Item] : lamps
    const place = (at: Item[]) => { const by = new Map(at.map(i => [i.key, i])); for (const l of lives) { const i = by.get(l.key) ?? l.item; l.obj!.matrix.fromArray(this.pose(i, s, l)); l.obj!.matrixWorldNeedsUpdate = true; if (l.mixer) { const M = this.loadModel(String(i.p.model)), D = M?.clips[Math.round(+i.p.anim) - 1]?.duration ?? 0, t = Math.max(0, +i.p.time); l.mixer.setTime(i.p.loop ? t : Math.min(t, D - 1e-4)) } } return by }
    place(mid); scene.updateMatrixWorld(true)
    const cast = new THREE.Box3(), all = new THREE.Box3(), tmp = new THREE.Box3(), boxes = new Map<string, { box: number[]; M: M4 }>()
    for (const l of lives) { tmp.setFromObject(l.obj!, l.item.kind === 'model'); if (tmp.isEmpty()) continue; if (!l.ground) { all.union(tmp); if (l.obj!.castShadow || l.item.kind === 'model') cast.union(tmp) } const o = l.obj!, own = l.item.kind === 'model' ? this.loadModel(String(l.item.p.model))!.box : (o as THREE.Mesh).geometry.boundingBox!; boxes.set(l.key, { box: [...own.min.toArray(), ...own.max.toArray()], M: o.matrix.toArray() }) }
    if (all.isEmpty()) for (const l of lives) all.union(tmp.setFromObject(l.obj!)); if (all.isEmpty()) all.set(new THREE.Vector3(-0.5, -0.5, -0.5), new THREE.Vector3(0.5, 0.5, 0.5)); if (cast.isEmpty()) cast.copy(all)
    const asp = s.w / s.h, auto = (): Cam => { const only = lives.every(l => l.card || l.ground); if (only) return camDefault(asp); const b = new THREE.Sphere(); all.getBoundingSphere(b); const c = b.center.toArray() as V3, z = b.radius / Math.sin(Math.atan(Math.min(S35 / asp, S35) / 2 / 35)) * 0.92; return { m: look(add(c, mul(unit([0.45, 0.32, 1]), z)), c), focal: 35, sensor: S35, focus: z, fstop: 0, shutter: 0 } }
    const camKey = cams.at(-1)?.key, camOf = (at: Item[]) => s.eye ?? at.find(i => i.key === camKey)?.cam, c0 = camOf(mid) ?? auto(); this.last = { clip: s.clip, cam: c0, items: mid, boxes }

    const rig = lights.map(i => this.lamp(i, cast, scene, s, bare)), reach = len(sub(all.getCenter(new THREE.Vector3()).toArray() as V3, at4(c0.m))) + all.getSize(new THREE.Vector3()).length(), far = Math.max(1000, reach * 4), near = Math.max(0.005, Math.min(0.05, reach / 200))
    const depth = s.view === 'profondeur', quick = !!s.quick && !depth, moving = !quick && s.at.length > 1, soft = !depth && !quick && rig.some(l => l.soft > 0), dof = !depth && !quick && c0.fstop > 0 && !s.eye, most = moving || soft || dof ? Math.max(2, s.samples) : 1, N = depth ? 1 : most > 1 ? most > LEAST && !dof ? Math.min(most, Math.max(LEAST, moving ? this.travel(lives, s, camOf, c0, asp) : 0)) : most : this.g.depth === 'f32' ? Math.min(s.samples, 16) : 1, ms = depth || N > 1 || quick ? 0 : 4 /* sans mélanger les deux : un bord posé sur celui de l'image doit rester plein */
    // Un objectif qui déforme montre un peu plus large que l'image idéale : on rend avec une marge, puis on courbe.
    const k1 = s.eye || depth ? 0 : c0.k1 ?? 0, over = k1 ? Math.max(1, ...[[1, 1], [1, 0], [0, 1]].map(([x, y]) => { const q = unbend(k1, asp, x, y); return Math.max(q[0], q[1]) })) : 1, W = Math.round(s.w * over / 2) * 2, H = Math.round(s.h * over / 2) * 2
    // Au-delà du Full HD, deux poses à la fois suffisent : quatre prendraient trop de mémoire.
    const lot = N === 1 ? 1 : Math.min(N, W * H > 2.2e6 ? 2 : 4), rts = Array.from({ length: lot }, (_, i) => this.target(W, H, depth, ms, i)), cam = new THREE.PerspectiveCamera(); cam.matrixAutoUpdate = false; if (depth) this.depths(lives, s)
    let acc: Tex | undefined, held: WebGLTexture[] = []
    for (let k = 0; k < N; k++) {
      const at = moving ? s.at[Math.min(s.at.length - 1, Math.floor((k + 0.5) / N * s.at.length))] : mid, c = camOf(at) ?? c0; if (moving) place(at); this.face(lives, at, c, s)
      const P = projection(c, asp, near, far); if (over > 1) { P[0] /= over; P[5] /= over; P[8] /= over; P[9] /= over }
      if (N > 1) { P[8] -= (halton(k, 2) - 0.5) * 1.76 / W; P[9] -= (halton(k, 3) - 0.5) * 1.76 / H } // un peu moins qu'un pixel : la carte arrondit les bords au seizième
      let m = c.m; if (dof && c.fstop > 0) { const R = c.focal / 2000 / c.fstop, [a, b] = disc(halton(k, 5), halton(k, 7)), x = a * R, y = b * R, F = Math.max(0.01, c.focus); m = [...m]; const d = dir4(m, [x, y, 0]); for (let j = 0; j < 3; j++) m[12 + j] += d[j]; P[8] -= P[0] * x / F; P[9] -= P[5] * y / F }
      cam.projectionMatrix.fromArray(P); cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert(); cam.matrix.fromArray(m); cam.matrixWorldNeedsUpdate = true; cam.near = near; cam.far = far
      const now = new Map(at.map(i => [i.key, i])); for (const l of rig) l.set(now.get(l.key) ?? l.item, soft ? disc(halton(k, 11), halton(k, 13)) : [0, 0]); r.shadowMap.autoUpdate = k === 0 || moving || soft; if (r.shadowMap.autoUpdate) r.shadowMap.needsUpdate = true
      const rt = rts[k % lot]; r.setRenderTarget(rt); r.setClearColor(0, 0); r.clear(); r.render(scene, cam); r.setRenderTarget(null)
      const raw = (r.properties.get(rt.texture) as any).__webglTexture as WebGLTexture; this.leave()
      if (N === 1) { acc = this.lay(raw, s, k1, asp, over); break }
      held.push(raw); if (held.length < lot && k < N - 1) continue
      const o = g.tex(W, H, 'f32'), z = acc, no = this.zero(); g.use(SUM).s('uB', held[0]).s('uC', held[1] ?? no).s('uD', held[2] ?? no).s('uE', held[3] ?? no).f('uK', 1 / N).s('uA', z ?? no); g.draw(o); g.free(z); acc = o; held = []; r.resetState()
    }
    this.leave(); if (N > 1) { const o = this.lay(acc!.t, s, k1, asp, over); g.free(acc); acc = o }
    for (const l of rig) l.free(); for (const c of this.copies) c.busy = false; this.trim(); return acc!
  }
  /** Chemin le plus long parcouru à l'écran pendant la pose, en pixels : une pose par pixel donne un filé sans marches, davantage ne se voit pas. */
  private travel(lives: Live[], s: Shot, camOf: (at: Item[]) => Cam | undefined, c0: Cam, asp: number): number {
    const T = s.at.length, when = Array.from({ length: Math.min(T, 9) }, (_, i) => s.at[Math.round(i * (T - 1) / Math.max(1, Math.min(T, 9) - 1))]), key = (i: Item) => JSON.stringify([i.M, i.p]), lit = (at: Item[]) => at.filter(i => i.kind === 'light' || i.kind === 'env').map(key).join()
    if (lives.length > 60 || lives.some(l => l.mixer) || when.some(at => lit(at) !== lit(when[0]))) return Infinity
    const see = when.map(at => { const c = camOf(at) ?? c0, by = new Map(at.map(i => [i.key, i])); return { V: new THREE.Matrix4().fromArray(projection(c, asp, 0.01, 1000)).multiply(new THREE.Matrix4().fromArray(c.m).invert()), by } }), eye = new THREE.Vector3().fromArray(c0.m, 12), un = new THREE.Matrix4().fromArray(c0.m).multiply(new THREE.Matrix4().fromArray(projection(c0, asp, 0.01, 1000)).invert()), v = new THREE.Vector4(); let far = 0
    for (const l of lives) {
      const own = l.item.kind === 'model' ? this.loadModel(String(l.item.p.model))!.box : (l.obj as THREE.Mesh).geometry.boundingBox!, M = l.obj!.matrix, back = M.clone().invert(), pts: THREE.Vector3[] = []
      for (let k = 0; k < 8; k++) pts.push(new THREE.Vector3(k & 1 ? own.max.x : own.min.x, k & 2 ? own.max.y : own.min.y, k & 4 ? own.max.z : own.min.z))
      // Un sol ou un mur dépasse de l'écran : on suit les points que l'image montre vraiment.
      for (let y = -4; y <= 4; y++) for (let x = -6; x <= 6; x++) { const d = new THREE.Vector3(x / 6, y / 4, 0.5).applyMatrix4(un).sub(eye).normalize(), q = new THREE.Ray(eye.clone(), d).applyMatrix4(back).intersectBox(own, new THREE.Vector3()); if (q) pts.push(q) }
      const at = see.map(({ V, by }) => { const i = by.get(l.key) ?? l.item; return V.clone().multiply(new THREE.Matrix4().fromArray(this.pose(i, s, l))) })
      for (const p of pts) { let len = 0, last: [number, number] | undefined; for (const m of at) { v.set(p.x, p.y, p.z, 1).applyMatrix4(m); if (v.w <= 0.01) { len = 0; last = undefined; break } const q: [number, number] = [v.x / v.w, v.y / v.w]; if (Math.abs(q[0]) > 1.2 || Math.abs(q[1]) > 1.2) { len = 0; break } if (last) len += Math.hypot((q[0] - last[0]) * s.w, (q[1] - last[1]) * s.h) / 2; last = q } if (len > far) far = len }
    }
    return Math.ceil(far)
  }
  private none?: Tex
  private zero() { return this.none ??= this.g.clear(this.g.keep(this.g.tex(2, 2, 'f16'))) }
  private lay(t: WebGLTexture, s: Shot, k1: number, asp: number, over: number) { const g = this.g, o = g.tex(s.w, s.h); g.use(LAY).s('uTex', t).i('uHas', s.back ? 1 : 0).i('uBend', k1 ? 1 : 0).f('uK1', k1).f('uAsp', asp).f('uOver', over); g.s('uBack', s.back ?? this.zero()); return g.draw(o) }

  /** Place finale d'un objet : taille propre à sa sorte, puis matrice de la scène. */
  private pose(i: Item, _s: Shot, l: Live): M4 {
    if (i.kind === 'model') { const b = this.loadModel(String(i.p.model))!.box, sz = b.getSize(new THREE.Vector3()), k = i.p.fit ? 1 / Math.max(1e-6, sz.x, sz.y, sz.z) : 1, c = b.getCenter(new THREE.Vector3()), o: V3 = i.p.stand ? [-c.x, -b.min.y, -c.z] : i.p.fit ? [-c.x, -c.y, -c.z] : [0, 0, 0]; const m = scale4([k, k, k]); m[12] = o[0] * k; m[13] = o[1] * k; m[14] = o[2] * k; return mul4(i.M, m) }
    if ((i.kind === 'shape' || i.kind === 'text' || i.kind === 'relief') && i.p.stand) { const b = (l.obj as THREE.Mesh).geometry.boundingBox!, m = [...I4]; m[13] = -b.min.y; return mul4(i.M, m) }
    return i.M
  }
  /** Les images tournées vers la caméra suivent son orientation, à chaque instant. */
  private face(lives: Live[], at: Item[], c: Cam, s: Shot) { let by: Map<string, Item> | undefined; for (const l of lives) if (l.item.p.face) { by ??= new Map(at.map(i => [i.key, i])); const i = by.get(l.key) ?? l.item, M = this.pose(i, s, l), sc = [0, 4, 8].map(k => Math.hypot(M[k], M[k + 1], M[k + 2])) as V3, m = mul4([...c.m.slice(0, 12), 0, 0, 0, 1], scale4(sc)); m[12] = M[12]; m[13] = M[13]; m[14] = M[14]; l.obj!.matrix.fromArray(m); l.obj!.matrixWorldNeedsUpdate = true } }

  private lamp(i: Item, cast: THREE.Box3, scene: THREE.Scene, s: Shot, bare: boolean) {
    const p = i.p, kind = String(p.kind), col = s.linear(String(p.color)), soft = p.shadow ? +p.soft : 0, big = this.g.depth === 'f32' && (soft <= 0 || s.samples < LEAST) ? 4096 /* une ombre douce est la moyenne de nombreuses ombres décalées : le double de finesse ne s'y voit pas */ : s.quick ? 1024 : 2048, ball = cast.getBoundingSphere(new THREE.Sphere()), R = Math.max(0.05, ball.radius * 1.05)
    const L = kind === 'soleil' ? new THREE.DirectionalLight() : kind === 'lampe' ? new THREE.PointLight() : kind === 'ciel' ? new THREE.HemisphereLight() : new THREE.SpotLight(); L.color.setRGB(col[0], col[1], col[2]); L.intensity = +p.power * Math.PI; scene.add(L); if ('target' in L) scene.add(L.target)
    const shade = !!p.shadow && kind !== 'ciel'; L.castShadow = shade
    if (L instanceof THREE.HemisphereLight) { const c = s.linear(String(p.ground ?? '#404040')); L.groundColor.setRGB(c[0], c[1], c[2]) }
    if (L instanceof THREE.PointLight || L instanceof THREE.SpotLight) { L.decay = 2; L.distance = +p.reach }
    if (L instanceof THREE.SpotLight) { L.angle = Math.min(89, Math.max(1, +p.angle)) * Math.PI / 360; L.penumbra = Math.max(0, Math.min(1, +p.edge)) }
    if (shade) { const h = (L as THREE.DirectionalLight).shadow, n = L instanceof THREE.PointLight ? big / 4 : big; h.mapSize.set(n, n); h.radius = 1.5; h.bias = -0.0004
      if (L instanceof THREE.DirectionalLight) { const c = L.shadow.camera; c.left = c.bottom = -R; c.right = c.top = R; c.near = 0.01; c.far = R * 2 + 2000; h.normalBias = R * 2 / n * 1.5; h.bias = -0.00002 } else { const c = h.camera as any; c.near = 0.02; c.far = Math.max(50, R * 20); h.normalBias = 0.004 } }
    return { key: i.key, item: i, soft, free: () => { (L as any).shadow?.dispose?.(); L.dispose() }, set: (j: Item, d: [number, number]) => {
      const pos: V3 = bare ? add(ball.center.toArray() as V3, mul(p.dir, R * 4)) : at4(j.M), to: V3 = bare ? ball.center.toArray() as V3 : j.p.target as V3, z = unit(sub(pos, to)), x = unit(Math.abs(z[1]) > 0.99 ? [1, 0, 0] : cross([0, 1, 0], z)), y = cross(z, x), jig = (r: number): V3 => add(pos, add(mul(x, d[0] * r), mul(y, d[1] * r)))
      if (L instanceof THREE.HemisphereLight) { L.position.set(0, 1, 0); return }
      if (L instanceof THREE.DirectionalLight) { const D = unit(sub(jig(len(sub(pos, to)) * Math.tan(soft * Math.PI / 360)), to)), c = ball.center.toArray() as V3, q = add(c, mul(D, R + 1)); L.position.set(...q); L.target.position.set(...c); L.target.updateMatrixWorld(); return }
      L.position.set(...jig(soft / 2)); if (L instanceof THREE.SpotLight) { L.target.position.set(...to); L.target.updateMatrixWorld() }
    } }
  }
  /** Remplace les matières par la distance à la caméra : 1 au plus près, 0 au plus loin. */
  private depths(lives: Live[], s: Shot) {
    for (const l of lives) l.obj!.traverse(o => { const m = o as THREE.Mesh; if (!m.isMesh) return; const src = m.material as any, map = l.card ? src.map : null
      const q = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, map, alphaTest: map ? 0.5 : 0 }); if (map) q.defines = { CARD: '' }; const u = { value: new THREE.Vector2(s.near, s.far) }; q.onBeforeCompile = z => { z.uniforms.uZ = u; z.fragmentShader = z.fragmentShader.replace('void main() {', 'uniform vec2 uZ;void main() {').replace('#include <opaque_fragment>', '#include <opaque_fragment>\nfloat zz=1./gl_FragCoord.w;gl_FragColor=vec4(vec3(clamp((uZ.y-zz)/(uZ.y-uZ.x),0.,1.)),1.);') }; q.customProgramCacheKey = () => 'profondeur'; q.fog = false; m.material = q })
  }
  private trim() {
    const old = this.tick - 90; for (const [k, e] of this.geo) if (e.used < old) { e.g.dispose(); this.geo.delete(k) } for (const [k, e] of this.skins) if (e.used < old) { e.mat.dispose(); e.shadow?.forEach(m => m.dispose()); this.skins.delete(k) }
    for (const [k, e] of this.models) if (e.used < old) { e.mixer.uncacheRoot(e.o); this.models.delete(k) } const gl = this.g.gl; this.copies = this.copies.filter(c => { if (c.used >= old) return true; gl.deleteTexture(c.t); gl.deleteFramebuffer(c.fbo); return false })
  }
}

// ——— Texte en volume
let pen: OffscreenCanvas | undefined
/** Lettres en relief, centrées sur l'origine. Un mètre de corps : la taille se règle ensuite. */
function letters(p: Record<string, any>): THREE.BufferGeometry {
  const lines = String(p.text).split('\n'), E = Math.min(320, Math.max(64, 9000 / Math.max(1, ...lines.map(l => l.length)))), lh = +(p.leading ?? 1.15) * E, tr = +p.tracking / 100 * E; pen ??= new OffscreenCanvas(8, 8); let c = pen.getContext('2d', { willReadFrequently: true })!
  const font = `${p.italic ? 'italic ' : ''}${Math.round(+p.weight)} ${E}px "${String(p.font).replace(/["\\]/g, '')}", "Archivo Variable", "Helvetica Neue", Arial, sans-serif`, set = () => { c.font = font; c.fontKerning = 'normal'; (c as any).letterSpacing = `${tr}px`; c.textBaseline = 'alphabetic'; c.fillStyle = '#fff' }
  set(); const ws = lines.map(l => c.measureText(l).width - (l ? tr : 0)), W = Math.max(1, ...ws), pad = Math.ceil(E * 0.6), w = Math.ceil(W) + pad * 2, h = Math.ceil(lines.length * lh) + pad * 2; if (w > 16000 || h > 16000 || !String(p.text).trim()) return new THREE.BoxGeometry(1e-4, 1e-4, 1e-4)
  pen.width = w; pen.height = h; c = pen.getContext('2d', { willReadFrequently: true })!; set(); lines.forEach((l, i) => c.fillText(l, pad + (p.align === 'gauche' ? 0 : p.align === 'droite' ? W - ws[i] : (W - ws[i]) / 2), pad + i * lh + lh / 2 + E * 0.35)); const d = c.getImageData(0, 0, w, h).data, a = new Float32Array(w * h); for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] / 255
  return relief(a, w, h, E, +p.depth, +p.bevel, p.align === 'gauche' ? pad : p.align === 'droite' ? w - pad : w / 2, h / 2)
}
/** Volume tiré d'une image d'opacité. `u` : pixels par mètre. */
export function relief(a: ArrayLike<number>, w: number, h: number, u: number, depth: number, bevel: number, cx = w / 2, cy = h / 2): THREE.BufferGeometry {
  const P = (l: [number, number][]) => l.map(q => new THREE.Vector2((q[0] + 0.5 - cx) / u, (cy - q[1] - 0.5) / u)), ss = solids(a, w, h).map(s => { const o = new THREE.Shape(P(s.out)); o.holes.push(...s.holes.map(l => new THREE.Path(P(l)))); return o }); if (!ss.length) return new THREE.BoxGeometry(1e-4, 1e-4, 1e-4)
  const b = Math.max(0, bevel), D = Math.max(1e-4, depth), g = new THREE.ExtrudeGeometry(ss, { depth: Math.max(1e-4, D - 2 * b), bevelEnabled: b > 1e-5, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 4, curveSegments: 1 }); g.translate(0, 0, -Math.max(1e-4, D - 2 * b) / 2); g.clearGroups(); const s = toCreasedNormals(g, 0.6); g.dispose(); const q = s.attributes.position, uv = s.attributes.uv, nm = s.attributes.normal, F = q.array as Float32Array; for (let i = 0; i < q.count; i += 3) { const z = F[i * 3 + 2]; if (Math.abs(F[i * 3 + 5] - z) < 1e-7 && Math.abs(F[i * 3 + 8] - z) < 1e-7) for (let k = 0; k < 3; k++) nm.setXYZ(i + k, 0, 0, Math.sign(z) || 1) } /* les faces restent planes jusqu'au biseau */ const W = w / u, H = h / u; for (let i = 0; i < q.count; i++) uv.setXY(i, (q.getX(i) + cx / u) / W, (q.getY(i) + (h - cy) / u) / H); return s
}
