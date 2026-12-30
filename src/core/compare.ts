// Deux versions d'un montage, côte à côte : ce qui a été ajouté, retiré, déplacé, recoupé, remanié.
import type { Clip, Project, Timeline } from './types'
import { advance, clipEnd, lane, shotNo, tc, toSec } from './util'

export interface Change { what: 'ajouté' | 'retiré' | 'déplacé' | 'recoupé' | 'remanié'; name: string; track: string; at: string; f: number; detail: string; clip?: string }
/** Les plans se reconnaissent à leur identifiant quand une timeline est la copie de l'autre, sinon à leur rush et au passage montré. */
export function compare(p: Project, a: Timeline, b: Timeline): { changes: Change[]; shift: number; same: number } {
  const flat = (tl: Timeline) => tl.tracks.flatMap(t => lane(tl, t.id).map(c => ({ c, t }))), A = flat(a), B = flat(b), left = new Set(A), out: Change[] = []; let same = 0
  const src = (tl: Timeline, c: Clip): [number, number] => { const x = c.in, y = c.in + advance(tl, c, c.dur); return x < y ? [x, y] : [y, x] }, key = (c: Clip) => c.media ?? c.nest ?? (c.title ? 'T' + c.title.text : c.gen?.type ?? c.kind), meet = (x: Clip, y: Clip) => { const [s, e] = src(a, x), [u, v] = src(b, y); return Math.min(e, v) - Math.max(s, u) }
  // Déplacement d'ensemble : un plan inséré en tête décale tout le reste sans qu'on l'ait touché.
  for (const y of B) {
    let x = A.find(q => left.has(q) && q.c.id === y.c.id && key(q.c) === key(y.c)); if (!x) { let best = 0.04; for (const q of left) if (q.t.kind === y.t.kind && key(q.c) === key(y.c)) { const o = y.c.media ? meet(q.c, y.c) : 1 - Math.abs(q.c.start - y.c.start) * 1e-4; if (o > best) { best = o; x = q } } }
    const base = { name: y.c.name, track: y.t.name, at: tc(b, y.c.start), f: y.c.start, clip: y.c.id }; if (!x) { out.push({ ...base, what: 'ajouté', detail: `${toSec(b, y.c.dur).toFixed(1)} s` }); continue } left.delete(x); const n = out.length, [s, e] = src(a, x.c), [u, v] = src(b, y.c), q = (z: number) => Math.round(z / toSec(b, 1))
    if (y.c.media && (Math.abs(s - u) > 0.02 || Math.abs(e - v) > 0.02)) out.push({ ...base, what: 'recoupé', detail: [Math.abs(s - u) > 0.02 && `entrée ${q(u - s) > 0 ? '+' : ''}${q(u - s)} im.`, Math.abs(e - v) > 0.02 && `sortie ${q(v - e) > 0 ? '+' : ''}${q(v - e)} im.`].filter(Boolean).join(', ') }); else if (x.c.dur !== y.c.dur) out.push({ ...base, what: 'recoupé', detail: `durée ${y.c.dur - x.c.dur > 0 ? '+' : ''}${y.c.dur - x.c.dur} im.` })
    if (x.t.name !== y.t.name) out.push({ ...base, what: 'déplacé', detail: `de ${x.t.name} à ${y.t.name}` })
    const J = (z: unknown) => JSON.stringify(z ?? null, (k, w) => k === 'id' ? undefined : w), diff = ([['étalonnage', 'grade'], ['effets', 'fx'], ['cadre', 'tf'], ['composition', 'graph'], ['masque', 'mask'], ['son', 'audio'], ['vitesse', 'speed'], ['vitesse variable', 'ramp'], ['texte', 'title'], ['groupe', 'group'], ['visibilité', 'on']] as [string, keyof Clip][]).filter(([, k]) => J(x!.c[k]) !== J(y.c[k])).map(([l]) => l); if (diff.length) out.push({ ...base, what: 'remanié', detail: diff.join(', ') })
    if (out.length === n) same++
  }
  for (const x of left) out.push({ what: 'retiré', name: x.c.name, track: x.t.name, at: tc(a, x.c.start), f: x.c.start, detail: `${toSec(a, x.c.dur).toFixed(1)} s` })
  // Ordre changé : seuls comptent les plans qui ont doublé un voisin, pas ceux que la suite a poussés.
  const ids = B.filter(y => A.some(x => x.c.id === y.c.id)); for (const t of b.tracks) { const l = ids.filter(y => y.t.id === t.id), pos = l.map(y => A.find(x => x.c.id === y.c.id)!.c.start), keep = lis(pos); l.forEach((y, i) => { if (!keep.has(i)) out.push({ what: 'déplacé', name: y.c.name, track: t.name, at: tc(b, y.c.start), f: y.c.start, clip: y.c.id, detail: `était à ${tc(a, pos[i])}` }) }) }
  const end = (tl: Timeline) => Math.max(0, ...Object.values(tl.clips).map(clipEnd)); void shotNo; return { changes: out.sort((x, y) => x.f - y.f), shift: end(b) - end(a), same }
}
/** Plus longue suite croissante : ce qui n'a pas bougé. */
function lis(v: number[]): Set<number> { const n = v.length, tail: number[] = [], prev = new Array(n).fill(-1); for (let i = 0; i < n; i++) { let a = 0, b = tail.length; while (a < b) { const m = a + b >> 1; if (v[tail[m]] < v[i]) a = m + 1; else b = m } if (a) prev[i] = tail[a - 1]; tail[a] = i } const s = new Set<number>(); let k = tail[tail.length - 1] ?? -1; while (k >= 0) { s.add(k); k = prev[k] } return s }
