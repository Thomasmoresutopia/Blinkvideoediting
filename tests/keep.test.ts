import { expect, it } from 'vitest'
import { changed, grain, grainTile, judge, level, lightOf, matched, rank, seam, type KeepReport } from '../src/core/keep'
import { pairs, reliefSize, sunOf, unpackZ } from '../src/core/relief'

const W = 96, H = 64, rnd = (i: number) => { const v = Math.sin(i * 12.9898) * 43758.5453; return v - Math.floor(v) }
/** Une image fabriquée : dégradé, grandes taches, un peu de matière. */
const photo = () => { const a = new Float32Array(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) a[(y * W + x) * 3 + c] = 0.25 + 0.35 * x / W + 0.12 * Math.sin(x / 9 + c) * Math.cos(y / 7) + 0.03 * (rnd(y * W + x) - 0.5); return a }
const R: KeepReport = { match: 0.97, late: 0, stretch: 1, slide_px: 0, colour_shift: 1, spill: 0, taken: 0.05, seam: 1, flicker: 0.05, sharpness: 0.95 }

it('une dérive de teinte se retrouve malgré un objet remplacé', () => {
  const s = photo(), g = s.map((v, i) => v / 1.1 - 0.02), w = new Float32Array(W * H).fill(1); for (let y = 20; y < 40; y++) for (let x = 30; x < 50; x++) g[(y * W + x) * 3] = 0.95
  const red = (a: Float32Array) => a.filter((_, i) => i % 3 === 0), t = level(red(s), red(g), w); expect(t.a).toBeCloseTo(1.1, 1); expect(t.b).toBeCloseTo(0.022, 1)
})
it('seule la zone changée est trouvée, pas la teinte ni le grain', () => {
  const s = photo(), g = s.slice(); for (let y = 20; y < 44; y++) for (let x = 30; x < 60; x++) { g[(y * W + x) * 3] = 0.1; g[(y * W + x) * 3 + 2] = 0.9 }
  const { mask } = changed(s, g, W, H), at = (x: number, y: number) => mask[y * W + x]; expect(at(45, 32)).toBeGreaterThan(0.9); expect(at(8, 8)).toBeLessThan(0.05); expect(at(88, 56)).toBeLessThan(0.05)
  const none = changed(s, s.map((v, i) => v + 0.006 * (rnd(i + 99) - 0.5)), W, H).mask; expect(none.reduce((a, b) => a + b, 0) / none.length).toBeLessThan(0.02)
})
it('un blanc écrêté par l’IA reste blanc', () => { const s = Float32Array.from([1, 1, 1]), g = Float32Array.from([1, 1, 1]), o = matched(s, g, [{ a: 0.8, b: 0 }, { a: 0.9, b: 0 }, { a: 1.1, b: 0 }]); for (const v of o) expect(v).toBeGreaterThan(0.97) })
it('le raccord se propage dans la zone sans marche au bord', () => {
  const s = photo(), g = s.map(v => v + 0.08), out = new Float32Array(W * H).fill(1); for (let y = 20; y < 44; y++) for (let x = 30; x < 60; x++) out[y * W + x] = 0
  const d = seam(s, g, out, W, H, 6), c = (32 * W + 45) * 3; expect(d[c]).toBeCloseTo(-0.08, 1)
})
it('la lumière d’une IA passe, pas ses détails inventés', () => {
  const s = photo(), g = s.map((v, i) => v * (0.5 + 0.8 * (Math.floor(i / 3) % W) / W) + 0.05 * (rnd(i * 3 + 1) - 0.5)), { gain, lift } = lightOf(s, g, W, H, 10), at = (x: number, y: number) => { const i = (y * W + x) * 3; return (gain[i] * s[i] + lift[i]) / s[i] }
  expect(at(12, 32)).toBeCloseTo(0.6, 1); expect(at(84, 32)).toBeCloseTo(1.2, 1)
})
it('un décor devenu clair ne déteint pas sur le bord du sujet', () => {
  const s = photo(), on = new Float32Array(W * H).map((_, i) => i % W < 48 ? 1 : 0), g = s.map((v, i) => Math.floor(i / 3) % W < 48 ? v * 0.8 : 0.95), edge = (l: ReturnType<typeof lightOf>) => { const i = (32 * W + 46) * 3; return Math.abs(l.gain[i] * s[i] + l.lift[i] - s[i] * 0.8) }
  expect(edge(lightOf(s, g, W, H, 5, 8e-4, on))).toBeLessThan(0.015); expect(edge(lightOf(s, g, W, H, 5))).toBeGreaterThan(0.05)
})
it('le grain se mesure et se refait à la même force', () => { const t = grainTile(128, 0.3); let m = 0, v = 0; for (const x of t) m += x; m /= t.length; for (const x of t) v += (x - m) ** 2; expect(Math.sqrt(v / t.length)).toBeCloseTo(1, 1); const q = grain(t.map(x => 0.4 + 0.02 * x), 128, 128); expect(q.sigma).toBeGreaterThan(0.01); expect(q.sigma).toBeLessThan(0.03) })
it('le verdict suit les mesures et classe les essais', () => {
  expect(judge(R, true).verdict).toBe('bon'); expect(judge({ ...R, match: 0.2 }, true).verdict).toBe('à refaire'); expect(judge({ ...R, match: 0.2 }, true).notes.length).toBeGreaterThan(0)
  expect(judge({ ...R, spill: 0.5, sharpness: 0.3 }, false).notes).toEqual([])
  expect(rank([{ id: 'a', report: { ...R, match: 0.7 } }, { id: 'b', report: R }, { id: 'rien', report: { ...R, taken: 0 } }])).toEqual(['b', 'a', 'rien'])
})
it('la lumière du tournage se retrouve d’après le relief', () => {
  const w = 120, h = 90, rgb = new Uint8Array(w * h * 3), n = new Float32Array(w * h * 3), z = new Float32Array(w * h).fill(2), L = [0.7, -0.5, -0.51]
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, a = Math.sin(x / 8) * 0.7, b = Math.cos(y / 8) * 0.7, c = -Math.sqrt(Math.max(0.02, 1 - a * a - b * b)), l = 90 * Math.exp(0.6 * (a * L[0] + b * L[1] + c * L[2])); n[i] = a; n[w * h + i] = b; n[2 * w * h + i] = c; rgb.fill(Math.min(255, l), i * 3, i * 3 + 3) }
  const { sun, sure } = sunOf(pairs(rgb, n, z, w, h)), k = Math.hypot(...sun); expect(sun[0] / k).toBeGreaterThan(0.4); expect(sun[1] / k).toBeLessThan(-0.2); expect(sure).toBeGreaterThan(0.3)
  expect(sunOf([]).sure).toBe(0); expect(unpackZ({ near: 1, far: 0.1 }, 1)).toBeCloseTo(1); expect(unpackZ({ near: 1, far: 0.1 }, 0)).toBeCloseTo(10)
})
it('le relief se calcule à une taille que le modèle rend telle quelle', () => {
  for (const [w, h] of [[1920, 1080], [1280, 536], [1080, 1920], [720, 576], [1000, 1000], [4096, 1716], [3, 2000]]) for (const side of [336, 448]) { const [a, b] = reliefSize(w, h, side); expect([a % 28, b % 28]).toEqual([0, 0]); if (w > 100) { expect(Math.min(a, b)).toBe(side); expect(Math.abs(a / b / (w / h) - 1)).toBeLessThan(0.045) } }
  expect(reliefSize(1920, 1080, 448)).toEqual([784, 448])
  const rows = Array.from({ length: 200 }, (_, i) => [Math.sin(i), Math.cos(i * 1.7), Math.sin(i * 0.3), 0.8 * Math.sin(i)]); rows.push([NaN, 0, 0, 1]); expect(sunOf(rows).sun[0]).toBeGreaterThan(0.5)
})
