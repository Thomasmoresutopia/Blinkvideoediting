// Du conducteur au montage, et retour. Les bornes viennent toujours de la transcription ou d'une fiche mesurée, jamais d'un modèle.
import type { Board, BoardLine } from './board'
import type { Card } from './cards'
import { quiet, speakerAt } from './find'
import type { Film } from './film'
import { conflicts, matchScript, type Take } from './script'
import type { Clip, Project, Timeline } from './types'
import { clipEnd, clipsOn, duration, fpsOf, prevClip, srcTime } from './util'

export interface Item { line: BoardLine; kind: 'parole' | 'image'; media?: string; /** Première image de la source, et longueur, en images de la timeline. */ start: number; frames: number; text?: string; total: number; issue?: string }
/** Retrouve chaque ligne dans les rushes. Une ligne introuvable reste dans la liste, avec sa raison. */
export function resolveBoard(p: Project, tl: Timeline, b: Pick<Board, 'lines' | 'margin'>): Item[] {
  const fps = fpsOf(tl), q = b.lines.filter(l => l.quote), hit = new Map(q.length ? matchScript(p, tl, { name: 'x', margin: b.margin, lines: q.map(l => ({ quote: l.quote!, media: l.media, near: l.near ?? l.from })) }).map((m, i) => [q[i].id, m]) : [])
  const out = b.lines.map((line): Item => {
    if (line.quote) { const m = hit.get(line.id)!, t = m.takes[0]; return t ? { line, kind: 'parole', media: t.media, start: t.start, frames: t.frames, text: t.text, total: m.total } : { line, kind: 'parole', start: 0, frames: 0, total: 0, issue: 'réplique introuvable mot pour mot dans les transcriptions' } }
    const m = line.media ? p.media[line.media] : undefined; if (!m) return { line, kind: 'image', start: 0, frames: 0, total: 0, issue: 'rush absent du projet' }; const from = Math.max(0, line.from ?? 0), to = m.kind === 'image' ? from + ((line.to ?? 4) - (line.from ?? 0)) : Math.min(m.duration, line.to ?? from + 3), n = Math.floor((to - from) * fps + 1e-3); return n > 0 ? { line, kind: 'image', media: m.id, start: Math.round(from * fps), frames: n, total: 1 } : { line, kind: 'image', start: 0, frames: 0, total: 0, issue: 'passage hors du rush' }
  })
  const said = out.filter(i => i.kind === 'parole' && !i.issue), bad = conflicts(said.map(i => ({ media: i.media!, from: i.start / fps, to: (i.start + i.frames) / fps, start: i.start, frames: i.frames, text: '' }) as Take)); said.forEach((x, i) => { if (bad.has(i) && overlap(said, i, fps)) x.issue = 'ces mots servent déjà dans une autre ligne' }); return out
}
/** Deux lignes voisines partagent leur silence sans partager de mot : seul un vrai recouvrement compte. */
const overlap = (l: Item[], i: number, fps: number) => l.some((o, j) => j !== i && o.media === l[i].media && Math.min(o.start + o.frames, l[i].start + l[i].frames) - Math.max(o.start, l[i].start) > fps * 0.25)
export const boardSeconds = (tl: Timeline, l: Item[]) => l.reduce((n, i) => n + i.frames, 0) / fpsOf(tl)

export interface Laid { clips: { media: string; at: number; in: number; duration: number; line: string; cover?: boolean }[]; frames: number }
export function layout(p: Project, tl: Timeline, b: Pick<Board, 'lines' | 'margin'>): Laid & { items: Item[] } {
  const fps = fpsOf(tl), items = resolveBoard(p, tl, b), clips: Laid['clips'] = [], covers: Laid['clips'] = []; let at = 0
  for (const i of items) { if (i.issue || !i.frames) continue; clips.push({ media: i.media!, at, in: i.start / fps, duration: i.frames, line: i.line.id }); for (const c of i.line.cover ?? []) { const m = p.media[c.media]; if (m && m.kind !== 'audio') covers.push({ media: c.media, at: at + Math.round((c.at ?? 0) * fps), in: m.kind === 'image' ? 0 : Math.max(0, c.from), duration: Math.round((Math.min(m.kind === 'image' ? 1e9 : m.duration, c.to) - c.from) * fps), line: i.line.id, cover: true }) } at += i.frames }
  // Une image de coupe ne dépasse ni la suivante, ni la fin du film.
  covers.sort((x, y) => x.at - y.at); const ok = covers.filter((c, i) => { const next = covers[i + 1]?.at ?? at; c.duration = Math.min(c.duration, Math.min(next, at) - c.at); return c.at >= 0 && c.duration >= fps * 0.5 }); return { clips: [...clips, ...ok], frames: at, items }
}

