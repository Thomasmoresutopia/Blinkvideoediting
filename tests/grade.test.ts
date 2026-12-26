import { expect, test } from 'vitest'
import { cdl } from '../src/core/cdl'
import { warpField } from '../src/engine/curves'
const T = Math.PI * 2, uv = (h: number, s: number) => [Math.cos(h * T) * s, Math.sin(h * T) * s], moved = (f: (h: number, s: number) => number[], h: number, s: number) => { const p = uv(h, s), d = f(h, s); return [p[0] + d[0], p[1] + d[1]] }
test('le maillage passe par ses points et reste calme entre deux points contraires', () => {
  const pts = [[0.162, 0.306, -0.07, 0.12, 0.05], [0.086, 0.079, 0.01, 0.12, 0.05], [0.148, 0.299, -0.05, 0.12, 0.05], [0.125, 0.072, 0, 0, 0], [0.067, 0.314, 0, 0, 0], [0.568, 0.34, 0, 0, 0]], f = warpField(pts, 0.13)
  for (const p of pts) { const q = uv(p[0] + p[2], p[1] + p[3]), r = moved(f, p[0], p[1]); expect(Math.hypot(q[0] - r[0], q[1] - r[1])).toBeLessThan(0.02) }
  const top = Math.max(...pts.map(p => { const a = uv(p[0], p[1]), b = uv(p[0] + p[2], p[1] + p[3]); return Math.hypot(a[0] - b[0], a[1] - b[1], p[4]) })); let m = 0; for (let h = 0; h < 1; h += 0.02) for (let s = 0; s < 1; s += 0.02) m = Math.max(m, Math.hypot(...f(h, s))); expect(m).toBeLessThan(top * 1.11)
  // Une couleur opposée aux points ne bouge pas.
  expect(Math.hypot(...f(0.45, 0.2))).toBeLessThan(0.03)
})
test('CDL : ordre des opérations et réglages perdus', () => {
  const c = cdl([{ id: 'a', name: 'A', on: true, contrast: 1.2, pivot: 0.5, gain: [0.1, 0, 0, 0], gamma: [0, 0, 0, 0.25], sat: 0.9 }, { id: 'b', name: 'B', on: true, exposure: 1, temp: 10 }, { id: 'c', name: 'C', on: false, hue: 20 }] as any)
  expect(c.slope[0]).toBeCloseTo(1.32); expect(c.offset[0]).toBeCloseTo(-0.11); expect(c.slope[1]).toBeCloseTo(1.2); expect(c.offset[1]).toBeCloseTo(-0.1); expect(c.power[2]).toBeCloseTo(0.8); expect(c.sat).toBeCloseTo(0.9); expect(c.lost).toEqual(['exposition de « B »', 'température de « B »'])
})
