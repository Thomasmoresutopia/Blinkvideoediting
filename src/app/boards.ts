// Conducteurs : écrire l'ordre du récit, le monter, le décliner, et voir ce qui a bougé d'un côté sans l'autre. Commun à l'écran et à l'agent.
import { boardSign, driftOf, pullBoard, resolveBoard, statsOf, type Item, type Stats } from '../core/assemble'
import type { Board, BoardLine } from '../core/board'
import { draft, linkScenes, readScript, STYLES, variant, type DraftAsk, type Style } from '../core/draft'
import { fold } from '../core/search'
import type { Project } from '../core/types'
import { fpsOf, uid } from '../core/util'
import { contentReady, searchSpots } from './cards'
import { film, mem, record } from './proposals'
import { dispatch, get, tlOf } from './store'

type By = 'user' | 'agent'
export const boards = () => mem().boards ?? []
export const boardOf = (k: string): Board => boards().find(b => b.id === k) ?? boards().find(b => fold(b.name) === fold(k)) ?? (() => { throw new Error(`Conducteur introuvable. Conducteurs : ${boards().map(b => `« ${b.name} » (${b.id})`).join(', ') || 'aucun'}.`) })()
/** Timeline où il est monté, ou celle dont il reprendra le format. */
export const homeOf = (b: Board, p: Project = get().project) => p.timelines[b.timeline ?? ''] ?? tlOf()
export const itemsOf = (b: Board): Item[] => resolveBoard(get().project, homeOf(b), b)
export function addBoard(b: Omit<Board, 'id' | 'at'> & { id?: string }): Board { const names = new Set(boards().map(x => x.name)); let name = b.name, n = 2; while (names.has(name)) name = `${b.name} ${n++}`; const x: Board = { ...b, name, id: b.id ?? uid('bd'), at: Date.now() }; film(m => { m.boards = [...(m.boards ?? []), x] }); return x }
const put = (id: string, f: (b: Board) => Board) => { film(m => { m.boards = m.boards?.map(b => b.id === id ? f(b) : b) }); return boardOf(id) }
const same = (a: BoardLine, b?: BoardLine) => !!b && a.quote === b.quote && a.media === b.media && (a.near ?? 0) === (b.near ?? 0) && a.from === b.from && a.to === b.to
/** Remplace les lignes. L'agent ne peut ni retirer, ni réécrire, ni déplacer une ligne verrouillée ; il ne peut pas non plus la déverrouiller. */
export function setLines(id: string, lines: BoardLine[], by: By): Board {
  const b = boardOf(id); if (by === 'agent') { const lock = b.lines.filter(l => l.lock), now = lines.filter(l => lock.some(k => k.id === l.id)); for (const l of lock) { const n = lines.find(x => x.id === l.id); if (!n || !same(l, n)) throw new Error(`La ligne « ${(l.quote ?? l.why ?? 'passage').slice(0, 60)} » est verrouillée par l’utilisateur : ni retirée, ni réécrite.`); n.lock = true } if (now.some((l, i) => l.id !== lock[i].id)) throw new Error('L’ordre des lignes verrouillées appartient à l’utilisateur.') } return put(id, x => ({ ...x, lines: lines.map(l => ({ ...l, id: l.id || uid('li') })) }))
}
export const setBoard = (id: string, x: Partial<Pick<Board, 'name' | 'margin' | 'target' | 'why' | 'doubts'>>) => put(id, b => ({ ...b, ...x }))
export function dropBoard(id: string, by: By) { const b = boardOf(id); if (by === 'agent' && b.lines.some(l => l.lock)) throw new Error('Ce conducteur contient des lignes verrouillées : seul l’utilisateur peut le supprimer.'); film(m => { m.boards = m.boards?.filter(x => x.id !== b.id) }); return b.name }
export const lockLine = (id: string, line: string, on: boolean) => put(id, b => ({ ...b, lines: b.lines.map(l => l.id === line ? { ...l, lock: on || undefined } : l) }))

