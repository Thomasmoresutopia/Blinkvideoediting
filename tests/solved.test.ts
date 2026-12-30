// Du point de l'image au point du décor : sol, origine et échelle d'une caméra retrouvée.
import { describe, expect, it } from 'vitest'
import { add, at4, dir4, look, mul, project, rot4, toQuat, type Solve, type V3 } from '../src/engine/space'
import { floorAt, orient, planeOf, solveCam, surface } from '../src/engine/solved'

const A = 16 / 9, near = (a: V3, b: V3, e: number) => a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThan(e))
/** Un décor connu : un sol pointillé et un mur, filmés par une caméra qui avance, le tout de travers et à une échelle quelconque. */
function world(tilt = rot4([17, 40, -9]), k = 3.7, off: V3 = [2, -1, 5]) {
  const T = (p: V3): V3 => add(mul(dir4(tilt, p), k), off), pts: V3[] = []; for (let x = -3; x <= 3; x += 0.25) for (let z = -4; z <= 2; z += 0.25) pts.push([x, 0, z]); for (let x = -3; x <= 3; x += 0.25) for (let y = 0.25; y <= 3; y += 0.25) pts.push([x, y, -4])
  const cams = Array.from({ length: 20 }, (_, i) => look([0.3 * i / 19, 1.5, 5 - i * 0.05], [0, 0.6, 0])), poses = cams.map(m => { const r = [0, 4, 8].map(i => dir4(tilt, [m[i], m[i + 1], m[i + 2]])), M = [...r[0], 0, ...r[1], 0, ...r[2], 0, 0, 0, 0, 1]; return [...T(at4(m)), ...toQuat(M)] })
  const s: Solve = { id: 's', label: '', media: 'm', from: 0, fps: 25, focal: 35, sensor: 24.89, poses, points: pts.map(p => [...T(p), 0.3]), error: 0.3, kept: 1 }
  return { s, cams, see: (p: V3, i = 0) => { const [x, y] = project({ m: cams[i], focal: 35, sensor: 24.89, focus: 1, fstop: 0, shutter: 0 }, A, p); return [x, y] as [number, number] }, T }
}
describe('repère d’une caméra retrouvée', () => {
  it('lit la profondeur du décor sous un point de l’image', () => { const w = world(), c = solveCam(w.s, 0); for (const p of [[0, 0, 0], [1.1, 0, -1.3], [-1, 1.6, -4]] as V3[]) near(surface(w.s, c, A, w.see(p))!.p, w.T(p), 0.35) })
  it('redresse le sol, pose l’origine et donne la vraie échelle', () => {
    const w = world(), { solve, notes } = orient(w.s, 0, A, { ground: [w.see([-1, 0, 1]), w.see([1, 0, 1]), w.see([1, 0, -2]), w.see([-1, 0, -2])], origin: w.see([0, 0, 0]), span: { a: w.see([-1, 0, 0]), b: w.see([1, 0, 0]), metres: 2 } })
    expect(notes).toEqual([]); const C = at4(solveCam(solve, 0).m); expect(C[1]).toBeCloseTo(1.5, 1); expect(Math.hypot(C[0], C[2])).toBeCloseTo(5, 0); const g = floorAt(solveCam(solve, 0), A, w.see([0, 0, 0]))!; near(g, [0, 0, 0], 0.03)
    // L'image, elle, n'a pas bougé : chaque point du décor se projette au même endroit.
    for (const i of [0, 9, 19]) for (const j of [3, 200, 700]) { const a = project(solveCam(w.s, i / 25), A, w.s.points[j] as any), b = project(solveCam(solve, i / 25), A, solve.points[j] as any); expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(2e-4) }
  })
  it('garde l’horizon droit quand la zone montrée est trop petite pour en juger, et un plan penché quand elle est grande', () => {
    const w = world(rot4([0, 0, 0]), 1, [0, 0, 0]), noisy: Solve = { ...w.s, points: w.s.points.map((p, i) => [p[0], p[1] + (Math.abs(p[0]) < 0.6 && Math.abs(p[2]) < 0.6 && p[1] === 0 ? p[0] * 0.35 : 0), p[2], p[3], ...(i ? [] : [])]) }, a = orient(noisy, 0, A, { ground: [w.see([-0.25, 0, 0.2]), w.see([0.25, 0, 0.2]), w.see([0, 0, -0.3])] })
    const up = (z: Solve) => Math.abs(dir4(solveCam(z, 0).m, [1, 0, 0])[1]); expect(up(a.solve)).toBeLessThan(0.03)
    const T = rot4([0, 0, 22]), tilted: Solve = { ...w.s, points: w.s.points.map(p => [...dir4(T, p.slice(0, 3) as V3), p[3]]) }, seen = (p: V3): [number, number] => { const q = project(solveCam(w.s, 0), A, dir4(T, p)); return [q[0], q[1]] }, b = orient(tilted, 0, A, { ground: [seen([-1, 0, 0.5]), seen([1, 0, 0.5]), seen([1, 0, -2.5]), seen([-1, 0, -2.5])] }); expect(up(b.solve)).toBeGreaterThan(0.3); expect(b.notes.join()).toMatch(/penche de 2\d°/)
  })
  it('règle une caméra sur pied par la hauteur de l’objectif', () => { const w = world(rot4([0, 0, 0]), 1, [0, 0, 0]), r = orient({ ...w.s, fixed: true }, 0, A, { height: 3 }); expect(at4(solveCam(r.solve, 0).m)[1]).toBeCloseTo(3, 4); expect(() => orient({ ...w.s, fixed: true }, 0, A, { ground: [[0.2, 0.8], [0.8, 0.8], [0.5, 0.6]] })).toThrow(/sur pied/) })
  it('refuse des points alignés et un ciel sans repère', () => { const w = world(); expect(() => orient(w.s, 0, A, { ground: [w.see([-1, 0, 0]), w.see([0, 0, 0]), w.see([1, 0, 0])] })).toThrow(/alignés/); expect(planeOf([[0, 0, 0], [1, 0, 0], [2, 0, 0]])).toBeNull(); expect(floorAt({ ...solveCam(world(rot4([0, 0, 0]), 1, [0, 0, 0]).s, 0) }, A, [0.5, 0.02])).toBeNull() })
})
