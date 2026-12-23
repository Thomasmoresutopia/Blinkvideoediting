// État de l'application. Le projet vit ici ; toute modification passe par `dispatch`, quel que soit son auteur.
import { produce, setAutoFreeze } from 'immer'
import { create } from 'zustand'
import { COMMANDS, newProject } from '../core/commands'
import type { Author, Clip, Grade, Media, Project, Timeline } from '../core/types'
import type { Status } from '../core/search'
import { active, clamp, clipEnd, duration } from '../core/util'
import { call, type Job } from './native'

setAutoFreeze(false)
export type Page = 'montage' | 'etalonnage' | 'effets' | 'son' | 'livraison'
export interface Entry { id: number; label: string; by: Author; turn?: string; key?: string; before: Project; after: Project; at: number }
export type Item = { type: 'text' | 'thought'; text: string } | { type: 'change'; label: string; n: number } | { type: 'see'; label: string; img: string } | { type: 'tool'; id: string; label: string; status: 'run' | 'done' | 'error'; detail?: string } | { type: 'error'; text: string } | { type: 'file'; path: string; label: string }
export interface Turn { id: string; ask: string; voice?: boolean; by: 'ui' | 'externe'; at: number; items: Item[]; plan?: { content: string; status: string }[]; status: 'queued' | 'run' | 'done' | 'stopped' | 'error' | 'undone'; before?: Project; after?: Project; touched: string[] }
export interface Ask { id: number; kind: 'permission' | 'spend'; title: string; detail: string; options: { id: string; name: string; kind: string }[]; answer?: (id: string | null) => void }
export interface Compare { mode: 'grade' | 'turn'; split: number; turn?: string }
export interface UI {
  project: Project; file: string | null; saved: Project | null; past: Entry[]; future: Entry[]
  playhead: number; playing: boolean; selection: string[]; inOut: [number, number] | null; hover: string | null
  page: Page; tab: string; tool: 'select' | 'blade'; snap: boolean; zoom: number; node: string | null; fx: string | null; view: number; compare: Compare | null; overlay: 'none' | 'transform' | 'mask' | 'pick' | 'qualify'; loop: boolean
  /** Masque en cours d'édition : clip, fx:<id> ou grade:<id>. */ maskAt: string
  jobs: Record<string, Job>; turns: Turn[]; agent: { id: string; state: 'off' | 'starting' | 'ready' | 'busy' | 'error'; error?: string; options: any[]; list: { id: string; label: string; path?: string; install: string; url: string }[] }
  asks: Ask[]; toast: { text: string; bad?: boolean; at: number } | null; settings: any; boot: any; dialog: 'settings' | 'agent' | 'keys' | 'recover' | null; mediaSel: string[]; voice: { state: 'off' | 'listen' | 'hear' | 'think'; level: number; partial?: string; error?: string }; picks: { x: number; y: number; add: boolean }[]
  /** Recherche de fichiers ouverte par-dessus la visionneuse ; `q` est la demande à lancer. */ finder: { open: boolean; q?: string; like?: { path: string; t?: number }; n: number }; library: Status | null
}
const p0 = newProject('Sans titre')
export const useStore = create<UI>(() => ({
  project: p0, file: null, saved: p0, past: [], future: [], playhead: 0, playing: false, selection: [], inOut: null, hover: null, page: 'montage', tab: 'medias', tool: 'select', snap: true, zoom: 4, node: null, fx: null, view: 0, compare: null, overlay: 'none', loop: false, maskAt: 'clip', jobs: {}, turns: [],
  agent: { id: '', state: 'off', options: [], list: [] }, asks: [], toast: null, settings: { keys: {}, recent: [] }, boot: null, dialog: null, mediaSel: [], voice: { state: 'off', level: 0 }, picks: [], finder: { open: false, n: 0 }, library: null,
}))
export const get = useStore.getState, set = useStore.setState
/** Chaque page retrouve l'onglet qu'on y avait laissé, sinon le sien. */
const tabOf: Partial<Record<Page, string>> = { effets: 'effets', son: 'mixage', livraison: 'export' }
useStore.subscribe((s, o) => { if (s.page !== o.page && s.tab === o.tab) { const t = tabOf[s.page] ?? 'medias'; tabOf[o.page] = o.tab; if (t !== s.tab) set({ tab: t }) } })
export const tlOf = (s: UI = get()): Timeline => active(s.project)
export const toast = (text: string, bad = false) => set({ toast: { text, bad, at: Date.now() } })
export const attempt = async <T>(f: () => T | Promise<T>): Promise<T | undefined> => { try { return await f() } catch (e: any) { toast(e?.issues ? e.issues.map((i: any) => i.message).join(' ') : e?.message ?? String(e), true) } }