export function roughCut(a: DraftAsk, by: By): Board { const b = draft(get().project, tlOf(), a), x = addBoard({ ...b, by }); record({ by, kind: 'choix', what: `Conducteur « ${x.name} » : ${x.lines.filter(l => l.quote).length} répliques`, why: x.why }); return x }
/** Ondes des rushes transcrits. Elles se préparent en arrière-plan : on les attend un peu, sinon une prise bruyante passerait pour bonne. */
async function waves(signal?: AbortSignal) {
  const ids = Object.values(get().project.media).filter(m => m.transcript && (m.hasAudio || m.kind === 'audio')).map(m => m.id), late = () => ids.some(i => { const m = get().project.media[i]; return m && !m.peaks && m.status !== 'error' }), end = Date.now() + 30000; while (late() && Date.now() < end) { if (signal?.aborted) throw new Error('Annulé'); await new Promise(r => setTimeout(r, 200)) }
  const { loadPeaks } = await import('./player'), out = new Map<string, Uint8Array>(); await Promise.all(ids.map(async i => { const m = get().project.media[i], x = m && await loadPeaks(m).catch(() => undefined); if (x) out.set(i, x) })); return (m: { id: string }) => out.get(m.id)
}
/** Plusieurs versions d'un coup : chacune cherche d'autres passages que les précédentes, sauf ceux qui s'imposent. */
export async function roughCuts(styles: Style[], ask: (s: Style) => Omit<DraftAsk, 'style' | 'avoid' | 'peaks'>, by: By, signal?: AbortSignal): Promise<Board[]> { const peaks = styles.includes('scenario') ? await waves(signal) : undefined, avoid: NonNullable<DraftAsk['avoid']> = []; return styles.map(style => { const b = roughCut({ ...ask(style), style, avoid: [...avoid], peaks }, by), fps = fpsOf(homeOf(b)); for (const i of itemsOf(b)) if (i.line.quote && i.media) avoid.push({ media: i.media, from: i.start / fps, to: (i.start + i.frames) / fps }); return b }) }
export function makeVariant(of: string, style: Style, o: { target?: number; name?: string }, by: By): Board { const b = boardOf(of); return addBoard({ ...variant(get().project, homeOf(b), b, style, o), by }) }
/** Monte dans une nouvelle timeline. L'ancienne reste dans le projet. */
export function build(id: string, o: { subtitles?: boolean; markers?: boolean; open?: boolean; name?: string } = {}, by: By = 'user'): { timeline: string; name: string; seconds: number; shots: number; subtitles: number } { return dispatch('build_board', { board: boardOf(id).id, ...o }, { by }) }
export const drift = (b: Board) => driftOf(get().project, b)
export function pull(id: string, by: By) { const b = boardOf(id), r = pullBoard(get().project, b); setLines(id, r.lines, by); put(id, x => ({ ...x, sign: boardSign(homeOf(x)) })); return r.kept }

