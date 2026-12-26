import { Renderer } from '../src/engine/renderer'
import { gamutMatrix } from '../src/engine/color'
import { warpField, ZONES } from '../src/engine/curves'
import type { GradeNode, Project, Timeline } from '../src/core/types'
const R = new Renderer(document.createElement('canvas')), g = R.gl, gl = g.gl; g.depth = 'f32'; const X = window as any
const M = gamutMatrix('ap1', 'rec709'), mul = (m: number[], v: number[]) => [0, 1, 2].map(i => m[i * 3] * v[0] + m[i * 3 + 1] * v[1] + m[i * 3 + 2] * v[2]), Y = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
const W = 128, H = 72, code = (v: number) => Math.sign(v) * Math.abs(v) ** (1 / 2.4)
type RGB = number[]
/** Étalonne une image donnée en valeurs vidéo 0-1 et rend le résultat dans le même espace, sans arrondi. */
const run = (px: (x: number, y: number) => RGB, nodes: Partial<GradeNode>[], o: any = {}, w = W, h = H): ((x: number, y: number) => RGB) & { tap?: number[][] } => {
  const d = new Float32Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([...px(x, y), 1], (y * w + x) * 4)
  const t = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, d); g.params(gl.NEAREST)
  const tl: Timeline = { id: 't', name: 't', width: w, height: h, fps: [25, 1], output: 'rec709', markers: [], tracks: [{ id: 'v1', kind: 'video', name: 'V1' }], clips: { a: { id: 'a', kind: 'media', media: 'm', name: 'a', track: 'v1', start: 0, dur: 50, in: 0, grade: { nodes: nodes.map((n, i) => ({ id: 'n' + i, name: '', on: true, ...n })) } } } } as any
  const p: Project = { v: 1, id: 'p', name: 'p', active: 't', timelines: { t: tl }, mattes: {}, trackers: {}, shaders: {}, looks: [], media: { m: { id: 'm', name: 'm', kind: 'image', path: '', duration: 10, width: w, height: h, fps: 25, hasAudio: false, space: 'rec709' } } } as any
  const out = R.render(p, tl, 0, new Map([['media:m@0', { tex: t, w, h }]]), o), b = new Float32Array(w * h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo!); gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, b); g.endFrame(); gl.deleteTexture(t)
  return Object.assign((x: number, y: number) => mul(M, [...b.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)]).map(code), { tap: o.tap?.out })
}
const noise = (seed = 7) => { let s = seed; return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff }
const pal = (() => { const r = noise(), a: RGB[] = Array.from({ length: W * H }, () => [r(), r(), r()]); return (x: number, y: number) => a[y * W + x] })(), grey = (x: number) => [x, x, x].map(v => (v + 0.5) / W)
/** Écart en valeur vidéo ; près du noir, où la courbe s'envole, en lumière. */
const gap = (p: number, q: number) => Math.min(Math.abs(p - q), Math.abs(p) < 0.08 ? Math.abs(pow(p) - pow(q)) * 30 : 9), pow = (v: number) => Math.sign(v) * Math.abs(v) ** 2.4
const worst = (a: (x: number, y: number) => RGB, b: (x: number, y: number) => RGB, w = W, h = H) => { let m = 0; for (let y = 0; y < h; y += 3) for (let x = 0; x < w; x++) { const p = a(x, y), q = b(x, y); for (let c = 0; c < 3; c++) m = Math.max(m, gap(p[c], q[c])) } return m }
const ss = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
const hue = (c: RGB) => { const mx = Math.max(...c), d = mx - Math.min(...c); return d < 1e-6 ? [0, 0] : [((mx === c[0] ? ((c[1] - c[2]) / d + 6) % 6 : mx === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4) / 6), d] }

