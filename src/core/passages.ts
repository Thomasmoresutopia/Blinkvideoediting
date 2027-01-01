// Passages parlés d'un rush : où il y a de la voix, comment les réunir en morceaux de trente secondes pour le modèle, et comment rendre à chaque mot sa place dans le rush.
import type { Word } from './types'

/** Un passage du rush, en secondes, et sa place dans le morceau envoyé au modèle. */
export interface Passage { from: number; to: number; at: number }
export interface Part { of: Passage[]; length: number }
/** Une valeur toutes les 32 ms. */
export const HOP = 0.032
/** Longueur maximale d'un morceau : le modèle en écoute trente, avec un peu de marge. */
export const LONG = 28

/** Passages où l'on parle. La voix commence au-dessus de `on` et ne finit que sous `off` : une syllabe faible ne coupe pas une phrase. */
export function regions(p: ArrayLike<number>, o: { on?: number; off?: number; pad?: number; gap?: number; min?: number } = {}, duration = p.length * HOP): { from: number; to: number }[] {
  const on = o.on ?? 0.4, off = o.off ?? 0.2, pad = o.pad ?? 0.3, gap = o.gap ?? 0.9, min = o.min ?? 0.12, raw: { from: number; to: number }[] = []; let a = -1, last = 0
  for (let i = 0; i <= p.length; i++) { const v = i < p.length ? p[i] : 0; if (a < 0) { if (v >= on) { a = i; last = i + 1 } } else if (v >= off) last = i + 1; else if (i - last >= 4 || i === p.length) { if ((last - a) * HOP >= min) raw.push({ from: a * HOP, to: last * HOP }); a = -1 } }
  const out: { from: number; to: number }[] = []; for (const r of raw) { const x = { from: Math.max(0, r.from - pad), to: Math.min(duration, r.to + pad) }, l = out[out.length - 1]; if (l && x.from - l.to < gap - 2 * pad) l.to = Math.max(l.to, x.to); else if (x.to > x.from) out.push(x) } return out
}
/** Coupe les passages trop longs à l'endroit où la voix est la plus faible, dans le dernier tiers. */
export function cut(l: { from: number; to: number }[], p: ArrayLike<number>, long = LONG): { from: number; to: number }[] {
  return l.flatMap(r => {
    const out: { from: number; to: number }[] = []; let a = r.from
    while (r.to - a > long) { let best = a + long, low = Infinity; for (let i = Math.floor((a + long * 0.65) / HOP); i < Math.floor((a + long) / HOP) - 3; i++) { let s = 0; for (let k = -3; k <= 3; k++) s += p[i + k] ?? 0; if (s < low - 1e-6) { low = s; best = (i + 0.5) * HOP } } out.push({ from: a, to: best }); a = best }
    out.push({ from: a, to: r.to }); return out
  })
}
/** Réunit les passages en morceaux d'au plus `long` secondes, dans l'ordre. */
export function pack(l: { from: number; to: number }[], long = LONG): Part[] {
  const out: Part[] = []; for (const r of l) { const d = r.to - r.from; let p = out[out.length - 1]; if (!p || p.length + d > long + 1e-6) out.push(p = { of: [], length: 0 }); p.of.push({ ...r, at: p.length }); p.length += d } return out
}
/** Remet les mots à leur place dans le rush. Un mot à cheval sur deux passages va à celui qui en contient le milieu, et n'en déborde pas. */
export function placed(ws: Word[], p: Part): Word[] {
  return ws.map(w => { const mid = w.t + w.d / 2, x = p.of.find(q => mid < q.at + q.to - q.from) ?? p.of[p.of.length - 1], move = x.from - x.at, t = Math.max(x.from, w.t + move), e = Math.min(x.to, w.t + w.d + move); return { w: w.w, t: +Math.min(t, x.to - 0.04).toFixed(3), d: +Math.max(0.04, e - t).toFixed(3) } })
}
