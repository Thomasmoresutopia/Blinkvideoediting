// Ordres dits à voix haute : chacun garde de quoi être défait en entier, qu'il ait touché au montage, à un réglage, à l'écran, à un calcul, ou lancé l'agent.
import { call } from './native'
import { live, stop as stopMission } from './missions'
import { refuse } from './proposals'
import { ambient, dropped, get, left, load, now, redo, set, toast, undo, undoTurn, type Entry, type Left, type Turn, type UI } from './store'

/** Ce que l'écran montrait : un ordre de navigation se défait en y revenant. */
const VIEW = ['page', 'tab', 'space', 'selection', 'mediaSel', 'inOut', 'loop', 'compare', 'numbers', 'help', 'dialog', 'cams', 'node', 'gsel', 'gview', 'view', 'eye', 'overlay', 'zoom', 'playhead', 'playing'] as const
type View = Partial<Pick<UI, (typeof VIEW)[number]>>
export interface Order {
  id: string; /** La phrase, telle qu'entendue. */ text: string; /** Ce qui a été fait. */ act: string; at: number
  /** Demande confiée à l'agent. */ turn?: string; /** Calcul ou envoi pas encore fini. */ busy?: number
  view?: { before: View; after: View }; settings?: { before: Record<string, any>; after: Record<string, any> }; /** Exports mis en file. */ queued?: string[]
  /** Projet quitté par cet ordre. */ left?: Left
  /** Défait : quand, et ce qui n'a plus rien à défaire. */ undone?: number; spent?: boolean
}
const KEEP = 30, same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)
const ctls = new Map<string, AbortController>(); let n = 0
const patch = (id: string, x: Partial<Order>) => set(s => ({ orders: s.orders.map(o => o.id === id ? { ...o, ...x } : o) }))
export const orderOf = (id?: string) => id ? get().orders.find(o => o.id === id) : undefined
/** L'arrêt d'une demande vit avec l'agent ; il se branche ici. */
let cancelTurns: (ids: string[]) => void = () => {}; export const useCancel = (f: typeof cancelTurns) => { cancelTurns = f }

/** À passer aux gestes d'un ordre en cours, surtout s'ils finissent plus tard : ils restent les siens. */
export const mine = () => { const order = now(); return { by: 'voice' as const, order, signal: order ? ctls.get(order)?.signal : undefined } }
/** Un calcul lancé par l'ordre en cours. Le défaire avant la fin l'arrête. */
export function pending<T>(job: Promise<T>, stop?: () => void): Promise<T> {
  const id = now(); if (!id) return job
  const c = ctls.get(id); if (stop) c?.signal.addEventListener('abort', stop, { once: true })
  patch(id, { busy: (orderOf(id)?.busy ?? 0) + 1 })
  void job.catch(() => {}).then(() => { if (stop) c?.signal.removeEventListener('abort', stop); patch(id, { busy: Math.max(0, (orderOf(id)?.busy ?? 1) - 1) }) })
  return job
}
export const gone = (id?: string) => !!id && dropped.has(id)
/** Réglages changés par l'ordre en cours : les valeurs d'avant sont gardées. */
export function noteSettings(x: Record<string, any>) {
  const id = now(), o = orderOf(id); if (!o) return
  const cur = get().settings, before = { ...Object.fromEntries(Object.keys(x).map(k => [k, cur[k]])), ...o.settings?.before }
  patch(o.id, { settings: { before, after: { ...o.settings?.after, ...x } } })
}
/** La demande à l'agent née pendant un ordre lui appartient. */
export const claim = (turn: string) => { const id = now(); if (id) patch(id, { turn }) }

const snap = (s: UI): View => Object.fromEntries(VIEW.map(k => [k, s[k]])) as View
function add(o: Order) { set(s => ({ orders: [...s.orders.filter(x => x.id !== o.id), o].slice(-KEEP) })); for (const id of ctls.keys()) if (!get().orders.some(o => o.id === id)) ctls.delete(id) }
/** Joue un ordre et retient ses effets. Un ordre sans suite (`null`) ne laisse pas de trace. */
export async function carry<R extends { text: string; bad?: boolean } | null>(text: string, f: () => R | Promise<R>): Promise<{ r: R; id?: string }> {
  const id = `o${++n}`, s0 = get(), before = snap(s0), queue = new Set(s0.queue.map(q => q.id)), project = s0.project.id
  ctls.set(id, new AbortController()); add({ id, text, act: '', at: Date.now(), busy: 1 })
  let p: Promise<R>; ambient(id); try { p = Promise.resolve(f()) } catch (e) { p = Promise.reject(e) } finally { ambient(undefined) } p.catch(() => {})
  // Certains gestes de l'interface se posent juste après : on les laisse arriver avant de relever l'écran.
  await new Promise(r => setTimeout(r, 0)); let s = get(); const at = s.project.id === project ? snap(s) : undefined
  let r: R; try { r = await p } catch (e) { forget(id); throw e }
  s = get(); const o = s.orders.find(x => x.id === id), away = s.project.id !== project
  if (!r) { forget(id); return { r } }
  const changed = VIEW.filter(k => at && !same(before[k], at[k])), pick = (v: View) => Object.fromEntries(changed.map(k => [k, v[k]])) as View, queued = s.queue.filter(q => !queue.has(q.id)).map(q => q.id)
  const done: Order = { ...(o ?? { id, text, at: Date.now() }), act: r.text, busy: Math.max(0, (o?.busy ?? 1) - 1), ...(changed.length && !away ? { view: { before: pick(before), after: pick(at!) } } : {}), ...(queued.length ? { queued } : {}), ...(away && left() ? { left: left() } : {}) }
  add(done); if (r.bad && !undoable(done)) { forget(id); return { r } } return { r, id }
}
const forget = (id: string) => { ctls.delete(id); set(s => ({ orders: s.orders.filter(o => o.id !== id) })) }
/** Une phrase confiée à l'agent. */
export function carryAsk(text: string, act: string, turn: string): string { const id = `o${++n}`; add({ id, text, act, at: Date.now(), turn }); return id }