X.dbg = () => { const out: any[] = []; const z = run(pal, []), a = run(pal, [{}]), b = run(pal, Array(20).fill({ exposure: 0 })); let m = 0; for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) { const e = gap(b(x, y)[c], pal(x, y)[c]); if (e > m) { m = e; out.push([pal(x, y), z(x, y), a(x, y), b(x, y), c]) } } return out.slice(-1) }
X.neutral = () => { const full: Partial<GradeNode> = { logLow: [0, 0, 0, 0], logMid: [0, 0, 0, 0], logHigh: [0, 0, 0, 0], noir: [0, 0, 0, 0], haut: [0, 0, 0, 0], detail: 0, warp: { pts: [[0.1, 0.5, 0, 0, 0]] }, key: { on: true, mode: 'points', h: [0, 1, 0], s: [0, 1, 0], l: [0, 1, 0], add: [[0.5, 0.5, 0.5]], tol: 9, denoise: 0.5, blur: 4, grow: 2 } }; return { un: worst(pal, run(pal, [full])), vingt: worst(pal, run(pal, Array(20).fill({ exposure: 0 }))), aller: worst(pal, run(pal, [{ gain: [0.2, 0.1, -0.1, 0] }, { exposure: 1.3 }, { exposure: -1.3 }, { gain: [1 / 1.2 - 1, 1 / 1.1 - 1, 1 / 0.9 - 1, 0] }])) } }
X.zones = () => {
  const o: any = {}; for (const z of ZONES) { const r = run(grey, [{ [z.id]: [0, 0, 0, 0.5] }]); let e = 0; for (let x = 2; x < W; x++) { const v = grey(x)[0], ev = Math.log2(v ** 2.4 / 0.18), w = ss(z.at - z.soft, z.at + z.soft, ev), k = z.up ? w : 1 - w, y = Y(r(x, 5)); if (x > 6) e = Math.max(e, k < 1e-6 ? Math.max(...r(x, 5).map(q => Math.abs(q - v))) : 0); o[z.id] ??= [0, 0]; if (k > 0.999) o[z.id][0] = Math.max(o[z.id][0], Math.abs(Math.log2(Y(r(x, 5).map(q => Math.max(0, q) ** 2.4)) / v ** 2.4) - 0.5)); if (!(y >= 0)) e = 9 } o[z.id][1] = e }
  let up = true; for (const n of [{ ombre: [0, 0, 0, 1.5] }, { haut: [0, 0, 0, -1] }] as any[]) { const m = run(grey, [n]); for (let x = 1; x < W; x++) up &&= m(x, 3)[1] > m(x - 1, 3)[1] - 1e-6 } return { ...o, croissant: up }
}
X.log = () => { const S = [0.05, 0, -0.05, 0.02], T = [0, 0.04, 0, 0], U = [-0.03, 0, 0.06, 0.01]; return worst(run(pal, [{ logLow: S as any, logMid: T as any, logHigh: U as any, logRange: [0.3, 0.6] }]), (x, y) => { const c = pal(x, y), l = Y(c), a = 1 - ss(0.13, 0.47, l), b = ss(0.43, 0.77, l), m = Math.max(0, 1 - a - b); return c.map((v, i) => v + a * (S[i] + S[3]) + m * (T[i] + T[3]) + b * (U[i] + U[3])) }) }
X.joins = () => {
  const A: any = { offset: [0.05, 0, 0, 0] }, B: any = { offset: [0, 0, 0.08, 0] }, key = (h: number) => ({ on: true, h: [h, 0.2, 0.05], s: [0, 1, 0.05], l: [0, 1, 0.05] }), lin = (c: RGB) => c.map(pow), cod = (c: RGB) => c.map(code), a = run(pal, [A]), b = run(pal, [B]), par = run(pal, [{}, A, { ...B, join: 'parallele' }]), lay = run(pal, [{}, A, { ...B, join: 'calque', key: key(0.33) } as any]), only = run(pal, [{ offset: [1, 1, 1, 0], key: key(0.33) } as any])
  const kOf = (x: number, y: number) => { const c = pal(x, y), z = only(x, y), f = lin(c.map(v => v + 1))[1], u = lin(c)[1]; return (lin(z)[1] - u) / (f - u) }
  const onlyB = run(pal, [{ offset: [1, 1, 1, 0], key: key(0.6) } as any]), ko = (x: number, y: number) => { const c = pal(x, y), f = lin(c.map(v => v + 1))[1], u = lin(c)[1]; return (lin(onlyB(x, y))[1] - u) / (f - u) }
  // À l'extérieur : les deux sélections se complètent exactement.
  const ext = run(pal, [{ offset: [0.1, 0.1, 0.1, 0], key: key(0.6) } as any, { offset: [0.1, 0.1, 0.1, 0], join: 'exterieur' }]), all = run(pal, [{ offset: [0.1, 0.1, 0.1, 0] }]); let k = 0, l = 0
  for (let y = 0; y < H; y += 5) for (let x = 0; x < W; x++) { const s = lin(pal(x, y)), p = lin(a(x, y)), q = lin(b(x, y)), z = par(x, y); cod(s.map((v, i) => p[i] + q[i] - v)).forEach((v, i) => { k = Math.max(k, gap(v, z[i])) }); const w = kOf(x, y), L = lay(x, y); cod(p.map((v, i) => v * (1 - w) + q[i] * w)).forEach((v, i) => { l = Math.max(l, gap(v, L[i])) }) }
  let e = 0; for (let y = 0; y < H; y += 5) for (let x = 0; x < W; x++) { const u = ext(x, y), v = all(x, y); const t = ko(x, y); if (t < 1e-3 || t > 0.999) for (let i = 0; i < 3; i++) e = Math.max(e, gap(u[i], v[i])) }
  return { parallele: k, calque: l, exterieur: e }
}
X.warp = () => {
  const src = [0.75, 0.35, 0.3], [h, s] = hue(src), other = [0.25, 0.45, 0.8], safe = [0.72, 0.5, 0.3], [h3, s3] = hue(safe), pts = [[h, s, 0.06, 0.08, 0.05], [h3, s3, 0, 0, 0]], img = (x: number) => x < 32 ? src : x < 64 ? other : x < 96 ? safe : [0.5, 0.5, 0.5], r = run(img, [{ warp: { pts, size: 0.2 } }]), a = r(10, 5), [ha, sa] = hue(a), d = (p: RGB, q: RGB) => Math.max(...p.map((v, i) => Math.abs(v - q[i])))
  const f = warpField(pts, 0.2)(h, s); return { teinte: ha - h - 0.06, saturation: sa / (1.05) - s - 0.08, lumiere: Y(a) / Y(src) - 1.05, autre: d(r(40, 5), other), protegee: d(r(80, 5), safe), gris: d(r(110, 5), [0.5, 0.5, 0.5]), champ: f }
}
X.key = () => {
  const red = [0.7, 0.3, 0.25], blue = [0.2, 0.35, 0.75], pink = [0.72, 0.42, 0.42], n = noise(3), img = (x: number, y: number) => { const c = x < 40 ? red : x < 80 ? blue : pink, j = (n() - 0.5) * 0.0; void y; return c.map(v => v + j) }, sel = (k: any, im = img) => { const r = run(im, [{ offset: [0.1, 0.1, 0.1, 0], key: { on: true, h: [0, 1, 0], s: [0, 1, 0], l: [0, 1, 0], ...k } } as any]), f = (x: number, y = 30) => { const c = im(x, y), u = c[0] ** 2.4, v = (c[0] + 0.1) ** 2.4; return (r(x, y)[0] ** 2.4 - u) / (v - u) }; return f }
  const a = sel({ mode: 'points', add: [red], tol: 0.02, soft: 0.02 }), b = sel({ mode: 'points', add: [red], sub: [pink], tol: 0.3, soft: 0.02 }), c = sel({ mode: 'rgb', r: [0.6, 1, 0.02], g: [0.38, 0.5, 0.02], b: [0, 1, 0] }), e = sel({ mode: 'lum', l: [0, 0.38, 0.01] }), gr = sel({ mode: 'points', add: [red], tol: 0.02, soft: 0.01, grow: 60 })
  // Grain : la sélection sans débruitage est trouée, avec, elle est pleine et le contour ne bouge pas.
  const q = noise(11), G = Array.from({ length: W * H }, () => [q(), q(), q()].map(v => (v - 0.5) * 0.16)), dirty = (x: number, y: number) => (x < 64 ? red : blue).map((v, i) => v + G[y * W + x][i]), share = (k: any) => { const r = run(dirty, [{ sat: 0, key: { on: true, mode: 'points', h: [0, 1, 0], s: [0, 1, 0], l: [0, 1, 0], add: [red], tol: 0.055, soft: 0.02, ...k } } as any]); let i = 0, o = 0; for (let y = 4; y < H - 4; y++) for (let x = 0; x < W; x++) { const z = r(x, y), full = hue(z)[1] < 0.3 * hue(dirty(x, y))[1]; if (x < 58 && x > 4) i += +full; if (x > 70 && x < 124) o += +full } return [i / 53 / (H - 8), o / 53 / (H - 8)] }
  return { points: [a(20), a(60), a(100)], retire: [b(20), b(100)], rgb: [c(20), c(100)], lum: [e(20), e(60), e(100)], grandir: [gr(41), gr(60)], sale: share({}), propre: share({ denoise: 1, clean: [0.1, 0.6] }) }
}
X.detail = () => { const w = 480, h = 270, img = (x: number) => { const v = 0.45 + 0.05 * Math.sign(Math.sin(x / 5)); return x < 240 ? [0.45, 0.45, 0.45] : [v, v, v] }, amp = (r: any) => { let a = 1, b = 0; for (let x = 300; x < 420; x++) { a = Math.min(a, r(x, 130)[1]); b = Math.max(b, r(x, 130)[1]) } return b - a }, p = run(img, [{ detail: 0.6 }], {}, w, h), m = run(img, [{ detail: -0.6 }], {}, w, h); return { plus: amp(p), sans: amp(run(img, [{}], {}, w, h)), moins: amp(m), aplat: Math.abs(p(60, 130)[1] - 0.45) } }
X.tap = () => { const r = run((x, y) => x < 64 ? [0.3, 0.5, 0.7] : pal(0, 0).map(() => 0.2), [{ offset: [0.1, 0, 0, 0] }, { sat: 0 }], { tap: { clip: 'a', node: 'n1', pts: [[0.25, 0.5], [0.75, 0.5]], out: [] } }); return r.tap }
X.ready = true
