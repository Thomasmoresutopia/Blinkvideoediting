// Caméra retrouvée : d'un point de l'image à un point du décor, puis sol, origine et échelle choisis par l'utilisateur ou l'agent.
import { add, at4, cross, dot, hitPlane, len, mul, poseAt, project, quat4, ray, rot4, sub, toQuat, unit, dir4, mul4, type Cam, type M4, type Solve, type V3 } from './space'

type XY = [number, number]
/** La caméra d'un plan filmé à l'instant t de son média, sans le recadrage du montage : les points se donnent dans l'image d'origine. */
export const solveCam = (s: Solve, t: number): Cam => { const m = poseAt(s, t); return { m, focal: s.focal, sensor: s.sensor, focus: Math.max(0.01, len(at4(m))), fstop: 0, shutter: 0, k1: s.k1 } }

/** Le point du décor vu en (x, y). Les points suivis les plus proches dans l'image donnent la distance ; `spread` dit jusqu'où il a fallu les chercher, en largeurs d'image. */
export function surface(s: Solve, c: Cam, aspect: number, [x, y]: XY): { p: V3; depth: number; spread: number } | null {
  const l = s.points.map(q => { const [u, v, w] = project(c, aspect, q as unknown as V3), X = u - x, Y = (v - y) / aspect; return { X, Y, d: Math.hypot(X, Y), i: 1 / w } }).filter(q => q.i > 0 && Number.isFinite(q.d)).sort((a, b) => a.d - b.d).slice(0, 16); if (l.length < 3) return null
  // Le groupe de profondeur qui pèse le plus près du point demandé : un avant-plan et son arrière-plan ne se mélangent pas.
  const g = l.map(q => 1 / (q.d + 0.006)); let best = 0, top = -1; l.slice(0, 7).forEach((a, i) => { const k = l.reduce((n, b, j) => n + (Math.abs(Math.log(b.i / a.i)) < 0.1 + 2 * Math.hypot(b.X - a.X, b.Y - a.Y) ? g[j] : 0), 0); if (k > top) { top = k; best = i } })
  // Sur une surface plane, l'inverse de la distance varie en ligne droite dans l'image : un sol fuyant se lit juste, là où une moyenne tricherait.
  const r = Math.max(0.01, l[Math.min(l.length - 1, 9)].d), k = l.map((q, i) => Math.abs(Math.log(q.i / l[best].i)) < 0.1 + 2 * Math.hypot(q.X - l[best].X, q.Y - l[best].Y) ? g[i] : 0); let f = [l[best].i, 0, 0]
  for (let it = 0; it < 5; it++) { const A = [0, 0, 0, 0, 0, 0], B = [0, 0, 0]; l.forEach((q, i) => { const e = it ? (q.i - f[0] - f[1] * q.X / r - f[2] * q.Y / r) / f[0] / 0.015 : 0, w = k[i] / (1 + e * e), X = q.X / r, Y = q.Y / r; A[0] += w; A[1] += w * X; A[2] += w * Y; A[3] += w * X * X; A[4] += w * X * Y; A[5] += w * Y * Y; B[0] += w * q.i; B[1] += w * X * q.i; B[2] += w * Y * q.i }); A[3] += A[0] * 0.01; A[5] += A[0] * 0.01; const h = solve3(A, B); if (!h || !(h[0] > 0)) break; f = h }
  if (f[0] < l[best].i * 0.6 || f[0] > l[best].i * 1.7) f[0] = l[best].i; const depth = 1 / f[0], z = ray(c, aspect, x, y), m = -dot(z.d, dir4(c.m, [0, 0, 1])); return { p: add(z.o, mul(z.d, depth / m)), depth, spread: l[0].d }
}
/** Système symétrique 3 × 3 : [a b c ; b d e ; c e f]. */
function solve3([a, b, c, d, e, f]: number[], B: number[]): number[] | null { const A1 = d * f - e * e, A2 = c * e - b * f, A3 = b * e - c * d, D = a * A1 + b * A2 + c * A3; if (Math.abs(D) < 1e-18) return null; return [(A1 * B[0] + A2 * B[1] + A3 * B[2]) / D, (A2 * B[0] + (a * f - c * c) * B[1] + (b * c - a * e) * B[2]) / D, (A3 * B[0] + (b * c - a * e) * B[1] + (a * d - b * b) * B[2]) / D] }
/** Le sol (hauteur zéro) vu en (x, y), ou rien si le regard passe au-dessus de l'horizon. */
export const floorAt = (c: Cam, aspect: number, [x, y]: XY): V3 | null => hitPlane(ray(c, aspect, x, y), [0, 0, 0], [0, 1, 0])