let entry = 0
export const listeners = new Set<(e: { label: string; by: Author; before: Project; after: Project }) => void>()
/** Exécute une commande. `key` regroupe les gestes continus (curseur, glisser) en une seule étape d'annulation. */
export function dispatch(name: string, args: any, o: { by?: Author; turn?: string; key?: string; select?: boolean } = {}): any {
  const c = COMMANDS.get(name); if (!c) throw new Error(`Commande inconnue : ${name}`)
  return commit([[name, args]], { ...o, label: c.label(args) })[0]
}
/** Plusieurs commandes en une étape : tout passe, ou rien. */
export function commit(cmds: [string, any][], o: { by?: Author; turn?: string; key?: string; label?: string; select?: boolean; /** Rejoue le geste depuis cet état : un glisser reste une seule étape. */ from?: Project } = {}): any[] {
  const s = get(), by = o.by ?? 'user', out: any[] = []; let select: string[] | undefined, label = o.label
  const last = s.past[s.past.length - 1], cont = !!(o.key && last?.key === o.key && last.after === s.project && (o.from ? last.before === o.from : Date.now() - last.at < 1500)), base = o.from ?? s.project
  const after = produce(base, d => {
    for (const [n, a] of cmds) { const c = COMMANDS.get(n); if (!c) throw new Error(`Commande inconnue : ${n}`); const args = c.args.parse(a), ctx: any = { p: d, tl: active(d as any), by, playhead: s.playhead, selection: select ?? s.selection.filter(i => active(d as any).clips[i]) }; const r = c.run(ctx, args); out.push(r === undefined ? null : JSON.parse(JSON.stringify(r))); if (ctx.select) select = ctx.select; label ??= c.label(args) }
  }) as Project
  if (after === base) { if (o.from && cont) set({ project: base, past: s.past.slice(0, -1) }); return out }
  push(base, after, { label: label ?? '', by, turn: o.turn, key: o.key }, cont)
  const tl = active(after); set(x => ({ selection: (o.select !== false && select ? select : x.selection).filter(i => tl.clips[i]), playhead: Math.max(0, x.playhead) })); return out
}
function push(before: Project, after: Project, e: { label: string; by: Author; turn?: string; key?: string }, cont = false) {
  const s = get(), past = cont ? [...s.past.slice(0, -1), { ...s.past[s.past.length - 1], after, at: Date.now() }] : [...s.past, { id: ++entry, before, after, at: Date.now(), ...e }].slice(-400)
  set({ project: after, past, future: [] }); if (!cont) listeners.forEach(f => f({ ...e, before, after }))
}
/** Ajoute une ressource (matte, suivi, média) : conservée même si l'on annule des gestes de montage. */
export function resource(f: (p: Project) => void) { const n = produce(get().project, d => { f(d as Project) }) as Project; set({ project: n }) }
export const updateMedia = (id: string, x: Partial<Media>) => { if (get().project.media[id]) resource(p => { Object.assign(p.media[id], x) }) }
export function addMedia(m: Media) { resource(p => { p.media[m.id] = { ...m, ...pendingUpd.get(m.id) } }); pendingUpd.delete(m.id) }
export const pendingUpd = new Map<string, Partial<Media>>()
const RT = ['path', 'proxy', 'pcm', 'peaks', 'strip', 'status', 'error', 'transcript', 'analysis', 'duration'] as const
function carry(target: Project, dropped: Record<string, any>): Project {
  const cur = get().project; return produce(target, d => {
    for (const [i, m] of Object.entries(cur.media)) { if (d.media[i]) for (const k of RT) (d.media[i] as any)[k] = (m as any)[k]; else if (!(i in dropped)) d.media[i] = m }
    for (const k of ['mattes', 'trackers'] as const) for (const [i, m] of Object.entries(cur[k])) if (!d[k][i]) (d[k] as any)[i] = m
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

export const seek = (f: number, o: { stop?: boolean } = {}) => { const d = duration(tlOf()); set({ playhead: Math.round(clamp(f, 0, Math.max(0, d))), ...(o.stop ? { playing: false } : {}) }); seeks.forEach(x => x()) }
export const seeks = new Set<() => void>()
export const play = (on = !get().playing) => { const s = get(), d = duration(tlOf(s)); if (on && !d) return; if (on && s.playhead >= d - 1) set({ playhead: 0 }); set({ playing: on }) }
export const cutPoints = (tl = tlOf()) => [...new Set(Object.values(tl.clips).filter(c => tl.tracks.find(t => t.id === c.track)?.kind === 'video' || !c.link).flatMap(c => [c.start, clipEnd(c)]))].sort((a, b) => a - b)
export const jump = (dir: 1 | -1) => { const s = get(), c = cutPoints(), t = dir > 0 ? c.find(x => x > s.playhead) : c.filter(x => x < s.playhead).pop(); if (t !== undefined) seek(t) }
/** Plan visible sous la tête de lecture : la sélection d'abord, sinon le plus haut. */
export function current(s: UI = get()): Clip | undefined {
  const tl = tlOf(s), v = new Set(tl.tracks.filter(t => t.kind === 'video').map(t => t.id)), sel = s.selection.map(i => tl.clips[i]).filter(Boolean)
  const vis = sel.find(c => v.has(c.track)) ?? (sel[0]?.link ? Object.values(tl.clips).find(c => c.link === sel[0].link && v.has(c.track)) : undefined); if (vis) return vis
  for (const t of [...tl.tracks].reverse()) if (t.kind === 'video' && !t.mute) { const c = Object.values(tl.clips).find(c => c.track === t.id && s.playhead >= c.start && s.playhead < clipEnd(c) && c.kind === 'media' && c.on !== false); if (c) return c }
}
export const gradeOf = (c?: Clip): Grade => c?.grade ?? { nodes: [] }

// ——— Fichier de projet
export const dirty = (s: UI = get()) => s.project !== s.saved
export function load(r: { project: Project; file: string | null; missing?: string[] }) { set({ project: r.project, file: r.file, saved: r.project, past: [], future: [], selection: [], playhead: 0, playing: false, inOut: null, compare: null, turns: [], node: null, fx: null }); seeks.forEach(x => x()); if (r.missing?.length) toast(`${r.missing.length} média(s) introuvable(s)`, true) }
export async function save(as = false) { const s = get(); let f = s.file; if (!f || as) { f = await call('dialog.save', `${s.project.name === 'Sans titre' ? 'Mon film' : s.project.name}.contrechamp`, 'contrechamp', 'Projet Contrechamp'); if (!f) return false } const name = f.split(/[\\/]/).pop()!.replace(/\.contrechamp$/i, ''); if (s.project.name === 'Sans titre' || as) resource(p => { p.name = name }); const p = get().project; f = await call<string>('project.save', p, f); set({ file: f, saved: p }); return true }
export async function open(f?: string) { f ??= await call('dialog.open'); if (f) load(await call('project.open', f)) }
export async function importPaths(paths: string[]): Promise<{ media: Media[]; errors: string[] }> {
  const r: any[] = await call('media.import', paths), media: Media[] = [], errors: string[] = []
  for (const m of r) if (m.error && !m.id) errors.push(`${m.path?.split(/[\\/]/).pop()} : ${m.error}`); else { const s = get(), old = Object.values(s.project.media).find(o => o.path === m.path); if (old) { media.push(old); continue } const empty = !Object.keys(s.project.media).some(i => s.project.media[i].kind === 'video') && !Object.keys(tlOf(s).clips).length; addMedia(m); media.push(m)
    if (empty && m.kind === 'video') adopt(m) }
  if (errors.length) toast(errors[0], true); return { media, errors }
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