// ——— Ce qui reste d'un ordre
const RUNS = (t: Turn) => t.status === 'run' || t.status === 'queued'
/** Une mission continue en plusieurs demandes : toutes viennent du même ordre. */
const turnsOf = (o: Order) => o.turn ? get().turns.filter(t => t.id === o.turn || t.from === o.turn) : []
const owns = (o: Order) => { const ts = new Set(turnsOf(o).map(t => t.id)); return (e: Entry) => e.order === o.id || !!e.turn && ts.has(e.turn) }
const alive = (o: Order) => turnsOf(o).some(RUNS)
const waiting = (o: Order) => get().queue.some(q => o.queued?.includes(q.id) && q.state === 'attente')
export const isUndone = (o: Order) => { const f = owns(o), s = get(); return s.past.some(f) ? false : s.future.some(f) || !!o.undone }
/** Effets qui durent, par opposition à un simple changement d'écran. */
const lasting = (o: Order) => !o.spent && !isUndone(o) && (get().past.some(owns(o)) || alive(o) || !!o.busy || !!o.settings || !!o.left || waiting(o))
export const undoable = (o?: Order): boolean => !!o && !o.spent && !isUndone(o) && (lasting(o) || !!o.view)
export const redoable = (o?: Order): boolean => { if (!o || o.spent || !isUndone(o)) return false; return get().future.some(owns(o)) || !!o.settings || !!o.view && !o.turn }
/** Gestes faits depuis, par quelqu'un d'autre : défaire l'ordre les défait aussi. */
export const later = (o: Order) => { const f = owns(o), p = get().past, i = p.findIndex(f); return i < 0 ? [] : p.slice(i).filter(e => !f(e)).map(e => e.label) }

function show(from: View, to: View) {
  const s = get(), x: any = {}
  for (const k of Object.keys(to) as (keyof View)[]) if (k !== 'playhead' && same(s[k], from[k])) x[k] = to[k]
  // La tête de lecture avance seule pendant la lecture : on la ramène si c'est cet ordre qui l'a lancée.
  if ('playhead' in to && same(s.playhead, from.playhead) || 'playhead' in to && 'playing' in x && s.playing) x.playhead = to.playhead
  return () => { const t = get().project.timelines[get().project.active]; if (x.selection) x.selection = x.selection.filter((i: string) => t.clips[i]); if (Object.keys(x).length) set(x) }
}
/** Défait un ordre en entier. Rien n'est perdu : `redoOrder` ou l'historique le rend, sauf un calcul arrêté. */
export async function undoOrder(id: string): Promise<{ text: string; later: string[] }> {
  const o = orderOf(id); if (!o || !undoable(o)) throw new Error(o ? `« ${o.text} » : il n’y a rien à défaire.` : 'Cet ordre n’est plus dans l’historique.')
  if (o.left) {
    // Le projet ouvert par erreur est mis à l'abri s'il contient déjà quelque chose, puis on rend celui d'avant, historique compris.
    await (await import('./backup')).shelter(); load({ project: o.left.project, file: o.left.file }, o.left); add({ ...o, left: undefined, spent: true, undone: Date.now() }); return { text: `Retour au projet « ${o.left.project.name} »`, later: [] }
  }
  const mineToo = owns(o), also = later(o), ts = turnsOf(o), ids = ts.map(t => t.id), running = ts.filter(RUNS).map(t => t.id), back = o.view ? show(o.view.after, o.view.before) : null, open = (get().project.film?.proposals ?? []).filter(p => p.state === 'ouverte' && p.turn && ids.includes(p.turn)).map(p => p.id)
  // D'abord empêcher la suite : un geste déjà parti ne doit plus se poser après coup.
  if (running.length) { running.forEach(t => dropped.add(t)); cancelTurns(running) } if (o.busy) { dropped.add(o.id); ctls.get(o.id)?.abort() }
  const m = live(); if (m?.turn && ids.includes(m.turn)) stopMission(m.id)
  if (o.queued) set(s => ({ queue: s.queue.filter(q => !(o.queued!.includes(q.id) && q.state === 'attente')) }))
  const p = get().past, i = p.findIndex(mineToo); if (i >= 0) undo(p.length - i)
  for (const x of open) refuse(x, { why: 'Demande annulée' })
  if (o.settings) set({ settings: await call('settings.set', o.settings.before) })
  back?.(); patch(id, { undone: Date.now() }); return { text: `Annulé : ${o.text}`, later: also }
}
export async function redoOrder(id: string): Promise<string> {
  const o = orderOf(id); if (!o || !redoable(o)) throw new Error('Il n’y a rien à rétablir.'); const f = get().future, mineToo = owns(o), k = f.reduce((a, e, i) => mineToo(e) ? i + 1 : a, 0), again = o.view ? show(o.view.before, o.view.after) : null
  if (k) redo(k); if (o.settings) set({ settings: await call('settings.set', o.settings.after) }); again?.(); patch(id, { undone: undefined }); return `Rétabli : ${o.text}`
}

