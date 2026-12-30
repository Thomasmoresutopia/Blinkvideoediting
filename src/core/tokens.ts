// Textes qui suivent le film : {tc}, {image}, {plan}, {source}, {tcsource}, {montage}, {film}, {date} dans un titre deviennent la valeur du moment.
import type { Clip, Project, Timeline } from './types'
import { clipEnd, lane, rankAt, shotNo, srcTime, tc } from './util'

export const TOKENS: Record<string, string> = { tc: 'timecode du film', image: 'numéro d’image', plan: 'numéro du plan', source: 'fichier du plan', tcsource: 'timecode du rush', montage: 'nom de la timeline', film: 'nom du projet', date: 'date du jour' }
const RE = new RegExp(`\\{(${Object.keys(TOKENS).join('|')})\\}`, 'g')
export const alive = (t: string) => t.includes('{') && t.search(RE) >= 0
/** Plan filmé visible à cet instant, le plus haut d'abord. */
const under = (p: Project, tl: Timeline, f: number): Clip | undefined => { for (const t of [...tl.tracks].reverse()) if (t.kind === 'video' && !t.mute) { const l = lane(tl, t.id), c = l[rankAt(l, f)]; if (c && f < clipEnd(c) && f >= c.start && c.on !== false && (c.media || c.nest)) return c } }
export function fillIn(p: Project, tl: Timeline, f: number, text: string): string {
  if (!alive(text)) return text; const c = under(p, tl, f), m = c?.media ? p.media[c.media] : undefined
  return text.replace(RE, (_, k) => k === 'tc' ? tc(tl, f) : k === 'image' ? String(f).padStart(6, '0') : k === 'plan' ? c ? String(shotNo(tl, c.id)).padStart(3, '0') : '' : k === 'source' ? m?.name ?? (c?.nest ? p.timelines[c.nest]?.name ?? '' : '') : k === 'tcsource' ? c && m && m.kind === 'video' ? tc({ fps: [Math.round((m.fps || 25) * 1000), 1000] }, Math.floor(((m.tc ?? 0) + srcTime(tl, c, f - c.start)) * (m.fps || 25) + 1e-3)) : '' : k === 'montage' ? tl.name : k === 'film' ? p.name : new Date().toLocaleDateString('fr-FR'))
}
