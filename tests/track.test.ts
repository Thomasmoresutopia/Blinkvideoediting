import { describe, expect, it } from 'vitest'
import { PatternTracker, RegionTracker, contrast } from '../electron/track'
const W = 640, H = 360, rnd = (s: number) => () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
/** Croix rouges sur un mur vert de même luminance, avec du grain : ce que voit une caméra sur un plateau. */
function wall(marks: number[][], seed: number) {
  const o = new Uint8Array(W * H * 3), r = rnd(seed), g = [64, 122, 60], m = [176, 90, 90]
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let c = 0; for (const [a, b] of marks) { const u = Math.abs(x - a), v = Math.abs(y - b), q = Math.min(Math.max(u - 7, v - 2), Math.max(u - 2, v - 7)); c = Math.max(c, Math.min(1, Math.max(0, 1 - q))) } const i = (y * W + x) * 3, n = (r() - 0.5) * 6; for (let k = 0; k < 3; k++) o[i + k] = g[k] * (1 - c) + m[k] * c + n + x / 60 }
  return o
}
const at = (i: number) => [Math.sin(i / 7) * 34 + i * 0.63, Math.cos(i / 5) * 18 - 18]
describe('suivi', { timeout: 60_000 }, () => {
  it('suit un seul repère rouge sur fond vert, sans dériver', () => {
    const c = [250, 170], first = wall([c], 1), rx = 14, ry = 14, near = (x: number, y: number) => Math.abs(x * W - 0.5 - c[0]) <= rx && Math.abs(y * H - 0.5 - c[1]) <= ry
    const g = contrast(first, W, H, near), t = new PatternTracker([c[0], c[1]], rx, ry); expect(t.start(g(first))).toBe(true); let worst = 0
    for (let i = 1; i < 60; i++) { const [x, y] = at(i), m = t.step(g(wall([[c[0] + x, c[1] + y]], i + 1))); worst = Math.max(worst, Math.hypot(m[2] * W - x, m[5] * H - y)) }
    expect(worst).toBeLessThan(0.4); expect(t.lost).toBe(0)
  })
  it('refuse un mur uni', () => { const f = wall([], 3), g = contrast(f, W, H, (x, y) => Math.abs(x - 0.5) < 0.03 && Math.abs(y - 0.5) < 0.05); expect(new PatternTracker([320, 180], 18, 18).start(g(f))).toBe(false) })
  it('signale un repère caché, puis le retrouve', () => {
    const c = [250, 170], f = wall([c], 1), g = contrast(f, W, H, (x, y) => Math.abs(x * W - c[0]) < 14 && Math.abs(y * H - c[1]) < 14), t = new PatternTracker([c[0], c[1]], 14, 14); t.start(g(f))
    for (let i = 1; i < 6; i++) t.step(g(wall([], i))); expect(t.lost).toBe(5); const m = t.step(g(wall([[256, 173]], 9))); expect(t.lost).toBe(0); expect(Math.hypot(m[2] * W - 6, m[5] * H - 3)).toBeLessThan(0.4)
  })
  it('suit un mur à quelques repères, avec l’échelle', () => {
    const M = [[120, 150], [220, 148], [340, 140], [100, 250], [300, 260]], f = wall(M, 1), z = (x: number, y: number) => x > 0.1 && x < 0.62 && y > 0.3 && y < 0.8, g = contrast(f, W, H, z), t = new RegionTracker('similarity', z); expect(t.start(g(f))).toBeGreaterThanOrEqual(4); let worst = 0
    for (let i = 1; i < 40; i++) { const s = 1 + i * 0.003, [x, y] = at(i).map(v => v * 0.4), m = t.step(g(wall(M.map(p => [p[0] * s + x, p[1] * s + y]), i + 1))); for (const p of M) worst = Math.max(worst, Math.hypot((m[0] * p[0] / W + m[1] * p[1] / H + m[2]) * W - p[0] * s - x, (m[3] * p[0] / W + m[4] * p[1] / H + m[5]) * H - p[1] * s - y)) }
    expect(worst).toBeLessThan(1.5)
  })
})
