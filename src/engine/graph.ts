// Calcul d'un graphe de nœuds. On déplie d'abord les nœuds utiles à l'image demandée, puis on les calcule une seule fois chacun, en rendant les textures dès qu'elles ne servent plus.
// Chaque étape porte une signature : tant qu'elle ne change pas d'une image à l'autre, son résultat est relu au lieu d'être recalculé.
import type { Clip, Graph, GraphNode, Mask, ParamDef, Project, Timeline } from '../core/types'
import { app3, at, inv3, isAnim, maxOf, mul3, toSec } from '../core/util'
import { SPACES } from './color'
import type { Tex } from './gl'
import { exprGlsl, nodeDef, outNode, type NodeDef } from './nodes'
import type { Pass } from './define'
import { HEAD, TRANSFORM } from './shaders'
import type { Item } from './scene3d'
import { add, app4, at4, I4, inv4, len, look, mul4, placed, poseAt, projection, rot4, scale4, sub, trs, type Cam, type M4, type V3 } from './space'
import { fix, needKey, paramUniform, type Frame, type Need, type Renderer } from './renderer'

const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]
const T = (x: number, y: number) => [1, 0, x, 0, 1, y, 0, 0, 1], S = (x: number, y: number) => [x, 0, 0, 0, y, 0, 0, 0, 1]

const NODE_HEAD = HEAD + `uniform sampler2D uSrc,uA,uC,uNext,uPrv,uPrev,uKeep;uniform int uI;uniform vec2 uRes;uniform float uTime,uFrame,uDur,uPx;const float PI=3.14159265;
vec4 S(vec2 u){return texture(uSrc,u);}vec4 A(vec2 u){return texture(uA,u);}vec4 C(vec2 u){return texture(uC,u);}vec4 N(vec2 u){return texture(uNext,u);}vec4 V(vec2 u){return texture(uPrv,u);}vec4 P(vec2 u){return texture(uPrev,u);}vec4 Q(vec2 u){return texture(uKeep,u);}
`
/** Les réglages lus par le moteur (texte, média, suivi…) n'ont pas d'uniform. */
export const nodeSource = (params: ParamDef[], glsl: string) => NODE_HEAD + params.filter(p => !['text', 'media', 'matte', 'tracker'].includes(p.type)).map(paramUniform).join('') + glsl
const COPY = HEAD + 'uniform sampler2D uTex;void main(){o=texture(uTex,vUv);}'
const HALF = HEAD + 'uniform sampler2D uTex;void main(){vec2 h=.5/vec2(textureSize(uTex,0));vec4 a=vec4(0.);for(int y=0;y<4;y++)for(int x=0;x<4;x++){vec2 k=vec2(x,y)-1.5;a+=texture(uTex,vUv+k*2.*h)*(abs(k.x)>1.?.125:.375)*(abs(k.y)>1.?.125:.375);}o=a;}'
const LIMIT = HEAD + 'uniform sampler2D uA,uB,uM1,uM2;uniform bool uHas1,uHas2;uniform float uK;void main(){float k=uK;if(uHas1)k*=clamp(texture(uM1,vUv).a,0.,1.);if(uHas2)k*=texture(uM2,vUv).r;o=mix(texture(uA,vUv),texture(uB,vUv),k);}'
const TINT = HEAD + 'uniform sampler2D uM,uAcc;uniform vec3 uC;uniform float uW;void main(){float m=texture(uM,vUv).r*uW;o=texture(uAcc,vUv)+vec4(uC*m,m);}'
const LERP = HEAD + 'uniform sampler2D uA,uB;uniform float uK;void main(){o=mix(texture(uA,vUv),texture(uB,vUv),uK);}'
const MATTE = HEAD + 'uniform sampler2D uTex;uniform mat3 uRef;void main(){vec3 q=uRef*vec3(vUv,1.);vec2 u=q.xy/q.z;float m=u.x<0.||u.x>1.||u.y<0.||u.y>1.?0.:texture(uTex,u).r;o=vec4(m);}'
const STACK = HEAD + `uniform sampler2D ${Array.from({ length: 9 }, (_, i) => 'uT' + i).join(',')};uniform int uN,uMode;void main(){vec4 v[9];${Array.from({ length: 9 }, (_, i) => `v[${i}]=texture(uT${i},vUv);`).join('')}
 if(uMode==1){for(int i=0;i<uN-1;i++)for(int j=0;j<uN-1-i;j++){vec4 a=min(v[j],v[j+1]),b=max(v[j],v[j+1]);v[j]=a;v[j+1]=b;}o=(uN%2==1)?v[uN/2]:.5*(v[uN/2]+v[uN/2-1]);return;}
 vec4 a=v[0];for(int i=1;i<uN;i++)a=uMode==0?a+v[i]:uMode==2?max(a,v[i]):min(a,v[i]);o=uMode==0?a/float(uN):a;}`

/** Rectangle unité → quadrilatère donné par ses coins (haut gauche, haut droit, bas droit, bas gauche). */
export function quad(a: number[], b: number[], c: number[], d: number[]): number[] {
  const sx = a[0] - b[0] + c[0] - d[0], sy = a[1] - b[1] + c[1] - d[1], x1 = b[0] - c[0], y1 = b[1] - c[1], x2 = d[0] - c[0], y2 = d[1] - c[1], den = x1 * y2 - x2 * y1 || 1e-9, g = (sx * y2 - x2 * sy) / den, h = (x1 * sy - sx * y1) / den
  return [b[0] - a[0] + g * b[0], d[0] - a[0] + h * d[0], a[0], b[1] - a[1] + g * b[1], d[1] - a[1] + h * d[1], a[1], g, h, 1]
}

