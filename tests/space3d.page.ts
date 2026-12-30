// Essais de la scène 3D : l'image rendue comparée à la géométrie et à la photométrie calculées à part.
import { Renderer } from '../src/engine/renderer'
import { look, mul4, project, rot4, trs } from '../src/engine/space'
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
  const o = node ? { node: { clip: 'a', id: node } } : {}, need = r.needs(p, tl, f, o), fr = new Map(need.map(q => [q.key, { tex: texF(make(tl.width, tl.height, pics[q.id] ?? (() => [1, 1, 1, 1]), Math.floor(q.t * 25 + 1e-3)), tl.width, tl.height, r), w: tl.width, h: tl.height, premul: true }]))
  const t = r.render(p, tl, f, fr as any, o), d = pix(t, r); r.gl.free(t); r.gl.endFrame(); for (const x of fr.values()) r.gl.gl.deleteTexture(x.tex); return { d, need }
}
const far = (a: Float32Array, b: Float32Array) => { let m = 0; for (let i = 0; i < a.length; i++) { const e = Math.abs(a[i] - b[i]); if (!(e <= m)) m = e } return m }
const rnd: Pic = (u, v, f) => { const h = (n: number) => { const s = Math.sin(u * 127.1 + v * 311.7 + n * 74.7 + f * 3.3) * 43758.5453; return s - Math.floor(s) }; const a = v < 0.2 ? 0 : v > 0.8 ? 1 : h(9); return [h(1) * a, h(2) * a, h(3) * a, a] }
const photo: Pic = (u, v, f) => { const q = u + f * 0.01, a = 1, s = (x: number) => 0.5 + 0.5 * Math.sin(x); return [0.1 + 0.8 * s(q * 21 + v * 5), 0.1 + 0.7 * s(v * 17 - q * 4), 0.1 + 0.6 * s((q + v) * 11), a] }


W.gl = () => gl.getError()
/** Image finale d'un graphe, en vidéo 8 bits, pour la regarder. */
W.show = async (w: number, h: number, nodes: GraphNode[], f = 0, more: any = {}, q = false) => {
  const [p, tl] = proj(w, h, nodes); Object.assign(p, more); g.depth = q ? 'f32' : 'f16'; const need = R.needs(p, tl, f), fr = new Map(need.map(x => [x.key, { tex: texF(make(w, h, x.id === 'm' ? photo : chart, 0), w, h), w, h, premul: true }]))
  const t0 = performance.now(), t = R.render(p, tl, f, fr as any), o = R.output(tl, t, 'u8')!, b = new Uint8ClampedArray(w * h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, o.fbo!); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b); const ms = performance.now() - t0; g.endFrame(); g.depth = 'f32'
  const cv = new OffscreenCanvas(w, h); for (let i = 3; i < b.length; i += 4) b[i] = 255; cv.getContext('2d')!.putImageData(new ImageData(b, w, h), 0, 0); const u = new Uint8Array(await (await cv.convertToBlob()).arrayBuffer()); let s = ''; for (const x of u) s += String.fromCharCode(x); return { png: btoa(s), ms, err: gl.getError() }
}
const chart: Pic = (u, v) => { const c = (Math.floor(u * 8) + Math.floor(v * 8)) % 2, a = Math.hypot(u - 0.5, v - 0.5) < 0.48 ? 1 : 0; return [(0.15 + 0.6 * u) * a, (0.2 + 0.5 * c) * a, (0.8 - 0.6 * v) * a, a] }

