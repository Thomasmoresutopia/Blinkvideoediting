// Propositions : une suite de commandes simulée sur une copie du projet, avec ses conséquences calculées. Rien n'est appliqué sans accord, et un montage qui a changé entre-temps oblige à recalculer.
import type { Check, Decision, Film, Proposal, Step } from '../core/film'
import { heavy, impact, signOf, trim, type Impact } from '../core/impact'
import type { Author, Project } from '../core/types'
import { uid } from '../core/util'
import { commit, get, Held, listeners, perform, resource, set, undo, useGate, useStore } from './store'

/** Écrit dans la mémoire du film, hors de l'historique de montage. */
export const film = (f: (m: Film) => void) => resource(p => { p.film ??= {}; f(p.film) })
export const mem = (): Film => get().project.film ?? {}
export const record = (d: Omit<Decision, 'id' | 'at'>) => film(m => { m.decisions = [...(m.decisions ?? []), { id: uid('d'), at: Date.now(), ...d }].slice(-600) })

const REF = /^@([\w-]+)((?:\.[\w-]+)*)$/
/** « @etape.clips.0.id » désigne ce qu'une étape précédente a rendu. */
function resolve(v: any, done: Map<string, any>): any {
  if (typeof v === 'string') { const m = REF.exec(v); if (!m || !done.has(m[1])) { if (m && /\./.test(v)) throw new Error(`${v} : l’étape ${m[1]} n’a rien rendu, ou ne fait pas partie de ce qui est accepté.`); return v } let r = done.get(m[1]); for (const k of m[2].split('.').filter(Boolean)) r = r?.[k]; if (r === undefined) throw new Error(`${v} ne désigne rien dans le résultat de l’étape ${m[1]}.`); return r }
  return Array.isArray(v) ? v.map(x => resolve(x, done)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x, done)])) : v
}
const refs = (v: any): string[] => typeof v === 'string' ? (REF.exec(v)?.[2] ? [REF.exec(v)![1]] : []) : Array.isArray(v) ? v.flatMap(refs) : v && typeof v === 'object' ? Object.values(v).flatMap(refs) : []
/** Étapes dont une autre dépend, déclarées ou lues dans ses références. */
export const needsOf = (s: Step, all: Step[]) => [...new Set([...(s.needs ?? []), ...s.cmds.flatMap(c => refs(c[1]))])].filter(i => all.some(x => x.id === i))
/** Complète un choix d'étapes avec tout ce dont elles dépendent, dans l'ordre d'origine. */
export function closure(steps: Step[], pick?: string[]): Step[] { if (!pick) return steps; const on = new Set<string>(), go = (i: string) => { const s = steps.find(x => x.id === i); if (!s) throw new Error(`Étape inconnue : ${i}. Étapes : ${steps.map(x => x.id).join(', ')}.`); if (on.has(i)) return; on.add(i); needsOf(s, steps).forEach(go) }; pick.forEach(go); return steps.filter(s => on.has(s.id)) }

export interface Sim { before: Project; after: Project; impact: Impact; results: Record<string, any> }
/** Joue les étapes sur le projet donné. Une erreur nomme l'étape qui ne passe pas. */
export function simulate(steps: Step[], o: { base?: Project; timeline?: string; by?: Author } = {}): Sim {
  const s = get(), before0 = o.base ?? s.project; if (o.timeline && !before0.timelines[o.timeline]) throw new Error('La timeline de cette proposition n’existe plus.'); const before = o.timeline && before0.active !== o.timeline ? { ...before0, active: o.timeline } : before0
  const flat = steps.flatMap(x => x.cmds.map(c => ({ step: x, c }))), done = new Map<string, any>(), last = new Map(flat.map((f, i) => [f.step.id, i])); let at = 0
  try {
    const r = perform(before, flat.map(f => f.c), { by: o.by ?? 'agent', playhead: s.playhead, selection: s.selection, args: (i, a) => { at = i; return resolve(a, done) }, each: (i, x) => { const id = flat[i].step.id, was = done.get(id); done.set(id, flat[i].step.cmds.length > 1 ? [...(was ?? []), x] : x); void last } })
    return { before, after: r.after, impact: impact(before, r.after, o.timeline ?? before.active), results: Object.fromEntries(done) }
  } catch (e: any) { const f = flat[at]; throw new Error(`${steps.length > 1 ? `Étape « ${f?.step.label} », ` : ''}${f?.c[0]} : ${e?.issues ? e.issues.map((i: any) => `${i.path.join('.')} ${i.message}`).join(' ; ') : e?.message ?? e}`) }
}
export type Judge = (p: Project, timeline: string, i: Impact, before: Project) => Check[]
let judge: Judge = () => []; /** Le contrôle vit dans son propre module ; il se branche ici. */ export const useJudge = (f: Judge) => { judge = f }

