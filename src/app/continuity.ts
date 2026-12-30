// Raccords : chaque coupe du montage, mesurée. Une rupture n'est pas une faute ; elle est signalée avec ce qui la cause.
import type { Card } from '../core/cards'
import { joins } from '../core/find'
import { clipEnd, duration, parseTime, shotNo, shots, srcTime, tc } from '../core/util'
import { cardsFor, understand } from './cards'
import { get, tlOf } from './store'

export interface Cut { at: number; tc: string; from: string; to: string; plans: string; score: number; issues: string[]; good: string[] }
export async function continuity(a: { from?: any; to?: any; limit?: number }, signal?: AbortSignal): Promise<{ cuts: Cut[]; checked: number; skipped: number }> {
  const tl = tlOf(), p = get().project, x = a.from === undefined ? 0 : parseTime(tl, a.from), y = a.to === undefined ? duration(tl) : parseTime(tl, a.to), l = shots(tl), pairs = l.slice(1).map((c, i) => [l[i], c] as const).filter(([b, c]) => clipEnd(b) === c.start && c.start > x && c.start < y); await understand([...new Set(pairs.flat().map(c => c.media).filter((i): i is string => !!i && p.media[i]?.kind !== 'audio' && !p.media[i]?.comp))], {}, signal)
  const at = (c: (typeof l)[0], f: number): Card | undefined => c.media ? cardsFor(c.media)?.find(k => { const t = srcTime(tl, c, f); return t >= k.from - 0.05 && t <= k.to + 0.05 }) : undefined, out: Cut[] = []; let skipped = 0
  for (const [b, c] of pairs) {
    const u = at(b, Math.max(0, b.dur - 2)), v = at(c, 1); if (!u || !v) { skipped++; continue } const j = joins(u, v), issues = j.why.filter(w => w.ok === false).map(w => w.what), good = j.why.filter(w => w.ok).map(w => w.what)
    if (b.media === c.media) { const gap = srcTime(tl, c, 0) - srcTime(tl, b, b.dur); if (Math.abs(gap) < 0.02) continue; if (gap > 0 && gap < 12 && u.size?.v === v.size?.v && !c.tin && !c.tf?.scale) issues.unshift(`saute dans le même rush, ${gap.toFixed(1).replace('.', ',')} s retirées`); if (gap < 0) issues.unshift('retour en arrière dans le même rush') }
    out.push({ at: c.start, tc: tc(tl, c.start), from: b.id, to: c.id, plans: `${shotNo(tl, b.id)} et ${shotNo(tl, c.id)}`, score: j.score, issues, good })
  }
  return { cuts: out.sort((m, n) => n.issues.length - m.issues.length || m.score - n.score).slice(0, a.limit ?? 40), checked: out.length, skipped }
}