export interface Side { name: string; timeline: string; board?: Board; stats: Stats }
/** Une version se désigne par son conducteur, sa timeline, ou leur nom. */
export function sideOf(k: string): Side { const p = get().project, b = boards().find(b => b.id === k || fold(b.name) === fold(k)), t = (b ? p.timelines[b.timeline ?? ''] : undefined) ?? p.timelines[k] ?? Object.values(p.timelines).find(t => fold(t.name) === fold(k)); if (!t) throw new Error(b ? `« ${b.name} » n’est pas encore monté.` : `Version introuvable : ${k}. Timelines : ${Object.values(p.timelines).map(t => t.name).join(', ')}.`); return { name: t.name, timeline: t.id, board: b ?? boards().find(b => b.timeline === t.id), stats: statsOf(p, t) } }
export function versus(a: string, b: string) {
  const x = sideOf(a), y = sideOf(b); if (x.timeline === y.timeline) throw new Error('C’est deux fois la même version.'); const key = (s: string) => fold(s).replace(/[^a-z0-9]+/g, ' ').trim(), X = new Map(x.stats.quotes.map(q => [key(q), q])), Y = new Map(y.stats.quotes.map(q => [key(q), q])), has = (m: Map<string, string>, k: string) => [...m.keys()].some(j => j.includes(k) || k.includes(j)), only = (m: Map<string, string>, o: Map<string, string>) => [...m].filter(([k]) => !has(o, k)).map(([, q]) => q)
  return { a: x, b: y, both: [...X].filter(([k]) => has(Y, k)).map(([, q]) => q), onlyA: only(X, Y), onlyB: only(Y, X) }
}
/** Reprend des lignes d'une version dans une autre, à la place voisine. */
export function takeLines(from: string, to: string, ids: string[], at: number | undefined, by: By): Board { const a = boardOf(from), b = boardOf(to), l = a.lines.filter(x => ids.includes(x.id)); if (!l.length) throw new Error('Aucune de ces lignes n’est dans ce conducteur.'); const dup = l.filter(x => b.lines.some(y => same(x, y))); if (dup.length) throw new Error(`Déjà présente : « ${(dup[0].quote ?? dup[0].why ?? '').slice(0, 60)} ».`); let i = at ?? -1; if (at === undefined) { const k = a.lines.indexOf(l[0]), near = a.lines.slice(0, k).reverse().find(x => b.lines.some(y => same(x, y))); i = near ? b.lines.findIndex(y => same(near, y)) + 1 : k === 0 ? 0 : b.lines.length } const n = [...b.lines]; n.splice(Math.max(0, i), 0, ...l.map(({ lock: _, ...x }) => ({ ...x, id: uid('li') }))); return setLines(b.id, n, by) }
/** Images possibles pour couvrir une ligne : par le contenu si l'index existe, sinon par les mesures seules. */
export async function coversFor(id: string, line: string, limit = 6, signal?: AbortSignal) { const b = boardOf(id), l = b.lines.find(l => l.id === line) ?? (() => { throw new Error('Ligne introuvable.') })(), used = new Set(b.lines.flatMap(l => [...(l.cover ?? []).map(c => c.media), ...(l.quote ? [] : [l.media!])])), own = new Set(b.lines.filter(l => l.quote).map(l => l.media)), media = Object.values(get().project.media).filter(m => m.kind !== 'audio' && !m.comp && !own.has(m.id)).map(m => m.id); if (!media.length) return { spots: [], notes: ['Aucun rush d’illustration : tous servent déjà de parole.'] }; const r = await searchSpots({ media, ...(l.quote && await contentReady() ? { text: l.quote.slice(0, 160) } : {}), min: 1 }, { limit: limit * 2 }, signal); return { spots: r.spots.sort((x, y) => +used.has(x.media) - +used.has(y.media) || y.score - x.score).slice(0, limit).map(s => ({ ...s, to: Math.min(s.to, s.from + 4) })), notes: r.notes } }
/** Texte d'un scénario : scènes et personnages entrent dans la mémoire, chaque scène est reliée aux rushes où ses répliques s'entendent. */
export function importScript(text: string, by: By, name?: string) {
  const l = readScript(text); if (!l.length) throw new Error('Aucune scène lisible dans ce texte.'); const link = linkScenes(get().project, l), who = [...new Set(l.flatMap(s => s.people))], src = by === 'user' ? 'dit' as const : 'suppose' as const
  film(m => { m.people = [...(m.people ?? [])]; for (const n of who) if (!m.people.some(p => fold(p.name) === fold(n))) m.people.push({ id: uid('pe'), name: n[0] + n.slice(1).toLowerCase(), role: 'personnage du scénario', by: src }); const old = m.scenes ?? []; m.scenes = [...old.filter(o => !l.some(s => fold(s.name) === fold(o.name))), ...l.map((s, i) => { const o = old.find(o => fold(o.name) === fold(s.name)); return { id: o?.id ?? uid('sc'), name: s.name, place: s.place, text: s.text, people: s.people, media: o?.media.length ? o.media : link[i].media, by: src } })] }); record({ by, kind: 'choix', what: `Scénario importé${name ? ` : ${name}` : ''}, ${l.length} scène${l.length > 1 ? 's' : ''}` }); return { scenes: l.map((s, i) => ({ name: s.name, people: s.people, lines: link[i].total, found: link[i].found, rushes: link[i].media.map(k => get().project.media[k].name) })), people: who }
}
export const seconds = (b: Board) => { const tl = homeOf(b); return itemsOf(b).reduce((s, i) => s + i.frames, 0) / fpsOf(tl) }
export { STYLES }
