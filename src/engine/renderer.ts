// Compositeur : le même code sert à la visionneuse, aux regards de l'agent et à l'export.
import type { Relief } from '../core/relief'
import type { Anim, Clip, Effect, GradeNode, Mask, Media, ParamDef, Project, Shape, Timeline, TitleProps, Tracker, Transition, OutputSpace } from '../core/types'
import { fullGrade } from '../core/grades'
import { alive, fillIn } from '../core/tokens'
import { app3, at, clipEnd, fpsOf, inv3, isAnim, lane, lastFrame, maxOf, mul3, rankAt, rgb, speedOf, srcTime, toSec } from '../core/util'
import { gamutMatrix, OUTPUTS, rgbToXyz, SPACES, whiteBalance } from './color'
import { curveFn, warpField, ZONES, type Lut } from './curves'
import { effectDef, type EffectDef } from './effects'
import type { Pass } from './define'
import { eased, transitionDef, type TransitionDef } from './transitions'
import { GL, type Tex } from './gl'
import { camDefault, inv4, mul4, type Cam, type M4 } from './space'
import * as SH from './shaders'
import { Scene3D, type ModelLoader } from './scene3d'
import { drawCredits, drawTitle } from './title'
import { exprGlsl, nodeDef } from './nodes'
import { GraphRun, Memo, nodeSource, usesBelow, zoomOf, type Ctx } from './graph'

export interface Frame { tex: WebGLTexture; /** Image laissée en trois plans, luminance dans `tex` : zéro et étendue de la luminance, puis coefficients rouge et bleu. */ yuv?: { cb: WebGLTexture; cr: WebGLTexture; k: [number, number, number, number] }; w: number; h: number; stacked?: boolean; premul?: boolean; /** Image voisine, en attendant la bonne : rien de ce qu'elle donne n'est gardé en mémoire. */ stand?: boolean }
export interface Need { key: string; kind: 'media' | 'matte'; id: string; t: number }
export interface RenderOpts { scale?: number; /** Rend les plans bruts, sans étalonnage. */ noGrade?: boolean; noFx?: boolean; /** Lumière de scène telle quelle, sans mise en image ni étalonnage ni effets : ce que voient les premiers effets. */ raw?: boolean; /** Montre la sortie d'un nœud de composition au lieu du montage. */ node?: { clip: string; id: string }; /** Autre point de vue sur la scène 3D de ce nœud. */ eye?: Cam; /** Relève les couleurs qui arrivent à un nœud d'étalonnage, en points du plan. */ tap?: { clip: string; node: string; pts: number[][]; out: number[][] }; only?: string; hide?: string[]; skipSubtitles?: boolean }
export type LutLoader = (path: string) => Lut | undefined

const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]
/** Cadre de sortie entièrement à l'intérieur du plan (matrice sortie → plan). */
const full = (inv: number[]) => [[0, 0], [1, 0], [0, 1], [1, 1]].every(([u, v]) => inv[6] * u + inv[7] * v + inv[8] > 1e-6 && app3(inv, u, v).every(q => q > -1e-6 && q < 1 + 1e-6))
const BLENDS = ['normal', 'add', 'screen', 'multiply', 'overlay', 'softlight', 'hardlight', 'lighten', 'darken', 'difference', 'color', 'luminosity']
const T = (x: number, y: number) => [1, 0, x, 0, 1, y, 0, 0, 1]
const S = (x: number, y: number) => [x, 0, 0, 0, y, 0, 0, 0, 1]
const linAp1 = (() => { const M = gamutMatrix('rec709', 'ap1'); return (h: string) => { const c = rgb(h).map(v => v ** 2.4); return [0, 1, 2].map(i => M[i * 3] * c[0] + M[i * 3 + 1] * c[1] + M[i * 3 + 2] * c[2]) } })()

export const paramUniform = (p: ParamDef) => `uniform ${p.type === 'color' ? 'vec3' : p.type === 'point' ? 'vec2' : p.type === 'vec' ? 'vec3' : p.type === 'bool' ? 'bool' : p.type === 'enum' ? 'int' : 'float'} p_${p.id};\n`
/** Les noms du relief ne sont posés que pour les effets qui le demandent : une fonction écrite par l'utilisateur garde les siens. */
export const effectSource = (params: ParamDef[], glsl: string, relief = false) => SH.FX_HEAD + (relief ? SH.RELIEF_HEAD : '') + params.map(paramUniform).join('') + glsl
export const transitionSource = (params: ParamDef[], glsl: string) => SH.TR_HEAD + params.map(paramUniform).join('') + glsl

/** Fige des choix connus d'avance dans le shader : les branches mortes disparaissent à la compilation (trois fois plus rapide sans carte graphique). */
const fixed = new Map<string, string>()
export function fix(src: string, v: Record<string, number | boolean>): string {
  const k = src.length + JSON.stringify(v), hit = fixed.get(k); if (hit) return hit; let head = ''
  let o = src; for (const [n, x] of Object.entries(v)) { o = o.replace(new RegExp(`(uniform (?:int|bool) [^;]*?)\\b${n}\\b,?([^;]*;)`), (_, a, b) => (a + b).replace(/,;/, ';').replace(/^uniform (int|bool) ;/, '')); head += `const ${typeof x === 'boolean' ? 'bool' : 'int'} ${n}=${x};\n` }
  const i = o.indexOf('uniform'); o = o.slice(0, i) + head + o.slice(i); fixed.set(k, o); return o
}
export const needKey = (kind: 'media' | 'matte', id: string, t: number, fps: number) => `${kind}:${id}@${Math.floor(t * fps + 1e-3)}`

/** Timeline exportée à une autre taille : px vaut le rapport à la taille d'origine, pour les plans montrés pixel pour pixel. */
export type Sized = Timeline & { px?: number }
interface Ref { clip: Clip; t: number; M: number[] }

