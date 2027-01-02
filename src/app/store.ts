import type { Imported } from './models3d'
import { guard } from '../core/guard'
import { mediaIn } from '../core/nest'
import type { Draft } from '../core/script'
// État de l'application. Le projet vit ici ; toute modification passe par `dispatch`, quel que soit son auteur.
import { produce, setAutoFreeze } from 'immer'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { COMMANDS, newProject } from '../core/commands'
import type { Author, Clip, Grade, Media, Project, Timeline } from '../core/types'
import type { Status } from '../core/search'
import type { Cam } from '../engine/space'
import { active, clamp, clipEnd, group, lane, lastFrame as duration, rankAt, fpsOf } from '../core/util'
import { call, type Job } from './native'

setAutoFreeze(false)
export type Page = 'montage' | 'etalonnage' | 'effets' | 'composition' | 'son' | 'livraison'
export interface Entry { id: number; label: string; by: Author; turn?: string; key?: string; before: Project; after: Project; at: number; /** Proposition dont cette étape est l'application. */ prop?: string; /** Ordre dit à voix haute qui l'a produite. */ order?: string }
export type Item = { type: 'text' | 'thought'; text: string } | { type: 'change'; label: string; n: number } | { type: 'see'; label: string; img: string } | { type: 'tool'; id: string; label: string; status: 'run' | 'done' | 'error'; detail?: string } | { type: 'error'; text: string } | { type: 'file'; path: string; label: string }
export interface Turn { surveyIds?: string[]; id: string; /** Demande dont celle-ci est la suite. */ from?: string; ask: string; voice?: boolean; by: 'ui' | 'externe'; at: number; items: Item[]; plan?: { content: string; status: string }[]; status: 'queued' | 'run' | 'done' | 'stopped' | 'error' | 'undone'; before?: Project; after?: Project; touched: string[] }
export interface Ask { id: number; kind: 'permission' | 'spend' | 'consent'; title: string; detail: string; options: { id: string; name: string; kind: string }[]; answer?: (id: string | null) => void }
export interface Compare { mode: 'grade' | 'turn' | 'still' | 'version'; split: number; turn?: string; /** Autre montage, montré au même instant. */ timeline?: string; still?: string }
export interface UI {
  script?: Draft
  /** Exports à la suite. */ queue: import('../agent/film-tools').QueueItem[]
  project: Project; file: string | null; saved: Project | null; past: Entry[]; future: Entry[]
  playhead: number; playing: boolean; selection: string[]; inOut: [number, number] | null; hover: string | null
  page: Page; tab: string; tool: 'select' | 'blade'; snap: boolean; zoom: number; /** Première image visible de la timeline, largeur de celle-ci à l'écran, et film entier tenu dans la vue. */ x0: number; span: number; fit: boolean; /** Recherche d'un endroit du film ouverte. */ goto: boolean; node: string | null; fx: string | null; view: number; compare: Compare | null; overlay: 'none' | 'transform' | 'mask' | 'drop' | 'pick' | 'qualify' | 'warp' | 'node' | 'colour' | 'pen' | 'floor' | 'zone' | 'lamps'; /** Vue libre autour d'une scène 3D, sans toucher à la caméra du film. */ eye: Cam | null; gizmo: 'move' | 'turn' | 'scale'; loop: boolean
  /** Bord dont on choisit la transition. */ trans: 'in' | 'out' | null
  /** Nœuds de composition choisis, et celui dont la visionneuse montre la sortie. */ gsel: string[]; gview: string | null
  /** Masque en cours d'édition : clip, fx:<id>, grade:<id> ou node:<id>. */ maskAt: string
  /** Derniers ordres dits à voix haute. */ orders: import('./orders').Order[]
  jobs: Record<string, Job>; turns: Turn[]; agent: { images?: boolean; id: string; state: 'off' | 'starting' | 'ready' | 'busy' | 'error'; error?: string; options: any[]; list: { id: string; label: string; path?: string; install: string; url: string; /** Serveur de modèles, et s'il tourne ici. */ server?: boolean; local?: boolean }[] }
  asks: Ask[]; toast: { text: string; bad?: boolean; at: number } | null; settings: any; boot: any; dialog: 'settings' | 'agent' | 'keys' | 'recover' | 'versions' | 'script' | 'copies' | null; mediaSel: string[]; voice: { state: 'off' | 'listen' | 'hear' | 'think'; level: number; /** Image du film au moment où la phrase a commencé. */ at?: number; partial?: string; error?: string; /** Conversation ouverte : inutile de rappeler l'application. */ open?: boolean; /** Phrase que dit la voix. */ saying?: string; speechPending?: boolean; replyMuted?: boolean; /** Sort de la dernière phrase entendue. */ last?: { text: string; act: string; at: number; /** Ordre à défaire ou à rétablir. */ order?: string }; /** Écoute prête, à télécharger, ou en téléchargement. */ ears?: 'yes' | 'no' | 'wait' };
  /** Espace ouvert : le film et son intention, l'atelier, ou les décisions à prendre. */ space: 'film' | 'studio' | 'decisions'
  /** Proposition montrée en surimpression dans la timeline et la visionneuse. */ ghost: { id: string; sim: { before: Project; after: Project } } | null
  /** Remarques de la veille sur le montage ouvert. */ remarks: import('../core/film').Check[]; /** Suppositions faites en posant un objet dans un plan. */ doubts: { clip: string; list: string[] } | null; /** Zone montrée du doigt dans la visionneuse : fractions de l'image, et image de la timeline. */ zone: { x: number; y: number; w: number; h: number; f: number } | null; /** Conducteur ouvert. */ board: string | null
  /** Numéros affichés sur tout ce qui se commande. */ numbers: boolean; help: boolean; /** Prise de voix en cours. */ rec: { state: 'compte' | 'prise'; from: number; to?: number; text?: string; kind: 'voix' | 'doublage'; level: number } | null; /** Caméras d'une scène côte à côte sous l'image. */ cams: boolean; picks: { x: number; y: number; add: boolean }[]
  /** Recherche de fichiers ouverte par-dessus la visionneuse ; `q` est la demande à lancer. */ finder: { open: boolean; q?: string; like?: { path: string; t?: number }; n: number }; library: Status | null
}
const p0 = newProject('Sans titre')
export const useStore = create<UI>(() => ({
  queue: [], project: p0, file: null, saved: p0, past: [], future: [], playhead: 0, playing: false, selection: [], inOut: null, hover: null, page: 'montage', tab: 'medias', tool: 'select', snap: true, zoom: 4, x0: 0, span: 0, fit: true, goto: false, node: null, fx: null, gsel: [], gview: null, view: 0, compare: null, overlay: 'none', eye: null, gizmo: 'move', loop: false, trans: null, maskAt: 'clip', jobs: {}, turns: [], orders: [],
  agent: { id: '', state: 'off', options: [], list: [] }, asks: [], toast: null, doubts: null, settings: { keys: {}, recent: [] }, boot: null, dialog: null, mediaSel: [], voice: { state: 'off', level: 0 }, numbers: false, help: false, rec: null, cams: true, picks: [], finder: { open: false, n: 0 }, library: null, ghost: null, space: 'studio', remarks: [], zone: null, board: null,
}))
export const get = useStore.getState, set = useStore.setState
/** Abonnement à quelques champs seulement : un panneau ne se redessine pas quand la tête de lecture avance s'il ne la montre pas. */
export const useUI = <K extends keyof UI>(...k: K[]): { [Q in K]: UI[Q] } => useStore(useShallow(s => { const o: any = {}; for (const q of k) o[q] = s[q]; return o }))
/** Chaque page retrouve l'onglet qu'on y avait laissé, sinon le sien. */
const tabOf: Partial<Record<Page, string>> = { effets: 'effets', composition: 'noeud', son: 'mixage', livraison: 'export' }
/** Ouvrir une page ramène à l'atelier ; quitter une proposition referme son aperçu. */
useStore.subscribe((s, o) => { if (s.page !== o.page && s.space === o.space && s.space !== 'studio') set({ space: 'studio' }); if (s.ghost && s.project.film?.proposals !== o.project.film?.proposals && s.project.film?.proposals?.find(p => p.id === s.ghost!.id)?.state !== 'ouverte') set({ ghost: null }); if (s.ghost && s.ghost === o.ghost && s.project.timelines !== o.project.timelines) set({ ghost: null }) })
/** La vue d'un nœud ne vaut que sur la page Composition, pour le plan où il se trouve. */
useStore.subscribe((s, o) => { if (s.page !== o.page && o.page === 'composition' && (s.gview || s.view > 1)) set({ gview: null, view: 0 }); if (s.eye && !s.gview) set({ eye: null }) })
useStore.subscribe((s, o) => { if (s.page !== o.page && s.tab === o.tab) { const t = tabOf[s.page] ?? 'medias'; tabOf[o.page] = o.tab; if (t !== s.tab) set({ tab: t }) } })
const seen = new WeakMap<object, { from: Project; out: Project }>()
/** Le projet à l'écran : le vrai, ou l'aperçu d'une proposition tant qu'il est ouvert. Les médias restent ceux d'aujourd'hui. */
export function shown(s: UI = get()): Project { const g = s.ghost?.sim.after; if (!g) return s.project; const w = seen.get(g); if (w?.from === s.project) return w.out; const out = { ...g, media: { ...g.media, ...s.project.media } }; seen.set(g, { from: s.project, out }); return out }
export const tlOf = (s: UI = get()): Timeline => active(s.project)
export const toast = (text: string, bad = false) => set({ toast: { text, bad, at: Date.now() } })
export const attempt = async <T>(f: () => T | Promise<T>): Promise<T | undefined> => { try { return await f() } catch (e: any) { toast(e?.issues ? e.issues.map((i: any) => i.message).join(' ') : e?.message ?? String(e), true) } }