/** Empreinte du montage tel que le conducteur l'a posé : coupes et ordre, pas les réglages d'image ou de son. */
export const boardSign = (tl: Timeline) => Object.values(tl.clips).filter(c => c.line).sort((a, b) => a.start - b.start || a.track.localeCompare(b.track)).map(c => `${c.line}:${c.start}:${c.dur}:${c.in.toFixed(2)}`).join('|')
export interface Drift { kind: 'ordre' | 'retire' | 'coupe' | 'ajoute' | 'plus-recent'; text: string; line?: string; clip?: string }
/** Ce qui a bougé d'un côté sans l'autre. */
export function driftOf(p: Project, b: Board): Drift[] {
  const tl = b.timeline ? p.timelines[b.timeline] : undefined; if (!tl) return []; const out: Drift[] = [], fps = fpsOf(tl), heads = new Map<string, Clip[]>(); for (const c of Object.values(tl.clips)) if (c.line && tl.tracks.find(t => t.id === c.track)?.kind === 'video') (heads.get(c.line) ?? heads.set(c.line, []).get(c.line)!).push(c)
  const main = (id: string, media?: string) => (heads.get(id) ?? []).filter(c => !media || c.media === media).sort((x, y) => x.start - y.start), items = resolveBoard(p, tl, b), name = (l: BoardLine) => l.quote ? `« ${l.quote.length > 50 ? l.quote.slice(0, 49) + '…' : l.quote} »` : l.why ?? 'passage sans parole', pos: { l: BoardLine; at: number }[] = []
  for (const i of items) { if (i.issue) continue; let cs = main(i.line.id, i.media); if (!cs.length) { /* Son seul : un rush audio n'a pas d'image. */ cs = Object.values(tl.clips).filter(c => c.line === i.line.id && c.media === i.media).sort((x, y) => x.start - y.start) } if (!cs.length) { out.push({ kind: 'retire', line: i.line.id, text: `${name(i.line)} n’est plus dans le montage` }); continue } pos.push({ l: i.line, at: cs[0].start }); const have = cs.reduce((n, c) => n + c.dur, 0); if (have < i.frames - Math.max(3, fps * 0.2)) out.push({ kind: 'coupe', line: i.line.id, clip: cs[0].id, text: `${name(i.line)} a été raccourci de ${((i.frames - have) / fps).toFixed(1).replace('.', ',')} s dans le montage` }) }
  for (let i = 1; i < pos.length; i++) if (pos[i].at < pos[i - 1].at) { out.push({ kind: 'ordre', line: pos[i].l.id, text: `${name(pos[i].l)} passe avant ${name(pos[i - 1].l)} dans le montage` }) } const known = new Set(b.lines.map(l => l.id)), gone = [...heads.keys()].filter(k => !known.has(k)); if (gone.length) out.push({ kind: 'plus-recent', text: `${gone.length} passage${gone.length > 1 ? 's' : ''} du montage ne ${gone.length > 1 ? 'sont' : 'est'} plus dans le conducteur` }); return out
}
/** Reprend dans le conducteur l'ordre et les retraits faits dans le montage. Les lignes verrouillées ne disparaissent pas : elles sont signalées. */
export function pullBoard(p: Project, b: Board): { lines: BoardLine[]; kept: string[] } {
  const tl = p.timelines[b.timeline!]; if (!tl) return { lines: b.lines, kept: [] }; const at = new Map<string, number>(); for (const c of Object.values(tl.clips)) if (c.line) { const l = b.lines.find(l => l.id === c.line); if (!l || l.cover?.some(k => k.media === c.media) && l.media !== c.media && l.quote === undefined) continue; at.set(c.line, Math.min(at.get(c.line) ?? Infinity, c.start)) }
  const kept: string[] = [], here = b.lines.filter(l => at.has(l.id)).sort((x, y) => at.get(x.id)! - at.get(y.id)!); b.lines.forEach((l, i) => { if (at.has(l.id) || !l.lock) return; kept.push(l.id); const before = b.lines.slice(0, i).reverse().find(x => here.includes(x)); here.splice(before ? here.indexOf(before) + 1 : 0, 0, l) }); return { lines: here, kept }
}

