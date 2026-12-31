// Sous-montages : un montage posé dans un autre comme un seul plan.
import { isDraft } from 'immer'
import type { Project, Timeline } from './types'
import { bare, nestsOf } from './util'

/** Un brouillon se relit à chaque fois ; un état validé garde son relevé. */
const inner = (tl: Timeline) => isDraft(tl.clips) ? new Set(Object.values(bare(tl.clips)).flatMap(c => c.nest ?? [])) : nestsOf(tl)
/** La timeline et toutes celles qu'elle contient, à tous les étages. */
export function nestedIn(p: Project, tl: Timeline, seen = new Set<string>()): Timeline[] {
  if (seen.has(tl.id)) return []; seen.add(tl.id)
  return [tl, ...[...inner(tl)].flatMap(id => p.timelines[id] ? nestedIn(p, p.timelines[id], seen) : [])]
}
/** Poser `inner` dans `outer` ferait-il tourner un montage en rond ? */
export const wouldLoop = (p: Project, outer: string, inner: string) => outer === inner || !!p.timelines[inner] && nestedIn(p, p.timelines[inner]).some(t => t.id === outer)
/** Médias utilisés par une timeline, sous-montages compris. */
export const mediaIn = (p: Project, tl: Timeline): string[] => [...new Set(nestedIn(p, tl).flatMap(t => Object.values(t.clips).map(c => c.media).filter(Boolean) as string[]))]
