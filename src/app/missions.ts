// Missions : un travail long, découpé en étapes, gardé dans le projet. Il s'arrête, reprend après un redémarrage, et connaît ses limites.
import type { Mission, MissionStep } from '../core/film'
import { uid } from '../core/util'
import { film, mem, record } from './proposals'
import { get, useStore } from './store'
import { usage } from './usage'

export const LIMITS = { tries: 3, minutes: 60, rounds: 6 }
export const missions = () => mem().missions ?? []
export const live = (): Mission | undefined => [...missions()].reverse().find(m => m.state === 'encours' || m.state === 'pause')
const patch = (id: string, f: (m: Mission) => void) => { film(x => { x.missions = x.missions?.map(m => { if (m.id !== id) return m; const c: Mission = JSON.parse(JSON.stringify(m)); f(c); return c }) }); return missions().find(m => m.id === id)! }
const of = (id?: string): Mission => (id ? missions().find(m => m.id === id) : live()) ?? (() => { throw new Error(id ? 'Mission inconnue.' : 'Aucune mission en cours.') })()
let since = 0, base = { usd: 0, tokens: 0 }; const mark = () => { since = Date.now(); const u = usage(); base = { usd: u.usd + u.estimated, tokens: u.tokens } }
/** Temps et argent dépensés depuis le dernier relevé. */
function tally(m: Mission) { const u = usage(); if (since) { const s = m.spent ?? { seconds: 0 }; m.spent = { seconds: Math.round(s.seconds + (Date.now() - since) / 1000), usd: +((s.usd ?? 0) + Math.max(0, u.usd + u.estimated - base.usd)).toFixed(4), tokens: (s.tokens ?? 0) + Math.max(0, u.tokens - base.tokens) } } mark() }
/** Raison d'arrêter, ou rien. */
export function over(m: Mission): string | undefined { const l = { ...LIMITS, ...m.limits }, s = m.spent; if (s && s.seconds > l.minutes * 60) return `${l.minutes} minutes de travail atteintes`; if (l.usd !== undefined && s?.usd !== undefined && s.usd > l.usd) return `budget de ${l.usd} $ atteint`; const t = m.steps.find(x => (x.tries ?? 0) >= l.tries && x.state !== 'fait' && x.state !== 'passe'); return t ? `« ${t.label} » a échoué ${t.tries} fois` : undefined }