interface Step { deps: Step[]; needs?: Need[]; /** Ce dont dépend le résultat, en plus des entrées. null : jamais relu d'une image à l'autre. */ sig: string | null; run: (t: Tex[]) => Tex | undefined; key?: number | null; uses: number; tex?: Tex; hit?: boolean }
export interface Ctx { p: Project; tl: Timeline; c: Clip; w: number; h: number; frames?: Map<string, Frame>; /** Image du plan à l'image f de la timeline. */ plan: (f: number) => Tex | undefined; /** Images d'un sous-montage. */ planNeeds: (f: number) => Need[]; planNeed: (f: number) => Need | undefined; below?: Tex; /** Point de vue de travail sur une scène 3D. */ eye?: Cam }
/** Objets d'une scène 3D : images dont elle se sert, ce qui la définit, et sa disposition à tout instant. */
interface Stage { deps: Step[]; sig: unknown[]; at: (g: number) => Item[] }

/** Résultats gardés d'une image à l'autre, et numéros des signatures. */
export class Memo {
  private kept = new Map<number, Tex>()
  private ids = new Map<string, number>()
  private seen = new Map<number, number>()
  private n = 0; private bytes = 0; tick = 0; odd = 0
  constructor(private R: Renderer, public budget = 256e6) {}
  id(s: string) { let i = this.ids.get(s); if (i === undefined) { if (this.ids.size > 20000) this.clear(); this.ids.set(s, i = ++this.n) } return i }
  get(k: number) { const t = this.kept.get(k); if (t) { this.kept.delete(k); this.kept.set(k, t) } return t }
  /** À garder si la même signature a servi à l'un des derniers calculs : une image qui défile ne revient pas, un réglage en cours garde tout ce qui est en amont. */
  worth(k: number) { const s = this.seen.get(k); this.seen.set(k, this.tick); return s !== undefined && this.tick - s <= 4 && s !== this.tick }
  static size(t: Tex) { return t.w * t.h * (t.fmt === 'f32' ? 16 : t.fmt === 'u8' ? 4 : 8) }
  put(k: number, t: Tex) { if (this.kept.has(k) || Memo.size(t) > this.budget / 3) return false; this.R.gl.keep(t); this.kept.set(k, t); this.bytes += Memo.size(t); return true }
  /** Libère les plus anciens. Se fait entre deux calculs : aucune texture en cours de lecture n'est touchée. */
  trim() { this.tick++; for (const [k, t] of this.kept) { if (this.bytes <= this.budget) break; this.kept.delete(k); this.bytes -= Memo.size(t); this.R.gl.adopt(t) } if (this.seen.size > 4000) for (const [k, v] of this.seen) if (this.tick - v > 4) this.seen.delete(k) }
  clear() { for (const t of this.kept.values()) this.R.gl.adopt(t); this.kept.clear(); this.ids.clear(); this.seen.clear(); this.bytes = 0 }
  get count() { return this.kept.size }
}

/** Valeurs d'un réglage ou d'un masque à un instant : ce qui n'est plus animé se compare. */
const flat = (o: any, t: number): any => isAnim(o) ? at(o as any, t, 0 as any) : Array.isArray(o) ? o.map(v => flat(v, t)) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, flat(v, t)])) : o
const moving = (o: any): boolean => isAnim(o) || !!o && typeof o === 'object' && Object.values(o).some(moving)
const FILTERS = ['net', 'très net', 'doux', 'pixels']
/** Plus fort agrandissement demandé dans le graphe : les images sont décodées assez grandes pour lui. */
export const zoomOf = (g: Graph) => Math.min(8, g.nodes.reduce((m, n) => n.on === false ? m : n.type === 'transform' ? m * Math.max(1, maxOf(n.params.scale as any, 1) * Math.max(Math.abs(maxOf(n.params.sx as any, 1)), Math.abs(maxOf(n.params.sy as any, 1)))) : n.type === 'pin' && at(n.params.invert, 0, false) ? m * 3 : m, 1))
export const usesBelow = (g: Graph) => g.nodes.some(n => n.type === 'below' && n.on !== false)

export class GraphRun {
  private by: Map<string, GraphNode>
  private memo = new Map<string, Step>()
  private stack = new Set<string>()
  constructor(private R: Renderer, private x: Ctx, private g: Graph) { this.by = new Map(g.nodes.map(n => [n.id, n])) }
  private get zoom() { return zoomOf(this.g) }
  private blank: Step = { deps: [], sig: 'vide', run: () => this.R.gl.clear(this.R.gl.tex(this.x.w, this.x.h)), uses: 0 }