export function propose(o: { title: string; why?: string; steps: (Omit<Step, 'id'> & { id?: string })[]; by?: 'agent' | 'user'; turn?: string; doubts?: string[]; note?: string }): Proposal {
  const steps: Step[] = o.steps.map((s, i) => ({ ...s, id: s.id ?? `e${i + 1}` })); if (new Set(steps.map(s => s.id)).size < steps.length) throw new Error('Deux étapes portent le même identifiant.')
  const p = get().project, sim = simulate(steps); if (sim.after === sim.before) throw new Error('Cette proposition ne change rien au montage.')
  const x: Proposal = { id: uid('pr'), at: Date.now(), by: o.by ?? 'agent', turn: o.turn, title: o.title, why: o.why, timeline: p.active, base: signOf(p, p.timelines[p.active]), steps, impact: trim(sim.impact), checks: judge(sim.after, p.active, sim.impact, sim.before), doubts: o.doubts, note: o.note, state: 'ouverte' }
  film(m => { m.proposals = [...(m.proposals ?? []), x].filter((q, i, l) => q.state === 'ouverte' || i >= l.length - 60) }); return x
}
export const find = (id?: string): Proposal => { const l = mem().proposals ?? [], open = l.filter(p => p.state === 'ouverte'); const x = id ? l.find(p => p.id === id) : open[open.length - 1]; if (!x) throw new Error(id ? 'Proposition inconnue.' : 'Aucune proposition en attente.'); return x }
const patch = (id: string, x: Partial<Proposal>) => film(m => { const p = m.proposals?.find(p => p.id === id); if (p) Object.assign(p, x) })
export const stale = (x: Proposal, p = get().project) => x.state === 'ouverte' && signOf(p, p.timelines[x.timeline]) !== x.base
/** Recalcule sur le montage d'aujourd'hui. */
export function refresh(id: string, pick?: string[]): Proposal {
  const x = find(id), sim = simulate(closure(x.steps, pick), { timeline: x.timeline }), p = get().project
  if (!pick) patch(id, { base: signOf(p, p.timelines[x.timeline]), impact: trim(sim.impact), checks: judge(sim.after, x.timeline, sim.impact, sim.before) }); return pick ? { ...x, impact: sim.impact, checks: judge(sim.after, x.timeline, sim.impact, sim.before) } : find(id)
}
export interface Applied { applied: boolean; changed?: boolean; proposal: Proposal; steps: string[]; impact?: Impact }
/** Applique tout ou partie d'une proposition en une seule étape de l'historique. Si le montage a changé et que les conséquences ne sont plus les mêmes, rien n'est fait : elles sont montrées à nouveau. */
export function accept(id?: string, o: { steps?: string[]; by?: 'user' | 'agent'; turn?: string; why?: string } = {}): Applied {
  const x = find(id); if (x.state !== 'ouverte') throw new Error(`Cette proposition est déjà ${{ appliquee: 'appliquée', partielle: 'appliquée en partie', refusee: 'refusée' }[x.state]}.`)
  if (stale(x)) { const was = x.impact?.lines.join('|'), now = refresh(x.id); if (now.impact?.lines.join('|') !== was) return { applied: false, changed: true, proposal: now, steps: [], impact: now.impact } }
  const steps = closure(x.steps, o.steps), sim = simulate(steps, { timeline: x.timeline }), n0 = get().past.length
  // Les commandes sont rejouées pour de bon, avec les mêmes références ; le tout tient en une étape annulable.
  if (get().project.active !== x.timeline) commit([['open_timeline', { timeline: x.timeline }]], { by: 'agent', prop: x.id, turn: o.turn, label: `Ouvrir pour « ${x.title} »` })
  adopt(sim, { label: x.title, by: x.by, turn: o.turn ?? x.turn, prop: x.id }); const all = steps.length === x.steps.length, e = get().past[get().past.length - 1]; void n0
  patch(x.id, { state: all ? 'appliquee' : 'partielle', done: { at: Date.now(), steps: steps.map(s => s.id), entry: e?.id } })
  record({ by: o.by ?? 'user', kind: all ? 'applique' : 'partiel', what: x.title, why: o.why ?? x.why, lines: sim.impact.lines, proposal: x.id, timeline: x.timeline, turn: o.turn }); return { applied: true, proposal: find(x.id), steps: steps.map(s => s.id), impact: sim.impact }
}
/** Installe un état simulé comme une étape de l'historique, par le même chemin que les autres gestes. */
export function adopt(sim: Sim, e: { label: string; by: Author; turn?: string; prop?: string }) { commit([], { by: e.by, turn: e.turn, label: e.label, prop: e.prop, result: { before: get().project, after: sim.after } }) }
export function refuse(id?: string, o: { why?: string; by?: 'user' | 'agent' } = {}) { const x = find(id); if (x.state !== 'ouverte') throw new Error('Cette proposition n’est plus en attente.'); patch(x.id, { state: 'refusee', done: { at: Date.now(), steps: [] } }); record({ by: o.by ?? 'user', kind: 'refuse', what: x.title, why: o.why, proposal: x.id, timeline: x.timeline }); return find(x.id) }
/** Annule une proposition appliquée, si rien n'a été fait depuis ; sinon le dit. */
export function revert(id: string) {
  const x = find(id), past = get().past, i = past.findIndex(e => e.prop === x.id); if (i < 0) throw new Error(x.done && x.state !== 'refusee' ? 'Cette proposition n’est plus dans l’historique : elle est déjà annulée, ou le projet a été rouvert depuis. Reviens à une version gardée.' : 'Cette proposition n’a pas été appliquée.')
  const later = past.slice(i).filter(e => e.prop !== x.id).map(e => e.label); undo(past.length - i); return { undone: x.title, also: later }
}
export const reviseStep = (id: string, step: string, x: Partial<Step> | null) => { const p = find(id); if (p.state !== 'ouverte') throw new Error('Cette proposition n’est plus en attente.'); const steps = x === null ? p.steps.filter(s => s.id !== step) : p.steps.map(s => s.id === step ? { ...s, ...x } : s); if (!steps.length) throw new Error('Il ne resterait aucune étape : refuse la proposition.'); const sim = simulate(steps, { timeline: p.timeline }), pr = get().project; patch(id, { steps, base: signOf(pr, pr.timelines[p.timeline]), impact: trim(sim.impact), checks: judge(sim.after, p.timeline, sim.impact, sim.before) }); return find(id) }

