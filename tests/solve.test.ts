// Caméra retrouvée : on fabrique un décor et une caméra connus, on projette, on ajoute le bruit d'un vrai suivi et des intrus, et on compare.
import { describe, expect, it } from 'vitest'
import { solveTracks, type Track } from '../electron/solve'
import { app4, inv4, mul4, project, rot4, trs, type Cam, type V3 } from '../src/engine/space'

const rnd = (s: number) => () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
const ASPECT = 16 / 9
/** Décor : un sol, un mur au fond, des caisses. */
function decor(n = 900, R = rnd(5)) { const l: V3[] = []; for (let i = 0; i < n; i++) { const k = R(); if (k < 0.4) l.push([(R() - 0.5) * 10, 0, 2 - R() * 10]); else if (k < 0.7) l.push([(R() - 0.5) * 14, R() * 5, -8]); else { const c = Math.floor(R() * 6), x = -3 + c * 1.2, z = -1 - (c * 7 % 5); l.push([x + R() * 0.7, R() * 1.4, z + (R() < 0.5 ? 0 : R() * 0.7)]) } } return l }
function film(cam: (t: number) => { p: V3; r: V3 }, n: number, focal: number, o: { k1?: number; noise?: number; bad?: number; life?: number } = {}): { tracks: Track[]; truth: { p: V3; r: V3 }[] } {
  const R = rnd(9), P = decor(), tracks: Track[] = [], truth = Array.from({ length: n }, (_, f) => cam(f / (n - 1))), g = () => { let s = 0; for (let i = 0; i < 6; i++) s += R() - 0.5; return s * 1.41 * (o.noise ?? 0.25) / 960 }
  const cams: Cam[] = truth.map(q => ({ m: trs(q.p, q.r, [1, 1, 1]), focal, sensor: 24.89 } as Cam)), see = (X: V3, f: number, k: number) => { const m = app4(inv4(cams[f].m), X); if (m[2] > -0.2) return null; const F = 2 * focal / 24.89, a = F * m[0] / -m[2], b = -F * m[1] / -m[2], d = 1 + k * (a * a + b * b); return Math.abs(a * d) < 0.98 && Math.abs(b * d) < 0.98 / ASPECT ? [a * d, b * d] : null }
  P.forEach((X, i) => { let cur: Track | undefined, left = 0; const bad = R() < (o.bad ?? 0.08), v = [R() - 0.5, R() - 0.5]; for (let f = 0; f < n; f++) { const q = see(X, f, o.k1 ?? 0); if (!q || left <= 0) { if (cur && cur.p.length > 2) tracks.push(cur); cur = undefined; if (!q) continue; left = (o.life ?? 60) * (0.5 + R()) } left--; if (bad) { q[0] += v[0] * 0.004 * f; q[1] += v[1] * 0.004 * f } (cur ??= { from: f, p: [] }).p.push([q[0] + g(), q[1] + g()]) } if (cur && cur.p.length > 2) tracks.push(cur); void i })
  return { tracks, truth }
}
/** Écart après la meilleure similitude (échelle, rotation, translation) : en part du chemin parcouru, et en degrés. */
function compare(s: { poses: number[][] }, truth: { p: V3; r: V3 }[]) {
  const n = truth.length, A = s.poses.map(p => p.slice(0, 3)), B = truth.map(t => [...t.p]), ca = [0, 1, 2].map(i => A.reduce((x, p) => x + p[i], 0) / n), cb = [0, 1, 2].map(i => B.reduce((x, p) => x + p[i], 0) / n)
  // Les rotations donnent l'alignement ; l'échelle vient des positions.
  const rot = (q: number[]) => { const [x, y, z, w] = q; return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)] }, row = (m: ArrayLike<number>) => [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]], mm = (a: number[], b: number[]) => [0, 1, 2].flatMap(i => [0, 1, 2].map(j => a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j])), T = (a: number[]) => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]]
  const m = n >> 1, G = mm(row(rot4(truth[m].r)), T(rot(s.poses[m].slice(3)))), ang = (a: number[], b: number[]) => { const d = mm(a, T(b)); return Math.acos(Math.max(-1, Math.min(1, (d[0] + d[4] + d[8] - 1) / 2))) * 180 / Math.PI }, r = Math.max(...truth.map((t, i) => ang(mm(G, rot(s.poses[i].slice(3))), row(rot4(t.r)))))
  const q = A.map(p => { const d = p.map((x, i) => x - ca[i]); return [0, 1, 2].map(i => G[i * 3] * d[0] + G[i * 3 + 1] * d[1] + G[i * 3 + 2] * d[2]) }), d = B.map(p => p.map((x, i) => x - cb[i])), num = q.reduce((x, p, i) => x + p[0] * d[i][0] + p[1] * d[i][1] + p[2] * d[i][2], 0), den = q.reduce((x, p) => x + p[0] ** 2 + p[1] ** 2 + p[2] ** 2, 0), k = num / den, len = Math.max(...B.map(p => Math.hypot(...p.map((x, i) => x - B[0][i])))), e = Math.max(...q.map((p, i) => Math.hypot(...p.map((x, j) => x * k - d[i][j]))))
  return { deg: r, pos: e / len, up: Math.acos(Math.min(1, (() => { const u = mm(T(G), [1, 0, 0, 0, 1, 0, 0, 0, 1]); return u[4] })())) * 180 / Math.PI, scale: k }
}
const cases: [string, (t: number) => { p: V3; r: V3 }, number, number, Parameters<typeof film>[3]][] = [
  ['travelling latéral, 35 mm', t => ({ p: [-1.5 + 3 * t, 1.6, 4], r: [-6, 0, 0] }), 90, 35, {}],
  ['avancée à la main, 24 mm, objectif déformant', t => ({ p: [0.3 * Math.sin(t * 9) * 0.2, 1.7 + 0.03 * Math.sin(t * 31), 5 - 2.5 * t], r: [-8 + Math.sin(t * 23), 3 * Math.sin(t * 7), 0.8 * Math.sin(t * 17)] }), 120, 24, { k1: -0.05 }],
  ['tour d’un sujet, 50 mm', t => { const a = (-30 + 60 * t) * Math.PI / 180; return { p: [7 * Math.sin(a), 2.2, -2 + 7 * Math.cos(a)], r: [-12, a * 180 / Math.PI, 0] } }, 150, 50, {}],
  ['panoramique sur pied, 35 mm', t => ({ p: [0, 1.6, 4], r: [-5 + 3 * Math.sin(t * 5), 20 - 40 * t, 0] }), 90, 35, {}]
]
describe('caméra retrouvée', () => {
  for (const [name, cam, n, focal, o] of cases) it(name, () => {
    const { tracks, truth } = film(cam, n, focal, o), t0 = Date.now(), s = solveTracks(tracks, n, ASPECT), f = s.F * 24.89 / 2, c = compare(s, truth); console.log(name, { ms: Date.now() - t0, focal: +f.toFixed(2), k1: +s.k1.toFixed(4), err: +s.error.toFixed(3), kept: s.kept, mode: s.mode, ground: s.ground, deg: +c.deg.toFixed(3), pos: +c.pos.toFixed(4), up: +c.up.toFixed(2), scale: +c.scale.toFixed(3) }, s.notes)
    expect(s.kept).toBe(1); if (name.startsWith('travelling')) expect(s.notes.join()).toContain('focale'); else { expect(s.notes.join()).not.toContain('supposée de 35'); expect(Math.abs(f / focal - 1)).toBeLessThan(0.03) } expect(s.error).toBeLessThan(0.8); expect(c.deg).toBeLessThan(0.3); if (s.mode === 'libre') { expect(c.pos).toBeLessThan(0.02); expect(c.up).toBeLessThan(1) }
  }, 100000)
})
void mul4; void project
