// Plans protégés : l'utilisateur les garde tels quels. L'agent ne peut ni les modifier, ni lever la protection lui-même.
import { impact } from './impact'
import type { Project } from './types'
import { shotNo } from './util'

export function guard(a: Project, b: Project) {
  for (const t of Object.values(a.timelines)) {
    const n = b.timelines[t.id], held = Object.values(t.clips).filter(c => c.hold); if (!held.length || n === t) continue
    if (!n) throw new Error(`La timeline « ${t.name} » contient ${held.length > 1 ? `${held.length} plans protégés` : 'un plan protégé'} par l’utilisateur : elle ne peut pas être supprimée sans son accord.`)
    const free = held.find(c => n.clips[c.id] && !n.clips[c.id].hold); if (free) throw new Error(`« ${free.name} » est protégé : seul l’utilisateur peut lever la protection, à la souris ou en disant « déprotège ce plan ».`)
    const hit = impact(a, b, t.id).held[0]; if (hit) throw new Error(`Plan ${shotNo(t, hit.id) || ''} « ${hit.name} » protégé par l’utilisateur : il serait ${hit.note}. Travaille autour, ou demande-lui de lever la protection.`)
  }
}
