// Lecture des rushes : lance les calculs sur la machine, range les fiches dans le projet, répond aux recherches de plans.
import type { Card } from '../core/cards'
import { findSpots, joins, wordsOf, type Ask, type Spot, type Voice } from '../core/find'
import type { Person } from '../core/film'
import { CARDS } from '../core/shots'
import type { Media, MediaAnalysis } from '../core/types'
import { uid } from '../core/util'
import { call, callUntil } from './native'
import { film, mem } from './proposals'
import { get, resource, unmarked } from './store'

const files = new Map<string, string>(), sameVoice = 0.62
export const cardsFor = (id: string): Card[] | undefined => { const c = mem().cards?.[id]; return c?.length && c[0].v >= CARDS ? c : undefined }
/** Une lecture refaite garde ce que l'utilisateur ou un modèle avait noté. */
function merge(old: Card[] | undefined, now: Card[]): Card[] { if (!old?.some(c => c.text || c.seen || c.light?.by !== 'mesure')) return now; return now.map(c => { const o = old.filter(x => Math.min(x.to, c.to) - Math.max(x.from, c.from) > (c.to - c.from) * 0.5)[0]; return o ? { ...c, ...(o.text ? { text: o.text } : {}), ...(o.seen && !c.seen && o.from === c.from && o.to === c.to ? { seen: o.seen } : {}), ...(o.tags ? { tags: o.tags } : {}), ...Object.fromEntries((['size', 'move', 'look', 'faces', 'light'] as const).filter(k => o[k]?.by === 'dit').map(k => [k, o[k]])) } : c }) }
export interface Read { media: string; name: string; cards: number; voices?: number; error?: string }
interface Seen { cards: Card[]; vectors?: string; analysis?: MediaAnalysis }
const plain = (f: () => void) => f(), seeing = new Map<string, Promise<Seen>>(), WIDE = Math.max(1, Math.min(2, (navigator.hardwareConcurrency || 2) >> 1))
/** Un rush ne se lit qu'une fois à la fois : une demande rejoint la lecture de fond déjà en cours. */
async function readOne(m: Media, content: boolean, quiet: boolean, signal?: AbortSignal): Promise<Seen> {
  const k = `${get().project.id}/${m.id}/${content}`, on = seeing.get(k); if (on) try { return await on } catch (e: any) { if (signal?.aborted || !/Annulé/.test(e.message)) throw e; return readOne(m, content, quiet, signal) }
  const p = callUntil<Seen>(signal, 'shots.see', m, m.kind === 'image' ? [] : m.analysis?.scenes, content, quiet).finally(() => seeing.delete(k)); seeing.set(k, p); return p
}
function keepSeen(m: Media, x: Seen, quiet = false) {
  if (get().project.media[m.id]?.path !== m.path) return; if (x.vectors) files.set(m.id, x.vectors)
  ;(quiet ? unmarked : plain)(() => { film(f => { f.cards = { ...f.cards, [m.id]: merge(f.cards?.[m.id], x.cards) } }); if (x.analysis && !get().project.media[m.id].analysis) resource(p => { p.media[m.id].analysis = x.analysis }) })
}
/** Lit les rushes demandés, ou tous, deux à la fois. Ce qui est déjà lu ne l'est pas deux fois. */
export async function understand(ids: string[] | undefined, o: { content?: boolean; voices?: boolean; again?: boolean; /** Lecture de fond. */ quiet?: boolean } = {}, signal?: AbortSignal): Promise<Read[]> {
  const p = get().project, l = (ids ?? Object.keys(p.media)).map(i => p.media[i]).filter(m => m && m.kind !== 'audio' && !m.comp && m.status === 'ready'), out: Read[] = l.map(m => ({ media: m.id, name: m.name, cards: 0 })); let next = 0
  const hand = async () => { for (let i = next++; i < l.length; i = next++) {
    if (signal?.aborted) throw new Error('Annulé'); const m = l[i], r = out[i]
    try { if (o.again || !cardsFor(m.id) || o.content && (!files.has(m.id) || cardsFor(m.id)!.some(c => !c.seen))) keepSeen(m, await readOne(m, !!o.content, !!o.quiet, signal), o.quiet); r.cards = cardsFor(m.id)?.length ?? 0 } catch (e: any) { if (signal?.aborted || /Annulé/.test(e.message)) throw e; r.error = e.message }
  } }
  await Promise.all(Array.from({ length: o.quiet ? 1 : WIDE }, hand))
  if (o.voices) for (const m of (ids ?? Object.keys(p.media)).map(i => get().project.media[i]).filter(m => m?.transcript && m.hasAudio && (!m.voices || o.again))) { if (signal?.aborted) throw new Error('Annulé'); const v = await hearVoices(m, signal); const r = out.find(x => x.media === m.id) ?? (out.push({ media: m.id, name: m.name, cards: 0 }), out[out.length - 1]); r.voices = v.length }
  return out
}
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0)
/** Sépare les voix d'un rush, puis reconnaît celles déjà entendues ailleurs. Une ressemblance de voix reste une supposition, à confirmer. */
export async function hearVoices(m: Media, signal?: AbortSignal, quiet = false): Promise<Voice[]> {
  const speech = wordsOf(m).map(w => ({ t: w.t, d: Math.min(w.d, 1.2) })); if (!speech.length) return []; const v = await callUntil<Voice[]>(signal, 'shots.voices', m, speech); if (get().project.media[m.id]?.path !== m.path) return v; (quiet ? unmarked : plain)(() => { resource(p => { p.media[m.id].voices = v })
  film(f => { const all = Object.values(get().project.media); f.people = [...(f.people ?? [])]; for (const x of v) { const k = `${m.id}/${x.id}`; if (f.people.some(p => p.voices?.includes(k))) continue; let best: Person | undefined, b = sameVoice; for (const p of f.people) for (const r of p.voices ?? []) { const [mi, vi] = r.split('/'), q = mi === m.id ? undefined : all.find(q => q.id === mi)?.voices?.find(y => y.id === vi); if (q) { const s = dot(q.print, x.print); if (s > b) { b = s; best = p } } } if (best) best.voices = [...best.voices!, k]; else if (x.seconds > 2) f.people.push({ id: uid('pe'), name: `Voix ${f.people.filter(p => /^Voix \d+$/.test(p.name)).length + 1}`, voices: [k], by: 'suppose' }) } }) }); return v
}
/** Le contenu des images se cherche si l'index existe déjà ; sinon seules les mesures répondent, et la réponse le dit. */
export const contentReady = () => call<boolean>('shots.ready').catch(() => false)
async function vectorFiles(l: Media[], signal?: AbortSignal) { await understand(l.filter(m => !files.has(m.id)).map(m => m.id), { content: true }, signal); return l.filter(m => files.has(m.id)).map(m => ({ media: m.id, file: files.get(m.id)! })) }
export interface FoundSpots { spots: Spot[]; notes: string[]; read: number; total: number }
export async function searchSpots(a: Ask, o: { limit?: number; like?: { media: string; t: number; card?: Card } } = {}, signal?: AbortSignal): Promise<FoundSpots> {
  const p = get().project, all = Object.values(p.media).filter(m => m.kind !== 'audio' && !m.comp && (!a.media || a.media.includes(m.id))), notes: string[] = [], unread = all.filter(m => !cardsFor(m.id)); if (unread.length) await understand(unread.map(m => m.id), {}, signal)
  let seen: { media: string; t: number; score: number; night?: number }[] | undefined; const want = a.text || o.like || a.light === 'nuit' || a.light === 'jour'
  if (want) if (await contentReady()) { const f = await vectorFiles(all.filter(m => m.status === 'ready'), signal), like = o.like && files.has(o.like.media) ? { file: files.get(o.like.media)!, t: o.like.t } : undefined, r = await call<{ media: string; t: number; score: number; pairs?: number[] }[]>('shots.rank', f, a.text, like, a.light === 'nuit' || a.light === 'jour' ? [['une scène de nuit', 'une scène de jour']] : [])
      // Le modèle classe, il ne mesure pas : la note vient de l'écart au reste des rushes, et une ressemblance faible partout reste faible.
      const s = r.map(x => x.score), avg = s.reduce((x, y) => x + y, 0) / Math.max(1, s.length), sd = Math.sqrt(s.reduce((x, y) => x + (y - avg) ** 2, 0) / Math.max(1, s.length)) || 1, top = Math.max(...s); seen = r.map(x => ({ media: x.media, t: x.t, night: x.pairs?.[0], score: like ? Math.max(0, Math.min(1, (x.score - 0.55) / 0.4)) : Math.max(0, Math.min(1, 0.5 + (x.score - avg) / (sd * 4))) * (top < 0.05 ? 0.4 : 1) })); if (a.text && top < 0.05) notes.push('Aucune image ne ressemble franchement à la description : résultats à vérifier à l’œil.') }
    else notes.push('Le contenu des images n’est pas encore lisible sur cet ordinateur : le modèle (670 Mo) se télécharge avec understand_rushes content true, ou le bouton « Reconnaître le contenu » de Mon film, Rushes. En attendant, seuls cadrage, mouvement, visages, lumière et parole répondent.')
  let spots = findSpots(p, a, { seen, limit: a.match || o.like ? 400 : o.limit ?? 20 })
  if (o.like) { const ref = o.like.card ?? cardsFor(o.like.media)?.find(c => o.like!.t >= c.from && o.like!.t <= c.to); if (!ref) throw new Error('Le plan de référence n’a pas pu être lu.'); spots = spots.filter(x => !(x.media === o.like!.media && x.from <= o.like!.t && x.to >= o.like!.t)).map(x => { const near = seen?.filter(s => s.media === x.media && s.t >= x.from && s.t <= x.to).sort((m, n) => n.score - m.score)[0], j = joins(ref, x.card!, near?.score); return { ...x, score: j.score, why: [...x.why, ...j.why] } }).sort((x, y) => y.score - x.score).slice(0, o.limit ?? 20) }
  if (a.silent && all.some(m => m.hasAudio && !m.transcript)) notes.push(`${all.filter(m => m.hasAudio && !m.transcript).length} rush(es) sans transcription : leurs silences ne sont pas vérifiés. transcribe d’abord.`)
  return { spots, notes, read: all.filter(m => cardsFor(m.id)).length, total: all.length }
}