export function start(ask: string, steps: string[], limits?: Mission['limits'], turn?: string): Mission { const old = live(); if (old) throw new Error(`La mission « ${old.ask} » n’est pas finie. Reprends-la, termine-la ou arrête-la d’abord.`); if (!steps.length) throw new Error('Donne au moins une étape.'); const m: Mission = { id: uid('mi'), at: Date.now(), ask, turn, state: 'encours', steps: steps.slice(0, 40).map((label, i) => ({ id: `${i + 1}`, label, state: i ? 'attente' : 'encours' })), notes: [], limits, spent: { seconds: 0 }, rounds: 0 }; film(x => { x.missions = [...(x.missions ?? []), m].slice(-20) }); mark(); return m }
export function step(id: string | undefined, n: string, state: MissionStep['state'], note?: string): Mission {
  const m = of(id); if (m.state !== 'encours') throw new Error(`Cette mission est ${{ pause: 'en pause : reprends-la d’abord', finie: 'finie', echec: 'arrêtée sur un échec', arretee: 'arrêtée par l’utilisateur' }[m.state as 'pause']}.`)
  return patch(m.id, x => { const s = x.steps.find(s => s.id === n || s.label === n); if (!s) throw new Error(`Étape inconnue : ${n}.`); s.state = state; if (note) s.note = note.slice(0, 400); if (state === 'echec') s.tries = (s.tries ?? 0) + 1; if (state === 'fait' || state === 'passe') { const next = x.steps.find(s => s.state === 'attente'); if (next && !x.steps.some(s => s.state === 'encours')) next.state = 'encours' } tally(x); const stop = over(x); if (stop) { x.state = 'pause'; x.why = stop } })
}
export const note = (id: string | undefined, text: string) => patch(of(id).id, x => { x.notes.push({ at: Date.now(), text: text.slice(0, 600) }); x.notes = x.notes.slice(-60); tally(x) })
export const addSteps = (id: string | undefined, l: string[]) => patch(of(id).id, x => { for (const label of l) x.steps.push({ id: `${x.steps.length + 1}`, label, state: 'attente' }) })
export const pause = (id?: string, why?: string) => patch(of(id).id, x => { if (x.state === 'encours') { tally(x); x.state = 'pause'; x.why = why } })
/** Seul l'utilisateur repousse une limite atteinte : reprendre remet les compteurs d'essais à zéro et rouvre du temps. */
export const resume = (id: string | undefined, by: 'user' | 'agent') => { const m = of(id), stop = over(m); if (by === 'agent' && stop) throw new Error(`Limite atteinte (${stop}). Seul l’utilisateur peut relancer cette mission.`); mark(); return patch(m.id, x => { if (x.state !== 'pause') return; x.state = 'encours'; x.why = undefined; x.rounds = 0; if (stop) { x.limits = { ...x.limits, minutes: Math.ceil((x.spent?.seconds ?? 0) / 60) + LIMITS.minutes, ...(x.limits?.usd !== undefined ? { usd: +(x.limits.usd + (x.spent?.usd ?? 0)).toFixed(2) } : {}) }; for (const s of x.steps) s.tries = 0 } if (!x.steps.some(s => s.state === 'encours')) { const n = x.steps.find(s => s.state === 'attente' || s.state === 'echec'); if (n) n.state = 'encours' } }) }
export function finish(id: string | undefined, result: string, ok = true): Mission { const m = of(id), left = m.steps.filter(s => s.state === 'attente' || s.state === 'encours'); if (ok && left.length) throw new Error(`Il reste ${left.length} étape${left.length > 1 ? 's' : ''} : ${left.slice(0, 4).map(s => s.label).join(', ')}. Marque-les faites, passées avec la raison, ou termine sur un échec.`); const x = patch(m.id, x => { tally(x); x.state = ok ? 'finie' : 'echec'; x.result = result.slice(0, 1500) }); since = 0; record({ by: 'agent', kind: 'direct', what: `Mission ${ok ? 'finie' : 'non aboutie'} : ${m.ask.slice(0, 120)}`, why: result.slice(0, 240) }); return x }
export const stop = (id?: string) => { const x = patch(of(id).id, x => { tally(x); x.state = 'arretee' }); since = 0; return x }
/** Au redémarrage, une mission en cours redevient une mission en pause : rien ne repart sans l'utilisateur. */
export const restored = () => { const m = live(); if (m?.state === 'encours' && !since) patch(m.id, x => { x.state = 'pause'; x.why = 'Contrechamp a été fermé pendant ce travail' }) }
/** Suite d'une mission quand l'agent a rendu la main sans finir. Rien ne repart s'il attend un accord ou si une limite est atteinte. */
export function carryOn(stopped: boolean, moved: boolean): string | null {
  const m = live(); if (!m || m.state !== 'encours') return null; if (stopped) { pause(m.id, 'Arrêtée par vous'); return null } if (mem().proposals?.some(p => p.state === 'ouverte') || get().asks.length) { pause(m.id, 'Attend votre décision'); return null }
  const rounds = (m.rounds ?? 0) + 1, max = m.limits?.rounds ?? LIMITS.rounds; let why: string | undefined; const y = patch(m.id, x => { tally(x); x.rounds = rounds; why = over(x) }); if (!y.steps.some(s => s.state === 'encours' || s.state === 'attente')) return `Toutes les étapes de la mission sont passées. Vérifie le résultat et termine-la avec mission finish.`; if (why || rounds > max || !moved) { pause(m.id, why ?? (moved ? `${max} reprises sans aboutir` : 'L’agent s’est arrêté sans avancer')); return null } return `Continue la mission à l’étape « ${y.steps.find(s => s.state === 'encours' || s.state === 'attente')!.label} ».`
}
let last = ''
/** Un projet qu'on ouvre ne relance rien tout seul. */
export function startMissions() { const go = () => { const id = get().project.id; if (id === last) return; last = id; since = 0; restored() }; useStore.subscribe((s, o) => { if (s.project.id !== o.project.id) queueMicrotask(go) }); go() }