// ——— « Annule », tout court
export interface Undone { text: string; bad?: boolean; order?: string; say?: string }
const told = (r: { text: string; later: string[] }, order: string): Undone => ({ text: r.later.length ? `${r.text}, avec ${r.later.length} geste${r.later.length > 1 ? 's' : ''} fait${r.later.length > 1 ? 's' : ''} depuis` : r.text, order, ...(r.later.length ? { say: `C’est annulé, avec ${r.later.length > 1 ? `les ${r.later.length} gestes faits` : 'le geste fait'} depuis. Dites « rétablis » pour revenir.` } : {}) })
/** Le dernier changement qui dure : ordre, demande en cours ou geste à la main. Se déplacer ou changer de page n'en est pas un. */
export async function undoLast(): Promise<Undone> {
  const s = get(), e = s.past[s.past.length - 1], owner = e && s.orders.find(o => owns(o)(e)), typed = [...s.turns].reverse().find(t => t.by === 'ui' && RUNS(t) && !s.orders.some(o => turnsOf(o).includes(t)))
  const o = [...s.orders].reverse().find(lasting), at = Math.max(o?.at ?? 0, typed?.at ?? 0)
  if (e && (e.at > at || owner && owner === o || e.turn && e.turn === typed?.id && typed.at >= (o?.at ?? 0))) {
    if (owner) return told(await undoOrder(owner.id), owner.id)
    if (e.turn && e.turn === typed?.id) return stopTyped(typed)
    if (e.turn) { const ask = s.turns.find(t => t.id === e.turn)?.ask.slice(0, 60) ?? e.label; undoTurn(e.turn); return { text: `Annulé : ${ask}` } }
    undo(); return { text: `Annulé : ${e.label}` }
  }
  if (typed && typed.at > (o?.at ?? 0)) return stopTyped(typed); if (o) return told(await undoOrder(o.id), o.id); return { text: 'Rien à annuler', bad: true }
}
function stopTyped(t: Turn): Undone { dropped.add(t.id); cancelTurns([t.id]); undoTurn(t.id); return { text: `Annulé : ${t.ask.slice(0, 60)}` } }
/** « Annule la dernière commande », « je me suis trompé » : l'ordre lui-même, même s'il n'a changé que l'écran. */
export async function undoOrders(k = 1): Promise<Undone> {
  let r: Undone | null = null, done = 0
  for (; done < k; done++) {
    const o = get().orders.findLast(o => !o.spent && !isUndone(o)); if (!o) break
    if (!undoable(o)) { patch(o.id, { spent: true }); return { text: `« ${o.text} » : rien à défaire`, bad: true, say: `Je ne peux pas défaire « ${o.text} ».` } } r = told(await undoOrder(o.id), o.id)
  }
  if (!r) return { text: 'Aucune commande à annuler', bad: true }; return done > 1 ? { ...r, text: `${done} commandes annulées` } : r
}
export async function redoLast(): Promise<Undone> {
  const s = get(), o = s.orders.filter(redoable).sort((a, b) => (b.undone ?? 0) - (a.undone ?? 0))[0], e = s.future[0]
  if (o && (!e || owns(o)(e) || !s.future.some(owns(o)))) return { text: await redoOrder(o.id), order: o.id }
  if (!e) return { text: 'Rien à rétablir', bad: true }; const k = e.turn ? s.future.reduce((a, x, i) => x.turn === e.turn ? i + 1 : a, 0) : 1; redo(k); return { text: `Rétabli : ${e.label}` }
}
export const clickUndo = async (id: string) => { try { toast((await undoOrder(id)).text) } catch (e: any) { toast(e.message, true) } }
export const clickRedo = async (id: string) => { try { toast(await redoOrder(id)) } catch (e: any) { toast(e.message, true) } }
