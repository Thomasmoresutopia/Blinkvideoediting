import { test, expect } from 'vitest'
import { area, contours, solids } from '/home/user/contrechamp-193/src/engine/trace'
import { angles, app4, inv4, mul4, project, ray, rot4, trs, look, quat4, toQuat, camDefault, hitPlane } from '/home/user/contrechamp-193/src/engine/space'
test('t', () => {
  const w = 200, h = 200, a = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const r = Math.hypot(x - 100, y - 100); a[y * w + x] = Math.min(Math.max(0, Math.min(1, 80.5 - r)), Math.max(0, Math.min(1, r - 39.5))) }
  const s = solids(a, w, h); console.log(s.length, s[0].holes.length, area(s[0].out), Math.PI * 6400, area(s[0].holes[0]), Math.PI * 1600, s[0].out.length, contours(a, w, h).length)
  const m = trs([1, 2, 3], [20, -40, 70], [2, 1, .5]), i = mul4(m, inv4(m)); i.forEach((v, k) => expect(v).toBeCloseTo(k % 5 ? 0 : 1, 9))
  const g = angles(rot4([20, -40, 70])); expect(g[0]).toBeCloseTo(20); expect(g[1]).toBeCloseTo(-40); expect(g[2]).toBeCloseTo(70)
  const R = rot4([20, -40, 70]); quat4(toQuat(R), [0, 0, 0]).forEach((v, k) => expect(v).toBeCloseTo(R[k], 9))
  const c = camDefault(16 / 9); expect(project(c, 16 / 9, [0, .5, 0])[1]).toBeCloseTo(0); expect(project(c, 16 / 9, [16 / 18, 0, 0])[0]).toBeCloseTo(1)
  for (const k1 of [0, -0.1]) { const q = { ...c, m: look([2, 1, 4], [0, 0, 0], 12), k1, crop: [.5, .6, .2, .1] }, u = project(q, 1.5, [.3, .1, -.4]), r = ray(q, 1.5, u[0], u[1]), z = hitPlane(r, [.3, .1, -.4], [0, 0, 1])!; expect(z[0]).toBeCloseTo(.3, 5); expect(z[1]).toBeCloseTo(.1, 5) }
  expect(app4(look([0, 0, 5], [0, 0, 0]), [0, 0, -5])).toEqual([0, 0, 0])
})
