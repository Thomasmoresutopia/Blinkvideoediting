import { describe, expect, it } from 'vitest'
import { cut, HOP, LONG, pack, placed, regions } from '../src/core/passages'

const voice = (sec: number, on: [number, number][]) => Float32Array.from({ length: Math.round(sec / HOP) }, (_, i) => on.some(([a, b]) => i * HOP >= a && i * HOP < b) ? 0.9 : 0.02)
describe('passages parlés', () => {
  it('trouve la voix avec une marge, et rien dans le silence', () => { expect(regions(voice(60, []))).toEqual([]); const [r, ...more] = regions(voice(60, [[10, 14]])); expect(more).toEqual([]); expect(r.from).toBeCloseTo(9.7, 1); expect(r.to).toBeCloseTo(14.3, 1) })
  it('joint deux mots proches, sépare deux phrases éloignées', () => { expect(regions(voice(30, [[5, 6], [6.5, 8]])).length).toBe(1); expect(regions(voice(30, [[5, 6], [12, 14]])).length).toBe(2) })
  it('coupe un long discours là où la voix baisse', () => { const p = voice(70, [[0, 70]]); for (let i = Math.round(24 / HOP); i < 24.4 / HOP; i++) p[i] = 0.3; const l = cut(regions(p), p); expect(l[0].to).toBeCloseTo(24.2, 0); expect(l.every(x => x.to - x.from <= LONG + 0.01)).toBe(true); expect(l[l.length - 1].to).toBeCloseTo(70, 0); for (let i = 1; i < l.length; i++) expect(l[i].from).toBe(l[i - 1].to) })
  it('réunit les passages sans dépasser, et rend chaque mot à sa place', () => {
    const parts = pack([{ from: 10, to: 20 }, { from: 100, to: 110 }, { from: 200, to: 215 }]); expect(parts.length).toBe(2); expect(parts[0].length).toBe(20)
    const [a, b] = placed([{ w: ' un', t: 2, d: 0.5 }, { w: ' deux', t: 13, d: 0.5 }], parts[0]); expect(a.t).toBeCloseTo(12); expect(b.t).toBeCloseTo(103)
    const [c] = placed([{ w: ' bord', t: 9.8, d: 1 }], parts[0]); expect(c.t).toBeGreaterThanOrEqual(100); expect(c.t + c.d).toBeLessThanOrEqual(110)
  })
})