/** Jusqu'où l'agent agit seul : tout de suite, sauf les grandes modifications, ou jamais sans accord. */
export type Freedom = 'direct' | 'grandes' | 'toujours'
export const freedom = (): Freedom => get().settings.freedom ?? 'grandes'
/** Raison de demander l'accord avant ce geste, ou rien. */
export function mustAsk(i: Impact, p: Project, timeline: string): string | null { const f = freedom(); if (f === 'direct') return null; if (f === 'toujours') return 'l’utilisateur veut valider chaque modification'; return heavy(i, p.timelines[timeline]) }
/** Aperçu d'une proposition dans la timeline, sans toucher au projet. */
export const preview = (id: string | null) => set({ ghost: id ? { id, sim: simulate(find(id).steps, { timeline: find(id).timeline }) } : null })

// Tout geste de l'agent passe ici avant de s'appliquer, quel que soit l'outil : aucun ne peut contourner le réglage de l'utilisateur.
useGate((before, after, cmds, o) => {
  if (freedom() === 'direct') return
  const i = impact(before, after, before.active), why = mustAsk(i, before, before.active); if (!why) return
  const key = JSON.stringify(cmds), same = mem().proposals?.find(p => p.state === 'ouverte' && p.steps.length === 1 && JSON.stringify(p.steps[0].cmds) === key); if (same && !stale(same)) throw new Held(same, why)
  throw new Held(propose({ title: o.label || 'Modification du montage', steps: [{ label: o.label || 'Modification', cmds }], turn: o.turn, note: `Demande votre accord : ${why}.` }), why)
})
/** Ce que l'agent apprend quand son geste attend un accord. */
export const heldAnswer = (h: Held) => ({ proposed: h.proposal.id, applied: false, reason: h.reason, consequences: h.proposal.impact?.lines, note: 'Rien n’a changé dans le montage : cette modification attend l’accord de l’utilisateur, qui la voit à l’écran. Dis-lui en une phrase ce qu’elle fait et ses conséquences, puis termine ton tour. S’il accepte, apply_transaction. N’essaie pas de l’obtenir par petits morceaux.' })

// Journal : un tour de l'agent qui a modifié le montage laisse une ligne ; une retouche à la main sur ce qu'il vient de faire en laisse une autre.
const said = new Set<string>()
listeners.add(e => {
  const s = get(), x = s.past[s.past.length - 1]; if (x?.prop) return
  if (e.by === 'agent') { const t = x?.turn; if (!t || said.has(t)) return; said.add(t); const ask = s.turns.find(q => q.id === t)?.ask; queueMicrotask(() => record({ by: 'agent', kind: 'direct', what: (ask && ask !== 'Agent externe' ? ask : e.label).slice(0, 160), turn: t, timeline: e.after.active })); return }
  const prev = s.past[s.past.length - 2]; if (prev?.by !== 'agent' || !e.label) return
  const i = impact(e.before, e.after); if (i.removed.length || i.trimmed.length || i.restyled.length) queueMicrotask(() => record({ by: 'user', kind: 'correction', what: e.label, lines: i.lines.slice(0, 4), refs: [...i.removed, ...i.trimmed, ...i.restyled].slice(0, 8).map(r => r.id), timeline: e.after.active }))
})

// Annuler ou rétablir au clavier une proposition appliquée tient son état à jour : elle redevient à décider, puis appliquée.
useStore.subscribe((s, o) => {
  if (s.past === o.past || !s.project.film?.proposals) return
  for (const x of s.project.film.proposals) {
    if (!x.done || x.state === 'refusee') continue; const on = s.past.some(e => e.prop === x.id)
    if (x.state === 'ouverte' && on) patch(x.id, { state: x.done.steps.length === x.steps.length ? 'appliquee' : 'partielle' })
    else if (x.state !== 'ouverte' && !on && s.future.some(e => e.prop === x.id)) { patch(x.id, { state: 'ouverte' }); record({ by: 'user', kind: 'annule', what: x.title, proposal: x.id, timeline: x.timeline }) }
  }
})
