// Contours de rotoscopie : [x, y, poignée entrante dx, dy, poignée sortante dx, dy, adoucissement en px].
import type { Anim } from './types'
import { isAnim } from './util'

type P = number[]
const L = (a: number, b: number, t: number) => a + (b - a) * t
/** Applique un geste à toutes les images clés d'un contour : le nombre de points reste le même partout. */
export const everyKey = (v: Anim<P[]>, f: (p: P[]) => P[]): Anim<P[]> => isAnim(v) ? { k: (v as any).k.map((k: any) => ({ ...k, v: f(k.v) })) } : f(v as P[])
/** Pose une valeur à l'image t : dans l'image clé si le réglage est animé, sinon partout. */
export const putKey = <T,>(old: Anim<T> | undefined, t: number, v: T): Anim<T> => isAnim(old) ? { k: [...(old as any).k.filter((k: any) => k.t !== t), { ...((old as any).k.find((k: any) => k.t === t) ?? {}), t, v }].sort((a: any, b: any) => a.t - b.t) } as Anim<T> : v
export const seg = (p: P[], i: number, t: number): [number, number] => { const a = p[i], b = p[(i + 1) % p.length], u = 1 - t; return [0, 1].map(j => u * u * u * a[j] + 3 * u * u * t * (a[j] + (a[4 + j] ?? 0)) + 3 * u * t * t * (b[j] + (b[2 + j] ?? 0)) + t * t * t * b[j]) as [number, number] }
/** Endroit du contour le plus proche d'un point : segment et position sur le segment. */
export function nearest(p: P[], x: number, y: number, asp = 1): { i: number; t: number; d: number } { let r = { i: 0, t: 0, d: 1e9 }; p.forEach((_, i) => { for (let k = 0; k <= 40; k++) { const q = seg(p, i, k / 40), d = Math.hypot((q[0] - x) * asp, q[1] - y); if (d < r.d) r = { i, t: k / 40, d } } }); return r }
/** Ajoute un point sur le contour sans en changer la forme. */
export function insert(p: P[], i: number, t: number): P[] {
  const a = [...p[i]], n = (i + 1) % p.length, b = [...p[n]], h = (q: P, k: number) => [q[0] + (q[k] ?? 0), q[1] + (q[k + 1] ?? 0)], z = (q: P) => q[6] ?? 0, feather = L(z(a), z(b), t)
  if (!a[4] && !a[5] && !b[2] && !b[3]) return [...p.slice(0, i + 1), [L(a[0], b[0], t), L(a[1], b[1], t), 0, 0, 0, 0, feather], ...p.slice(i + 1)]
  const m = (u: P, v: P) => [L(u[0], v[0], t), L(u[1], v[1], t)], c1 = h(a, 4), c2 = h(b, 2), p1 = m(a, c1), p2 = m(c1, c2), p3 = m(c2, b), q1 = m(p1, p2), q2 = m(p2, p3), o = m(q1, q2), full = (q: P) => [...q, 0, 0, 0, 0, 0].slice(0, 7)
  const A = full(a), B = full(b); A[4] = p1[0] - a[0]; A[5] = p1[1] - a[1]; B[2] = p3[0] - b[0]; B[3] = p3[1] - b[1]
  const out = p.map((q, k) => k === i ? A : k === n ? B : q); out.splice(i + 1, 0, [o[0], o[1], q1[0] - o[0], q1[1] - o[1], q2[0] - o[0], q2[1] - o[1], feather]); return out
}
/** Poignées naturelles d'un point, d'après ses voisins. */
export function smooth(p: P[], i: number): P { const n = p.length, a = p[(i + n - 1) % n], q = p[i], b = p[(i + 1) % n], d = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(d[0], d[1]) || 1, ka = Math.hypot(q[0] - a[0], q[1] - a[1]) / 3 / l, kb = Math.hypot(b[0] - q[0], b[1] - q[1]) / 3 / l; return [q[0], q[1], -d[0] * ka, -d[1] * ka, d[0] * kb, d[1] * kb, q[6] ?? 0] }
export const corner = (q: P): P => [q[0], q[1], 0, 0, 0, 0, q[6] ?? 0]
export const curved = (q: P) => !!(q[2] || q[3] || q[4] || q[5])
export const smoothAll = (p: P[]) => p.map((_, i) => smooth(p, i))
/** Tracé SVG du contour. */
export function path(p: P[], Q: (x: number, y: number) => readonly [number, number], open = false): string { if (!p.length) return ''; let s = 'M' + Q(p[0][0], p[0][1]).join(); p.forEach((a, i) => { if (open && i === p.length - 1) return; const b = p[(i + 1) % p.length]; s += `C${Q(a[0] + (a[4] ?? 0), a[1] + (a[5] ?? 0)).join()} ${Q(b[0] + (b[2] ?? 0), b[1] + (b[3] ?? 0)).join()} ${Q(b[0], b[1]).join()}` }); return open ? s : s + 'Z' }