// ——— Mesures d'une version, pour comparer sans juger à la place de l'utilisateur
export interface Stats { seconds: number; shots: number; average: number; shortest: number; speech: number; breath: number; covers: number; jumps: number; people: { name: string; seconds: number }[]; quotes: string[]; media: number }
export function statsOf(p: Project, tl: Timeline, f: Film | undefined = p.film): Stats {
  const fps = fpsOf(tl), V = tl.tracks.filter(t => t.kind === 'video' && t.name !== 'Sous-titres'), base = V[0] ? clipsOn(tl, V[0].id).filter(c => c.on !== false) : [], over = V.slice(1).flatMap(t => clipsOn(tl, t.id)).filter(c => c.on !== false && c.kind !== 'title' && c.kind !== 'adjustment'), all = [...base, ...over], who = new Map<string, number>(), quotes: string[] = []; let speech = 0, jumps = 0
  const heard = tl.tracks.filter(t => t.kind === 'audio' && !t.mute).flatMap(t => clipsOn(tl, t.id)).filter(c => c.on !== false && c.media && p.media[c.media]?.transcript).sort((a, b) => a.start - b.start)
  for (const c of heard) { const m = p.media[c.media!], x = srcTime(tl, c, 0), y = srcTime(tl, c, c.dur), ws = m.transcript!.segments.flatMap(s => s.words).filter(w => w.t + w.d / 2 >= x && w.t + w.d / 2 <= y); if (!ws.length) continue; quotes.push(ws.map(w => w.w.trim()).join(' ')); for (const w of ws) { speech += Math.min(w.d, 1.2); const s = speakerAt(m, f, w.t + w.d / 2), n = s.person?.name ?? s.voice; if (n) who.set(n, (who.get(n) ?? 0) + Math.min(w.d, 1.2)) } }
  for (const c of base) { const b = prevClip(tl, c); if (!b || b.media !== c.media || clipEnd(b) !== c.start || c.tin) continue; const g = srcTime(tl, c, 0) - srcTime(tl, b, b.dur); if (Math.abs(g) > 0.04 && Math.abs(g) < 60 && !over.some(o => o.start < c.start && clipEnd(o) > c.start)) jumps++ }
  const d = duration(tl) / fps, S = all.map(c => c.dur / fps); return { seconds: +d.toFixed(2), shots: all.length, average: +(S.reduce((a, b) => a + b, 0) / Math.max(1, S.length)).toFixed(2), shortest: S.length ? +Math.min(...S).toFixed(2) : 0, speech: +speech.toFixed(1), breath: +Math.max(0, d - speech).toFixed(1), covers: over.length, jumps, people: [...who].sort((a, b) => b[1] - a[1]).map(([name, s]) => ({ name, seconds: +s.toFixed(1) })), quotes, media: new Set(all.map(c => c.media).filter(Boolean)).size }
}
/** Images utilisables sans parole, les mieux tenues d'abord : pour respirer, ou couvrir une coupe. */
export function calmShots(p: Project, o: { without?: string[]; min?: number; cards?: Record<string, Card[]>; wide?: boolean } = {}): { media: string; from: number; to: number; card: Card; rank: number }[] {
  const cards = o.cards ?? p.film?.cards ?? {}, min = o.min ?? 2, out: { media: string; from: number; to: number; card: Card; rank: number }[] = []
  for (const [id, l] of Object.entries(cards)) { const m = p.media[id]; if (!m || m.kind === 'audio' || m.status !== 'ready') continue; const own = o.without?.includes(id), q = m.hasAudio ? quiet(m, 0.6) : [{ t: 0, d: m.duration || 1e9 }]
    for (const c of l) { if (c.text?.v && /clap|raté|flou/i.test(c.text.v)) continue; const spans = m.kind === 'image' ? [[0, 6]] : own ? (q ?? []).map(x => [Math.max(c.from, x.t + 0.15), Math.min(c.to, x.t + x.d - 0.1)]) : [[c.from, c.to]]; for (const [x, y] of spans) { if (y - x < min) continue; let r = 0.5 + Math.min(0.3, (c.sharp ?? 0.1)) + (c.steady ?? 0.5) * 0.3 - (own ? 0.35 : 0) - (c.clipped ?? 0) * 2 - (c.luma !== undefined && c.luma < 0.05 ? 0.4 : 0); if (o.wide && (c.size?.v === 'general' || c.size?.v === 'ensemble' || c.faces?.v === 0)) r += 0.15; out.push({ media: id, from: +(x + Math.min(0.2, (y - x - min) / 2)).toFixed(2), to: +y.toFixed(2), card: c, rank: r }) } } }
  return out.sort((a, b) => b.rank - a.rank)
}
