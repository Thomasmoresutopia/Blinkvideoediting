// Ce que la souris fait à un objet 3D : il reste sous le pointeur.
import { describe, expect, it } from 'vitest'
import { alongAxis, aroundAxis, AXES, closer, corners, freeEye, hull, inParent, onPlane, orbit, parentOf, slide, spin, turned, type UV } from '../src/app/gizmo'
import { add, app4, at4, dir4, len, look, mul4, project, rot4, sub, trs, type Cam, type V3 } from '../src/engine/space'

const A = 16 / 9, cam: Cam = { m: look([2, 1.6, 4], [0, 0.4, 0]), focal: 35, sensor: 24.89, focus: 4.6, fstop: 0, shutter: 0, k1: 0.03 }, uv = (p: V3): UV => { const q = project(cam, A, p); return [q[0], q[1]] }, near = (a: number[], b: number[], n = 4) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], n))
describe('poignées 3D', () => {
  it('suit un axe', () => AXES.forEach((x, i) => { const o: V3 = [0.3, 0.2, -0.5], p = add(o, x.map(v => v * 0.7) as V3); expect(alongAxis(cam, A, o, x, uv(p))!).toBeCloseTo(0.7, 4); void i }))
  it('garde le point saisi sous le pointeur, dans l’image et au sol', () => { const o: V3 = [0.3, 0, -0.5], p = onPlane(cam, A, o, [0.7, 0.6])!; near(uv(p), [0.7, 0.6]); const g = onPlane(cam, A, o, uv([1, 0, 1]), true)!; near(g, [1, 0, 1]) })
  it('tourne autour d’un axe du monde, dans un groupe aussi', () => { const o: V3 = [0, 0.5, 0], a = aroundAxis(cam, A, o, [0, 1, 0], uv([1, 0.5, 0]))!, b = aroundAxis(cam, A, o, [0, 1, 0], uv([0, 0.5, -1]))!; expect(Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)))).toBeCloseTo(Math.PI / 2, 4)
    const P = trs([1, 2, 3], [20, 50, -10], [2, 2, 2]), r: V3 = [10, 20, 30], n = turned(P, r, [0, 1, 0], 0.6), want = mul4(spin([0, 1, 0], 0.6), mul4(rot4([20, 50, -10]), rot4(r))), got = mul4(rot4([20, 50, -10]), rot4(n)); near(got, want, 3) })
  it('traduit un déplacement dans le repère du groupe', () => { const P = trs([1, 2, 3], [20, 50, -10], [2, 2, 2]), i: any = { kind: 'shape', M: mul4(P, trs([0.4, 0, 1], [0, 15, 0], [3, 3, 3])) }, Q = parentOf(i, { pos: [0.4, 0, 1], rot: [0, 15, 0], scale: 3 }); near(Q, P); const d = inParent(Q, [0.5, 0, 0]); near(sub(app4(P, add([0.4, 0, 1], d)), app4(P, [0.4, 0, 1])), [0.5, 0, 0]) })
  it('fait le tour de la scène sans changer de distance', () => { const e = freeEye(cam, [0, 0.4, 0]), d = len(sub(at4(e.m), [0, 0.4, 0])); let c = orbit(e, 0.3, 0.1); expect(len(sub(at4(c.m), [0, 0.4, 0]))).toBeCloseTo(d, 4); c = closer(c, 0.5); expect(len(sub(at4(c.m), [0, 0.4, 0]))).toBeCloseTo(d / 2, 4); const s = slide(e, 0.1, 0); expect(Math.abs(sub(at4(s.m), at4(e.m)).reduce((a, v, i) => a + v * dir4(e.m, [0, 0, 1])[i], 0))).toBeLessThan(1e-6); for (let i = 0; i < 40; i++) c = orbit(c, 0, 0.1); expect(c.m.every(Number.isFinite)).toBe(true) })
  it('entoure un objet', () => { expect(hull([[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0.5]])).toHaveLength(4); expect(corners([0, 0, 0, 1, 2, 3])).toContainEqual([1, 2, 3]) })
})