  // ——— Dépliage
  private step(id: string | undefined, f: number): Step {
    const n = id ? this.by.get(id) : undefined; if (!n || !id) return this.blank
    const k = id + '@' + f, hit = this.memo.get(k); if (hit) return hit
    if (this.stack.has(k) || this.stack.size > 4000) return this.blank // boucle
    this.stack.add(k); let s: Step
    try { s = this.build(n, f) } finally { this.stack.delete(k) }
    this.memo.set(k, s); return s
  }
  private build(n: GraphNode, f: number): Step {
    const { p, tl, c } = this.x, d = nodeDef(n.type, p.shaders), first = () => this.step(n.in.image, f), lf = f - c.start, id0 = n.id
    if (!d) return first()
    if (n.on === false || d.op === 'pass') return d.inputs.length ? first() : this.blank
    const v = (id: string) => at(n.params[id], lf, d.params.find(q => q.id === id)?.def)
    let s: Step
    switch (d.op) {
      case 'note': return this.blank
      case 'plan': { const nd = this.x.planNeed(f); s = { deps: [], needs: nd ? [nd] : this.x.planNeeds(f), sig: this.planSig(f, nd), run: () => this.x.plan(f), uses: 0 }; return s }
      case 'below': return { deps: [], sig: null, uses: 0, run: () => this.below(f) }
      case 'text': { const px = this.x.h / 1080, t = { text: String(v('text')), size: v('size'), weight: v('weight'), color: v('color'), tracking: v('tracking'), x: v('pos')[0], y: v('pos')[1] }; return { deps: [], sig: 'text' + JSON.stringify([t, px, this.x.w]), uses: 0, run: () => this.R.title(tl, c, t, this.x.w, this.x.h, lf) } }
      case 'matte': return this.matte(String(v('matte') ?? ''), f)
      case 'roto': return this.roto(n, f, v)
      case 'gen': return { deps: [], sig: this.fxSig(n, d, f), uses: 0, run: () => { const z = this.R.gl.clear(this.R.gl.tex(this.x.w, this.x.h)), o = this.R.effect(p, tl, c, { type: n.type, params: n.params }, z, f, this.x.frames!); if (o !== z) this.R.gl.free(z); return o } }
      case 'switch': { const q = Math.min(4, Math.max(1, +v('which'))), i = Math.floor(q + 1e-4), r = q - i, at4 = (j: number) => this.step(n.in[['image', 'A', 'C', 'E'][Math.min(3, j - 1)]], f); return r < 1e-3 ? at4(i) : { deps: [at4(i), at4(i + 1)], sig: 'mix' + r, uses: 0, run: ([a, b]) => this.draw(g => g.use(LERP).s('uA', a).s('uB', b).f('uK', r)) } }
      case 'time': return this.step(n.in.image, n.type === 'hold' ? c.start + Math.round(+v('frame')) : f + Math.round(+v('offset')))
      case 'solid': return this.shoot(undefined, id0, f)
      case 'render3d': return this.shoot(n, n.in.image, f)
      case 'media': case 'xform': case 'pin': s = this.moved(n, f); break
      case 'blend': {
        const N = Math.round(Math.min(9, Math.max(2, +v('count')))), st = Math.max(1, Math.round(+v('step'))), mode = Math.max(0, ['moyenne', 'médiane', 'maximum', 'minimum'].indexOf(String(v('mode'))))
        s = { deps: Array.from({ length: N }, (_, i) => this.step(n.in.image, f + (i - Math.floor(N / 2)) * st)), sig: `pile${N},${mode}`, uses: 0, run: t => this.draw(g => { g.use(fix(STACK, { uN: N, uMode: mode })); for (let i = 0; i < 9; i++) g.s('uT' + i, t[Math.min(N - 1, i)]); return g }) }; break
      }
      case 'effect': s = { deps: [first()], needs: this.fxNeeds(n, d, f), sig: this.fxSig(n, d, f), uses: 0, run: ([a]) => { const o = this.R.effect(p, tl, c, { type: n.type, params: n.params, mask: this.owns(d, n) ? n.mask : undefined }, a, f, this.x.frames!); return o === a ? this.copy(a) : o } }; break
      default: {
        if (n.type === 'merge' && !n.in.A) return first()
        const deps: Step[] = [], names: string[] = [], add = (u: string, z: Step) => { names.push(u); deps.push(z) }
        d.inputs.forEach((q, i) => { add(['uSrc', 'uA', 'uC'][i], this.step(n.in[q.id], f)); if (q.next) add('uNext', this.step(n.in[q.id], f + 1)); if (q.prev) add('uPrv', this.step(n.in[q.id], f - 1)) })
        const passes = d.op === 'expr' ? [{ glsl: exprGlsl(Object.fromEntries(d.params.map(q => [q.id, v(q.id)]))) }] : d.passes!, live = passes.some(q => /uTime|uFrame|uDur|gl_FragCoord/.test(q.glsl))
        s = { deps, sig: JSON.stringify([n.type, flat(n.params, lf), live ? lf : 0]), uses: 0, run: t => this.passes(d, passes, n.params, lf, names, t) }
      }
    }
    return this.limit(n, d, s, f)
  }
  /** Masque relié, masque dessiné et dosage : l'action du nœud se limite à une zone de sa première entrée. */
  private limit(n: GraphNode, d: NodeDef, s: Step, f: number): Step {
    const { p, tl, c } = this.x, lf = f - c.start, k = at(n.mix, lf, 1), m1 = n.in.mask && this.by.has(n.in.mask) ? this.step(n.in.mask, f) : undefined, m2 = n.mask && !this.owns(d, n) && (n.mask.shapes?.length || n.mask.matte) ? n.mask : undefined
    if (k >= 1 && !m1 && !m2 || !d.inputs.length) return s
    const base = this.step(n.in.image, f), deps = m1 ? [base, s, m1] : [base, s]
    return { deps, needs: this.maskNeeds(m2, f), sig: JSON.stringify(['lim', k, this.maskSig(m2, f)]), uses: 0, run: t => { const mk = m2 && this.R.mask(p, tl, c, m2, this.x.w, this.x.h, f, this.x.frames!), o = this.draw(g => { g.use(LIMIT).s('uA', t[0]).s('uB', t[1]).f('uK', k).i('uHas1', m1 ? 1 : 0).i('uHas2', mk ? 1 : 0); if (m1) g.s('uM1', t[2]); if (mk) g.s('uM2', mk); return g }); this.R.gl.free(mk || undefined); return o } }
  }
  /** Effets dont le masque désigne le sujet, et non une limite. */
  private owns(d: NodeDef, _n: GraphNode) { return d.op === 'effect' && !!this.R.def(this.x.p, d.id)?.needs?.includes('matte') }

