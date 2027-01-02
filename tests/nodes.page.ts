// Essais du compositing par nœuds : calculs comparés à des références écrites à part, mémoire, enchaînements, temps.
import { Renderer } from '../src/engine/renderer'
import { allNodes, MERGE, nodeDef, NODES } from '../src/engine/nodes'
import * as SH from '../src/engine/shaders'
import type { Graph, GraphNode, Project, Timeline } from '../src/core/types'
const W = window as any, R = new Renderer(document.createElement('canvas')), g = R.gl, gl = g.gl; g.depth = 'f32'
const texF = (d: Float32Array, w: number, h: number, r = R) => { const l = r.gl.gl, t = l.createTexture()!; l.bindTexture(l.TEXTURE_2D, t); l.texImage2D(l.TEXTURE_2D, 0, l.RGBA32F, w, h, 0, l.RGBA, l.FLOAT, d); r.gl.params(l.LINEAR); return t }
const pix = (t: any, r = R) => { const l = r.gl.gl, b = new Float32Array(t.w * t.h * 4); l.bindFramebuffer(l.FRAMEBUFFER, t.fbo!); l.readPixels(0, 0, t.w, t.h, l.RGBA, l.FLOAT, b); return b }
type Pic = (u: number, v: number, f: number) => [number, number, number, number]
const make = (w: number, h: number, q: Pic, f = 0) => { const d = new Float32Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(q((x + 0.5) / w, (y + 0.5) / h, f), (y * w + x) * 4); return d }
let holding = false
const proj = (w: number, h: number, nodes: GraphNode[], fps = 25): [Project, Timeline, Graph] => {
  if (!holding) R.memo.clear(); const media = (id: string) => ({ id, name: id, kind: 'video', path: '', duration: 10, width: w, height: h, fps, hasAudio: false, codec: '', bitDepth: 8, space: 'rec709', size: 0, status: 'ready' }) as any, graph: Graph = { nodes }
  const tl: Timeline = { id: 't', name: 't', width: w, height: h, fps: [fps, 1], output: 'rec709', markers: [], tracks: [{ id: 'v1', kind: 'video', name: 'V1' }, { id: 'v2', kind: 'video', name: 'V2' }], clips: { a: { id: 'a', kind: 'media', media: 'm', name: 'a', track: 'v2', start: 0, dur: 50, in: 1, graph } as any } }
  return [{ v: 1, id: 'p', name: 'p', active: 't', timelines: { t: tl }, mattes: {}, trackers: {}, shaders: {}, looks: [], media: { m: media('m'), n: media('n') } } as any, tl, graph]
}
const N = (id: string, type: string, inp: Record<string, string> = {}, params: any = {}, x: any = {}): GraphNode => ({ id, type, in: inp, params, ...x })
/** Rend un graphe avec les images demandées par `needs`, comme le fait la visionneuse. */
const shot = (p: Project, tl: Timeline, f: number, pics: Record<string, Pic>, node?: string, r = R) => {
  const o = node ? { node: { clip: 'a', id: node } } : {}, need = r.needs(p, tl, f, o), fr = new Map(need.map(q => [q.key, { tex: texF(make(tl.width, tl.height, pics[q.id], Math.floor(q.t * 25 + 1e-3)), tl.width, tl.height, r), w: tl.width, h: tl.height, premul: true }]))
  const t = r.render(p, tl, f, fr as any, o), d = pix(t, r); r.gl.free(t); r.gl.endFrame(); for (const x of fr.values()) r.gl.gl.deleteTexture(x.tex); return { d, need }
}
const far = (a: Float32Array, b: Float32Array) => { let m = 0; for (let i = 0; i < a.length; i++) { const e = Math.abs(a[i] - b[i]); if (!(e <= m)) m = e } return m }
const rnd: Pic = (u, v, f) => { const h = (n: number) => { const s = Math.sin(u * 127.1 + v * 311.7 + n * 74.7 + f * 3.3) * 43758.5453; return s - Math.floor(s) }; const a = v < 0.2 ? 0 : v > 0.8 ? 1 : h(9); return [h(1) * a, h(2) * a, h(3) * a, a] }
const photo: Pic = (u, v, f) => { const q = u + f * 0.01, a = 1, s = (x: number) => 0.5 + 0.5 * Math.sin(x); return [0.1 + 0.8 * s(q * 21 + v * 5), 0.1 + 0.7 * s(v * 17 - q * 4), 0.1 + 0.6 * s((q + v) * 11), a] }

