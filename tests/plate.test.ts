import { expect, it } from 'vitest'
import { health, mend, path, prune } from '../src/core/camera-health'
import { depthLine, guessLight, luma, noise, slip, softness, type Plate } from '../src/core/plate'
import { support } from '../src/engine/solved'
import { app4, camDefault, look, placed, project, type Solve } from '../src/engine/space'

let seed = 9; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296, gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd())
/** Image écrite en signal vidéo, rangée en lumière. */
const plate = (w: number, h: number, f: (x: number, y: number) => number): Plate => { const data = new Float32Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = Math.max(0, f(x, y)) ** 2.4; data.set([v, v, v, 1], (y * w + x) * 4) } return { data, w, h } }
const ident = [0, 0, 0, 1], cam = (n: number, over: Partial<Solve> = {}): Solve => ({ poses: Array.from({ length: n }, (_, i) => [i * 0.05, 1.6, 3, ...ident]), points: Array.from({ length: 60 }, (_, i) => [i % 10 - 5, 0, -(i % 6), 0.4]), per: Array.from({ length: n }, () => [0.4, 60, 70]), error: 0.4, from: 0, ...over }) as any

it('le grain se mesure sans prendre un dégradé pour du bruit', () => { const g = noise(plate(240, 135, (x, y) => 0.3 + x / 800 + y / 900 + gauss() * 0.02)); expect(g.sigma).toBeGreaterThan(0.013); expect(g.sigma).toBeLessThan(0.027); expect(noise(plate(240, 135, (x, y) => 0.3 + x / 800 + y / 900)).sigma).toBe(0) })
it('la douceur suit le flou des contours', () => { const e = (s: number) => softness(plate(240, 135, x => { const d = 10 - Math.abs((x % 40) - 20), k = s ? 0.5 + 0.5 * Math.tanh(d / (s * 1.25)) : +(d > 0); return 0.2 + 0.6 * k })); expect(e(0)).toBe(0); expect(e(2.5)).toBeGreaterThan(e(1.2)); expect(e(1.2)).toBeGreaterThan(0.6) })
it('la lumière vient du côté clair, et cela reste une supposition', () => { const l = guessLight(plate(160, 90, x => 0.8 - x / 260)), r = guessLight(plate(160, 90, x => 0.18 + x / 260)); expect(l.from).toBe('gauche'); expect(r.from).toBe('droite'); expect(l.sure).toBeLessThanOrEqual(0.6) })
it('la profondeur se rattache aux points malgré des valeurs fausses, et avoue quand elle ne colle pas', () => { const good = Array.from({ length: 80 }, (_, k) => { const i = 0.1 + rnd() * 0.5; return { d: k % 9 ? (i - 0.05) / 0.8 + gauss() * 0.004 : rnd(), i } }), f = depthLine(good)!; expect(f.slope).toBeCloseTo(0.8, 1); expect(f.fit).toBeGreaterThan(0.9); const wild = depthLine(Array.from({ length: 80 }, () => ({ d: rnd(), i: rnd() })))!; expect(wild.fit).toBeLessThan(0.5); expect(depthLine(good.slice(0, 10))).toBeNull() })
it('un détail déplacé se retrouve à une fraction de pixel', () => { const tex = (x: number, y: number) => 0.5 + 0.2 * Math.sin(x * 0.7) * Math.cos(y * 0.5) + 0.15 * Math.sin(x * 0.31 + y * 0.42), a = luma(plate(120, 90, tex)), b = luma(plate(120, 90, (x, y) => tex(x - 2.4, y + 1.3))), s = slip(a, b, 120, 90, [60, 45], [60, 45])!; expect(Math.abs(s.x - 2.4)).toBeLessThan(0.2); expect(Math.abs(s.y + 1.3)).toBeLessThan(0.2); expect(slip(a, luma(plate(120, 90, () => 0.5)), 120, 90, [60, 45], [60, 45])).toBeNull(); expect(slip(a, b, 120, 90, [5, 5], [60, 45])).toBeNull() })
it('la table se distingue du sol, et un vide s’avoue', () => {
  const pts: number[][] = []; for (let i = 0; i < 300; i++) pts.push([rnd() * 6 - 3, gauss() * 0.008, rnd() * 6 - 3, 0.3]); for (let i = 0; i < 90; i++) pts.push([rnd() * 1.6 - 0.8, 0.75 + gauss() * 0.004, rnd() * 0.9 - 0.45, 0.3])
  const c = { ...camDefault(16 / 9), m: look([0, 1.6, 3], [0, 0.6, 0]) }, s = cam(10, { points: pts as any }), on = (p: [number, number, number]) => { const q = project(c, 16 / 9, p); return support(s, c, 16 / 9, [q[0], q[1]]) }, t = on([0.1, 0.75, 0])!, g = on([-1.6, 0, 0.6])!
  expect(t.kind).toBe('surface'); expect(t.p[1]).toBeCloseTo(0.75, 1); expect(Math.abs(t.p[1] - 0.75)).toBeLessThan(0.015); expect(t.points).toBeGreaterThan(8); expect(g.kind).toBe('sol'); expect(support(cam(10, { points: [] as any }), c, 16 / 9, [0.5, 0.7])!.kind).toBe('supposé'); expect(support(s, { ...c, m: look([0, 1.6, 3], [0, 1.6, 0]) }, 16 / 9, [0.5, 0.1])).toBeNull()
})