/** Plan moyen d'au moins trois points : son centre et sa normale. */
export function planeOf(pts: V3[]): { o: V3; n: V3; off: number } | null {
  const o = mul(pts.reduce(add, [0, 0, 0] as V3), 1 / pts.length); let n: V3 = [0, 0, 0]
  // Somme des normales de tous les triangles, tournées du même côté : exacte pour trois points, moyenne au-delà.
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) for (let k = j + 1; k < pts.length; k++) { const q = cross(sub(pts[j], pts[i]), sub(pts[k], pts[i])); n = add(n, dot(q, n) < 0 ? mul(q, -1) : q) }
  const size = Math.max(...pts.map(p => len(sub(p, o)))); if (len(n) < size * size * 0.08) return null; n = unit(n); return { o, n, off: Math.max(...pts.map(p => Math.abs(dot(sub(p, o), n)))) / size }
}
/** Précise un plan montré à la main avec tous les points suivis qui s'y trouvent, dans la zone montrée et autour. */
export function settlePlane(s: Solve, g: { o: V3; n: V3 }, size: number): { o: V3; n: V3; used: number } {
  let { o, n } = g, used = 0; const all = s.points.map(p => p.slice(0, 3) as V3).filter(p => len(sub(p, g.o)) < size * 2.2)
  for (const tol of [0.09, 0.05, 0.025, 0.015, 0.015]) { const l = all.filter(p => Math.abs(dot(sub(p, o), n)) < size * tol); if (l.length < 12) break; const c = mul(l.reduce(add, [0, 0, 0] as V3), 1 / l.length), a = unit(cross(n, Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), b = cross(n, a); let uu = 0, uv = 0, vv = 0, uh = 0, vh = 0; for (const p of l) { const d = sub(p, c), u = dot(d, a), v = dot(d, b), h = dot(d, n); uu += u * u; uv += u * v; vv += v * v; uh += u * h; vh += v * h } const D = uu * vv - uv * uv; if (D < 1e-6 * uu * vv || !D) break; o = c; n = unit(sub(sub(n, mul(a, (uh * vv - vh * uv) / D)), mul(b, (vh * uu - uh * uv) / D))); used = l.length }
  return dot(n, g.n) > 0.94 ? { o, n, used } : { ...g, used: 0 }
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
    const q = o.ground.map(p => see(c0, s, p)), g0 = planeOf(q); if (!g0) throw new Error('Ces points sont presque alignés : écartez-les sur le sol.'); if (g0.off > 0.12) notes.push('Ces points ne sont pas bien sur un même plan : le sol trouvé est une moyenne.')
    const g = settlePlane(s, g0, Math.max(...q.map(p => len(sub(p, g0.o)))))
    // Une petite zone dit mal de quel côté penche le sol, et une caméra penche rarement : à preuve presque égale, l'horizon reste droit. Un vrai plan penché garde le sien.
    const x = dir4(c0.m, [1, 0, 0]), roll = Math.asin(Math.max(-1, Math.min(1, dot(g.n, x)))), flat = unit(sub(g.n, mul(x, dot(g.n, x)))), miss = (m: V3) => { const k = q.reduce((v, p) => v + dot(sub(p, g.o), m), 0) / q.length; return q.reduce((v, p) => v + ((dot(sub(p, g.o), m) - k) / (0.02 * len(sub(p, at4(c0.m))))) ** 2, 0) / q.length }
    if (Math.abs(roll) > 0.02 && miss(flat) < miss(g.n) + (roll / 0.14) ** 2) g.n = flat; else if (Math.abs(roll) > 0.14) notes.push(`Ce sol penche de ${Math.round(Math.abs(roll) * 180 / Math.PI)}° dans l’image. Si ce n’est pas voulu, montrez des points plus écartés.`)
    const n = dot(sub(at4(c0.m), g.o), g.n) < 0 ? mul(g.n, -1) : g.n; z = reframe(z, g.o, turnTo(n, [0, 1, 0]), 1)
  }
  const flat = (p: XY) => { const c = solveCam(z, t), w = s.fixed || o.ground?.length ? floorAt(c, aspect, p) : null; if (w) return w; if (s.fixed) throw new Error('Ce point est au-dessus de l’horizon : montrez un endroit du sol.'); return see(c, z, p) }
  if (o.span) { const d = len(sub(flat(o.span.a), flat(o.span.b))); if (!(d > 1e-6)) throw new Error('Les deux points de la distance se confondent.'); z = reframe(z, [0, 0, 0], rot4([0, 0, 0]), o.span.metres / d) }
  if (o.height) { const h = at4(solveCam(z, t).m)[1]; if (h > 1e-4) z = reframe(z, [0, 0, 0], rot4([0, 0, 0]), o.height / h); else throw new Error('L’objectif est au niveau du sol ou dessous : montrez d’abord trois points du sol.') }
  if (o.origin) { const p = flat(o.origin); z = reframe(z, o.ground?.length || s.fixed ? [p[0], 0, p[2]] : p, rot4([0, 0, 0]), 1) }
  return { solve: z, notes }
}

