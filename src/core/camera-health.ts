// État d'une caméra retrouvée : où elle est juste, où elle décroche, et comment la corriger sans tout recalculer. Que des mesures.
import { dir4, len, quat4, slerp, sub, type Solve, type V3 } from '../engine/space'

export interface Span { from: number; to: number; why: string }
const med = (l: number[]) => { const s = [...l].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0 }
/** Regroupe les images signalées qui se suivent, à deux images près. */
const spans = (f: number[], why: string): Span[] => { const o: Span[] = []; for (const i of f) { const l = o[o.length - 1]; if (l && i - l.to <= 3) l.to = i; else o.push({ from: i, to: i, why }) } return o }
const pos = (s: Solve, i: number) => s.poses[i].slice(0, 3) as V3

export interface Health { frames: number; error: number; worst?: { frame: number; error: number }; weak: Span[]; travel: number; focalSure: boolean; notes: string[]; ok: boolean }
/** Bilan image par image. Les écarts sont en pixels d'une image de 1920. */
export function health(s: Solve): Health {
  const n = s.poses.length, per = s.per ?? [], notes: string[] = [], weak: Span[] = []
  if (per.length) {
    const good = per.filter(p => p[0] >= 0), m = med(good.map(p => p[0])), seen = med(per.map(p => p[1]))
    weak.push(...spans(per.flatMap((p, i) => p[1] < 8 ? [i] : []), 'moins de huit points : la position est déduite des images voisines'))
    if (!s.fixed || m > 0) weak.push(...spans(per.flatMap((p, i) => p[1] >= 8 && p[0] > Math.max(1.5, m * 3) ? [i] : []), 'écart anormal entre les points et la caméra'))
    weak.push(...spans(per.flatMap((p, i) => p[1] >= 8 && p[2] > 20 && p[1] / p[2] < 0.35 ? [i] : []), 'la plupart des points suivis contredisent la caméra : un sujet mobile occupe l’image')); if (seen < 25) notes.push(`Peu de points par image (${seen} en moyenne) : la caméra peut trembler.`)
  } else notes.push('Cette caméra a été calculée avant la version 3.0 : relancez le calcul pour connaître son écart image par image.')
  // Une secousse : la caméra s'écarte d'un coup du chemin de ses voisines, puis y revient.
  if (n > 6 && !s.fixed) { const d = Array.from({ length: n }, (_, i) => i && i < n - 1 ? len(sub(pos(s, i), pos(s, i - 1).map((v, k) => (v + s.poses[i + 1][k]) / 2) as V3)) : 0), m = med(d.slice(1, -1)), far = med(s.points.map(p => len(sub(p as unknown as V3, pos(s, n >> 1))))) || 1; weak.push(...spans(d.flatMap((v, i) => v > Math.max(m * 8, far * 0.002) ? [i] : []), 'saut de la caméra')) }
  const travel = s.fixed ? 0 : Math.max(...s.poses.map((_, i) => len(sub(pos(s, i), pos(s, 0))))); if (s.fixed) notes.push('Caméra sans déplacement : aucune distance ne se déduit de l’image, le sol et l’échelle sont supposés.')
  if (!s.known) notes.push('Échelle supposée : aucune mesure réelle n’a été donnée.'); const w = per.length ? per.reduce((b, p, i) => p[0] > b.error ? { frame: i, error: p[0] } : b, { frame: 0, error: -1 }) : undefined
  weak.sort((a, b) => a.from - b.from); return { frames: n, error: s.error, ...(w && w.error >= 0 ? { worst: w } : {}), weak, travel, focalSure: !s.fixed, notes, ok: s.error < 1.5 && weak.reduce((a, x) => a + x.to - x.from + 1, 0) < n * 0.1 }
}
/** Corrige un passage douteux : `relier` tend un mouvement droit entre ses bords, `lisser` calme les tremblements sans changer le trajet. */
export function mend(s: Solve, from: number, to: number, how: 'relier' | 'lisser', force = 2): Solve {
  const n = s.poses.length, a = Math.max(0, Math.min(from, to)), b = Math.min(n - 1, Math.max(from, to)), poses = s.poses.map(p => [...p]), r = (v: number) => +v.toFixed(7); if (b < a) return s
  if (how === 'relier') { const A = Math.max(0, a - 1), B = Math.min(n - 1, b + 1); for (let i = a; i <= b; i++) { const k = B === A ? 0 : A === a ? 1 : (i - A) / (B - A), u = s.poses[A === a && a === 0 ? B : A], v = s.poses[B]; poses[i] = [...[0, 1, 2].map(j => r(u[j] + (v[j] - u[j]) * k)), ...slerp(u.slice(3), v.slice(3), k).map(r)] } }
  else for (let i = a; i <= b; i++) {
    // Moyenne en cloche, affaiblie aux bords du passage pour qu'aucun raccord ne se voie.
    const R = Math.max(1, Math.round(force * 3)), edge = Math.min(1, Math.min(i - a + 1, b - i + 1) / (R + 1)); let W = 0, P = [0, 0, 0], q = [0, 0, 0, 0]
    for (let j = -R; j <= R; j++) { const o = s.poses[Math.max(0, Math.min(n - 1, i + j))], w = Math.exp(-((j / force) ** 2) / 2), sg = o.slice(3).reduce((x, v, k) => x + v * s.poses[i][3 + k], 0) < 0 ? -1 : 1; W += w; P = P.map((v, k) => v + o[k] * w); q = q.map((v, k) => v + o[3 + k] * w * sg) }
    const l = Math.hypot(...q) || 1, z = slerp(s.poses[i].slice(3), q.map(v => v / l), edge); poses[i] = [...P.map((v, k) => r(s.poses[i][k] + (v / W - s.poses[i][k]) * edge)), ...z.map(r)]
  }
  return { ...s, poses }
}
/** Retire les points du décor dont l'écart dépasse une limite. */
export const prune = (s: Solve, over: number): Solve => ({ ...s, points: s.points.filter(p => p[3] <= over) })
/** Trajectoire résumée : ce que fait la caméra, en mètres et en degrés. */
export function path(s: Solve): { distance_m: number; turn_deg: number } { let d = 0, a = 0; const k = Math.max(1, Math.round(s.poses.length / 60)); for (let i = k; i < s.poses.length; i += k) { d += len(sub(pos(s, i), pos(s, i - k))); const z = (j: number) => dir4(quat4(s.poses[j].slice(3), [0, 0, 0]), [0, 0, 1]), u = z(i), v = z(i - k); a += Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]))) * 180 / Math.PI } return { distance_m: +d.toFixed(2), turn_deg: +a.toFixed(1) } }