  // ——— Transformations réunies
  /** Matrice d'un nœud : coordonnées de son entrée → coordonnées de sa sortie, à l'instant f. */
  matrix(n: GraphNode, f: number): number[] {
    const { p, tl, c, w, h } = this.x, d = nodeDef(n.type)!, lf = f - c.start, v = (id: string) => at(n.params[id], lf, d.params.find(q => q.id === id)?.def) as any
    const tr = n.params.tracker ? p.trackers[String(at(n.params.tracker, 0, ''))] : undefined; let H = I3
    if (tr) { const r = this.R.ref(p, tl, c, f, tr.media); if (r) H = mul3(inv3(r.M), mul3(this.R.track(tr, r.t), r.M)) }
    if (n.type === 'pin') { const M = quad(v('tl'), v('tr'), v('br'), v('bl')), Q = mul3(H, M); return v('invert') ? inv3(Q) : Q }
    const a = v('rot') * Math.PI / 180, k = Math.tan(v('skew') * Math.PI / 180), [cx, cy] = v('center'), sc = v('scale')
    const M = mul3(S(1 / w, 1 / h), mul3(T((cx + v('x')) * w, (cy + v('y')) * h), mul3([Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1], mul3([1, k, 0, 0, 1, 0, 0, 0, 1], mul3(S(sc * v('sx') || 1e-6, sc * v('sy') || 1e-6), mul3(T(-cx * w, -cy * h), S(w, h)))))))
    if (!tr) return M
    const how = v('follow'); if (how === 'stabiliser') return mul3(M, inv3(H)); if (how === 'accrocher') return mul3(H, M)
    const [x0, y0] = app3(M, cx, cy), [x1, y1] = app3(H, x0, y0); return mul3(T(x1 - x0, y1 - y0), M)
  }
  /** Remonte les transformations qui se suivent : une seule matrice, un seul rééchantillonnage. */
  private moved(n: GraphNode, f: number): Step {
    const chain: GraphNode[] = []; let q: GraphNode | undefined = n, src: Step | undefined, fit: number[] = I3, raw = false, hops = 0
    const bare = (o: GraphNode) => at(o.mix, f - this.x.c.start, 1) >= 1 && !o.in.mask && !(o.mask?.shapes?.length || o.mask?.matte)
    while (q && !src) {
      const op: string | undefined = nodeDef(q.type, this.x.p.shaders)?.op
      if (q.type === 'media' && q.on !== false) { const z = this.media(q, f); src = z.step; fit = z.fit; raw = true }
      else if ((op === 'xform' || op === 'pin') && q.on !== false && (q === n || bare(q)) && chain.length < 64) { chain.push(q); if (q !== n || bare(q)) q = this.by.get(q.in.image); else src = this.step(q.in.image, f) }
      else if (chain.length && hops++ < 200 && (op === 'pass' || q.on === false) && nodeDef(q.type, this.x.p.shaders)?.inputs.length && !this.stack.has(q.id + '@' + f)) q = this.by.get(q.in.image)
      else src = this.step(q.id, f)
    }
    if (!src) return this.blank
    const P = (o: GraphNode, id: string, def: any) => at(o.params[id], f - this.x.c.start, def), sh = Math.max(0, ...chain.map(o => +P(o, 'shutter', 0))), filt = Math.max(0, FILTERS.indexOf(String(chain.length ? P(chain[0], 'filter', 'net') : 'net')))
    const M = (g: number) => chain.reduce((m, o) => mul3(m, this.matrix(o, g)), I3), full = (g: number) => mul3(M(g), fit), live = sh > 0 && chain.some(o => moving(o.params) || o.params.tracker), N = live ? 17 : 1
    const Ms = Array.from({ length: N }, (_, k) => full(N === 1 ? f : f + (k / (N - 1) - 0.5) * sh))
    if (N === 1 && Ms[0].every((v, i) => Math.abs(v - I3[i]) < 1e-7) && !raw) return src
    return { deps: [src], sig: JSON.stringify(['tf', filt, Ms.map(m => m.map(v => +v.toFixed(7)))]), uses: 0, run: ([t]) => t ? this.warp(t, Ms, filt) : undefined }
  }
  private warp(src: Tex, Ms: number[][], filt: number): Tex {
    const g = this.R.gl, { w, h } = this.x, inv = Ms.map(inv3); let t = src
    // Réduction la plus forte sur l'image visible : au-delà de 3, l'image est d'abord réduite par moitiés, sans repliement.
    const shrinkOf = (m: number[], sw: number, sh: number) => { let s = 0; for (const u of [0.1, 0.5, 0.9]) for (const v of [0.1, 0.5, 0.9]) { const a = app3(m, u, v); if (m[6] * u + m[7] * v + m[8] <= 0 || a[0] < -0.02 || a[0] > 1.02 || a[1] < -0.02 || a[1] > 1.02) continue; const b = app3(m, u + 1 / w, v), c = app3(m, u, v + 1 / h); s = Math.max(s, Math.min(Math.hypot((b[0] - a[0]) * sw, (b[1] - a[1]) * sh), 64), Math.min(Math.hypot((c[0] - a[0]) * sw, (c[1] - a[1]) * sh), 64)) } return s }
    let k = shrinkOf(inv[inv.length >> 1], t.w, t.h) || shrinkByArea(Ms[0], src, w, h)
    if (filt !== 3) while (k > 3 && t.w > 4 && t.h > 4) { const o = g.tex(t.w / 2, t.h / 2); g.use(HALF).s('uTex', t).draw(o); if (t !== src) g.free(t); t = o; k /= 2 }
    const out = g.tex(w, h)
    g.use(fix(TRANSFORM, { uN: inv.length, uSS: filt === 3 ? 1 : Math.min(4, Math.max(1, Math.ceil(k - 0.05))), uFilt: k > 1.05 && filt !== 3 ? 1 : [1, 2, 3, 4][filt], uAff: inv.every(m => Math.abs(m[6]) + Math.abs(m[7]) + Math.abs(m[8] - 1) < 1e-9), uFull: false })).s('uTex', t).f('uRes', w, h).f('uIn', t.w, t.h).f('uOp', 1).f('uCrop', 0, 0, 0, 0)
    inv.forEach((m, i) => g.m(`uInv[${i}]`, m).f(`uE[${i}]`, 1 / Math.max(1e-6, Math.hypot(m[0] / w, m[1] / h)), 1 / Math.max(1e-6, Math.hypot(m[3] / w, m[4] / h))))
    g.draw(out); if (t !== src) g.free(t); return out
  }