let entry = 0, amb: string | undefined
/** Ordre vocal en train de s'exécuter : tout geste fait à cet instant est le sien, quel que soit le chemin. */
export const ambient = (id: string | undefined) => { amb = id }, now = () => amb
/** Ordres et demandes annulés en cours de route : leurs gestes encore en vol sont refusés. */
export const dropped = new Set<string>()
export const listeners = new Set<(e: { label: string; by: Author; before: Project; after: Project }) => void>()
/** Exécute une commande. `key` regroupe les gestes continus (curseur, glisser) en une seule étape d'annulation. */
export function dispatch(name: string, args: any, o: { by?: Author; turn?: string; key?: string; select?: boolean; order?: string } = {}): any {
  const c = COMMANDS.get(name); if (!c) throw new Error(`Commande inconnue : ${name}`)
  return commit([[name, args]], { ...o, label: c.label(args) })[0]
}
/** Joue des commandes sur un état donné et rend l'état obtenu, sans rien changer dans l'application : le même calcul sert à simuler et à appliquer. */
export function perform(base: Project, cmds: [string, any][], o: { by: Author; playhead: number; selection: string[]; /** Appelée après chaque commande, sur l'état en cours. */ each?: (i: number, r: any) => void; args?: (i: number, a: any) => any }): { after: Project; out: any[]; select?: string[]; label?: string } {
  const out: any[] = []; let select: string[] | undefined, label: string | undefined
  const after = produce(base, d => {
    cmds.forEach(([n, x], i) => { const c = COMMANDS.get(n); if (!c) throw new Error(`Commande inconnue : ${n}`); const args = c.args.parse(o.args ? o.args(i, x) : x), ctx: any = { p: d, tl: active(d as any), by: o.by, playhead: o.playhead, selection: select ?? o.selection.filter(i => active(d as any).clips[i]) }; const r = c.run(ctx, args); out.push(r === undefined ? null : JSON.parse(JSON.stringify(r))); if (ctx.select) select = ctx.select; label ??= c.label(args); o.each?.(i, out[i]) })
  }) as Project
  return { after, out, select, label }
}
/** Un geste de l'agent retenu pour accord : il devient une proposition au lieu de s'appliquer. */
export class Held extends Error { constructor(readonly proposal: any, readonly reason: string) { super('Geste en attente de l’accord de l’utilisateur.') } }
type Gate = (before: Project, after: Project, cmds: [string, any][], o: { label?: string; turn?: string }) => void
let gate: Gate = () => {}; export const useGate = (g: Gate) => { gate = g }
/** Plusieurs commandes en une étape : tout passe, ou rien. */
export function commit(cmds: [string, any][], o: { by?: Author; turn?: string; key?: string; label?: string; select?: boolean; prop?: string; order?: string; /** État déjà calculé par une simulation, à installer tel quel. */ result?: { before: Project; after: Project }; /** Rejoue le geste depuis cet état : un glisser reste une seule étape. */ from?: Project } = {}): any[] {
  if (o.order && dropped.has(o.order) || o.turn && dropped.has(o.turn)) throw new Error('Annulé')
  if (!o.by || o.by === 'user') busyHands()
  const s = get(), by = o.by ?? 'user', order = o.order ?? amb, out: any[] = []; let select: string[] | undefined, label = o.label
  const last = s.past[s.past.length - 1], cont = !!(o.key && last?.key === o.key && last.order === order && last.after === s.project && (o.from ? last.before === o.from : Date.now() - last.at < 1500)), base = o.from ? o.from.media === s.project.media && o.from.mattes === s.project.mattes ? o.from : carry(o.from, {}) : s.project
  if (o.result) { if (by === 'agent') guard(o.result.before, o.result.after); push(o.result.before, o.result.after, { label: label ?? '', by, turn: o.turn, prop: o.prop, order }); const t = active(o.result.after); set(x => ({ selection: x.selection.filter(i => t.clips[i]) })); return out }
  const run = perform(base, cmds, { by, playhead: s.playhead, selection: s.selection }), after = run.after; out.push(...run.out); select = run.select; label ??= run.label
  if (by === 'agent' && after !== base) { guard(base, after); if (o.turn && !o.key) gate(base, after, cmds, { label, turn: o.turn }) }
  if (after === base) { if (o.from && cont) set({ project: base, past: s.past.slice(0, -1) }); return out }
  push(o.from ?? base, after, { label: label ?? '', by, turn: o.turn, key: o.key, prop: o.prop, order }, cont)
  const tl = active(after); set(x => ({ selection: (o.select !== false && select ? select : x.selection).filter(i => tl.clips[i]), playhead: Math.max(0, x.playhead) })); return out
}
function push(before: Project, after: Project, e: { label: string; by: Author; turn?: string; key?: string; prop?: string; order?: string }, cont = false) {
  const s = get(), past = cont ? [...s.past.slice(0, -1), { ...s.past[s.past.length - 1], after, at: Date.now() }] : [...s.past, { id: ++entry, before, after, at: Date.now(), ...e }].slice(-400)
  set({ project: after, past, future: [] }); if (!cont) listeners.forEach(f => f({ ...e, before, after }))
}
/** Ajoute une ressource (matte, suivi, média) : conservée même si l'on annule des gestes de montage. */
export function resource(f: (p: Project) => void) { const n = produce(get().project, d => { f(d as Project) }) as Project, s = get(), l = s.past[s.past.length - 1]; if (n === s.project) return; /* Le geste en cours garde son étape quand une vignette arrive au milieu. */ set({ project: n, ...(l?.after === s.project ? { past: [...s.past.slice(0, -1), { ...l, after: n }] } : {}) }) }
/** Ce que la machine lit toute seule n'est pas une modification de l'utilisateur : un projet enregistré le reste. */
export function unmarked(f: () => void) { const s = get(), clean = s.saved === s.project; f(); if (clean) set({ saved: get().project }) }
export const addMedia = (m: Media) => addMedias([m])
export function addMedias(ms: Media[]) { resource(p => { for (const m of ms) p.media[m.id] = { ...m, ...pendingUpd.get(m.id) } }); for (const m of ms) pendingUpd.delete(m.id) }
/** Nouvelles de la préparation (vignettes, ondes, copies fluides), groupées : cent fichiers prêts ne font pas cent rafraîchissements, ni un projet « modifié ». */
const pendingUpd = new Map<string, Partial<Media>>(); let flush: any
export function updateMedia(id: string, x: Partial<Media>) {
  pendingUpd.set(id, { ...pendingUpd.get(id), ...x }); flush ??= setTimeout(() => { flush = undefined; const s = get(), l = [...pendingUpd].filter(([i]) => s.project.media[i]); if (!l.length) return; for (const [i] of l) pendingUpd.delete(i); resource(p => { for (const [i, u] of l) Object.assign(p.media[i], u) }); if (s.saved === s.project) set({ saved: get().project }) }, 120)
}
/** Dit à la préparation quels médias sont montés : eux seuls reçoivent le son complet et une copie fluide. */
let usedKey = ''; const sayUsed = () => { const tl = tlOf(), ids = [...new Set(Object.values(tl.clips).filter(c => c.media || c.nest).sort((a, b) => a.start - b.start).flatMap(c => c.media ? [c.media] : get().project.timelines[c.nest!] ? mediaIn(get().project, get().project.timelines[c.nest!]) : []))], k = get().project.id + ids.join(); if (k !== usedKey) { usedKey = k; call('media.use', ids).catch(() => {}) } }
let useT: any; useStore.subscribe((s, o) => { if (tlOf(s).clips !== tlOf(o).clips) { clearTimeout(useT); useT = setTimeout(sayUsed, 300) } })
const RT = ['path', 'proxy', 'pcm', 'peaks', 'strip', 'status', 'error', 'transcript', 'analysis', 'duration', 'rendered', 'remarks', 'hasAudio', 'hasAlpha', 'size', 'tc', 'codec', 'width', 'height', 'fps'] as const
function carry(target: Project, dropped: Record<string, any>): Project {
  const cur = get().project; return produce(target, d => {
    for (const [i, m] of Object.entries(cur.media)) { if (target.media[i] === m && !m.comp) continue; /* intact : y toucher ferait redessiner tous ses plans */ if (d.media[i]) { for (const k of RT) (d.media[i] as any)[k] = (m as any)[k]; const c = d.media[i].comp; if (c) d.media[i].duration = c.duration } else if (!(i in dropped)) d.media[i] = m }
    for (const k of ['mattes', 'trackers'] as const) for (const [i, m] of Object.entries(cur[k])) if (!d[k][i]) (d[k] as any)[i] = m
    // La mémoire du film n'est pas un geste de montage : annuler une coupe n'efface pas une décision.
    if (cur.film !== d.film) d.film = cur.film
  }) as Project
}
export function undo(n = 1) { for (let i = 0; i < n; i++) { const s = get(), e = s.past[s.past.length - 1]; if (!e) { toast('Rien à annuler'); return false } const p = carry(e.before, {}); restore(p, s.past.slice(0, -1), [e, ...s.future]) } marks(); return true }
export function redo(n = 1) { for (let i = 0; i < n; i++) { const s = get(), e = s.future[0]; if (!e) { toast('Rien à rétablir'); return false } const gone = Object.fromEntries(Object.keys(e.before.media).filter(k => !e.after.media[k]).map(k => [k, 1])); restore(carry(e.after, gone), [...s.past, e], s.future.slice(1)) } marks(); return true }
function restore(p: Project, past: Entry[], future: Entry[]) { const t = active(p); set(s => ({ project: p, past, future, selection: s.selection.filter(i => t.clips[i]), compare: null })) }
/** Un tour est « annulé » quand aucune de ses étapes n'est plus dans l'historique actif. */
function marks() { const s = get(), on = new Set(s.past.map(e => e.turn)), off = new Set(s.future.map(e => e.turn)); set({ turns: s.turns.map(t => t.status === 'undone' && on.has(t.id) && !off.has(t.id) ? { ...t, status: 'done' } : t.status !== 'run' && !on.has(t.id) && off.has(t.id) ? { ...t, status: 'undone' } : t) }) }
export const turnEntries = (id: string) => { const p = get().past; let first = -1, own = 0; p.forEach((e, i) => { if (e.turn === id) { own++; if (first < 0) first = i } }); return { own, depth: first < 0 ? 0 : p.length - first, later: first < 0 ? 0 : p.slice(first).filter(e => e.turn !== id).length } }
export const undoTurn = (id: string) => { const d = turnEntries(id).depth; return d ? undo(d) : false }
export function redoTurn(id: string) { const f = get().future; let n = 0; f.forEach((e, i) => { if (e.turn === id) n = i + 1 }); return n ? redo(n) : false }