export interface Support { /** Où l'objet se pose. */ p: V3; /** Points suivis qui portent cette surface, et leur étendue autour de l'objet, en mètres. */ points: number; reach: number; kind: 'surface' | 'sol' | 'supposé'; /** Écart moyen des points à la surface, en mètres. */ off: number }
/** La surface horizontale (table, sol, étagère) vue en (x, y) : la hauteur que confirment le plus de points suivis autour de l'endroit montré. */
export function support(s: Solve, c: Cam, aspect: number, at: XY): Support | null {
  const r = ray(c, aspect, ...at), eye = at4(c.m), pts = s.points.filter(p => p[3] === undefined || p[3] < 3).map(p => p.slice(0, 3) as V3), hit = (h: number) => hitPlane(r, [0, h, 0], [0, 1, 0])
  if (!s.fixed && pts.length) {
    const near = pts.map(p => ({ p, z: project(c, aspect, p) })).filter(q => q.z[2] > 0 && Math.hypot(q.z[0] - at[0], (q.z[1] - at[1]) / aspect) < 0.3); let best: { h: number; v: number } | undefined
    for (const q of near) { const P = hit(q.p[1]); if (!P) continue; const D = len(sub(P, eye)), tol = D * 0.006, R = D * 0.22; let v = 0; for (const k of near) { const e = (k.p[1] - q.p[1]) / tol, d = Math.hypot(k.p[0] - P[0], k.p[2] - P[2]); if (Math.abs(e) < 3 && d < R) v += Math.exp(-e * e / 2) * (1 - d / R) } if (!best || v > best.v) best = { h: q.p[1], v } }
    if (best && best.v > 1.6) { let h = best.h, l: V3[] = []; for (let i = 0; i < 4; i++) { const P = hit(h); if (!P) break; const D = len(sub(P, eye)); l = near.map(q => q.p).filter(p => Math.abs(p[1] - h) < D * 0.012 && Math.hypot(p[0] - P[0], p[2] - P[2]) < D * 0.3); if (l.length < 4) break; const y = l.map(p => p[1]).sort((a, b) => a - b); h = y[y.length >> 1] } const P = hit(h)
      if (P && l.length >= 4) { const d = l.map(p => Math.hypot(p[0] - P[0], p[2] - P[2])).sort((a, b) => a - b); return { p: P, points: l.length, reach: d[Math.floor(d.length * 0.85)], kind: Math.abs(h) < len(sub(P, eye)) * 0.012 ? 'sol' : 'surface', off: l.reduce((a, p) => a + Math.abs(p[1] - h), 0) / l.length } } }
  }
  const g = hit(0); return g && len(sub(g, eye)) < 200 ? { p: g, points: 0, reach: 0, kind: 'supposé', off: 0 } : null
}