  // ——— Images de départ
  private media(n: GraphNode, f: number, big = 0): { step: Step; fit: number[]; a?: number } {
    const { p, tl, c, w, h } = this.x, d = nodeDef('media')!, lf = f - c.start, v = (id: string) => at(n.params[id], lf, d.params.find(q => q.id === id)?.def) as any, m = p.media[String(v('media'))]
    if (!m || m.kind === 'audio' || !m.width) return { step: this.blank, fit: I3 }
    let t = 0; const D = m.duration
    if (m.kind !== 'image') { t = v('start') + toSec(tl, lf) * at(n.params.speed as any, 0, 1); const e = v('end'); if (t < 0 || t >= D) { if (e === 'boucler') t = ((t % D) + D) % D; else if (e === 'disparaître') return { step: this.blank, fit: I3 } } t = Math.min(Math.max(0, t), Math.max(0, D - 0.5 / (m.fps || 25))) }
    const key = needKey('media', m.id, t, m.fps || 25), rot = (m.rotation ?? 0) % 180 !== 0, a = rot ? m.height / m.width : m.width / m.height, b = w / h, how = v('fit'), fw = how === 'étirer' || (how === 'remplir') === (a < b) ? 1 : a / b, fh = how === 'étirer' ? 1 : fw === 1 ? b / a : 1
    const display = SPACES[m.space].scene && !SPACES[p.media[c.media ?? '']?.space ?? 'rec709'].scene
    const wide = big || fw * w * this.zoom, step = this.once(`média${big} ${key}`, () => ({ deps: [], needs: [{ key, kind: 'media', id: m.id, t }], sig: this.frameSig(key, [m.path, m.space, m.rotation, display, Math.round(wide)]), uses: 0, run: () => { const fr = this.x.frames!.get(key); if (!fr) return; let o = this.R.decode(m, fr, wide); if (display) { const z = this.R.display(o, SPACES[m.space].scene as 1 | 2); this.R.gl.free(o); o = z } return o } }))
    return { step, a, fit: mul3(T((1 - fw) / 2, (1 - fh) / 2), S(fw, fh)) }
  }
  /** Une même image lue par plusieurs nœuds n'est décodée qu'une fois. */
  private once(k: string, mk: () => Step) { let s = this.memo.get(k); if (!s) this.memo.set(k, s = mk()); return s }
  private frameSig(key: string, o: unknown[]) { if (!this.x.frames) return key; const fr = this.x.frames.get(key); return fr && !fr.stand ? JSON.stringify([key, fr.w, fr.h, ...o]) : null }
  private planSig(f: number, nd?: Need) { const { c, p } = this.x; if (c.kind === 'adjustment' || c.kind === 'nest') return null; if (c.kind === 'media') { const m = p.media[c.media!]; return nd && m ? this.frameSig(nd.key, [m.path, m.space, m.rotation, this.x.w, this.x.h]) : null } return JSON.stringify([c.title, c.gen, f - c.start, c.dur, this.x.w, this.x.h]) }
  private below(f: number): Tex | undefined {
    const { p, tl, c, below } = this.x; return below && this.warpFrom(below, this.R.matrix(p, tl, c, f))
  }
  /** Le composite du dessous, ramené dans le cadre du plan. M : plan → sortie, c'est déjà la matrice inverse cherchée. */
  private warpFrom(src: Tex, M: number[]) { if (src.w === this.x.w && src.h === this.x.h && M.every((v, i) => Math.abs(v - I3[i]) < 1e-7)) return this.copy(src); return this.warp(src, [inv3(M)], 0) }
  private matte(id: string, f: number): Step {
    const { p, tl, c } = this.x, x = p.mattes[id], r = x && this.R.ref(p, tl, c, f, x.media); if (!x || !r) return this.blank
    const t = Math.min(Math.max(r.t, x.from), x.to - 0.5 / x.fps) - x.from, key = needKey('matte', x.id, t, x.fps)
    return { deps: [], needs: [{ key, kind: 'matte', id: x.id, t }], sig: this.frameSig(key, [r.M, this.x.w, this.x.h]), uses: 0, run: () => { const fr = this.x.frames!.get(key); return fr && this.draw(g => g.use(MATTE).s('uTex', fr.tex).m('uRef', r.M)) } }
  }
  private roto(n: GraphNode, f: number, v: (id: string) => any): Step {
    const { p, tl, c, w, h } = this.x, m = n.mask; if (!m || !m.shapes?.length && !m.matte) return this.blank
    const sh = +v('shutter'), N = sh > 0 && (moving(m.shapes) || m.tracker) ? 9 : 1, fs = Array.from({ length: N }, (_, k) => N === 1 ? f : f + (k / (N - 1) - 0.5) * sh), col = this.R.linear(String(v('color')))
    return { deps: [], needs: this.maskNeeds(m, f), sig: JSON.stringify(['roto', v('color'), w, h, fs.map(g => this.maskSig(m, g))]), uses: 0, run: () => { const g = this.R.gl; let acc = g.clear(g.tex(w, h)); for (const q of fs) { const mk = this.R.mask(p, tl, c, m, w, h, q, this.x.frames!); if (!mk) continue; const o = g.tex(w, h); g.use(TINT).s('uM', mk).s('uAcc', acc).f('uC', ...(col as [number, number, number])).f('uW', 1 / N).draw(o); g.free(mk, acc); acc = o } return acc } }
  }

