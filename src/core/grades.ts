// Étalonnages qui s'additionnent : groupe (avant), plan, groupe (après). Un seul endroit décide de l'ordre.
import type { Clip, Grade, GradeGroup, Timeline } from './types'
import { gradesOf } from './util'

export const groupOf = (tl: Pick<Timeline, 'groups'>, c: Pick<Clip, 'group'>): GradeGroup | undefined => c.group ? tl.groups?.find(g => g.id === c.group) : undefined
const joined = new WeakMap<object, { b?: Grade; a?: Grade; r: Grade }>()
/** Étalonnage complet d'un plan : c'est lui que voit l'image. */
export function fullGrade(tl: Pick<Timeline, 'groups'>, c: Clip): Grade | undefined {
  const g = groupOf(tl, c); if (!g?.before?.nodes.length && !g?.after?.nodes.length) return c.grade
  const k = c.grade ?? g, hit = joined.get(k); if (hit && hit.b === g.before && hit.a === g.after) return hit.r
  const r: Grade = { nodes: [...(g.before?.nodes ?? []), ...(c.grade?.nodes ?? []), ...(g.after?.nodes ?? [])], rolloff: c.grade?.rolloff ?? g.after?.rolloff ?? g.before?.rolloff }; joined.set(k, { b: g.before, a: g.after, r }); return r
}
/** Tous les étalonnages d'une timeline, pour charger leurs tables de couleurs. */
export const allGrades = (tl: Timeline): (Grade | undefined)[] => [tl.grade, ...(tl.groups ?? []).flatMap(g => [g.before, g.after]), ...gradesOf(tl)]