export const seek = (f: number, o: { stop?: boolean } = {}) => { busyHands(); const d = duration(tlOf()); set({ playhead: Math.round(clamp(f, 0, Math.max(0, d))), ...(o.stop ? { playing: false } : {}) }); seeks.forEach(x => x()) }
export const seeks = new Set<() => void>()
/** Prévient le reste de l'application qu'une main travaille : les tâches de fond lui laissent la place. */
let told = 0; export const busyHands = () => { const t = Date.now(); if (t - told > 500) { told = t; void call('gesture').catch(() => {}) } }
export const play = (on = !get().playing) => { const s = get(), d = duration(tlOf(s)); if (on && !d) return; if (on && s.playhead >= d - 1) set({ playhead: 0 }); set({ playing: on }) }
export const cutPoints = (tl = tlOf()) => [...new Set(Object.values(tl.clips).filter(c => tl.tracks.find(t => t.id === c.track)?.kind === 'video' || !c.link).flatMap(c => [c.start, clipEnd(c)]))].sort((a, b) => a - b)
export const jump = (dir: 1 | -1) => { const s = get(), c = cutPoints(), t = dir > 0 ? c.find(x => x > s.playhead) : c.filter(x => x < s.playhead).pop(); if (t !== undefined) seek(t) }
/** Va au repère voisin ; rend ce repère, ou rien s'il n'y en a plus. */
export const jumpMark = (dir: 1 | -1) => { const f = get().playhead, l = [...tlOf().markers].sort((a, b) => a.t - b.t), m = dir > 0 ? l.find(m => m.t > f) : l.filter(m => m.t < f).pop(); if (m) seek(m.t); return m }
/** Plan visible sous la tête de lecture : la sélection d'abord, sinon le plus haut. */
export function current(s: UI = get()): Clip | undefined {
  const tl = tlOf(s), v = new Set(tl.tracks.filter(t => t.kind === 'video').map(t => t.id)), sel = s.selection.map(i => tl.clips[i]).filter(Boolean)
  const under = (c: Clip) => s.page !== 'composition' || s.playhead >= c.start && s.playhead < clipEnd(c) // la page Composition suit la tête de lecture
  const vis = sel.find(c => v.has(c.track) && under(c)) ?? (sel[0]?.link ? group(tl, sel[0]).find(c => v.has(c.track) && under(c)) : undefined); if (vis) return vis
  for (const t of [...tl.tracks].reverse()) if (t.kind === 'video' && !t.mute) { const cs = lane(tl, t.id), c = cs[rankAt(cs, s.playhead)]; if (c && s.playhead < clipEnd(c) && (c.kind === 'media' || c.kind === 'nest') && c.on !== false) return c }
}
export const gradeOf = (c?: Clip): Grade => c?.grade ?? { nodes: [] }