  // ——— Scène 3D
  /** Image posée dans la scène. Un média branché directement garde ses proportions et sa définition. */
  private picture(id: string, f: number): { step: Step; a: number } { let n = this.by.get(id); for (let i = 0; n && i < 50 && (n.on === false || nodeDef(n.type, this.x.p.shaders)?.op === 'pass') && n.in.image; i++) n = this.by.get(n.in.image); if (n?.type === 'media' && n.on !== false) { const z = this.media(n, f, Math.min(4096, this.x.w * 2)); if (z.a) return { step: z.step, a: z.a } } return { step: this.step(id, f), a: this.x.w / this.x.h } }
  /** Réunit les objets en amont d'un nœud 3D. Une image branchée là où l'on attend une scène devient une image dans l'espace. */
  private stage(id: string | undefined, f: number): Stage {
    const none: Stage = { deps: [], sig: [], at: () => [] }, n = id ? this.by.get(id) : undefined; if (!n || !id) return none; const k = `3d:${id}@${f}`; if (this.stack.has(k) || this.stack.size > 4000) return none
    const { p, tl, c, w, h } = this.x, d = nodeDef(n.type, p.shaders); this.stack.add(k)
    try {
      if (d && d.inputs.length && (n.on === false || d.op === 'pass')) return this.stage(n.in.image, f)
      const P = (g: number): Record<string, any> => Object.fromEntries(d!.params.map(q => [q.id, at(n.params[q.id], g - c.start, q.def)]))
      if (d?.op !== 'solid') { const z = this.picture(id, f), def = nodeDef('image-3d')!, q = Object.fromEntries(def.params.map(x => [x.id, x.def])); return { deps: [z.step], sig: ['image', z.a], at: () => [{ key: id, kind: 'image', M: I4, p: q, tex: 0, aspect: z.a }] } }
      const base = this.stage(n.in.image, f), own = placed
      if (n.type === 'group-3d') { const l = [base, ...['A', 'C', 'E'].map(i => this.stage(n.in[i], f))]; return { deps: l.flatMap(s => s.deps), sig: ['groupe', ...l.map(s => s.sig)], at: g => { const v = P(g), M = own(v); let o = 0; return l.flatMap((s, i) => { const z = o; o += s.deps.length; return s.at(g).map(q => this.under(v.solo && !i ? I4 : M, { ...q, key: `${id}.${i}/${q.key}`, ...(q.tex !== undefined ? { tex: q.tex + z } : {}) })) }) } } }
      if (n.type === 'copies-3d') return { deps: base.deps, sig: ['copies', base.sig], at: g => { const v = P(g), l = base.at(g), still = l.filter(q => q.kind === 'camera' || q.kind === 'light' || q.kind === 'env'), solid = l.filter(q => !still.includes(q)); return [...still, ...copies(v).flatMap((M, i) => solid.map(q => this.under(M, { ...q, key: `${id}:${i}/${q.key}` })))] } }
      const pic = n.in.A && d.inputs.some(q => q.id === 'A') && this.by.has(n.in.A) ? this.picture(n.in.A, f) : undefined, deps = pic ? [...base.deps, pic.step] : base.deps, tex = pic ? base.deps.length : undefined
      if (n.type === 'image-3d' && !pic || n.type === 'relief-3d' && !pic) return base
      const kind: Item['kind'] = ({ 'image-3d': 'image', 'shape-3d': 'shape', 'text-3d': 'text', 'relief-3d': 'relief', 'model-3d': 'model', 'light-3d': 'light', 'sky-3d': 'env', 'camera-3d': 'camera' } as Record<string, Item['kind']>)[n.type]
      const one = (g: number): Item => {
        const v = P(g); if (kind === 'camera') { const m = this.lens(v, g); return { key: id, kind, M: m.m, p: { on: !!v.live }, cam: m } }
        if (kind === 'model') v.time = (+v.start + toSec(tl, g - c.start) * +v.speed); const M = kind === 'light' ? trs(v.pos) : kind === 'env' ? I4 : own(v)
        return { key: id, kind, M, p: v, ...(tex !== undefined ? { tex, aspect: pic!.a } : {}), ...(kind === 'relief' ? { p: { ...v } } : {}) }
      }
      // Projection depuis la caméra d'une image choisie : la dernière caméra placée avant ce nœud dans la chaîne.
      const cast = n.type === 'shape-3d' && at(n.params.project, 0, false) && pic ? (g: number) => { const F = c.start + Math.round(+P(g).frame), z = this.stage(n.in.image, F).at(F).findLast(q => q.kind === 'camera' && q.p.on)?.cam; return z && mul4(projection(z, pic.a, 0.05, 1000), inv4(z.m)) } : undefined
      return { deps, sig: [n.type, base.sig, pic?.a, cast ? 'proj' : 0, kind === 'model' || kind === 'camera' ? !!this.R.loadModel(String(n.params.model ?? '')) : 0], at: g => { const i = one(g), from = cast?.(g); if (from) i.from = from; return [...base.at(g), i] } }
    } finally { this.stack.delete(k) }
  }
  /** Déplace un objet avec son groupe : la caméra emmène son point de vue, la lumière sa cible. */
  private under(M: M4, q: Item): Item { const m = mul4(M, q.M); if (q.cam) { const s = [0, 4, 8].map(i => Math.hypot(m[i], m[i + 1], m[i + 2])), r = m.map((v, i) => i < 12 && i % 4 < 3 ? v / (s[i >> 2] || 1) : v); return { ...q, M: r, cam: { ...q.cam, m: r, focus: q.cam.focus * (s[2] || 1) } } } if (q.kind === 'light') return { ...q, M: m, p: { ...q.p, target: app4(M, q.p.target) } }; return { ...q, M: m } }
  /** Caméra décrite par les réglages d'un nœud, à l'instant g. */
  private lens(v: Record<string, any>, g: number): Cam {
    const { p, tl, c } = this.x, s = v.solve ? p.solves?.[v.solve] : undefined, F = Math.floor(g + 1e-6), r = s && this.R.ref(p, tl, c, F, s.media), shutter = +v.shutter, fstop = +v.fstop
    if (s && r) { const u = g - F, z = u > 1e-6 ? this.R.ref(p, tl, c, F + 1, s.media)?.t ?? r.t : r.t, t = Math.floor(r.t * s.fps + 1e-3) / s.fps + (z - r.t) * u, I = r.M; return { m: poseAt(s, t), focal: s.focal, sensor: s.sensor, focus: +v.focus || len(at4(poseAt(s, t))), fstop, shutter, k1: s.k1, ...(r.M.some((x, i) => Math.abs(x - I3[i]) > 1e-9) ? { crop: [I[0], I[4], I[2], I[5]] } : {}) } }
    const M = v.model ? this.R.loadModel(String(v.model)) : undefined, z = M?.camera?.(toSec(tl, g - c.start)); if (z) return { m: z.m, focal: +v.sensor / (this.x.w / this.x.h) / 2 / Math.tan(z.fovy * Math.PI / 360), sensor: +v.sensor, focus: +v.focus || 5, fstop, shutter }
    const aim = v.aim === 'vers un point', m = aim ? look(v.pos, v.target, +v.roll) : mul4(trs(v.pos), rot4(add(v.rot as V3, [0, 0, +v.roll]))); return { m, focal: +v.focal, sensor: +v.sensor, focus: +v.focus || (aim ? Math.max(0.01, len(sub(v.pos, v.target))) : 5), fstop, shutter }
  }
  /** La scène à un instant, sans rien dessiner : les poignées et l'agent la lisent. `node` : celui que la visionneuse montre. */
  scene(f: number, node?: string): { items: Item[]; cam?: Cam; render?: string } {
    const solid = (n?: GraphNode) => !!n && nodeDef(n.type)?.op === 'solid', r = node && this.by.get(node)?.type === 'render-3d' ? this.by.get(node) : this.g.nodes.find(n => n.type === 'render-3d' && n.on !== false), top = node && solid(this.by.get(node)) ? node : r?.in.image, items = this.stage(top, f).at(f)
    return { items, cam: this.x.eye ?? items.findLast(i => i.kind === 'camera' && i.p.on)?.cam, render: r?.id }
  }
  /** Photographie une scène. `n` : le nœud de rendu ; sans lui, une prise simple, pour voir n'importe quel nœud 3D. */
  private shoot(n: GraphNode | undefined, id: string | undefined, f: number): Step {
    const { p, c, w, h, eye } = this.x, s = this.stage(id, f), d = nodeDef('render-3d')!, v = (k: string): any => at(n?.params[k], f - c.start, d.params.find(q => q.id === k)!.def), back = n?.in.A && this.by.has(n.in.A) && v('view') === 'image' && !eye ? this.step(n.in.A, f) : undefined
    const mid = s.at(f), cam = eye ?? mid.findLast(i => i.kind === 'camera' && i.p.on)?.cam, sh = v('view') === 'image' ? cam?.shutter ?? 0 : 0, fine = this.R.gl.depth === 'f32', q = Math.round(+v('quality')), N = fine ? q : Math.min(q, 8), quick = this.R.coarse
    const key = (l: Item[]) => JSON.stringify(l.map(i => [i.key, i.M.map(x => +x.toFixed(6)), i.p, i.cam, i.from])), a = sh > 0 && !eye ? key(s.at(f - sh / 2)) : '', b = sh > 0 && !eye ? key(s.at(f + sh / 2)) : '', m = key(mid), live = a !== b || a !== '' && a !== m, T = live ? Math.max(2, N) : 1, times = live ? Array.from({ length: T }, (_, i) => s.at(f + ((i + 0.5) / T - 0.5) * sh)) : [mid]
    const vs = ['ambient', 'fog', 'fogColor', 'view', 'near', 'far'].map(v); void p
    return { deps: back ? [...s.deps, back] : s.deps, sig: JSON.stringify(['3d', s.sig, m, live ? [a, b] : 0, vs, N, eye, w, h]), uses: 0, run: t => this.R.space.render({ at: times, tex: t.slice(0, s.deps.length), w, h, samples: N, view: vs[3], near: +vs[4], far: Math.max(+vs[4] + 1e-3, +vs[5]), ambient: +vs[0], fog: +vs[1], fogColor: this.R.linear(String(vs[2])), back: back ? t[s.deps.length] : undefined, eye, quick, clip: c.id, linear: this.R.linear }) }
  }

