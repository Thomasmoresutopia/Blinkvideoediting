// Déplacer un objet 3D à la souris : du pointeur à un point du monde. Que du calcul, pour pouvoir le vérifier.
import { add, angles, at4, cross, dir4, dot, hitPlane, inv4, len, look, mul, mul4, project, quat4, ray, rot4, sub, trs, unit, type Cam, type M4, type V3 } from '../engine/space'
import type { Item } from '../engine/scene3d'

export type UV = [number, number]
export const AXES: V3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
/** Longueur dans le monde de `px` pixels d'écran, à la profondeur d'un point. */
export const pixels = (c: Cam, aspect: number, p: V3, W: number, px: number) => Math.max(1e-6, project(c, aspect, p)[2]) * c.sensor / c.focal / W * px
/** Abscisse, le long d'un axe, du point le plus proche du regard. */
export function alongAxis(c: Cam, aspect: number, o: V3, axis: V3, uv: UV): number | null { const r = ray(c, aspect, uv[0], uv[1]), w = sub(o, r.o), b = dot(axis, r.d), d = dot(axis, w), e = dot(r.d, w), k = 1 - b * b; return k < 1e-4 ? null : (b * e - d) / k }
/** Point du regard dans le plan de l'image qui passe par `o`, ou dans le plan horizontal. */
export const onPlane = (c: Cam, aspect: number, o: V3, uv: UV, flat = false) => hitPlane(ray(c, aspect, uv[0], uv[1]), o, flat ? [0, 1, 0] : dir4(c.m, [0, 0, 1]))
/** Angle du regard autour d'un axe, en radians. Un cercle vu par la tranche se lit dans le plan de l'image. */
export function aroundAxis(c: Cam, aspect: number, o: V3, axis: V3, uv: UV): number | null {
  const view = unit(sub(at4(c.m), o)), edge = Math.abs(dot(view, axis)) < 0.12, n = edge ? view : axis, h = hitPlane(ray(c, aspect, uv[0], uv[1]), o, n); if (!h) return null; const a = Math.abs(n[1]) < 0.9 ? unit(cross([0, 1, 0], n)) : unit(cross([1, 0, 0], n)), b = cross(n, a), v = sub(h, o); if (len(v) < 1e-9) return null
  return Math.atan2(dot(v, b), dot(v, a))
}
export const spin = (axis: V3, a: number): M4 => quat4([...mul(axis, Math.sin(a / 2)), Math.cos(a / 2)], [0, 0, 0])
const rigid = (m: M4): M4 => { const s = [0, 4, 8].map(i => Math.hypot(m[i], m[i + 1], m[i + 2]) || 1); return m.map((v, i) => i < 12 && i % 4 < 3 ? v / s[i >> 2] : i > 11 && i < 15 ? 0 : v) }
/** L'objet d'un nœud dans la scène : seul, dans un groupe, ou premier de ses copies. */
export const itemOf = (l: Item[], id: string) => l.find(i => i.key === id) ?? l.find(i => i.key.endsWith('/' + id))
/** Repère du groupe qui contient un objet. */
export function parentOf(i: Item, p: Record<string, any>): M4 { const k = +(p.scale ?? 1) || 1e-6, own = i.kind === 'light' ? trs(p.pos) : i.kind === 'camera' ? p.aim === 'vers un point' ? look(p.pos, p.target, +p.roll) : mul4(trs(p.pos), rot4(add(p.rot, [0, 0, +p.roll]))) : trs(p.pos, p.rot, [k, k, k]); return mul4(i.M, inv4(own)) }
/** Déplacement du monde → déplacement dans le groupe. */
export const inParent = (P: M4, d: V3) => dir4(inv4(P), d)
/** Angles d'un nœud après une rotation de `a` radians autour d'un axe du monde. */
export function turned(P: M4, rot: V3, axis: V3, a: number): V3 { const R = rigid(P), t = mul4(inv4(R), mul4(spin(axis, a), mul4(R, rot4(rot)))); return angles(rigid(t)).map(v => +v.toFixed(3)) as V3 }
/** Contour convexe de points d'écran. */
export function hull(p: UV[]): UV[] { const s = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = (l: UV[]) => { const o: UV[] = []; for (const q of l) { while (o.length > 1 && (o[o.length - 1][0] - o[o.length - 2][0]) * (q[1] - o[o.length - 2][1]) - (o[o.length - 1][1] - o[o.length - 2][1]) * (q[0] - o[o.length - 2][0]) <= 0) o.pop(); o.push(q) } o.pop(); return o }; return s.length < 3 ? s : [...half(s), ...half(s.reverse())] }
export const corners = (b: number[]): V3[] => [0, 1, 2, 3, 4, 5, 6, 7].map(i => [b[i & 1 ? 3 : 0], b[i & 2 ? 4 : 1], b[i & 4 ? 5 : 2]])

// ——— Vue libre : on tourne autour de la scène sans toucher à la caméra du film.
const pivot = (c: Cam): V3 => sub(at4(c.m), mul(dir4(c.m, [0, 0, 1]), c.focus))
const aimed = (c: Cam, p: V3, t: V3): Cam => ({ ...c, m: look(p, t), focus: Math.max(0.01, len(sub(p, t))), fstop: 0, shutter: 0, k1: undefined, crop: undefined })
export const freeEye = (c: Cam, target?: V3): Cam => aimed({ ...c, focal: Math.min(c.focal, 50) }, at4(c.m), target ?? pivot(c))
/** dx, dy : part de la largeur de l'image parcourue par le pointeur. */
export function orbit(c: Cam, dx: number, dy: number): Cam { const t = pivot(c), v = sub(at4(c.m), t), r = len(v), a = Math.atan2(v[0], v[2]) - dx * 4, b = Math.max(-1.55, Math.min(1.55, Math.asin(Math.max(-1, Math.min(1, v[1] / r))) + dy * 4)); return aimed(c, add(t, mul([Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)], r)), t) }
export function slide(c: Cam, dx: number, dy: number): Cam { const k = c.focus * c.sensor / c.focal, d = add(mul(dir4(c.m, [1, 0, 0]), -dx * k), mul(dir4(c.m, [0, 1, 0]), dy * k)); return aimed(c, add(at4(c.m), d), add(pivot(c), d)) }
export function closer(c: Cam, k: number): Cam { const t = pivot(c); return aimed(c, add(t, mul(sub(at4(c.m), t), Math.max(0.02, Math.min(50, k)))), t) }
export function facing(c: Cam, side: 'face' | 'droite' | 'dessus', t: V3, r: number): Cam { const d: V3 = side === 'face' ? [0, 0, 1] : side === 'droite' ? [1, 0, 0] : [0, 1, 0.0005]; return aimed(c, add(t, mul(d, r)), t) }