// ——— Fichier de projet
export const dirty = (s: UI = get()) => s.project !== s.saved
/** Projet que l'on vient de quitter, tel qu'il était : un ordre donné par erreur peut y revenir. */
export type Left = { [K in 'project' | 'file' | 'saved' | 'past' | 'future' | 'turns' | 'orders' | 'playhead' | 'selection' | 'page' | 'space']: UI[K] }
let was: Left | undefined; export const left = () => was
export function load(r: { project: Project; file: string | null; missing?: string[]; notes?: string[]; rescued?: { at: number } }, back?: Left) { const c = get(); was = { project: c.project, file: c.file, saved: c.saved, past: c.past, future: c.future, turns: c.turns, orders: c.orders, playhead: c.playhead, selection: c.selection, page: c.page, space: c.space }; usedKey = ''; set({ orders: [], script: undefined, dialog: null, mediaSel: [], board: null, zone: null, remarks: [], doubts: null, project: r.project, file: r.file, saved: r.project, past: [], future: [], selection: [], playhead: 0, playing: false, inOut: null, compare: null, turns: [], node: null, fx: null, gsel: [], gview: null, view: 0, ...back }); seeks.forEach(x => x()); if (r.missing?.length) { set({ page: 'montage', tab: 'medias' }); toast(r.missing.length > 1 ? `${r.missing.length} rushes introuvables. Indiquez leur dossier dans l’onglet Médias.` : 'Un rush est introuvable. Indiquez son dossier dans l’onglet Médias.', true) } else if (r.rescued) toast(`Ce fichier est abîmé. Voici sa dernière copie saine, du ${new Date(r.rescued.at).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}. Enregistrez-la sous un nouveau nom.`, true); else if (r.notes?.length) toast(`Projet remis d’aplomb. ${r.notes[0]}${r.notes.length > 1 ? ` (et ${r.notes.length - 1} autre${r.notes.length > 2 ? 's' : ''} correction${r.notes.length > 2 ? 's' : ''})` : ''}`, true) }
export const isGone = (m: Media) => m.error === 'Fichier introuvable'
/** Retrouve les rushes absents sous un dossier, demandé à l'utilisateur s'il n'est pas donné. */
export async function relink(folder?: string) {
  folder ??= await call<string | undefined>('dialog.folder', 'Où sont les rushes ?'); if (!folder) return; const lost = Object.values(get().project.media).filter(isGone), r = await call<{ media: Media[]; other: number }>('project.relink', folder, lost)
  // Rush d'un montage repris avant d'être trouvé : son vrai timecode remplace celui qu'on avait supposé.
  resource(p => { for (const m of r.media) { const was = p.media[m.id], d = !was?.codec && m.tc !== undefined ? (was?.tc ?? 0) - m.tc : 0; if (d) for (const t of Object.values(p.timelines)) for (const c of Object.values(t.clips)) if (c.media === m.id && c.in + d >= -0.05 && c.in + d < m.duration) c.in = Math.max(0, c.in + d); p.media[m.id] = { ...m, ...pendingUpd.get(m.id) } } }); usedKey = ''; sayUsed(); return { found: r.media.length, missing: lost.length - r.media.length, different: r.other }
}
export async function save(as = false) { const s = get(); let f = s.file; if (!f || as) { f = await call('dialog.save', `${s.project.name === 'Sans titre' ? 'Mon film' : s.project.name}.contrechamp`, 'contrechamp', 'Projet Contrechamp'); if (!f) return false } const name = f.split(/[\\/]/).pop()!.replace(/\.contrechamp$/i, ''); if (s.project.name === 'Sans titre' || as) resource(p => { p.name = name }); const p = get().project; f = await call<string>('project.save', p, f); set({ file: f, saved: p }); return true }
/** Enregistre sans aucune fenêtre : à sa place, ou sous un nom dans Documents/Contrechamp. */
export async function saveAs(name?: string, folder?: string) {
  const s = get(); if (!name && !folder && s.file) { await save(); return get().file! } const n = name ?? (s.project.name === 'Sans titre' ? 'Mon film' : s.project.name), f = await call<string>('project.place', n, folder), base = f.split(/[\\/]/).pop()!.replace(/\.contrechamp$/i, '')
  resource(p => { p.name = base }); const p = get().project, file = await call<string>('project.save', p, f); set(x => ({ file, saved: p, settings: { ...x.settings, recent: [file, ...(x.settings.recent ?? []).filter((q: string) => q !== file)].slice(0, 12) } })); return file
}
/** Projet vierge, après avoir mis le précédent à l'abri. */
export async function fresh(name?: string) { const s = get(); if (dirty(s) && (Object.keys(s.project.media).length || Object.keys(tlOf(s).clips).length)) await saveAs(); load({ project: newProject(name ?? 'Sans titre'), file: null }); if (name) await saveAs(name); return get().file }
export async function open(f?: string) { f ??= await call('dialog.open'); if (!f) return; const r = await call('project.open', f); await (await import('./backup')).shelter(); load(r); return r as { notes?: string[]; rescued?: { at: number } } }
/** Importe des fichiers ou des dossiers. Les médias apparaissent par paquets, sans attendre la fin d'un gros dossier. */
export async function importPaths(all: string[]): Promise<{ media: Media[]; errors: string[]; models: Imported[] }> {
  const three = all.filter(f => /\.(glb|gltf|fbx|obj|stl|ply|usdz|usda|usdc|usd)$/i.test(f)), solid = three.length ? await (await import('./models3d')).importModels(three) : { models: [], errors: [] }, paths = all.filter(f => !three.includes(f))
  if (!paths.length) { if (solid.errors.length) toast(solid.errors[0], true); return { media: [], ...solid } }
  const files = await call<string[]>('media.expand', paths), have = new Map(Object.values(get().project.media).map(m => [m.seq?.files ?? m.path, m])), fresh = files.filter(f => !have.has(f)), done = new Map<string, Media>(), errors: string[] = [...solid.errors]
  for (let i = 0; i < fresh.length; i += 24) {
    const ms: Media[] = []; for (const m of await call<any[]>('media.import', fresh.slice(i, i + 24), +fpsOf(tlOf()).toFixed(3))) if (m.error && !m.id) errors.push(`${m.path?.split(/[\\/]/).pop()} : ${m.error}`); else ms.push(m)
    const s = get(), v = ms.find(m => m.kind === 'video'), empty = !Object.values(s.project.media).some(m => m.kind === 'video') && !Object.keys(tlOf(s).clips).length
    if (ms.length) { addMedias(ms); for (const m of ms) done.set(m.seq?.files ?? m.path, m) } if (empty && v) adopt(v); if (fresh.length > 48) toast(`${Math.min(i + 24, fresh.length)} fichiers importés sur ${fresh.length}`)
  }
  if (errors.length) toast(errors.length > 1 ? `${errors.length} fichiers refusés. ${errors[0]}` : errors[0], true); return { media: files.flatMap(f => done.get(f) ?? have.get(f) ?? []), errors, models: solid.models }
}
/** Un résultat de recherche, avec le passage trouvé s'il y en a un. */
export interface Pick { path: string; in?: number; duration?: number }
/** Importe des résultats et les pose dans le montage. */
export async function place(picks: Pick[], o: { at?: number; track?: string; mode?: 'insert' | 'overwrite' } = {}) {
  const r = await importPaths([...new Set(picks.map(p => p.path))]), clips = picks.flatMap((p, i) => { const m = r.media.find(m => m.path === p.path); return m ? [{ media: m.id, ...(p.in !== undefined && m.kind !== 'image' ? { in: p.in, out: p.in + (p.duration ?? 4) } : {}), ...(i ? {} : { at: o.at }), ...(o.track ? { track: o.track } : {}) }] : [] }); if (clips.length) dispatch('add_clips', { clips, mode: o.mode ?? 'overwrite' }); return r.media
}
export const finder = (q?: string, like?: { path: string; t?: number }) => set(s => ({ finder: { open: true, q, like, n: s.finder.n + 1 } }))
/** Le premier rush donne son format à une timeline vierge. */
function adopt(m: Media) { const f = m.fps, r = [[24000, 1001], [30000, 1001], [60000, 1001]].find(([a, b]) => Math.abs(a / b - f) < 0.02) ?? [Math.min(60, Math.round(f)), 1], k = Math.min(1, 3840 / Math.max(m.width, m.height)); resource(p => { const t = active(p); t.width = Math.round(m.width * k / 2) * 2; t.height = Math.round(m.height * k / 2) * 2; if (t.height < 1080 && t.width < 1920) { const z = Math.min(1920 / Math.max(t.width, t.height)); t.width = Math.round(t.width * z / 2) * 2; t.height = Math.round(t.height * z / 2) * 2 } t.fps = r as [number, number] }) }
