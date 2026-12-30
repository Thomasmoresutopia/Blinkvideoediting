// Du dessin au volume : des lettres à angles vifs, posées n'importe où sur la grille, gardent leurs angles et leur volume.
import { describe, expect, it } from 'vitest'
import { relief } from '../src/engine/scene3d'
import { area, solids, type Pt } from '../src/engine/trace'
const inn = (p: Pt, l: Pt[]) => { let c = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) if ((l[i][1] > p[1]) !== (l[j][1] > p[1]) && p[0] < (l[j][0] - l[i][0]) * (p[1] - l[i][1]) / (l[j][1] - l[i][1]) + l[i][0]) c = !c; return c }
const draw = (l: Pt[], w = 160, h = 160) => { const a = new Float32Array(w * h), K = 8; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let n = 0; for (let j = 0; j < K; j++) for (let i = 0; i < K; i++) if (inn([x + (i + 0.5) / K, y + (j + 0.5) / K], l)) n++; a[y * w + x] = n / K / K } return a }
const L: Pt[] = [[0, 0], [28, 0], [28, 76], [80, 76], [80, 100], [0, 100]], T: Pt[] = [[0, 0], [90, 0], [90, 24], [59, 24], [59, 100], [31, 100], [31, 24], [0, 24]], N: Pt[] = [[0, 100], [0, 0], [26, 0], [62, 58], [62, 0], [88, 0], [88, 100], [62, 100], [26, 42], [26, 100]]
const volume = (g: any) => { const p = g.attributes.position.array; let v = 0; for (let i = 0; i < p.length; i += 9) { const [a, b, c, d, e, f, x, y, z] = p.slice(i, i + 9); v += a * (e * z - f * y) - b * (d * z - f * x) + c * (d * y - e * x) } return v / 6 }
describe('volume tiré d’un dessin', () => {
  for (const [name, l] of Object.entries({ L, T, N })) it(name, () => { for (let k = 0; k < 12; k++) { const at = l.map(([x, y]) => [x + 30 + (k * 0.37) % 1, y + 30 + (k * 0.61) % 1] as Pt), a = draw(at), s = solids(a, 160, 160); expect(s.length).toBe(1); expect(s[0].out.length).toBeLessThanOrEqual(l.length + (name === 'N' ? 6 : 0)); for (const p of at) expect(Math.min(...s[0].out.map(q => Math.hypot(q[0] + 0.5 - p[0], q[1] + 0.5 - p[1])))).toBeLessThan(name === 'N' ? 1.2 : 0.35)
    const A = Math.abs(area(at)) / 1e4, v = volume(relief(a, 160, 160, 100, 0.2, 0.02)); expect(v / (A * 0.2)).toBeGreaterThan(0.95); expect(v / (A * 0.2)).toBeLessThan(1.001) } })
})