/** Une texture recyclée, encore posée sur une unité, reçoit un masque : la passe doit se dessiner et non garder l'ancienne image. */
W.stale = () => {
  const a = g.tex(16, 16), b = g.tex(16, 16), I = [1, 0, 0, 0, 1, 0, 0, 0, 1]; while (gl.getError()); g.clear(a, [1, 1, 1, 1]); const out: any = {}
  for (const type of [0, 1, 3]) { g.clear(a, [1, 1, 1, 1]); g.use(SH.BLUR).s('uTex', a).f('uD', 0, 0).f('uR', 1).i('uInv', 0).draw(b); g.use(SH.MASK_SHAPE).i('uType', type).i('uOp', 0).i('uFirst', 1).f('uBox', 0.5, 0.5, 0.2, 0.2).f('uRot', 0).f('uSoft', 0.01).f('uAsp', 1).f('uOpa', type === 3 ? 0 : 1).m('uInv', I).draw(a); out[type] = pix(a)[0] }
  g.free(a, b); return { coins: out, erreur: gl.getError() }
}
/** Chaque nœud se calcule, sans valeur folle, et change l'image quand il le doit. */
W.every = () => {
  const bad: string[] = [], w = 160, h = 90, extra: any = { transform: { rot: 12, scale: 0.8 }, pin: { tl: [0.1, 0.1], tr: [0.9, 0.2] }, crop: { left: 0.2 }, grade: { gain: 1.4 }, 'color-correct': { exposure: 1, hue: 20 }, clamp: { max: 0.3 }, 'time-offset': { offset: 3 }, hold: { frame: 8 }, 'matte-clean': { black: 0.3, grow: 3, blur: 4 }, shuffle: { r: 'b' }, expr: { r: 'g*2', a: 'smoothstep(0.1,0.4,r)' }, switch: { which: 1.5 }, 'edge-extend': { core: 0.9 }, 'light-wrap': { amount: 2 }, roto: {}, 'edge-blur': { radius: 40, width: 40 } }
  const defs = allNodes(); let n = 0
  for (const d of defs) {
    if (d.id === 'note') continue
    const mask = d.id === 'roto' ? { shapes: [{ id: 's', type: 'ellipse', x: 0.5, y: 0.5, w: 0.3, h: 0.3, soft: 0.1 }] } as any : undefined
    const [p, tl, gr] = proj(w, h, [N('p', 'plan'), N('q', 'media', {}, { media: 'n' }), N('k', 'copy-alpha', { image: 'q', A: 'r' }, { how: 'remplacer' }), N('r', 'roto', {}, {}, { mask: { shapes: [{ id: 's', type: 'ellipse', x: 0.5, y: 0.5, w: 0.3, h: 0.3, soft: 0.3 }] } }), N('x', d.id, Object.fromEntries(d.inputs.map((q, i) => [q.id, i === 0 ? (d.cat === 'Incrustation' ? 'k' : 'p') : 'k'])), { ...extra[d.id], ...(d.id === 'media' ? { media: 'n' } : {}) }, { mask }), N('o', 'sortie', { image: 'x' })])
    gr.nodes = gr.nodes.filter(Boolean)
    try { const a = shot(p, tl, 3, { m: photo, n: rnd }).d, b = shot(p, tl, 3, { m: photo, n: rnd }, d.inputs.length ? (d.cat === 'Incrustation' ? 'k' : 'p') : undefined).d; n++; let nan = 0; for (const v of a) if (!Number.isFinite(v) || Math.abs(v) > 1e4) nan++; if (nan) bad.push(`${d.id} : ${nan} valeurs folles`); const same = far(a, b) < 1e-4; if (same && d.inputs.length && !['dot', 'premult', 'note', 'copy-alpha', 'lens-blur', 'relight', 'fog', 'studio', 'relief-pass', 'env-light', 'stabilize', 'unpremult', 'sharpen', 'halation'].includes(d.id)) bad.push(d.id + ' : sans effet') } catch (e: any) { bad.push(`${d.id} : ${String(e.message).slice(0, 200)}`) }
  }
  const err = gl.getError(); if (err) bad.push('WebGL ' + err); return { n, own: NODES.length, bad }
}
/** Fusions : formules de Nuke, écrites ici à part, sur des couleurs et des alphas quelconques. */
W.merges = () => {
  const w = 64, h = 40, A = make(w, h, (u, v) => rnd(u, v, 5)), B = make(w, h, (u, v) => rnd(u, v, 1)), out: any[] = []
  const ref: Record<string, (A: number, B: number, a: number, b: number) => number> = {
    over: (A, B, a) => A + B * (1 - a), under: (A, B, _a, b) => A * (1 - b) + B, plus: (A, B) => A + B, stencil: (_A, B, a) => B * (1 - a), mask: (_A, B, a) => B * a, in: (A, _B, _a, b) => A * b, out: (A, _B, _a, b) => A * (1 - b), atop: (A, B, a, b) => A * b + B * (1 - a), xor: (A, B, a, b) => A * (1 - b) + B * (1 - a), copy: A => A, minus: (A, B) => A - B, from: (A, B) => B - A, matte: (A, B, a) => A * a + B * (1 - a),
    'disjoint-over': (A, B, a, b) => a + b < 1 ? A + B : b > 0 ? A + B * (1 - a) / b : A, 'conjoint-over': (A, B, a, b) => a > b || b <= 0 ? A : A + B * (1 - a / b) }
  const sep: Record<string, (A: number, B: number) => number> = { screen: (A, B) => A + B - A * B, multiply: (A, B) => A * B, difference: (A, B) => Math.abs(A - B), average: (A, B) => (A + B) / 2, max: Math.max, min: Math.min, hypot: Math.hypot, geometric: (A, B) => 2 * A * B / Math.max(A + B, 1e-6), exclusion: (A, B) => A + B - 2 * A * B, overlay: (A, B) => B < 0.5 ? 2 * A * B : 1 - 2 * (1 - A) * (1 - B), 'hard-light': (A, B) => A < 0.5 ? 2 * A * B : 1 - 2 * (1 - A) * (1 - B), divide: (A, B) => B > 1e-6 ? A / B : 0, 'color-dodge': (A, B) => B / Math.max(1 - A, 1e-4), 'linear-burn': (A, B) => Math.max(0, A + B - 1) }
  for (const [op] of MERGE) {
    const [p, tl] = proj(w, h, [N('p', 'plan'), N('q', 'media', {}, { media: 'n' }), N('x', 'merge', { image: 'p', A: 'q' }, { op }), N('o', 'sortie', { image: 'x' })]), pics = { m: ((u: number, v: number) => rnd(u, v, 1)) as Pic, n: ((u: number, v: number) => rnd(u, v, 5)) as Pic }
    const a = shot(p, tl, 0, pics, 'q').d, b = shot(p, tl, 0, pics, 'p').d, r = shot(p, tl, 0, pics).d, k = ref[op], s = sep[op]; let e = 0, seen = 0
    if (k || s) for (let i = 0; i < r.length; i += 4) for (let c = 0; c < 3; c++) { const x = a[i + 3], y = b[i + 3], q = k ? k(a[i + c], b[i + c], x, y) : a[i + c] * (1 - y) + b[i + c] * (1 - x) + (x && y ? s(a[i + c] / x, b[i + c] / y) : 0) * x * y; e = Math.max(e, Math.abs(q - r[i + c]) / Math.max(1, Math.abs(q))); seen++ }
    out.push({ op, e, seen })
  }
  void A; void B; return out
}
/** Transformations enchaînées : réunies, l'image garde son piqué ; et le calcul reste juste. */
W.chain = () => {
  const w = 256, h = 144, pic: Pic = (u, v) => { const k = 0.5 + 0.5 * Math.sin(u * 256 * 1.3) * Math.sin(v * 144 * 1.3); return [k, k, k, 1] }
  const T = Array.from({ length: 8 }, (_, i) => N('t' + i, 'transform', { image: i ? 't' + (i - 1) : 'p' }, { rot: i % 2 ? -13 : 13, x: i % 2 ? -0.021 * Math.cos(0) : 0.021 }))
  // paires inverses : rotation puis rotation contraire autour du même centre
  T.forEach((t, i) => { t.params = i % 2 ? { rot: -13 } : { rot: 13 } })
  const [p, tl, gr] = proj(w, h, [N('p', 'plan'), ...T, N('o', 'sortie', { image: 't7' })]), src = shot(p, tl, 0, { m: pic }, 'p').d, one = shot(p, tl, 0, { m: pic }).d
  for (const t of T) t.mix = 0.99999; const many = shot(p, tl, 0, { m: pic }).d; void gr
  const inner = (d: Float32Array) => { let e = 0, n = 0; for (let y = 60; y < 84; y++) for (let x = 100; x < 156; x++) { e += Math.abs(d[(y * w + x) * 4] - src[(y * w + x) * 4]); n++ } return e / n }
  // Position : un disque tourné et déplacé doit se retrouver où la géométrie le met.
  const dot: Pic = (u, v) => { const k = Math.hypot((u - 0.7) * w, (v - 0.5) * h) < 6 ? 1 : 0; return [k, k, k, 1] }, [p2, tl2] = proj(w, h, [N('p', 'plan'), N('a', 'transform', { image: 'p' }, { rot: 90 }), N('b', 'transform', { image: 'a' }, { x: 0.1 }), N('o', 'sortie', { image: 'b' })]), d = shot(p2, tl2, 0, { m: dot }).d
  let sx = 0, sy = 0, sw = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = d[(y * w + x) * 4]; sx += (x + 0.5) * k; sy += (y + 0.5) * k; sw += k }
  return { reunies: inner(one), separees: inner(many), centre: [sx / sw, sy / sw], attendu: [0.6 * w, 0.5 * h + 0.2 * w] }
}
/** Forte réduction : ni crénelage ni perte de lumière. */
W.reduce = () => { const w = 512, h = 288, pic: Pic = (u, v) => { const k = (Math.floor(u * 512) + Math.floor(v * 288)) % 2; return [k, k, k, 1] }, [p, tl] = proj(w, h, [N('p', 'plan'), N('a', 'transform', { image: 'p' }, { scale: 0.1 }), N('o', 'sortie', { image: 'a' })]), d = shot(p, tl, 0, { m: pic }).d; let lo = 9, hi = 0; for (let y = 138; y < 150; y++) for (let x = 240; x < 272; x++) { const v = d[(y * w + x) * 4]; lo = Math.min(lo, v); hi = Math.max(hi, v) } const src = shot(p, tl, 0, { m: pic }, 'p').d; let m = 0; for (let i = 0; i < src.length; i += 4) m += src[i]; return { lo, hi, moyenne: m / (src.length / 4) } }
/** Temps : décalage, image figée, médiane. Chaque image a sa propre couleur. */
W.time = () => {
  const w = 32, h = 18, col = (f: number) => 0.02 * f, pic: Pic = (_u, _v, f) => [col(f), col(f), col(f), 1], out: any = {}
  const val = (nodes: GraphNode[], f: number, q = pic) => { const [p, tl] = proj(w, h, [N('p', 'plan'), ...nodes]), r = shot(p, tl, f, { m: q }); return { v: r.d[(9 * w + 16) * 4], n: r.need.length } }, base = (f: number) => val([N('o', 'sortie', { image: 'p' })], f).v
  out.decalage = Math.abs(val([N('x', 'time-offset', { image: 'p' }, { offset: 4 }), N('o', 'sortie', { image: 'x' })], 10).v - base(14))
  out.figee = Math.abs(val([N('x', 'hold', { image: 'p' }, { frame: 3 }), N('o', 'sortie', { image: 'x' })], 20).v - base(3))
  out.moyenne = Math.abs(val([N('x', 'frame-blend', { image: 'p' }, { count: 5 }), N('o', 'sortie', { image: 'x' })], 10).v - [8, 9, 10, 11, 12].reduce((s, f) => s + base(f), 0) / 5)
  const pass: Pic = (_u, _v, f) => { const k = f === 35 || f === 36 ? 1 : 0.2; return [k, k, k, 1] }; out.mediane = Math.abs(val([N('x', 'frame-blend', { image: 'p' }, { count: 5, mode: 'médiane' }), N('o', 'sortie', { image: 'x' })], 10, pass).v - val([N('o', 'sortie', { image: 'p' })], 1, pass).v)
  out.anime = Math.abs(val([N('g', 'grade', { image: 'p' }, { gain: { k: [{ t: 0, v: 0 }, { t: 20, v: 2 }].map(k => ({ ...k, e: 'linear' })) } }), N('x', 'hold', { image: 'g' }, { frame: 5 }), N('o', 'sortie', { image: 'x' })], 18).v - base(5) * 0.5)
  out.images = val([N('x', 'frame-blend', { image: 'p' }, { count: 5 }), N('o', 'sortie', { image: 'x' })], 10).n; return out
}
/** Mémoire : relire doit donner exactement ce qu'un calcul neuf donne, et le travail inutile disparaît. */
W.cache = () => {
  const w = 128, h = 72, nodes = (gain: any): GraphNode[] => [N('p', 'plan'), N('r', 'roto', {}, {}, { mask: { shapes: [{ id: 's', type: 'poly', pts: [[0.2, 0.2], [0.8, 0.3], [0.5, 0.9]], soft: 0.05 }] } }), N('b', 'blur', { image: 'p', mask: 'r' }, {}), N('q', 'media', {}, { media: 'n' }), N('c', 'copy-alpha', { image: 'q', A: 'r' }), N('g', 'grade', { image: 'c' }, { gain }), N('m', 'merge', { image: 'b', A: 'g' }), N('o', 'sortie', { image: 'm' })]
  if (!nodeDef('blur')) return { erreur: 'blur' }
  let draws = 0; const od = g.draw.bind(g); (g as any).draw = (...a: any[]) => { draws++; return (od as any)(...a) }
  const fresh = (f: number, gain: any) => { const r = new Renderer(document.createElement('canvas')); r.gl.depth = 'f32'; const [p, tl] = proj(w, h, nodes(gain)), d = shot(p, tl, f, { m: photo, n: rnd }, undefined, r).d; r.gl.gl.getExtension('WEBGL_lose_context')?.loseContext(); return d }
  R.memo.clear(); holding = true; let gap = 0; const n: number[] = [], P = proj(w, h, nodes(1))
  // réglage d'un seul nœud, image fixe : l'amont est relu
  for (let i = 0; i < 6; i++) { P[2].nodes.find(x => x.id === 'g')!.params = { gain: 1 + i * 0.1 }; draws = 0; const d = shot(P[0], P[1], 4, { m: photo, n: rnd }).d; n.push(draws); if (i > 2) gap = Math.max(gap, far(d, fresh(4, 1 + i * 0.1))) }
  // lecture : chaque image doit être la bonne
  const play: number[] = []; for (let f = 5; f < 10; f++) { draws = 0; const d = shot(P[0], P[1], f, { m: photo, n: rnd }).d; play.push(draws); gap = Math.max(gap, far(d, fresh(f, 1.5))) }
  ;(g as any).draw = od; holding = false; return { reglage: n, lecture: play, ecart: gap, gardees: R.memo.count, vivantes: (g as any).live.size }
}
/** Rotoscopie : un cercle en quatre courbes a la bonne aire et le bon bord. */
W.roto = () => {
  const w = 480, h = 270, r = 0.3, k = 0.5522847, a = h / w, pts = [[0.5, 0.5 - r, -r * k * a, 0, r * k * a, 0], [0.5 + r * a, 0.5, 0, -r * k, 0, r * k], [0.5, 0.5 + r, r * k * a, 0, -r * k * a, 0], [0.5 - r * a, 0.5, 0, r * k, 0, -r * k]]
  const run = (pt: number[][], x: any = {}, params: any = {}) => { const [p, tl] = proj(w, h, [N('p', 'plan'), N('r', 'roto', {}, params, { mask: { shapes: [{ id: 's', type: 'poly', pts: pt, soft: 0, ...x }] } }), N('o', 'sortie', { image: 'r' })]); return shot(p, tl, 10, { m: photo }).d }
  const area = (d: Float32Array) => { let s = 0; for (let i = 3; i < d.length; i += 4) s += d[i]; return s }, d = run(pts); let edge = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = Math.hypot(x + 0.5 - w / 2, y + 0.5 - h / 2) - r * h, v = d[(y * w + x) * 4 + 3]; if (Math.abs(q) > 1.5) edge = Math.max(edge, Math.abs(v - (q < 0 ? 1 : 0))) }
  const f = run(pts.map((p, i) => [...p, i === 1 ? 80 : 0])), at = (d: Float32Array, x: number, y: number) => d[(y * w + x) * 4 + 3], lx = Math.round(w / 2 - r * h) + 4, rx = Math.round(w / 2 + r * h) - 5
  const mv = run({ k: [{ t: 0, v: pts }, { t: 20, v: pts.map(p => [p[0] + 0.4, ...p.slice(1)]) }] } as any, {}, { shutter: 1 }); let soft = 0; for (let x = 0; x < w; x++) { const v = at(mv, x, h / 2); if (v > 0.05 && v < 0.95) soft++ }
  return { aire: area(d) / (Math.PI * (r * h) ** 2), bord: edge, adouciGauche: at(f, lx, h / 2), adouciDroite: at(f, rx, h / 2), flouMouvement: soft }
}
/** Incrustation : sujet et transparence connus, posés sur un vert inégal ; on compare ce qui est retrouvé. */
W.key = () => {
  const w = 320, h = 180, M = (c: number[]) => c, alpha = (u: number, v: number) => { const d = Math.hypot((u - 0.5) * 1.78, v - 0.55), hair = 0.5 + 0.5 * Math.sin(Math.atan2(v - 0.55, u - 0.5) * 60); return Math.min(1, Math.max(0, (0.3 + 0.04 * hair - d) / 0.05)) }
  const fg = (u: number, v: number) => M([0.55 + 0.2 * Math.sin(u * 20), 0.25 + 0.08 * Math.sin(v * 15), 0.28]), grn = (u: number, v: number) => { const k = 0.75 + 0.35 * u - 0.2 * v; return [0.08 * k, 0.55 * k, 0.12 * k] }
  // Les images d'essai sont données en code 709 : le mélange se fait en lumière linéaire.
  const code = (x: number) => x ** (1 / 2.4), pic: Pic = (u, v) => { const a = alpha(u, v), f = fg(u, v), k = grn(u, v); return [0, 1, 2].map(i => code(f[i] * a + k[i] * (1 - a))).concat(1) as any }, clean: Pic = (u, v) => [...grn(u, v).map(code), 1] as any, fgp: Pic = (u, v) => [...fg(u, v).map(code), 1] as any
  const [p, tl] = proj(w, h, [N('p', 'plan'), N('q', 'media', {}, { media: 'n' }), N('c', 'clean-plate', { image: 'p' }), N('x', 'screen-key', { image: 'p', A: 'c' }, { low: 0, high: 1 }), N('z', 'chroma', { image: 'p' }, {}), N('o', 'sortie', { image: 'x' })])
  const d = shot(p, tl, 0, { m: pic, n: fgp }).d, plate = shot(p, tl, 0, { m: pic, n: clean }, 'c').d, truth = shot(p, tl, 0, { m: pic, n: clean }, 'q').d, F = shot(p, tl, 0, { m: pic, n: fgp }, 'q').d
  let ea = 0, ec = 0, ep = 0, worst = 0, n = 0, where: any; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, a = alpha((x + 0.5) / w, (y + 0.5) / h); ea += Math.abs(d[i + 3] - a); if (Math.abs(d[i + 3] - a) > worst) { worst = Math.abs(d[i + 3] - a); where = [x, y, a, d[i + 3], fg((x + 0.5) / w, (y + 0.5) / h), grn((x + 0.5) / w, (y + 0.5) / h)] } ec += Math.abs(d[i] - F[i] * a) + Math.abs(d[i + 1] - F[i + 1] * a) + Math.abs(d[i + 2] - F[i + 2] * a); ep += Math.abs(plate[i + 1] - truth[i + 1]) / truth[i + 1]; n++ }
  return { alpha: ea / n, pire: worst, where, couleur: ec / n / 3, ecran: ep / n }
}
/** Sujet gris-vert presque aussi large que l'image, au bord très flou : aucun trou au milieu, aucun liseré magenta. */
W.wide = () => {
  const w = 1920, h = 804, code = (x: number) => x ** (1 / 2.4), al = (u: number, v: number) => Math.min(1, Math.max(0, (0.72 - Math.hypot((u - 0.5) * 1.6, (v - 0.8) * 0.8)) / 0.08)), F = [0.05, 0.062, 0.05], K = [0.08, 0.42, 0.12]
  const pic: Pic = (u, v) => { const a = al(u, v); return [0, 1, 2].map(i => code(F[i] * a + K[i] * (1 - a))).concat(1) as any }
  const [p, tl] = proj(w, h, [N('p', 'plan'), N('c', 'clean-plate', { image: 'p' }), N('x', 'screen-key', { image: 'p', A: 'c' }), N('o', 'sortie', { image: 'x' })]), d = shot(p, tl, 0, { m: pic, n: pic }).d, k = shot(p, tl, 0, { m: pic, n: pic }, 'c').d
  let trou = 1, noir = 1, magenta = 0; for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const i = (y * w + x) * 4, a = al((x + 0.5) / w, (y + 0.5) / h); noir = Math.min(noir, k[i + 1]); if (a === 1) trou = Math.min(trou, d[i + 3]); else if (a > 0.02) magenta = Math.max(magenta, Math.min(d[i], d[i + 2]) - d[i + 1]) }
  return { trou, noir, magenta }
}
/** Le flou large, calculé en petit, contre la gaussienne exacte : un bord net au milieu d'une image, en nœud puis en effet. */
W.blur = () => {
  const w = 1920, h = 1080, edge = 961, pic: Pic = (u, v) => { const x = u * w > edge ? 0.9 : 0.1; return [x, x, x, 1] }, lin = (x: number) => x ** 2.4
  const erf = (x: number) => { const t = 1 / (1 + 0.3275911 * Math.abs(x)), y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x < 0 ? -y : y }
  return [6, 9.9, 10, 15, 19.9, 20, 33, 60, 110].map(radius => {
    const s = radius * 0.6, [p, tl] = proj(w, h, [N('p', 'plan'), N('f', 'blur', { image: 'p' }, { radius }), N('o', 'sortie', { image: 'f' })]), n = shot(p, tl, 0, { m: pic, n: pic }).d
    delete (tl.clips.a as any).graph; (tl.clips.a as any).fx = [{ id: 'f', type: 'blur', on: true, params: { radius } }]; const e = shot(p, tl, 0, { m: pic, n: pic }).d
    let max = 0, ecart = 0; for (const y of [3, 540, 1077]) for (let x = 400; x < 1520; x++) { const i = (y * w + x) * 4, k = lin(0.1) + (lin(0.9) - lin(0.1)) * (0.5 + 0.5 * erf((x + 0.5 - edge) / s / Math.SQRT2)); max = Math.max(max, Math.abs(n[i + 1] - k)); ecart = Math.max(ecart, Math.abs(n[i + 1] - e[i + 1])) }
    return [radius, +max.toFixed(5), +ecart.toFixed(5)]
  })
}
/** Le dessous vu depuis un plan déplacé doit rester à sa place. */
W.below = () => {
  const w = 160, h = 90, [p, tl] = proj(w, h, [N('b', 'below'), N('o', 'sortie', { image: 'b' })]); tl.clips.z = { id: 'z', kind: 'media', media: 'n', name: 'z', track: 'v1', start: 0, dur: 50, in: 1 } as any
  const a = shot(p, tl, 0, { m: photo, n: photo }).d; tl.clips.a.tf = { x: 0.1, rot: 10, scale: 0.7 } as any; const b = shot(p, tl, 0, { m: photo, n: photo }).d; let e = 0, n = 0; for (let i = 0; i < a.length; i += 4) { e += Math.abs(a[i] - b[i]); n++ } return e / n
}
/** Boucle, entrée absente, nœud inconnu : jamais de blocage. */
W.broken = () => { const run = (n: GraphNode[]) => { const [p, tl] = proj(64, 36, n); try { shot(p, tl, 0, { m: photo, n: rnd }); return 'ok' } catch (e: any) { return e.message } }; return [run([N('a', 'grade', { image: 'b' }), N('b', 'grade', { image: 'a' }), N('o', 'sortie', { image: 'a' })]), run([N('a', 'transform', { image: 'b' }), N('b', 'transform', { image: 'a' }), N('o', 'sortie', { image: 'a' })]), run([N('a', 'dot', { image: 'b' }), N('b', 'dot', { image: 'a' }), N('t', 'transform', { image: 'a' }, { rot: 3 }), N('o', 'sortie', { image: 't' })]), run([N('o', 'sortie', { image: 'zz' })]), run([N('u', 'inconnu', { image: 'p' }), N('p', 'plan'), N('o', 'sortie', { image: 'u' })]), run([N('p', 'plan')])] }
W.ready = true
/** Rend un graphe sur de vraies photos, pour juger à l'œil. */
W.view = async (nodes: GraphNode[], m: string, n: string, node?: string) => {
  const im = await Promise.all([m, n].map(async u => createImageBitmap(await (await fetch(u)).blob()))), [p, tl] = proj(im[0].width, im[0].height, nodes); p.media.n.width = im[1].width; p.media.n.height = im[1].height; tl.clips.a.in = 0
  const need = R.needs(p, tl, 0, node ? { node: { clip: 'a', id: node } } : {}), fr = new Map(need.map(q => { const i = im[q.id === 'm' ? 0 : 1], t = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, i); g.params(); return [q.key, { tex: t, w: i.width, h: i.height }] }))
  const t = R.render(p, tl, 0, fr as any, node ? { node: { clip: 'a', id: node } } : {}), d = R.read(R.output(tl, t, 'u8', { bg: [0.2, 0.2, 0.2] })!); R.gl.endFrame(); const c = document.createElement('canvas'); c.width = tl.width; c.height = tl.height; c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(d), c.width, c.height), 0, 0); return c.toDataURL('image/jpeg', 0.93)
}
