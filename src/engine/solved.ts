// Caméra retrouvée : d'un point de l'image à un point du décor, puis sol, origine et échelle choisis par l'utilisateur ou l'agent.
import { add, at4, cross, dot, hitPlane, len, mul, poseAt, project, quat4, ray, rot4, sub, toQuat, unit, dir4, mul4, type Cam, type M4, type Solve, type V3 } from './space'

type XY = [number, number]
/** La caméra d'un plan filmé à l'instant t de son média, sans le recadrage du montage : les points se donnent dans l'image d'origine. */
export const solveCam = (s: Solve, t: number): Cam => { const m = poseAt(s, t); return { m, focal: s.focal, sensor: s.sensor, focus: Math.max(0.01, len(at4(m))), fstop: 0, shutter: 0, k1: s.k1 } }

/** Le point du décor vu en (x, y). Les points suivis les plus proches dans l'image donnent la distance ; `spread` dit jusqu'où il a fallu les chercher, en largeurs d'image. */
export function surface(s: Solve, c: Cam, aspect: number, [x, y]: XY): { p: V3; depth: number; spread: number } | null {
  const l = s.points.map(q => { const [u, v, w] = project(c, aspect, q as unknown as V3); return { d: Math.hypot(u - x, (v - y) / aspect), w } }).filter(q => q.w > 0 && Number.isFinite(q.d)).sort((a, b) => a.d - b.d).slice(0, 7); if (l.length < 3) return null
  // Le groupe de profondeur qui pèse le plus près du point demandé : un avant-plan et son arrière-plan ne se mélangent pas.
  const g = l.map(q => 1 / (q.d + 0.004)); let best = 0, top = -1; l.forEach((a, i) => { const k = l.reduce((n, b, j) => n + (Math.abs(Math.log(b.w / a.w)) < 0.12 ? g[j] : 0), 0); if (k > top) { top = k; best = i } })
  const near = l.map((q, i) => [q, g[i]] as const).filter(([q]) => Math.abs(Math.log(q.w / l[best].w)) < 0.12), W = near.reduce((n, [, k]) => n + k, 0), depth = near.reduce((n, [q, k]) => n + q.w * k, 0) / W, r = ray(c, aspect, x, y), f = -dot(r.d, dir4(c.m, [0, 0, 1]))
  return { p: add(r.o, mul(r.d, depth / f)), depth, spread: near[0][0].d }
}
/** Le sol (hauteur zéro) vu en (x, y), ou rien si le regard passe au-dessus de l'horizon. */
export const floorAt = (c: Cam, aspect: number, [x, y]: XY): V3 | null => hitPlane(ray(c, aspect, x, y), [0, 0, 0], [0, 1, 0])

/** Plan moyen d'au moins trois points : son centre et sa normale. */
export function planeOf(pts: V3[]): { o: V3; n: V3; off: number } | null {
  const o = mul(pts.reduce(add, [0, 0, 0] as V3), 1 / pts.length); let n: V3 = [0, 0, 0]
  // Somme des normales de tous les triangles, tournées du même côté : exacte pour trois points, moyenne au-delà.
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) for (let k = j + 1; k < pts.length; k++) { const q = cross(sub(pts[j], pts[i]), sub(pts[k], pts[i])); n = add(n, dot(q, n) < 0 ? mul(q, -1) : q) }
  const size = Math.max(...pts.map(p => len(sub(p, o)))); if (len(n) < size * size * 0.08) return null; n = unit(n); return { o, n, off: Math.max(...pts.map(p => Math.abs(dot(sub(p, o), n)))) / size }
}
/** Rotation la plus courte qui amène `a` sur `b`. */
export function turnTo(a: V3, b: V3): M4 { const c = dot(a, b); if (c < -0.99999) return rot4([180, 0, 0]); const x = cross(a, b), q = [...x, 1 + c], l = Math.hypot(...q); return quat4(q.map(v => v / l), [0, 0, 0]) }
/** Replace toute la scène : p → k · R · (p − o). Ce que la caméra voit ne change pas. */
export function reframe(s: Solve, o: V3, R: M4, k: number): Solve {
  const g = (p: number[]): V3 => mul(dir4(R, sub(p as V3, o)), k), r = (v: number) => +v.toFixed(6)
  return { ...s, poses: s.poses.map(p => { const m = mul4(R, quat4(p.slice(3), [0, 0, 0])); return [...g(p.slice(0, 3)).map(r), ...toQuat(m).map(r)] }), points: s.points.map(p => [...g(p.slice(0, 3)).map(v => +v.toFixed(4)), ...p.slice(3)]) }
}
export interface Orient { /** Au moins trois points posés sur le sol. */ ground?: XY[]; /** Où poser l'origine. */ origin?: XY; /** Deux points et la distance réelle qui les sépare, en mètres. */ span?: { a: XY; b: XY; metres: number }; /** Hauteur de l'objectif au-dessus du sol, en mètres. */ height?: number }
/** Sol, origine et échelle d'une caméra retrouvée, d'après des points montrés dans l'image à l'instant t. */
export function orient(s: Solve, t: number, aspect: number, o: Orient): { solve: Solve; notes: string[] } {
  const notes: string[] = [], c0 = solveCam(s, t), see = (c: Cam, z: Solve, p: XY): V3 => { const q = surface(z, c, aspect, p); if (!q) throw new Error('Aucun point suivi autour de cet endroit de l’image.'); if (q.spread > 0.08) notes.push(`Peu de repères près de (${p.map(v => v.toFixed(2)).join(', ')}) : choisissez plutôt un endroit marqué, avec du contraste.`); return q.p }
  let z = s
  if (o.ground?.length) {
    if (o.ground.length < 3) throw new Error('Il faut au moins trois points sur le sol.'); if (s.fixed) throw new Error('Une caméra sur pied ne donne aucune distance : son sol se règle avec height, la hauteur de l’objectif.')
    const q = o.ground.map(p => see(c0, s, p)), g = planeOf(q); if (!g) throw new Error('Ces points sont presque alignés : écartez-les sur le sol.'); if (g.off > 0.12) notes.push('Ces points ne sont pas bien sur un même plan : le sol trouvé est une moyenne.')
    const n = dot(sub(at4(c0.m), g.o), g.n) < 0 ? mul(g.n, -1) : g.n; z = reframe(z, g.o, turnTo(n, [0, 1, 0]), 1)
  }
  const flat = (p: XY) => { const c = solveCam(z, t), w = s.fixed || o.ground?.length ? floorAt(c, aspect, p) : null; if (w) return w; if (s.fixed) throw new Error('Ce point est au-dessus de l’horizon : montrez un endroit du sol.'); return see(c, z, p) }
  if (o.span) { const d = len(sub(flat(o.span.a), flat(o.span.b))); if (!(d > 1e-6)) throw new Error('Les deux points de la distance se confondent.'); z = reframe(z, [0, 0, 0], rot4([0, 0, 0]), o.span.metres / d) }
  if (o.height) { const h = at4(solveCam(z, t).m)[1]; if (h > 1e-4) z = reframe(z, [0, 0, 0], rot4([0, 0, 0]), o.height / h); else throw new Error('L’objectif est au niveau du sol ou dessous : montrez d’abord trois points du sol.') }
  if (o.origin) { const p = flat(o.origin); z = reframe(z, o.ground?.length || s.fixed ? [p[0], 0, p[2]] : p, rot4([0, 0, 0]), 1) }
  return { solve: z, notes }
}