const white: Pic = () => [1, 1, 1, 1], at = (d: Float32Array, w: number, x: number, y: number, k = 0) => d[(Math.floor(y) * w + Math.floor(x)) * 4 + k]
/** Une image à l'origine, sans caméra, ressort telle quelle. */
W.identity = () => { const w = 320, h = 180, [p, tl] = proj(w, h, [N('p', 'plan'), N('c', 'image-3d', { A: 'p' }), N('o', 'sortie', { image: 'c' })]), a = shot(p, tl, 0, { m: photo }).d, b = shot(p, tl, 0, { m: photo }, 'p').d; let e = 0, m = 0, w0 = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); e += d; if (d > m) { m = d; w0 = i } } return { moyen: e / a.length, max: m, ou: [(w0 >> 2) % w, Math.floor((w0 >> 2) / w), w0 % 4], valeurs: [a[w0], b[w0]] } }
/** Des boules posées n'importe où tombent là où la géométrie les met, caméra tournée, inclinée, décalée. */
W.places = () => {
  const w = 480, h = 270, out: number[] = [], pts = [[0, 0, 0], [0.8, 0.3, -1], [-0.7, -0.2, 0.6], [0.2, 0.6, 1.1]] as [number, number, number][], cams = [{ pos: [0, 0, 2.5], target: [0, 0, 0] }, { pos: [3, 1.5, 2.5], target: [0, 0.2, 0], roll: 17, focal: 28 }, { aim: 'par ses angles', pos: [-1, 0.4, 5], rot: [-4, -11, 6], focal: 50 }]
  for (const v of cams) for (const q of pts) {
    const [p, tl] = proj(w, h, [N('b', 'shape-3d', {}, { shape: 'sphère', pos: q, size: [0.1, 0.1, 0.1], color: '#ffffff', unlit: true }), N('c', 'camera-3d', { image: 'b' }, { ...v, shutter: 0 }), N('o', 'sortie', { image: 'c' })]), d = shot(p, tl, 0, {}).d; let sx = 0, sy = 0, s = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = d[(y * w + x) * 4 + 3]; sx += (x + 0.5) * k; sy += (y + 0.5) * k; s += k }
    const cam = { m: v.aim ? mul4(trs(v.pos as any), rot4(v.rot as any)) : look(v.pos as any, v.target as any, (v as any).roll ?? 0), focal: (v as any).focal ?? 35, sensor: 24.89, focus: 1, fstop: 0, shutter: 0 }, z = project(cam, w / h, q); if (z[0] > 0.03 && z[0] < 0.97 && z[1] > 0.05 && z[1] < 0.95) out.push(Math.hypot(sx / s - z[0] * w, sy / s - z[1] * h))
  } return { n: out.length, max: Math.max(...out) }
}
/** Photométrie : un papier blanc face à la lampe, puis de biais, puis à deux mètres. Et une valeur de 8 reste une valeur de 8. */
W.light = () => {
  const w = 160, h = 90, one = (lamp: any, rot = 0, x: any = {}) => { const [p, tl] = proj(w, h, [N('p', 'plan'), N('c', 'image-3d', { A: 'p' }, { lit: true, rot: [0, rot, 0], scale: 0.4, ...x }), N('l', 'light-3d', { image: 'c' }, { soft: 0, ...lamp }), N('o', 'sortie', { image: 'l' })]); return at(shot(p, tl, 0, { m: white }).d, w, 80, 45) }
  const sun = { kind: 'soleil', pos: [0, 0, 5], power: 1 }, [p, tl] = proj(w, h, [N('p', 'plan'), N('c', 'image-3d', { A: 'p' }), N('o', 'sortie', { image: 'c' })])
  return { face: one(sun), biais: one(sun, 60), lampe1: one({ kind: 'lampe', pos: [0, 0, 1], power: 1 }), lampe2: one({ kind: 'lampe', pos: [0, 0, 2], power: 1 }), projecteur: one({ kind: 'projecteur', pos: [0, 0, 2], power: 4 }), hautes: at(shot(p, tl, 0, { m: () => [3, 3, 3, 1] }).d, w, 80, 45) / 3 ** 2.4 }
}
/** Une ombre à la place que donne le soleil, et son bord d'autant plus large que l'objet est haut. */
W.shadow = () => {
  const w = 400, h = 225, run = (soft: number) => { const [p, tl] = proj(w, h, [N('s', 'shape-3d', {}, { shape: 'sol', size: [20, 1, 20], color: '#ffffff', rough: 1 }), N('c', 'shape-3d', { image: 's' }, { pos: [0, 2, 0], size: [1, 0.02, 1], color: '#ffffff' }), N('l', 'light-3d', { image: 'c' }, { kind: 'soleil', pos: [5, 5, 0], target: [0, 0, 0], power: 1, soft }), N('k', 'camera-3d', { image: 'l' }, { aim: 'par ses angles', pos: [-2, 1.9, 0], rot: [-90, 0, 0], focal: 12, shutter: 0 }), N('r', 'render-3d', { image: 'k' }, { quality: 64 }), N('o', 'sortie', { image: 'r' })]); return shot(p, tl, 0, {}).d }
  const px = (d: Float32Array) => { const l = Array.from({ length: w }, (_, x) => at(d, w, x, h / 2)), hi = Math.max(...l), lo = Math.min(...l), mid = (hi + lo) / 2, cross: number[] = []; for (let x = 1; x < w; x++) if ((l[x] - mid) * (l[x - 1] - mid) < 0) cross.push(x - 1 + (mid - l[x - 1]) / (l[x] - l[x - 1]) + 0.5); const X = (x: number) => (x / w - 0.5) * 24.89 / 12 * 1.9 - 2; let edge = 0; for (let x = 1; x < w; x++) if (l[x] > lo + (hi - lo) * 0.05 && l[x] < lo + (hi - lo) * 0.95 && Math.abs(X(x) + 2.5) < 0.4) edge++; return { bords: cross.map(X), hi, lo, largeur: edge / w * 24.89 / 12 * 1.9 } }
  return { net: px(run(0)), doux: px(run(10)) }
}
/** Profondeur de champ : la tache d'un point flou a le diamètre de la formule des opticiens. Flou de bougé : la traînée a la longueur du trajet. */
W.blurs = () => {
  const w = 640, h = 360, ball = (x: any, cam: any, f = 5) => { const [p, tl] = proj(w, h, [N('b', 'shape-3d', {}, { shape: 'sphère', size: [0.004, 0.004, 0.004], color: '#ffffff', unlit: true, ...x }), N('c', 'camera-3d', { image: 'b' }, { pos: [0, 0, 2], ...cam }), N('r', 'render-3d', { image: 'c' }, { quality: 256 }), N('o', 'sortie', { image: 'r' })]); return shot(p, tl, f, {}).d }
  const span = (d: Float32Array, ax: 0 | 1) => { let s = 0, m = 0, v = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = d[(y * w + x) * 4 + 3], q = ax ? y : x; s += k; m += k * q; v += k * q * q } return Math.sqrt(v / s - (m / s) ** 2) }
  // Un disque uniforme de diamètre D a un écart type de D/4, un segment de longueur L un écart type de L/√12.
  const A = 35 / 1000 / 1, coc = A * Math.abs(4 - 2) / 4 * 0.035 / (2) , D = A * (1 / 2 - 1 / 4) * 35 / 24.89 * w; void coc
  const dof = ball({ pos: [0, 0, -2] }, { fstop: 1, focus: 2, shutter: 0 }), move = ball({ pos: { k: [{ t: 0, v: [-0.5, 0, 0], e: 'linear' }, { t: 10, v: [0.5, 0, 0] }] } }, { shutter: 1 })
  return { flou: [span(dof, 0) * 4, span(dof, 1) * 4], attendu: D, trainee: span(move, 0) * Math.sqrt(12), chemin: 0.1 / 2 * 35 / 24.89 * w, haut: span(move, 1) }
}
/** Transparence, ordre de profondeur et fond : comparés à la fusion ordinaire. */
W.layers = () => {
  const w = 160, h = 90, half: Pic = () => [0.2, 0.1, 0.4, 0.5], [p, tl] = proj(w, h, [N('p', 'plan'), N('q', 'media', {}, { media: 'n' }), N('a', 'image-3d', { A: 'q' }, { pos: [0, 0, 0.5], scale: 0.8 }), N('b', 'image-3d', { image: 'a', A: 'q' }, { pos: [0, 0, 0] }), N('r', 'render-3d', { image: 'b', A: 'p' }), N('o', 'sortie', { image: 'r' })]), d = shot(p, tl, 0, { m: white, n: half }).d, one = shot(p, tl, 0, { m: white, n: half }, 'q').d, S = [0, 1, 2, 3].map(k => at(one, w, 80, 45, k)), over = (A: number[], B: number[]) => A.map((v, k) => v + B[k] * (1 - A[3])), bg = shot(p, tl, 0, { m: white, n: half }, 'p').d, ref = over(S, over(S, [0, 1, 2, 3].map(k => at(bg, w, 80, 45, k))))
  return Math.max(...ref.map((v, k) => Math.abs(v - at(d, w, 80, 45, k))))
}
/** Volume d'un texte et d'un logo : aire vue de face comparée à l'aire de l'image d'origine. */
W.relief = () => {
  const w = 640, h = 360, ring: Pic = (u, v) => { const r = Math.hypot((u - 0.5) * 16 / 9, v - 0.5), a = Math.min(1, Math.max(0, (0.35 - r) * 360 + 0.5)) * Math.min(1, Math.max(0, (r - 0.15) * 360 + 0.5)); return [a, a, a, a] }
  const sum = (d: Float32Array) => { let s = 0; for (let i = 3; i < d.length; i += 4) s += d[i]; return s }, cam = { pos: [0, 0, 50], focal: 700, shutter: 0 }, run = (n: GraphNode[], node?: string) => { const [p, tl] = proj(w, h, [...n, N('c', 'camera-3d', { image: 'x' }, cam), N('o', 'sortie', { image: 'c' })]); return sum(shot(p, tl, 0, { m: ring }, node).d) }
  return { logo: run([N('p', 'plan'), N('x', 'relief-3d', { A: 'p' }, { depth: 0.2 })]) / run([N('p', 'plan'), N('x', 'relief-3d', { A: 'p' })], 'p'), attendu: Math.PI * (0.35 ** 2 - 0.15 ** 2) * h * h / run([N('p', 'plan'), N('x', 'relief-3d', { A: 'p' })], 'p') }
}
/** Le moteur 2D retrouve son contexte intact après une scène, et une même scène redonne la même image. */
W.shared = () => {
  const w = 160, h = 90, flat = () => { const [p, tl] = proj(w, h, [N('p', 'plan'), N('g', 'blur-node', { image: 'p' }), N('t', 'transform', { image: 'p' }, { rot: 20 }), N('o', 'sortie', { image: 't' })]); return shot(p, tl, 0, { m: photo }).d }, a = flat(), S = () => { const [p, tl] = proj(w, h, [N('c', 'shape-3d', {}, { rot: [20, 30, 0] }), N('l', 'light-3d', { image: 'c' }), N('o', 'sortie', { image: 'l' })]); return shot(p, tl, 0, {}).d }, x = S(), b = flat(), y = S(); return { plan: far(a, b), scene: far(x, y), gl: gl.getError() }
}
/** Projection de décor peint : vue de la caméra d'origine, l'image projetée sur un volume redonne l'image. */
W.projection = () => { const w = 320, h = 180, [p, tl] = proj(w, h, [N('p', 'plan'), N('k', 'camera-3d', {}, { pos: [0.4, 0.3, 3], target: [0, 0, 0], shutter: 0 }), N('m', 'shape-3d', { image: 'k', A: 'p' }, { shape: 'mur', size: [6, 6, 1], pos: [0, 0, -1], rot: [0, 25, 0], unlit: true, project: true, color: '#000000' }), N('c', 'shape-3d', { image: 'm', A: 'p' }, { rot: [10, 40, 0], unlit: true, project: true, color: '#000000' }), N('o', 'sortie', { image: 'c' })]), a = shot(p, tl, 0, { m: photo }).d, b = shot(p, tl, 0, { m: photo }, 'p').d; let e = 0; for (let i = 0; i < a.length; i++) e += Math.abs(a[i] - b[i]); return e / a.length }
W.ready = true