it('le bilan montre où la caméra décroche', () => {
  const s = cam(40); expect(health(s).ok).toBe(true); s.per![20] = [6, 40, 60]; s.per![21] = [5, 40, 60]; s.per![30] = [0.4, 5, 30]; const h = health(s); expect(h.worst).toEqual({ frame: 20, error: 6 }); expect(h.weak.map(w => w.from)).toEqual([20, 30]); expect(h.weak[1].why).toMatch(/moins de huit/); const j = cam(40); j.poses[15][1] += 0.8; expect(health(j).weak.some(w => w.from <= 15 && w.to >= 15 && /saut/.test(w.why))).toBe(true)
  expect(health(cam(20, { per: undefined })).notes.join()).toMatch(/avant la version 3.0/)
})
it('relier et lisser corrigent sans toucher au reste', () => {
  const s = cam(40); for (let i = 18; i <= 22; i++) s.poses[i][1] += 0.5; const r = mend(s, 18, 22, 'relier'); for (let i = 18; i <= 22; i++) { expect(r.poses[i][1]).toBeCloseTo(1.6, 5); expect(r.poses[i][0]).toBeCloseTo(i * 0.05, 5) } expect(r.poses[17]).toEqual(s.poses[17]); expect(r.poses[23]).toEqual(s.poses[23]); expect(s.poses[20][1]).toBeCloseTo(2.1, 5)
  const n = cam(60); n.poses.forEach(p => { p[1] += gauss() * 0.02 }); const rough = (q: Solve) => q.poses.slice(11, 49).reduce((a, p, i) => a + Math.abs(p[1] - q.poses[i + 10][1]), 0), l = mend(n, 5, 54, 'lisser', 3); expect(rough(l)).toBeLessThan(rough(n) * 0.4); expect(l.poses[0]).toEqual(n.poses[0]); expect(l.poses[30][0]).toBeCloseTo(1.5, 1); expect(prune(cam(5, { points: [[0, 0, 0, 1], [0, 0, 0, 5]] as any }), 2).points).toHaveLength(1); expect(path(cam(41)).distance_m).toBeCloseTo(2, 1)
})
it('un pivot fait tourner sur place', () => { const v = { pos: [1, 0, 0], rot: [0, 90, 0], scale: 2, pivot: [0.5, 0, 0] } as any, M = placed(v), p = app4(M, [0.5, 0, 0]); expect(p[0]).toBeCloseTo(1.5, 4); expect(p[2]).toBeCloseTo(0, 4); const q = app4(placed({ pos: [1, 0, 0], rot: [0, 90, 0], scale: 2 } as any), [0, 0, 0]); expect(q[0]).toBeCloseTo(1, 5) })