  // ——— Signatures et images nécessaires
  private maskNeeds(m: Mask | undefined, f: number): Need[] { const id = m?.matte; if (!id) return []; const { p, tl, c } = this.x, x = p.mattes[id], r = x && this.R.ref(p, tl, c, f, x.media); if (!r) return []; const t = Math.min(Math.max(r.t, x.from), x.to - 0.5 / x.fps) - x.from; return [{ key: needKey('matte', x.id, t, x.fps), kind: 'matte', id: x.id, t }] }
  private maskSig(m: Mask | undefined, f: number) { if (!m) return ''; const { p, tl, c } = this.x, tr = m.tracker ? p.trackers[m.tracker] : undefined, r = tr && this.R.ref(p, tl, c, f, tr.media), k = this.maskNeeds(m, f)[0]; return [flat(m, f - c.start), r ? [this.R.track(tr!, r.t), r.M] : 0, k?.key, m.matte ? this.R.ref(p, tl, c, f, p.mattes[m.matte]?.media)?.M : 0, k ? this.mark(k.key) : 0] }
  /** Une image absente ou remplacée par sa voisine ne donne jamais deux fois la même signature. */
  private mark(key: string) { const fr = this.x.frames?.get(key); return fr && !fr.stand ? key : ++this.R.memo.odd }
  private fxNeeds(n: GraphNode, d: NodeDef, f: number): Need[] {
    const { p, tl, c } = this.x, nd = this.R.def(p, n.type)?.needs, out = this.owns(d, n) ? this.maskNeeds(n.mask, f) : []
    for (const k of ['depth', 'relief'] as const) if (nd?.includes(k)) { const r = this.R.passOf(p, tl, c, f, k), x = r && p.mattes[r.id]; if (r && x) { const t = Math.min(Math.max(r.t, x.from), x.to - 0.5 / x.fps) - x.from; out.push({ key: needKey('matte', x.id, t, x.fps), kind: 'matte', id: x.id, t }) } }
    return out
  }
  private fxSig(n: GraphNode, d: NodeDef, f: number) {
    const { p, tl, c } = this.x, x = this.R.def(p, n.type)!, lf = f - c.start, live = x.passes.some(q => /uTime|uFrame|uDur/.test(q.glsl)), tr = n.params.tracker ? p.trackers[String(at(n.params.tracker, 0, ''))] : undefined, r = tr && this.R.ref(p, tl, c, f, tr.media)
    return JSON.stringify([n.type, p.shaders[n.type]?.glsl, flat(n.params, lf), live ? [lf, c.dur] : 0, r ? [this.R.track(tr!, r.t), r.M] : 0, this.owns(d, n) ? this.maskSig(n.mask, f) : 0, this.fxNeeds(n, d, f).map(q => this.mark(q.key)), d.inputs.length ? 0 : [this.x.w, this.x.h]])
  }