/** Format des plans vidéo : réduction de la couleur en puissances de deux, bits par valeur, coefficients rouge et bleu de la luminance. */
export interface Planes { sub: [number, number]; bits: number; k: [number, number] }
export const planar = (w: number, h: number, sub: [number, number]) => w % 4 === 0 && (sub[1] === 0 || h % 2 === 0)
export class Renderer {
  gl: GL
  private luts = new Map<string, { tex: WebGLTexture; n: number; lut: Lut } | null>()
  private curves = new Map<string, WebGLTexture>()
  private titles = new Map<string, { tex: WebGLTexture; used: number }>()
  private canvas2d: OffscreenCanvas
  private smooth = new WeakMap<Tracker, Map<string, number[][]>>()
  private pts?: WebGLTexture
  /** Résultats des nœuds de composition, gardés d'une image à l'autre. */
  memo = new Memo(this)
  private tick = 0
  loadLut: LutLoader = () => undefined
  /** Rendu des scènes 3D, préparé la première fois qu'un graphe en contient une. */
  private stage?: Scene3D
  loadModel: ModelLoader = () => undefined
  get space() { if (!this.stage) { this.stage = new Scene3D(this.gl); this.stage.loadModel = id => this.loadModel(id) } return this.stage }
  /** Dernière scène rendue, s'il y en a une : la visionneuse y accroche ses poignées. */
  get stage3d() { return this.stage?.last }
  /** Objets, caméra et encombrements de la scène 3D d'un plan à l'image f. */
  look3d(p: Project, tl: Timeline, c: Clip, f: number, o: { node?: string; eye?: Cam } = {}) {
    if (!c.graph) return; const m = c.media ? p.media[c.media] : undefined, w = m?.width || tl.width, h = m?.height || tl.height, s = new GraphRun(this, { ...this.graphCtx(p, tl, c), w, h, eye: o.eye }, c.graph).scene(f, o.node); if (!s.render && !s.items.length) return
    // Les encombrements viennent de la dernière image dessinée ; un objet qui a bougé depuis les emmène.
    const l = this.stage?.last?.clip === c.id ? this.stage.last : undefined, boxes = new Map<string, { box: number[]; M: M4 }>(); for (const i of s.items) { const b = l?.boxes.get(i.key), was = l?.items.find(q => q.key === i.key); if (b && was) boxes.set(i.key, { box: b.box, M: mul4(mul4(i.M, inv4(was.M)), b.M) }) }
    return { ...s, cam: s.cam ?? l?.cam ?? camDefault(w / h), aspect: w / h, boxes }
  }
  linear = linAp1
  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) { this.gl = new GL(canvas); this.canvas2d = new OffscreenCanvas(8, 8) }

  // ——— Quelles images faut-il décoder ?
  private at(tl: Timeline, track: string, f: number): { c: Clip; prev?: Clip; k?: number; type?: Clip['tin'] }[] {
    const cs = lane(tl, track), i = rankAt(cs, f)
    for (const j of [i, i + 1]) { // transition d'entrée centrée sur la coupe, ou décalée dans le plan s'il n'a pas de voisin : seuls le plan en cours et le suivant peuvent en montrer une
      const c = cs[j], tr = c?.tin; if (!tr || c.on === false) continue
      const q = cs[j - 1], pv = q && clipEnd(q) === c.start ? q : undefined, a = pv ? c.start - Math.floor(tr.dur / 2) : c.start
      if (f >= a && f < a + tr.dur) return [{ c, prev: pv?.on === false ? undefined : pv, k: (f - a + 0.5) / tr.dur, type: tr }]
    }
    const c = cs[i]; if (!c || c.on === false || f >= clipEnd(c)) return []
    if (c.tout && f >= clipEnd(c) - c.tout.dur) return [{ c, k: 1 - (f - (clipEnd(c) - c.tout.dur) + 0.5) / c.tout.dur, type: c.tout }]
    return [{ c }]
  }
  private srcT(p: Project, tl: Timeline, c: Clip, f: number) {
    const m = p.media[c.media!], t = srcTime(tl, c, f - c.start)
    return Math.min(Math.max(0, t), Math.max(0, m.duration - 0.5 / (m.fps || 25)))
  }
  /** Sous-montage et image qu'il montre à cet instant. Il prend la sortie du montage qui le contient : une seule mise en image, à la fin. */
  private inside(p: Project, tl: Timeline, c: Clip, f: number): { tl: Timeline; f: number } | undefined {
    const n = c.nest ? p.timelines[c.nest] : undefined; if (!n || this.depth > 8) return; const last = lastFrame(n) - 1; if (last < 0) return
    let t = this.inner.get(n); if (!t || t.output !== tl.output || t.peak !== tl.peak) this.inner.set(n, t = { ...n, output: tl.output, peak: tl.peak })
    return { tl: t, f: Math.min(last, Math.max(0, Math.floor(srcTime(tl, c, f - c.start) * fpsOf(n) + 1e-3))) }
  }
  private inner = new WeakMap<Timeline, Timeline>()
  /** Étage du rendu : 0 pour le montage lui-même. */ private depth = 0
  private deeper<T>(f: () => T): T { this.depth++; try { return f() } finally { this.depth-- } }
  /** Plan qui cache entièrement ce qui se trouve dessous : opaque, sans effet ni masque, et couvrant tout le cadre. */
  private covers(p: Project, tl: Timeline, c: Clip, f: number) {
    const m = c.media ? p.media[c.media] : undefined, x = c.tf
    if (c.kind !== 'media' || !m || m.kind === 'audio' || m.hasAlpha || !m.width || c.mask || c.follow || (c.blend ?? 'normal') !== 'normal' || c.fx?.some(e => e.on) || c.graph?.nodes.length && c.graph.on !== false || x?.crop || x?.motionBlur || (x?.opacity ?? 1) !== 1) return false
    return full(inv3(this.matrix(p, tl, c, f)))
  }
  /** Première piste utile à cette image : inutile de décoder et de dessiner ce qu'un plan opaque recouvre. */
  private floor(p: Project, tl: Timeline, f: number, o: RenderOpts) {
    if (!o.only && !o.hide && !o.node) for (let i = tl.tracks.length - 1; i > 0; i--) { const t = tl.tracks[i]; if (t.kind !== 'video' || t.mute) continue; const h = this.at(tl, t.id, f); if (h.length === 1 && !h[0].type && this.covers(p, tl, h[0].c, f)) return i }
    return 0
  }
  needs(p: Project, tl: Timeline, f: number, o: RenderOpts = {}): Need[] {
    const out = new Map<string, Need>()
    const media = (c: Clip) => { if (c.nest) { const s = this.inside(p, tl, c, f); if (s) for (const n of this.deeper(() => this.needs(p, s.tl, s.f))) out.set(n.key, n); return } const m = c.media && p.media[c.media]; if (!m || m.kind === 'audio') return; const t = m.kind === 'image' ? 0 : this.srcT(p, tl, c, f); const key = needKey('media', m.id, t, m.fps || 25); out.set(key, { key, kind: 'media', id: m.id, t }) }
    const matte = (id: string | undefined, t: number) => { const x = id && p.mattes[id]; if (!x) return; const u = Math.min(Math.max(t, x.from), x.to - 0.5 / x.fps) - x.from; const key = needKey('matte', x.id, u, x.fps); out.set(key, { key, kind: 'matte', id: x.id, t: u }) }
    const extras = (c: Clip) => {
      if (this.graphed(c)) for (const n of new GraphRun(this, { ...this.graphCtx(p, tl, c), w: tl.width, h: tl.height }, c.graph!).needs(f, o.node?.clip === c.id ? o.node.id : undefined)) out.set(n.key, n)
      const masks = [c.mask, ...(c.fx ?? []).filter(e => e.on).map(e => e.mask), ...(fullGrade(tl, c)?.nodes ?? []).filter(n => n.on).map(n => n.mask)]
      for (const mk of masks) if (mk?.matte) { const x = p.mattes[mk.matte], r = x && this.ref(p, tl, c, f, x.media); if (r) matte(mk.matte, r.t) }
      for (const k of ['depth', 'relief'] as const) if ((c.fx ?? []).some(e => e.on && effectDef(e.type)?.needs?.includes(k))) { const r = this.passOf(p, tl, c, f, k); if (r) matte(r.id, r.t) }
    }
    for (const t of tl.tracks.slice(this.floor(p, tl, f, o))) { if (t.kind !== 'video' || t.mute) continue; for (const h of this.at(tl, t.id, f)) for (const c of [h.c, h.prev]) if (c && (!o.only || o.only === c.id)) { media(c); extras(c) } }
    return [...out.values()]
  }
  /** Passe calculée qui couvre cet instant : profondeur ou relief. La plus récente l'emporte. */
  passOf(p: Project, tl: Timeline, c: Clip, f: number, kind: 'depth' | 'relief') {
    for (const x of Object.values(p.mattes).reverse()) if (x.kind === kind) { const r = this.ref(p, tl, c, f, x.media); if (r && r.t >= x.from - 0.1 && r.t <= x.to + 0.1) return { id: x.id, t: r.t, M: r.M } }
  }
  /** Le plan qui montre `media` à cette image : lui-même, sinon celui du dessous. M : coordonnées du plan → coordonnées du média. */
  ref(p: Project, tl: Timeline, c: Clip, f: number, media: string): Ref | undefined {
    if (c.media === media) return { clip: c, t: this.srcT(p, tl, c, f), M: I3 }
    const o = tl.tracks.filter(t => t.kind === 'video').map(t => { const cs = lane(tl, t.id); return cs[rankAt(cs, f)] }).find(x => x && x.media === media && x.on !== false && f < clipEnd(x))
    if (!o) return
    return { clip: o, t: this.srcT(p, tl, o, f), M: mul3(inv3(this.matrix(p, tl, o, f)), this.matrix(p, tl, c, f)) }
  }

  // ——— Géométrie
  private fitSize(p: Project, tl: Timeline, c: Clip): [number, number] {
    const m: Pick<Media, 'width' | 'height' | 'rotation'> | undefined = c.media ? p.media[c.media] : c.nest ? p.timelines[c.nest] as any : undefined
    if (!m || !m.width) return [1, 1]
    const rot = (m.rotation ?? 0) % 180 !== 0, a = (rot ? m.height / m.width : m.width / m.height), b = tl.width / tl.height, fit = c.tf?.fit ?? 'fit'
    if (fit === 'stretch') return [1, 1]
    if (fit === 'none') { const px = (tl as Sized).px ?? 1; return [(rot ? m.height : m.width) * px / tl.width, (rot ? m.width : m.height) * px / tl.height] }
    return (fit === 'fit') === (a > b) ? [1, b / a] : [a / b, 1]
  }
  /** Taille à laquelle un plan est montré au plus grand, rapportée à celle de sa source. Un suivi ou un effet peut l'agrandir sans prévenir : la source reste alors entière. */
  shown(p: Project, tl: Timeline, c: Clip): number {
    const m: { width: number; height: number } | undefined = c.media ? p.media[c.media] : c.nest ? p.timelines[c.nest] : undefined, x = c.tf; if (!m?.width || c.follow || c.fx?.length || c.graph?.nodes.length || c.mask || fullGrade(tl, c)?.nodes.some(n => n.mask)) return 1
    const [fw, fh] = this.fitSize(p, tl, c), s = maxOf(x?.scale, 1); return Math.max(fw * tl.width * s * maxOf(x?.sx, 1) / m.width, fh * tl.height * s * maxOf(x?.sy, 1) / m.height)
  }
  /** Coordonnées normalisées du plan → coordonnées normalisées de sortie. */
  matrix(p: Project, tl: Timeline, c: Clip, f: number, sub = 0): number[] {
    const t = f - c.start + sub, x = c.tf ?? {}, [fw, fh] = this.fitSize(p, tl, c), W = tl.width, H = tl.height
    const s = at(x.scale, t, 1), r = at(x.rot, t, 0) * Math.PI / 180, ax = x.ax ?? 0.5, ay = x.ay ?? 0.5
    const w = fw * W * s * at(x.sx, t, 1) * (x.flipX ? -1 : 1), h = fh * H * s * at(x.sy, t, 1) * (x.flipY ? -1 : 1)
    const px = W / 2 + (ax - 0.5) * fw * W + at(x.x, t, 0) * W, py = H / 2 + (ay - 0.5) * fh * H + at(x.y, t, 0) * H
    let M = mul3(S(1 / W, 1 / H), mul3(T(px, py), mul3([Math.cos(r), -Math.sin(r), 0, Math.sin(r), Math.cos(r), 0, 0, 0, 1], mul3(S(w, h), T(-ax, -ay)))))
    const tr = c.follow && p.trackers[c.follow.tracker], host = c.follow && tl.clips[c.follow.clip]
    if (tr && host && host.id !== c.id) {
      const Mh = this.matrix(p, tl, host, f), H3 = this.track(tr, srcTime(tl, host, f + sub - host.start)), Ho = mul3(Mh, mul3(H3, inv3(Mh)))
      if (c.follow!.mode === 'full') M = mul3(Ho, M)
      else { const [cx, cy] = app3(M, 0.5, 0.5), [nx, ny] = app3(Ho, cx, cy); M = mul3(T(nx - cx, ny - cy), M) }
    }
    return M
  }
  track(tr: Tracker, t: number): number[] {
    const x = Math.min(tr.m.length - 1, Math.max(0, (t - tr.from) * tr.fps)), i = Math.floor(x + 1e-3), f = Math.max(0, x - i), a = tr.m[i], b = tr.m[Math.min(tr.m.length - 1, i + 1)]
    return a.map((v, j) => v + (b[j] - v) * f)
  }
  private stab(tr: Tracker, t: number, amount: number) {
    let c = this.smooth.get(tr); if (!c) this.smooth.set(tr, c = new Map())
    const k = amount.toFixed(3); let s = c.get(k)
    if (!s) {
      const sg = Math.max(0.5, amount * amount * tr.fps * 4), R = Math.ceil(sg * 3), n = tr.m.length
      s = tr.m.map((_, i) => { const o = new Array(9).fill(0); let w = 0; for (let j = i - R; j <= i + R; j++) { const q = j < 0 ? -j : j >= n ? 2 * n - 2 - j : j; const m = tr.m[Math.min(n - 1, Math.max(0, q))], g = Math.exp(-((j - i) ** 2) / (2 * sg * sg)); for (let z = 0; z < 9; z++) o[z] += m[z] * g; w += g } return o.map(v => v / w) })
      c.set(k, s)
    }
    const i = Math.min(tr.m.length - 1, Math.max(0, Math.round((t - tr.from) * tr.fps)))
    return mul3(tr.m[i], inv3(s[i]))
  }

  // ——— Ressources
  private lut(path: string) {
    let h = this.luts.get(path); if (h !== undefined) return h
    const l = this.loadLut(path); if (!l) return null
    const gl = this.gl.gl, t = this.gl.scratch(gl.TEXTURE_3D)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB32F, l.size, l.size, l.size, 0, gl.RGB, gl.FLOAT, l.data); this.gl.params(gl.NEAREST, gl.TEXTURE_3D); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE)
    h = { tex: t, n: l.size, lut: l }; this.luts.set(path, h); return h
  }
  private curveTex(n: GradeNode) {
    const k = JSON.stringify(n.curves), hit = this.curves.get(k); if (hit) { this.curves.delete(k); this.curves.set(k, hit); return hit }
    const c = n.curves!, d = new Float32Array(1024 * 9)
    const row = (r: number, pts: number[][] | undefined, id: (x: number) => number, wrap = false) => { const f = pts?.length ? curveFn(pts, wrap) : id; for (let i = 0; i < 1024; i++) d[r * 1024 + i] = f(i / 1023) }
    const x = (v: number) => v, h = () => 0.5
    row(0, c.m, x); row(1, c.r, x); row(2, c.g, x); row(3, c.b, x); row(4, c.hh, h, true); row(5, c.hs, h, true); row(6, c.hl, h, true); row(7, c.ls, h); row(8, c.ss, h)
    const gl = this.gl.gl, t = this.gl.scratch(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 1024, 9, 0, gl.RED, gl.FLOAT, d); this.gl.params()
    if (!gl.getExtension('OES_texture_float_linear')) this.gl.params(gl.NEAREST)
    this.curves.set(k, t); if (this.curves.size > 64) { const [ok, ot] = this.curves.entries().next().value!; gl.deleteTexture(ot); this.curves.delete(ok) }
    return t
  }

  // ——— Masques
  mask(p: Project, tl: Timeline, c: Clip, m: Mask, w: number, h: number, f: number, frames: Map<string, Frame>): Tex | undefined {
    if (!m.shapes?.length && !m.matte) return
    const g = this.gl, lf = f - c.start, tr = m.tracker ? p.trackers[m.tracker] : undefined
    let inv = I3
    if (tr) { const r = this.ref(p, tl, c, f, tr.media); if (r) inv = mul3(inv3(r.M), mul3(inv3(this.track(tr, r.t)), r.M)) }
    let acc: Tex | undefined
    for (const s of m.shapes ?? []) {
      const out = g.tex(w, h), box = this.box(s, lf)
      g.use(SH.MASK_SHAPE).i('uType', ['ellipse', 'rect', 'poly', 'gradient'].indexOf(s.type)).i('uOp', ['add', 'sub', 'inter'].indexOf(s.op ?? 'add')).i('uFirst', acc ? 0 : 1).f('uBox', ...box).f('uRot', at(s.rot, lf, 0) * Math.PI / 180).f('uSoft', at(s.soft, lf, 0.05)).f('uAsp', w / h).f('uOpa', at(s.opacity, lf, 1)).m('uInv', inv)
      if (acc) g.s('uAcc', acc)
      if (s.type === 'poly') { const pts = this.flatten(at(s.pts, lf, [])); if (pts.length < 3) { g.free(out); continue } g.s('uPts', this.ptsTex(pts)).i('uN', pts.length).f('uBounds', ...this.bounds(pts, w / h, at(s.soft, lf, 0.05), h)) }
      g.draw(out); g.free(acc); acc = out
    }
    if (m.matte) {
      const x = p.mattes[m.matte], r = x && this.ref(p, tl, c, f, x.media), u = r && Math.min(Math.max(r.t, x.from), x.to - 0.5 / x.fps) - x.from, fr = r && frames.get(needKey('matte', x.id, u!, x.fps))
      const out = g.tex(w, h)
      if (fr) { g.use(SH.MASK_MATTE).s('uMatte', fr.tex).i('uHas', acc ? 1 : 0).m('uRef', r!.M); if (acc) g.s('uAcc', acc); g.draw(out) } else g.clear(out)
      g.free(acc); acc = out
    }
    if (!acc) return
    const px = h / 1080
    if (m.grow) { const o = g.tex(w, h); g.use(SH.MASK_GROW).s('uTex', acc).f('uR', Math.abs(m.grow) * px / w, Math.abs(m.grow) * px / h).f('uSign', m.grow); g.draw(o); g.free(acc); acc = o }
    const r = (m.feather ?? 0) * px * 0.5
    if (r > 0.3 || m.invert) {
      const a = g.tex(w, h), b = g.tex(w, h), q = Math.max(r, 0.01)
      g.use(SH.BLUR).s('uTex', acc).f('uD', 1 / w, 0).f('uR', q).i('uInv', 0).draw(a)
      g.use(SH.BLUR).s('uTex', a).f('uD', 0, 1 / h).f('uR', q).i('uInv', m.invert ? 1 : 0).draw(b); g.free(a, acc); acc = b
    }
    return acc
  }
  private box(s: Shape, t: number): [number, number, number, number] { return [at(s.x, t, 0.5), at(s.y, t, 0.5), at(s.w, t, 0.25), at(s.h, t, 0.25)] }
  /** Contour en segments : [x, y, adoucissement]. Chaque courbe est découpée selon sa courbure, à un dixième de pixel près. */
  private flatten(p: number[][]): number[][] {
    const o: number[][] = [], z = (q: number[]) => (q[6] ?? 0) / 1080
    p.slice(0, 1024).forEach((a, i) => {
      const b = p[(i + 1) % p.length], c1 = [a[0] + (a[4] ?? 0), a[1] + (a[5] ?? 0)], c2 = [b[0] + (b[2] ?? 0), b[1] + (b[3] ?? 0)], bend = 1920 * Math.max(Math.hypot(a[0] - 2 * c1[0] + c2[0], a[1] - 2 * c1[1] + c2[1]), Math.hypot(c1[0] - 2 * c2[0] + b[0], c1[1] - 2 * c2[1] + b[1]))
      const N = !a[4] && !a[5] && !b[2] && !b[3] ? 1 : Math.min(48, Math.max(2, Math.ceil(Math.sqrt(bend * 7.5))))
      for (let k = 0; k < N; k++) { const t = k / N, u = 1 - t; o.push([...[0, 1].map(j => u * u * u * a[j] + 3 * u * u * t * c1[j] + 3 * u * t * t * c2[j] + t * t * t * b[j]), z(a) * u + z(b) * t]) }
    })
    return o.slice(0, 2048)
  }
  private bounds(p: number[][], asp: number, soft: number, h: number): [number, number, number, number] { const m = 3 / h, r: [number, number, number, number] = [1e9, 1e9, -1e9, -1e9]; let z = 0; for (const q of p) { r[0] = Math.min(r[0], q[0] * asp); r[1] = Math.min(r[1], q[1]); r[2] = Math.max(r[2], q[0] * asp); r[3] = Math.max(r[3], q[1]); z = Math.max(z, q[2]) } const e = (soft + z) / 2 + m; return [r[0] - e, r[1] - e, r[2] + e, r[3] + e] }
  private ptsTex(p: number[][]) {
    const gl = this.gl.gl; if (!this.pts) { this.pts = this.gl.scratch(); this.gl.params(gl.NEAREST) }
    gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D, this.pts); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, p.length, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array(p.flatMap(q => [q[0], q[1], q[2] ?? 0, 0]))); return this.pts
  }

  // ——— Étalonnage
  private tap: RenderOpts['tap']
  private grade(p: Project, tl: Timeline, c: Clip | null, nodes: GradeNode[], src: Tex, f: number, log: boolean, space: string, frames: Map<string, Frame>): { tex: Tex; display: boolean } {
    const g = this.gl, t = c ? f - c.start : f; let cur = src, base = src, display = false, dispBase = false, last: Tex | undefined
    const sp = SPACES[space as keyof typeof SPACES] ?? SPACES.rec709, live = nodes.filter(n => n.on), drop = (x: Tex | undefined, ...keep: (Tex | undefined)[]) => { if (x && x !== src && !keep.includes(x)) g.free(x) }
    for (const [i, n] of live.entries()) {
      const join = i ? n.join ?? 'serie' : 'serie', share = join === 'parallele' || join === 'calque', next = live[i + 1]
      if (!share) { const o = base; base = cur; dispBase = display; drop(o, cur) }
      const isLog = log && !dispBase; if (this.tap && c?.id === this.tap.clip && n.id === this.tap.node) this.probe(base, isLog)
      const K = this.selection(p, tl, c, n, base, f, frames, isLog, join === 'exterieur' ? last ?? null : undefined)
      g.free(last); last = undefined; if (join === 'exterieur' && !K) continue
      const lut = n.lut ? this.lut(n.lut.path) : null, A = <V,>(v: Anim<V> | undefined, d: V) => at(v, t, d), W4 = [0, 0, 0, 0] as any
      const cu = n.curves, hue = !!(cu && (cu.hh?.length || cu.hs?.length || cu.hl?.length || cu.ls?.length || cu.ss?.length)), rgbc = !!(cu && (cu.m?.length || cu.r?.length || cu.g?.length || cu.b?.length)), ls = n.lut?.space ?? 'rec709'
      const zones = ZONES.some(z => n[z.id] || (n.zones?.[z.id]?.[2] ?? 1) !== 1), logw = !!(n.logLow || n.logMid || n.logHigh), warp = !!n.warp?.pts.length, det = A(n.detail, 0), soft = det ? this.softY(base, isLog) : undefined
      g.use(fix(SH.GRADE, { uLog: isLog, uHasMask: !!K, uHasCurves: rgbc, uHasHue: hue, uKeyShow: !!(n.key?.on && n.key.show), uHasLut: !!lut, uHasZones: zones, uHasLogW: logw, uHasWarp: warp, uHasDetail: !!soft, uJoin: join === 'parallele' ? 1 : join === 'calque' ? 2 : 0, uLutSpace: !lut || ls === 'rec709' ? 0 : ls === 'acescct' ? 1 : 2, uSrcSpace: lut && ls !== 'rec709' && ls !== 'acescct' ? sp.id : 0 })).s('uTex', base).m('uWB', whiteBalance(A(n.temp, 0), A(n.tint, 0)))
        .f('uMix', A(n.mix, 1)).f('uExp', A(n.exposure, 0)).f('uCon', A(n.contrast, 1)).f('uPiv', A(n.pivot, 0.48)).f('uSat', A(n.sat, 1)).f('uVib', A(n.vib, 0)).f('uHue', A(n.hue, 0)).f('uSh', A(n.shadows, 0)).f('uHi', A(n.highlights, 0))
        .f('uLift', ...(A(n.lift, W4))).f('uGam', ...(A(n.gamma, W4))).f('uGain', ...(A(n.gain, W4))).f('uOff', ...(A(n.offset, W4)))
      if (zones) ZONES.forEach((z, k) => { const [a, b, s] = n.zones?.[z.id] ?? [z.at, z.soft, 1]; g.f(`uZa[${k}]`, ...(A(n[z.id], W4))).f(`uZb[${k}]`, a, Math.max(0.05, b), s, z.up ? 1 : -1) })
      if (logw) g.f('uLs', ...(A(n.logLow, W4))).f('uLm', ...(A(n.logMid, W4))).f('uLh', ...(A(n.logHigh, W4))).f('uLr', ...(n.logRange ?? [0.33, 0.62]))
      if (share) g.s('uUnder', cur)
      if (K) g.s('uMask', K)
      if (warp) g.s('uWarp', this.warpTex(n))
      if (soft) g.s('uSoftY', soft).f('uDetail', det)
      if (rgbc || hue) g.s('uCurves', this.curveTex(n))
      if (lut) g.s('uLut', lut.tex, g.gl.TEXTURE_3D).f('uLutN', lut.n).f('uLutMix', n.lut!.mix ?? 1).f('uLutMin', ...(lut.lut.min)).f('uLutMax', ...(lut.lut.max)).m('uSrcMi', gamutMatrix('ap1', sp.gamut))
      const out = g.tex(src.w, src.h); g.draw(out); g.free(soft); drop(cur, base); cur = out
      if (next?.join === 'exterieur') last = K; else g.free(K)
      if (lut && n.lut!.space === 'source') display = true
    }
    g.free(last); drop(base, cur); return { tex: cur, display }
  }
  private probe(src: Tex, log: boolean) {
    const g = this.gl, P = this.tap!.pts.slice(0, 32), o = g.tex(P.length, 1, 'f32'), d = new Float32Array(P.length * 4); g.use(fix(SH.PROBE, { uLog: log })).s('uTex', src).f('uRes', src.w, src.h); P.forEach((q, i) => g.f(`uPt[${i}]`, q[0], q[1])); g.draw(o)
    g.gl.bindFramebuffer(g.gl.FRAMEBUFFER, o.fbo!); g.gl.readPixels(0, 0, P.length, 1, g.gl.RGBA, g.gl.FLOAT, d); g.free(o); this.tap!.out = P.map((_, i) => [...d.subarray(i * 4, i * 4 + 3)]); this.tap = undefined
  }
  /** Sélection d'un nœud : couleur isolée, affinée, puis zone. `outer` : ce que le nœud précédent a pris, et que celui-ci laisse. */
  private selection(p: Project, tl: Timeline, c: Clip | null, n: GradeNode, src: Tex, f: number, frames: Map<string, Frame>, log: boolean, outer: Tex | null | undefined): Tex | undefined {
    if (outer === null) return undefined
    const g = this.gl, w = src.w, h = src.h, px = h / 1080, mk = n.mask && c ? this.mask(p, tl, c, n.mask, w, h, f, frames) : undefined, k = n.key; let q: Tex | undefined
    const step = (set: () => unknown) => { const o = g.tex(w, h); set(); g.draw(o); g.free(q); q = o }
    if (k?.on) {
      const mode = { hsl: 0, rgb: 1, lum: 2, points: 3 }[k.mode ?? 'hsl'], B = k.mode === 'rgb' ? [k.r, k.g, k.b].map(x => x ?? [0, 1, 0.05]) : [k.h, k.s, k.l], pts = [...(k.add ?? []).map(v => [v, 1] as const), ...(k.sub ?? []).map(v => [v, -1] as const)].slice(0, 32)
      step(() => { g.use(fix(SH.QUALIFY, { uLog: log, uMode: mode })).s('uTex', src).i('uKn', pts.length).i('uInv', k.invert ? 1 : 0).f('uKa', ...(B[0] as [number, number, number])).f('uKb', ...(B[1] as [number, number, number])).f('uKc', ...(B[2] as [number, number, number])).f('uTol', k.tol ?? 0.05, k.soft ?? 0.05).f('uClean', ...(k.clean ?? [0, 1])).f('uDen', k.denoise ?? 0).f('uPx', px).f('uRes', w, h)
        pts.forEach(([v, s], i) => { const y = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; g.f(`uKp[${i}]`, (v[2] - y) / 1.8556, (v[0] - y) / 1.5748, y * 0.4, s) }) })
      if (k.grow) step(() => g.use(SH.KEY_GROW).s('uTex', q!).f('uRes', w, h).f('uR', k.grow! * px))
      if (k.blur) for (const d of [[1 / w, 0], [0, 1 / h]] as const) step(() => g.use(SH.BLUR).s('uTex', q!).f('uD', ...d).f('uR', k.blur! * px * 0.5).i('uInv', 0))
    }
    if (outer || q && mk) { const a = q, o = g.tex(w, h); g.use(SH.KEY_JOIN).i('uHasA', a ? 1 : 0).i('uHasB', mk ? 1 : 0).i('uHasC', outer ? 1 : 0); if (a) g.s('uTex', a); if (mk) g.s('uB', mk); if (outer) g.s('uC', outer); g.draw(o); g.free(a, mk); return o }
    return q ?? mk
  }
  /** Lumière adoucie, à demi-définition : la référence du détail des tons moyens. */
  private softY(src: Tex, log: boolean): Tex {
    const g = this.gl, w = Math.max(8, src.w >> 1), h = Math.max(8, src.h >> 1), a = g.tex(w, h), b = g.tex(w, h), r = h / 1080 * 22
    g.use(fix(SH.SOFT_Y, { uLog: log })).s('uTex', src).draw(a); g.use(SH.BLUR).s('uTex', a).f('uD', 1 / w, 0).f('uR', r).i('uInv', 0).draw(b); g.use(SH.BLUR).s('uTex', b).f('uD', 0, 1 / h).f('uR', r).i('uInv', 0).draw(a); g.free(b); return a
  }
  private warpTex(n: GradeNode) {
    const k = JSON.stringify(n.warp), hit = this.curves.get(k); if (hit) { this.curves.delete(k); this.curves.set(k, hit); return hit }
    const f = warpField(n.warp!.pts, n.warp!.size), d = new Float32Array(65 * 64 * 4)
    for (let y = 0; y < 64; y++) for (let x = 0; x < 65; x++) d.set(f(x / 64, y / 63), (y * 65 + x) * 4)
    const gl = this.gl.gl, t = this.gl.scratch(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 65, 64, 0, gl.RGBA, gl.FLOAT, d); this.gl.params(); this.curves.set(k, t); return t
  }

  // ——— Effets
  setParams(defs: ParamDef[], params: Record<string, any>, t: number) {
    for (const d of defs) {
      const v = at(params[d.id], t, d.def), n = 'p_' + d.id
      if (d.type === 'color') this.gl.f(n, ...(linAp1(String(v)))); else if (d.type === 'point') this.gl.f(n, +v[0], +v[1]); else if (d.type === 'vec') this.gl.f(n, +v[0], +v[1], +v[2])
      else if (d.type === 'bool') this.gl.i(n, v ? 1 : 0); else if (d.type === 'enum') this.gl.i(n, Math.max(0, (d.opts ?? []).indexOf(v))); else if (d.type === 'float' || d.type === 'angle') this.gl.f(n, +v)
    }
  }
  def(p: Project, type: string): EffectDef | undefined {
    const d = effectDef(type); if (d) return d
    const s = p.shaders[type]; if (s && s.kind !== 'transition') return { id: s.id, label: s.label, cat: 'Sur mesure', doc: s.doc ?? '', params: s.params, passes: [{ glsl: s.glsl }], kind: s.kind as any }
  }
  effect(p: Project, tl: Timeline, c: Clip, fx: Pick<Effect, 'type' | 'params' | 'mask' | 'mix'>, src: Tex, f: number, frames: Map<string, Frame>): Tex {
    const d = this.def(p, fx.type); if (!d) return src
    const g = this.gl, lf = f - c.start; let track = I3, ref = I3, matte: Frame | undefined, depth: Frame | undefined, shape: Frame | undefined, how: Relief | undefined
    const tr = fx.mask?.tracker ? p.trackers[fx.mask.tracker] : fx.params.tracker ? p.trackers[String(fx.params.tracker)] : undefined
    if (tr) { const r = this.ref(p, tl, c, f, tr.media); if (r) track = d.id === 'stabilize' ? this.stab(tr, r.t, at(fx.params.smooth, lf, 0.8)) : mul3(inv3(r.M), mul3(this.track(tr, r.t), r.M)) }
    if (d.needs?.includes('matte') && fx.mask?.matte) { const x = p.mattes[fx.mask.matte], r = x && this.ref(p, tl, c, f, x.media); if (r) { ref = r.M; matte = frames.get(needKey('matte', x.id, Math.min(Math.max(r.t, x.from), x.to - 0.5 / x.fps) - x.from, x.fps)) } }
    for (const k of ['depth', 'relief'] as const) if (d.needs?.includes(k)) { const r = this.passOf(p, tl, c, f, k), x = r && p.mattes[r.id]; if (r && x) { ref = r.M; const fr = frames.get(needKey('matte', x.id, Math.min(Math.max(r.t, x.from), x.to - 0.5 / x.fps) - x.from, x.fps)); if (k === 'depth') depth = fr; else if (x.relief) { shape = fr; how = x.relief } } }
    if (d.needs?.includes('matte') && !matte) return src
    let prev = src; const tags = new Map<string, Tex>(), held = (t: Tex) => t === src || [...tags.values()].includes(t)
    const v = (id: string) => at(fx.params[id], lf, d.params.find(x => x.id === id)?.def) as number
    for (const ps of d.passes) {
      if (ps.when && !ps.when(v)) continue
      const sc = ps.scale ?? 1, out = g.tex(src.w * sc, src.h * sc)
      g.use(effectSource(d.params, ps.glsl, d.needs?.includes('relief'))).s('uSrc', src).s('uPrev', prev).f('uRes', out.w, out.h).f('uTime', toSec(tl, lf)).f('uFrame', lf).f('uDur', toSec(tl, c.dur)).f('uPx', out.h / 1080).f('uScale', 1).m('uTrack', track).m('uRef', ref).i('uHasDepth', depth ? 1 : 0)
      if (matte) g.s('uMatte', matte.tex); if (depth) g.s('uDepth', depth.tex)
      if (d.needs?.includes('relief')) { g.i('uHasRelief', shape ? 1 : 0); if (shape && how) g.s('uRelief', shape.tex).f('uSpan', how.near, how.far, how.subject).f('uSun', ...how.sun) }
      for (const [k, t] of tags) g.s('u_' + k, t)
      this.setParams(d.params, fx.params, lf); g.draw(out); if (!held(prev)) g.free(prev); prev = out; if (ps.tag) tags.set(ps.tag, out)
    }
    for (const t of tags.values()) if (t !== prev) g.free(t)
    const mix = at(fx.mix, lf, 1), mk = fx.mask && !d.needs?.includes('matte') ? this.mask(p, tl, c, fx.mask, src.w, src.h, f, frames) : undefined
    if (mix < 1 || mk) { const o = g.tex(src.w, src.h); g.use(SH.MIX_MASK).s('uA', src).s('uB', prev).f('uK', mix).i('uHas', mk ? 1 : 0); if (mk) g.s('uMask', mk); g.draw(o); g.free(prev, mk); prev = o }
    return prev
  }

  // ——— Plan → calque
  title(tl: Timeline, c: Clip, t: TitleProps, W: number, H: number, lf: number): Tex {
    const g = this.gl, gl = g.gl, animd = t.roll?.step || t.in || t.out || t.words?.length || isAnim(t.size) || isAnim(t.tracking), key = JSON.stringify([t, W, H, animd ? lf : 0, animd ? c.dur : 0])
    let h = this.titles.get(key)
    if (!h) {
      const cv = this.canvas2d; if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H }
      if (t.roll) drawCredits(cv.getContext('2d')!, t, W, H, lf, c.dur, tl.height / ((tl as Sized).px ?? 1)); else drawTitle(cv.getContext('2d')!, t, W, H, lf, c.dur, fpsOf(tl))
      const tex = g.scratch(); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, cv); g.params()
      h = { tex, used: ++this.tick }; this.titles.set(key, h) // datée dès sa création, sinon la purge ci-dessous jetterait la texture qu’on va lire
      if (this.titles.size > 24) { let o: any; for (const e of this.titles) if (!o || e[1].used < o[1].used) o = e; gl.deleteTexture(o[1].tex); this.titles.delete(o[0]) }
    }
    h.used = ++this.tick
    const out = g.tex(W, H); g.use(SH.TITLE_IN).s('uTex', h.tex).draw(out); return out
  }
  /** Le plan passe par un graphe de composition. */
  private graphed(c: Clip) { return !!c.graph && c.graph.on !== false && c.graph.nodes.length > 0 }
  private graphCtx(p: Project, tl: Timeline, c: Clip): Pick<Ctx, 'p' | 'tl' | 'c' | 'plan' | 'planNeed' | 'planNeeds'> {
    return { p, tl, c, plan: () => undefined, planNeeds: f => { const s = c.nest && this.inside(p, tl, c, f); return s ? this.deeper(() => this.needs(p, s.tl, s.f)) : [] }, planNeed: f => { const m = c.kind === 'media' ? p.media[c.media!] : undefined; if (!m || m.kind === 'audio') return; const t = m.kind === 'image' ? 0 : this.srcT(p, tl, c, f); return { key: needKey('media', m.id, t, m.fps || 25), kind: 'media', id: m.id, t } } }
  }
  /** Taille de décodage d'un média montré sur `width` pixels de large. */
  private decoded(m: Media, fr: Frame, width: number) {
    const rot = (m.rotation ?? 0) % 180 !== 0, sh = fr.h / (fr.stacked ? 2 : 1), rw = rot ? sh : fr.w, rh = rot ? fr.w : sh, sc = Math.min(1, Math.max(0.05, width / rw)), q = (v: number) => Math.max(2, Math.round(v * sc / 2) * 2)
    return { rw, rh, w: q(rw), h: q(rh) }
  }
  /** Réduction plus rapide et moins fine : seulement pendant une lecture que la machine ne suit pas. */
  coarse = false
  /** Image d'un fichier → lumière linéaire, réduite à la taille utile. */
  decode(m: Media, fr: Frame, width: number): Tex {
    const g = this.gl, sp = SPACES[m.space], { rw, rh, w, h } = this.decoded(m, fr, width), out = g.tex(w, h), one = rw / w < 1.01 && rh / h < 1.01, taps = (r: number) => one ? 1 : Math.min(this.coarse ? 2 : 6, Math.ceil(Math.max(1, r) * 1.5))
    return g.use(fix(SH.DECODE, { uSpace: sp.id, uStack: !!fr.stacked, uPremul: !!fr.premul, uYuv: !!fr.yuv, uRot: m.rotation ?? 0, uNx: taps(rw / w), uNy: taps(rh / h) })).s('uTex', fr.tex).s('uCb', fr.yuv?.cb ?? null).s('uCr', fr.yuv?.cr ?? null).f('uK', ...(fr.yuv?.k ?? [0, 1, 0, 0])).m('uM', gamutMatrix(sp.gamut, 'ap1')).f('uRatio', rw / w, rh / h).f('uSrc', rw, rh).draw(out)
  }
  /** Lumière de scène → image d'affichage. */
  display(src: Tex, scene: 1 | 2, peak = 1, white = scene === 1 ? 16 : 4.93): Tex { const g = this.gl; return g.use(SH.DRT).s('uTex', src).i('uMode', scene).f('uPeak', peak).f('uWhite', white).draw(g.tex(src.w, src.h)) }
  private layer(p: Project, tl: Timeline, c: Clip, f: number, W: number, H: number, frames: Map<string, Frame>, below: Tex, o: RenderOpts): Tex | undefined {
    const g = this.gl, lf = f - c.start, gr = this.graphed(c); let src: Tex, scene = 0, space = 'rec709', w = W, h = H, base: (f: number) => Tex | undefined
    if (c.kind === 'media') {
      const m = p.media[c.media!]; if (!m || m.kind === 'audio') return
      const frameAt = (q: number) => frames.get(needKey('media', m.id, m.kind === 'image' ? 0 : this.srcT(p, tl, c, q), m.fps || 25)), fr = frameAt(f); if (!fr) return
      const width = this.fitSize(p, tl, c)[0] * W * maxOf(c.tf?.scale, 1) * Math.max(maxOf(c.tf?.sx, 1), maxOf(c.tf?.sy, 1)) * (gr ? zoomOf(c.graph!) : 1)
      ;({ w, h } = this.decoded(m, fr, width)); space = m.space; scene = SPACES[m.space].scene; base = q => { const x = frameAt(q); return x && this.decode(m, x, width) }
    } else if (c.kind === 'nest') {
      const n = p.timelines[c.nest!]; if (!n || !this.inside(p, tl, c, f)) return
      const width = this.fitSize(p, tl, c)[0] * W * maxOf(c.tf?.scale, 1) * Math.max(maxOf(c.tf?.sx, 1), maxOf(c.tf?.sy, 1)) * (gr ? zoomOf(c.graph!) : 1), z = Math.min(1, Math.max(0.05, width / n.width)); w = Math.round(n.width * z); h = Math.round(n.height * z)
      base = q => { const s = this.inside(p, tl, c, q); return s && this.deeper(() => this.render(p, s.tl, s.f, frames, { scale: z, raw: o.raw })) }
    } else if (c.kind === 'title') base = q => this.title(tl, c, alive(c.title!.text) ? { ...c.title!, text: fillIn(p, tl, q, c.title!.text) } : c.title!, W, H, q - c.start)
    else if (c.kind === 'generator') base = q => { const z = g.clear(g.tex(W, H)), r = this.effect(p, tl, c, { type: c.gen!.type, params: c.gen!.params }, z, q, frames); if (r !== z) g.free(z); return r }
    else base = () => g.use(SH.MIX_MASK).s('uA', below).s('uB', below).f('uK', 1).i('uHas', 0).draw(g.tex(W, H))
    if (gr) { const node = o.node?.clip === c.id ? o.node.id : undefined; src = new GraphRun(this, { ...this.graphCtx(p, tl, c), w, h, frames, plan: base, below, eye: node ? o.eye : undefined }, c.graph!).render(f, node) }
    else src = base(f)!
    const step = (n: Tex) => { if (n !== src) { g.free(src); src = n } }
    const fx = o.noFx || o.raw ? [] : (c.fx ?? []).filter(e => e.on), stage = (e: Effect) => this.def(p, e.type)?.stage ?? 'post'
    for (const e of fx) if (stage(e) === 'pre') step(this.effect(p, tl, c, e, src, f, frames))
    let display = false
    const gd = fullGrade(tl, c)
    if (gd && !o.noGrade && !o.raw) { const r = this.grade(p, tl, c, gd.nodes, src, f, scene === 1, space, frames); display = r.display; step(r.tex) }
    const hdr = OUTPUTS[tl.output].hdr, peak = hdr ? (tl.peak ?? 1000) / 203 : 1, roll = gd?.rolloff ?? 0
    const mode = display ? 0 : scene === 1 ? 1 : scene === 2 ? 2 : roll > 0 ? 2 : 0
    if (mode && !o.raw) step(this.display(src, mode, peak, mode === 1 ? 16 : scene === 2 ? 4.93 : 1 + roll * 4))
    for (const e of fx) if (stage(e) !== 'pre') step(this.effect(p, tl, c, e, src, f, frames))
    const mk = c.mask && o.node?.clip !== c.id && this.mask(p, tl, c, c.mask, src.w, src.h, f, frames)
    if (mk) { const out = g.tex(src.w, src.h); g.use(SH.APPLY_MASK).s('uTex', src).s('uMask', mk).draw(out); g.free(mk); step(out) }
    // Transformation
    const mb = c.tf?.motionBlur ?? 0, n = mb > 0 ? 17 : 1, M0 = this.matrix(p, tl, c, f)
    if (n === 1 && src.w === W && src.h === H && !c.tf?.crop && at(c.tf?.opacity, lf, 1) === 1 && M0.every((v, i) => Math.abs(v - I3[i]) < 1e-7)) return src // plan déjà à la bonne taille : rien à rééchantillonner
    const inv = Array.from({ length: n }, (_, k) => inv3(n === 1 ? M0 : this.matrix(p, tl, c, f, (k / (n - 1) - 0.5) * mb)))
    const out = g.tex(W, H), shrink = src.w / (Math.hypot(M0[0] * W, M0[3] * H) || 1)
    const near = (v: number, e = 0.02) => Math.abs(v - Math.round(v)) < e, sharp = Math.abs(M0[1]) + Math.abs(M0[3]) < 1e-6 && Math.abs(M0[0] * W - src.w) < 0.6 && Math.abs(M0[4] * H - src.h) < 0.6 && (near(M0[2] * W) || Math.abs(M0[2]) < 1e-6) && (near(M0[5] * H) || Math.abs(M0[5]) < 1e-6)
    g.use(fix(SH.TRANSFORM, { uN: n, uSS: sharp ? 1 : Math.min(4, Math.max(1, Math.ceil(shrink - 0.05))), uFilt: sharp ? 0 : 1, uAff: inv.every(m => Math.abs(m[6]) + Math.abs(m[7]) + Math.abs(m[8] - 1) < 1e-9), uFull: !c.tf?.crop && n === 1 && full(inv[0]) })).s('uTex', src).f('uRes', W, H).f('uIn', src.w, src.h).f('uOp', at(c.tf?.opacity, lf, 1)).f('uCrop', ...(at(c.tf?.crop, lf, [0, 0, 0, 0] as any)))
    inv.forEach((m, k) => g.m(`uInv[${k}]`, m).f(`uE[${k}]`, 1 / Math.hypot(m[0] / W, m[1] / H), 1 / Math.hypot(m[3] / W, m[4] / H)))
    g.draw(out); g.free(src); return out
  }

  /** Mélange de deux images pleines à l'instant k (0 à 1) d'une transition. */
  transition(p: Project, tr: Transition, a: Tex, b: Tex, k: number, time: number): Tex {
    const g = this.gl, W = a.w, H = a.h, cs = p.shaders[tr.type], d = transitionDef(tr.type) ?? (cs?.kind === 'transition' ? { params: cs.params, glsl: cs.glsl } : transitionDef('dissolve')!), v = tr.params ?? {}, back = !!v.reverse
    // À l'envers : les deux plans échangent leur place et le temps recule, si bien que l'on part toujours du plan sortant.
    const t = eased(v.ease ?? (d as TransitionDef).ease, back ? 1 - k : k); if (back) [a, b] = [b, a]
    if (t <= 0 || t >= 1) { const n = g.tex(W, H); return g.use(SH.MIX_MASK).s('uA', a).s('uB', b).f('uK', t <= 0 ? 0 : 1).i('uHas', 0).draw(n) } // aux deux bouts, l'image est exactement celle du plan
    let prev: Tex | undefined, kept: Tex | undefined
    for (const ps of (d as TransitionDef).passes?.concat({ glsl: d.glsl }) ?? [{ glsl: d.glsl } as Pass]) for (let i = 0; i < (ps.n ?? 1); i++) {
      const sc = ps.scale ?? 1, out = g.tex(W * sc, H * sc)
      g.use(transitionSource(d.params, ps.glsl)).s('uA', a).s('uB', b).s('uPrev', prev ?? a).s('uKeep', kept ?? a).i('uI', i).f('uT', t).f('uTime', time).f('uRes', out.w, out.h).f('uPx', out.h / 1080); this.setParams(d.params, v, 0); g.draw(out)
      if (prev !== kept) g.free(prev); prev = out; if (ps.keep) { g.free(kept); kept = out }
    }
    if (kept !== prev) g.free(kept); return prev!
  }

  render(p: Project, tl: Timeline, f: number, frames: Map<string, Frame>, o: RenderOpts = {}): Tex {
    const g = this.gl, W = Math.round(tl.width * (o.scale ?? 1)), H = Math.round(tl.height * (o.scale ?? 1))
    let acc = g.clear(g.tex(W, H)), blank = true; if (!this.depth) { this.memo.trim(); this.tap = o.tap }
    const alone = o.node && tl.clips[o.node.clip], solo = !!alone && !usesBelow(alone.graph ?? { nodes: [] }) && alone.kind !== 'adjustment'
    const blend = (l: Tex, mode: string) => { if (blank && mode === 'normal') { g.free(acc); acc = l; blank = false; return } blank = false; const n = g.tex(W, H); g.use(SH.BLEND).s('uA', acc).s('uB', l).i('uMode', Math.max(0, BLENDS.indexOf(mode))).draw(n); g.free(acc, l); acc = n }
    for (const t of tl.tracks.slice(this.floor(p, tl, f, o))) {
      if (t.kind !== 'video' || t.mute) continue
      for (const h of this.at(tl, t.id, f)) {
        if (o.only ? h.c.id !== o.only && h.prev?.id !== o.only : o.hide?.includes(h.c.id)) continue
        if (alone && h.c.id === alone.id) { const v = this.layer(p, tl, h.c, f, W, H, frames, acc, { ...o, noFx: true, noGrade: true }); return v ?? g.clear(g.tex(W, H)) }
        if (solo) continue
        const b = this.layer(p, tl, h.c, f, W, H, frames, acc, o)
        if (!h.type) { if (!b) continue; blend(b, h.c.blend ?? 'normal'); continue }
        const a = h.prev && this.layer(p, tl, h.prev, f, W, H, frames, acc, o), z = g.clear(g.tex(W, H)), n = this.transition(p, h.type, a ?? z, b ?? z, h.k!, toSec(tl, f)); g.free(a, b, z); blend(n, h.c.blend ?? 'normal')
      }
    }
    if (tl.grade && !o.noGrade && !o.only && !o.raw) { const r = this.grade(p, tl, null, tl.grade.nodes, acc, f, false, 'rec709', frames).tex; if (r !== acc) { g.free(acc); acc = r } }
    return acc
  }
  /** Encode vers la cible. `present` : canevas (retourné) ; `u8` : texture lisible ; `u16` : 16 bits par canal, dans une texture 16 bits ou empaquetés sur deux texels de 8 bits. */
  output(tl: Timeline, src: Tex, to: 'present' | 'u8' | 'u16' | 'f32', o: { preview?: boolean; alpha?: boolean; view?: number; cmp?: Tex; split?: number; frame?: number; bg?: [number, number, number]; /** Taille du canevas, posée seulement quand l'image est prête : la changer efface l'écran. */ size?: [number, number] } = {}): Tex | null {
    const g = this.gl, out = OUTPUTS[tl.output], sdr = o.preview && out.hdr, sp = sdr ? OUTPUTS.rec709 : out
    g.use(fix(SH.OUTPUT, { uSpace: sp.id, uPack: to === 'u16' ? g.n16 ? 2 : 1 : 0, uAlpha: !!o.alpha, uTone: !!sdr, uDither: to === 'present', uView: o.view ?? 0, uHasCmp: !!o.cmp })).s('uTex', src).m('uM', gamutMatrix('ap1', sp.gamut)).f('uBg', ...(o.bg ?? [0, 0, 0])).f('uPeak', (tl.peak ?? 1000) / 203).i('uFlip', to === 'present' ? 1 : 0).f('uFrame', o.frame ?? 0).f('uSplit', o.split ?? 0)
    g.s('uCmp', o.cmp ?? src)
    if (to === 'present') { const c = g.canvas; if (o.size && (c.width !== o.size[0] || c.height !== o.size[1])) [c.width, c.height] = o.size; g.draw(null); return null }
    const t = to === 'u16' ? g.n16 ? g.tex(src.w, src.h, 'u16') : g.tex(src.w * 2, src.h, 'u8') : g.tex(src.w, src.h, to); return g.draw(t)
  }
  /** Image finie (`u16`) → plans vidéo : la carte graphique fait la conversion, et trois à cinq fois moins d'octets partent vers l'encodeur. */
  planes(src: Tex, y: Planes): Tex {
    const g = this.gl, rows = src.h + 2 * ((src.w >> y.sub[0]) * (src.h >> y.sub[1])) / src.w, t = g.tex(src.w / 4, rows, y.bits === 8 ? 'u8' : 'u16')
    // La couleur d'abord réduite en largeur, puis en hauteur : quatre fois moins de lectures que d'un seul coup.
    const col = g.use(SH.PACK_H(!!y.sub[0])).s('uTex', src).i2('uSize', src.w, src.h).f('uK', ...y.k).draw(g.tex(src.w >> y.sub[0], src.h, 'rg'))
    g.use(SH.PACK(y.sub, y.bits)).s('uTex', src).s('uCol', col).i2('uSize', src.w, src.h).f('uK', ...y.k).draw(t); g.free(col); return t
  }
  /** Image finie → XYZ 12 bits pour la copie cinéma, déjà rangé comme l'encodeur l'attend. */
  xyz(src: Tex, out: OutputSpace, W: number, H: number): Tex { const g = this.gl; return g.use(SH.XYZ).s('uTex', src).i2('uSize', src.w, src.h).i2('uBox', W, H).m('uM', rgbToXyz(OUTPUTS[out].gamut)).draw(g.tex(W * 3 / 2, H, 'u8')) }
  /** Lumière et couleurs d'une image vidéo → image 16 bits. `span` : ce que vaut 1.0 dans les textures, ramené à l'échelle 8 bits. */
  unpack(light: WebGLTexture, colour: WebGLTexture, to: Tex, y: Planes, full: boolean, span: number) {
    const g = this.gl, C: [number, number] = [to.w >> y.sub[0], to.h >> y.sub[1]], tall = y.sub[1] ? g.use(SH.UNPACK_V).s('uCol', colour).i2('uC', ...C).draw(g.tex(C[0], to.h, 'rg')) : undefined
    g.use(SH.UNPACK(!!y.sub[0], !!tall)).s('uTex', light).s('uCol', tall ?? colour).i2('uC', ...C).f('uK', span, 0, ...y.k).i('uFull', full ? 1 : 0).draw(to); g.free(tall); return to
  }
  /** Octets de la texture ; en 16 bits, deux par canal, le faible d'abord. */
  read(t: Tex): Uint8Array { const gl = this.gl.gl, b = new Uint8Array(t.w * t.h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo!); if (t.fmt === 'u16') { const d = new Uint16Array(b.length); gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.UNSIGNED_SHORT, d); return new Uint8Array(d.buffer) } gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, b); return b }
  readF(t: Tex): Float32Array { const gl = this.gl.gl, b = new Float32Array(t.w * t.h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo!); gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, b); return b }
  /** Vérifie les formules d'un nœud Expression. */
  checkExpr(params: Record<string, string>): string | null { try { this.gl.compile(nodeSource(nodeDef('expr')!.params, exprGlsl(params))); return null } catch (e: any) { return String(e.message) } }
  /** Vérifie un shader sur mesure sans l'utiliser. Renvoie le journal d'erreurs, ou null. */
  check(kind: 'effect' | 'generator' | 'transition', params: ParamDef[], glsl: string): string | null { try { this.gl.compile(kind === 'transition' ? transitionSource(params, glsl) : effectSource(params, glsl)); return null } catch (e: any) { return String(e.message) } }
}