  // ——— Calcul
  private draw(set: (g: Renderer['gl']) => unknown) { const g = this.R.gl, o = g.tex(this.x.w, this.x.h); set(g); return g.draw(o) }
  private copy(t: Tex) { return this.draw(g => g.use(COPY).s('uTex', t)) }
  private passes(d: NodeDef, ps: Pass[], params: Record<string, any>, lf: number, names: string[], inp: Tex[]): Tex {
    const g = this.R.gl, { tl, c, w, h } = this.x, tags = new Map<string, Tex>(); let prev: Tex | undefined, kept: Tex | undefined
    const hold = (t?: Tex) => !!t && (t === kept || [...tags.values()].includes(t)), src = inp[names.indexOf('uSrc')] ?? inp[0]
    const v = (id: string) => at(params[id], lf, d.params.find(x => x.id === id)?.def) as number
    for (const q of ps) if (!q.when || q.when(v)) for (let i = 0; i < (q.n ?? 1); i++) {
      const o = g.tex(w * (q.scale ?? 1), h * (q.scale ?? 1))
      g.use(nodeSource(d.params, q.glsl)); names.forEach((u, j) => g.s(u, inp[j])); g.s('uPrev', prev ?? src).s('uKeep', kept ?? src).i('uI', i).f('uRes', o.w, o.h).f('uTime', toSec(tl, lf)).f('uFrame', lf).f('uDur', toSec(tl, c.dur)).f('uPx', o.h / 1080)
      for (const [k, t] of tags) g.s('u_' + k, t)
      this.R.setParams(d.params, params, lf); g.draw(o); if (!hold(prev)) g.free(prev); prev = o; if (q.keep) kept = o; if (q.tag) tags.set(q.tag, o)
    }
    for (const t of new Set([kept, ...tags.values()])) if (t !== prev) g.free(t); return prev!
  }
  private key(s: Step): number | null { if (s.key !== undefined) return s.key; s.key = null; const k = s.deps.map(d => this.key(d)); return s.key = s.sig === null || k.includes(null) ? null : this.R.memo.id(s.sig + '|' + k.join(',') + '|' + this.x.w + 'x' + this.x.h + (this.R.coarse ? '~' : '')) }
  private count(s: Step) { if (s.uses++) return; const k = this.key(s), t = k === null ? undefined : this.R.memo.get(k); if (t) { s.tex = t; s.hit = true; return } for (const d of s.deps) this.count(d) }
  private done(s: Step) { if (--s.uses || !s.tex || s.hit) return; const k = s.key; if (k !== null && k !== undefined && this.R.memo.worth(k) && this.R.memo.put(k, s.tex)) { s.tex = undefined; return } this.R.gl.free(s.tex); s.tex = undefined }
  private exec(s: Step): Tex {
    if (s.tex) return s.tex
    const t = s.deps.map(d => this.exec(d)); s.tex = s.run(t) ?? this.R.gl.clear(this.R.gl.tex(this.x.w, this.x.h)); for (const d of s.deps) this.done(d); return s.tex
  }
  /** Résultat du nœud demandé, sinon de la sortie. La texture appartient à l'appelant. */
  render(f: number, node?: string): Tex {
    const s = this.step(node ?? outNode(this.g)?.id, f); this.count(s); const t = this.exec(s), k = s.key
    if (s.hit) return this.copy(t)
    if (k !== null && k !== undefined && this.R.memo.worth(k)) { const o = this.copy(t); if (this.R.memo.put(k, t)) return o; this.R.gl.free(o) }
    return t
  }
  /** Images à décoder. */
  needs(f: number, node?: string): Need[] { const out = new Map<string, Need>(), seen = new Set<Step>(), go = (s: Step) => { if (seen.has(s)) return; seen.add(s); for (const n of s.needs ?? []) out.set(n.key, n); s.deps.forEach(go) }; go(this.step(node ?? outNode(this.g)?.id, f)); return [...out.values()] }
}
/** Matrices des copies d'un nœud « Copies ». */
export function copies(v: Record<string, any>): M4[] {
  const N = Math.max(1, Math.round(+v.count)), g = v.gap as V3, tw = v.twist as V3, j = +v.jitter, R = (i: number, k: number) => { const s = Math.sin((i + 1) * 12.9898 + k * 78.233 + +v.seed * 37.719) * 43758.5453; return (s - Math.floor(s)) * 2 - 1 }, side = Math.ceil(Math.sqrt(N))
  return Array.from({ length: N }, (_, i) => {
    let P: V3, r: V3 = [tw[0] * i, tw[1] * i, tw[2] * i]; const c = i - (N - 1) / 2
    if (v.mode === 'cercle') { const a = i / N * 2 * Math.PI; P = [Math.sin(a) * +v.radius, 0, Math.cos(a) * +v.radius]; r = [r[0], r[1] + a * 180 / Math.PI, r[2]] } else if (v.mode === 'grille') P = [(i % side - (side - 1) / 2) * g[0], (Math.floor(i / side) - (Math.ceil(N / side) - 1) / 2) * g[1], (Math.floor(i / side) - (Math.ceil(N / side) - 1) / 2) * g[2]]
    else if (v.mode === 'hasard') P = [R(i, 1) * g[0] / 2, R(i, 2) * g[1] / 2, R(i, 3) * g[2] / 2]; else P = [c * g[0], c * g[1], c * g[2]]
    if (j) { P = [P[0] + R(i, 4) * j * 0.5, P[1] + R(i, 5) * j * 0.5 * (g[1] ? 1 : 0), P[2] + R(i, 6) * j * 0.5]; r = [r[0], r[1] + R(i, 7) * j * 180, r[2]] }
    const k = (+v.grow) ** i * (1 + R(i, 8) * j * 0.3); return mul4(trs(P, r), scale4([k, k, k]))
  })
}
/** Réduction estimée par la surface couverte, quand l'image est trop petite pour les points de sondage. */
function shrinkByArea(M: number[], src: Tex, w: number, h: number) { const q = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => app3(M, x, y)); let a = 0; q.forEach((p, i) => { const n = q[(i + 1) % 4]; a += p[0] * n[1] - n[0] * p[1] }); const px = Math.abs(a / 2) * w * h; return px > 0 ? Math.min(64, Math.sqrt(src.w * src.h / px)) : 1 }
