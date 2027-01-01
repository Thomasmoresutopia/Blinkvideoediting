// Ce que l'application sait du projet, en peu de lignes : chaque rush, ce qu'on y voit, ce qu'on y dit, ce qui en est monté. L'agent choisit ainsi du premier coup, sans relire chaque fichier.
import type { Card } from './cards'
import { MOVE_FR, SIZE_FR, speakerAt } from './find'
import { fold } from './search'
import { heard } from './takes'
import type { Media, Project, Segment } from './types'
import { active, duration, shots, srcSpan, srcTime, toSec } from './util'

const n1 = (v: number) => +v.toFixed(1), cut = (s: string, n: number) => s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s, plural = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`
const long = (s: number) => s < 60 ? `${n1(s)} s` : s < 3600 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min`
const terms = (s: string) => fold(s).split(/[^a-z0-9]+/).filter(w => w.length > 3)
/** Mots de chaque phrase, gardés avec elle : une transcription ne change pas, elle se remplace. */
const known = new WeakMap<Segment, string[]>(), wordsAt = (s: Segment) => { let w = known.get(s); if (!w) known.set(s, w = [...new Set(terms(s.text))]); return w }
/** Une information d'un rush et le temps qu'elle occupe, de la plus présente à la moins présente. */
function most(cards: Card[], f: (c: Card) => string | undefined | false, n: number): string[] {
  const t = new Map<string, number>(); let all = 0; for (const c of cards) { const d = Math.max(0.1, c.to - c.from); all += d; const v = f(c); if (v) t.set(v, (t.get(v) ?? 0) + d) } return [...t].filter(([, d]) => d > all * 0.12).sort((a, b) => b[1] - a[1]).slice(0, n).map(([v]) => v)
}
export interface Quote { in: number; out: number; text: string; by?: string }
export interface Row {
  id: string; name: string; kind: Media['kind']; seconds: number; format?: string
  /** Ce qui manque encore à la lecture de ce rush. */ unread?: string[]
  shots?: number; frame?: string[]; move?: string[]; faces?: number; light?: string[]
  /** Reconnu dans les images, avec les bornes du passage le plus sûr. Toujours une supposition. */ seen?: { v: string; in: number; out: number; sure: number }[]
  notes?: string[]; /** Qui parle, et combien de secondes. */ voices?: { who: string; seconds: number }[]; quotes?: Quote[]; words?: number; bpm?: number
  defects?: string[]; /** Passages montés dans la timeline ouverte, en secondes source. */ used?: [number, number][]
  /** Rapport avec la demande, de 0 à 1. */ match: number
}
/** Rareté des mots dans tout ce qui est dit : une phrase qui ne ressemble pas aux autres en dit plus long. Gardée tant que les transcriptions ne changent pas. */
const rare = new WeakMap<object, { of: Map<string, number>; n: number }>()
function counts(m: Media) { const t = m.transcript!; let r = rare.get(t); if (!r) { const of = new Map<string, number>(); for (const s of t.segments) for (const w of wordsAt(s)) of.set(w, (of.get(w) ?? 0) + 1); rare.set(t, r = { of, n: t.segments.length }) } return r }
const weigh = (s: Segment, df: Map<string, number>, n: number) => { const w = wordsAt(s); if (w.length < 3) return 0; const v = w.reduce((a, x) => a + Math.log(1 + n / (1 + (df.get(x) ?? 0))), 0); return v / Math.sqrt(w.length) * Math.min(1, w.length / 6) * (s.d > 14 ? 0.7 : 1) }

/** Une ligne par rush, les plus utiles à la demande d'abord. */
export function rowsOf(p: Project, o: { ask?: string; selected?: string[]; quotes?: number } = {}): Row[] {
  const tl = active(p), used = new Map<string, [number, number][]>(), ask = [...new Set(terms(o.ask ?? ''))], M = Object.values(p.media).filter(m => !m.comp), df = new Map<string, number>(); let lines = 0
  for (const c of shots(tl).concat(Object.values(tl.clips).filter(c => c.media && p.media[c.media]?.kind === 'audio'))) if (c.media && c.on !== false) { const a = srcTime(tl, c, 0), d = srcSpan(tl, c), l = used.get(c.media) ?? []; l.push([n1(Math.max(0, a)), n1(a + d)]); used.set(c.media, l) }
  for (const m of M) if (m.transcript) { const r = counts(m); lines += r.n; for (const [w, k] of r.of) df.set(w, (df.get(w) ?? 0) + k) }
  const hits = ask.length ? heard(p, o.ask!, { limit: 40 }) : [], want = o.quotes ?? 2
  return M.map((m, i) => {
    const cards = p.film?.cards?.[m.id] ?? [], r: Row = { id: m.id, name: m.name, kind: m.kind, seconds: n1(m.duration), match: 0 }, miss: string[] = []; let score = 0
    if (m.kind !== 'audio') { r.format = `${m.width}x${m.height}${m.height > m.width ? ' vertical' : ''}`; if (!cards.length) miss.push('images') }; if (m.hasAudio && !m.transcript) miss.push('paroles'); if (miss.length) r.unread = miss
    if (cards.length && m.kind === 'video') { r.shots = cards.length; r.frame = most(cards, c => c.size && (c.size.sure ?? 1) > 0.35 && SIZE_FR[c.size.v], 2); r.move = most(cards, c => c.move && MOVE_FR[c.move.v], 2); r.light = most(cards, c => c.light?.v, 1); r.faces = Math.max(0, ...cards.map(c => c.faces?.v ?? 0)) }
    const best = new Map<string, { v: string; in: number; out: number; sure: number }>(); for (const c of cards) for (const l of c.seen ?? []) { const w = fold(l.v), near = ask.some(q => w.includes(q) || q.includes(w)); if (near) score = Math.max(score, 0.5 + l.sure / 2); if (l.sure >= 0.45 && l.sure > (best.get(l.v)?.sure ?? 0)) best.set(l.v, { v: l.v, in: n1(c.from), out: n1(c.to), sure: l.sure }) }
    const seen = [...best.values()].sort((a, b) => b.sure - a.sure).slice(0, 6).sort((a, b) => a.in - b.in); if (seen.length) r.seen = seen
    const notes = cards.filter(c => c.text).map(c => `${n1(c.from)}-${n1(c.to)} ${c.text!.v}`); if (notes.length) { r.notes = notes.slice(0, 3).map(t => cut(t, 90)); if (ask.some(q => notes.some(t => fold(t).includes(q)))) score = Math.max(score, 0.8) }
    if (m.voices?.length) r.voices = m.voices.slice(0, 4).map(v => ({ who: p.film?.people?.find(x => x.voices?.includes(`${m.id}/${v.id}`))?.name ?? `voix ${v.id}`, seconds: Math.round(v.seconds) }))
    const S = m.transcript?.segments ?? []; if (S.length) {
      r.words = S.reduce((s, x) => s + x.words.length, 0); const mine = hits.filter(h => h.media === m.id); if (mine[0]) score = Math.max(score, mine[0].score)
      const pick = new Set(mine.slice(0, want).map(h => h.i)); for (const [, k] of S.map((s, k) => [weigh(s, df, lines), k] as const).sort((a, b) => b[0] - a[0])) { if (pick.size >= want) break; if (S[k].text.trim()) pick.add(k) }
      r.quotes = [...pick].sort((a, b) => a - b).map(k => { const s = S[k], w = speakerAt(m, p.film, s.t + s.d / 2); return { in: +s.t.toFixed(2), out: +(s.t + s.d).toFixed(2), text: cut(s.text.trim(), 170), ...(w.person ? { by: w.person.name } : {}) } })
    }
    if (m.rhythm) r.bpm = Math.round(m.rhythm.bpm)
    const bad: string[] = [], share = (f: (c: Card) => boolean) => { let a = 0, b = 0; for (const c of cards) { const d = c.to - c.from; b += d; if (f(c)) a += d } return b ? a / b : 0 }, L = m.analysis?.loudness
    if (m.status === 'error') bad.push('fichier illisible ou absent'); if (share(c => c.sharp !== undefined && c.sharp < 0.08) > 0.5) bad.push('image douce ou floue'); if (share(c => (c.clipped ?? 0) > 0.25) > 0.5) bad.push('noirs ou blancs bouchés'); if (share(c => c.steady !== undefined && c.steady < 0.3) > 0.5) bad.push('très instable')
    if (m.hasAudio && L) { if (L.integrated < -60) bad.push('piste son muette'); else if (L.integrated < -34) bad.push('son très faible'); if (L.peak > -0.1) bad.push('son saturé') } if (bad.length) r.defects = bad
    const u = used.get(m.id); if (u) r.used = u.sort((a, b) => a[0] - b[0])
    const name = fold(m.name); if (ask.some(q => name.includes(q) || r.voices?.some(v => fold(v.who).includes(q)))) score = Math.max(score, 0.9); if (o.selected?.includes(m.id)) score = 1
    r.match = +score.toFixed(2); return { r, i }
  }).sort((a, b) => Math.round(b.r.match * 10) - Math.round(a.r.match * 10) || +!!b.r.used - +!!a.r.used || +!!a.r.unread - +!!b.r.unread || a.i - b.i).map(x => x.r)
}
/** Une ligne lisible, assez précise pour poser un plan : identifiant, bornes en secondes source. */
export function rowText(r: Row): string {
  const L = [`${r.id} « ${cut(r.name, 60)} » ${r.kind === 'image' ? 'image fixe' : `${r.kind === 'audio' ? 'son' : 'vidéo'} ${long(r.seconds)}`}${r.format ? `, ${r.format}` : ''}`]
  if (r.shots) L.push([`${plural(r.shots, 'passage')}`, ...(r.frame ?? []), ...(r.move ?? []), ...(r.light ?? []), r.faces ? `jusqu’à ${plural(r.faces, 'visage')}` : 'aucun visage'].join(', ')); if (r.seen) L.push(`semble montrer : ${r.seen.map(s => r.kind === 'image' ? s.v : `${s.v} (${s.in}-${s.out})`).join(', ')}`); if (r.notes) L.push(`noté : ${r.notes.join(' ; ')}`)
  if (r.voices) L.push(`parlent : ${r.voices.map(v => `${v.who} ${v.seconds} s`).join(', ')}`); if (r.quotes?.length) L.push(`dit : ${r.quotes.map(q => `[${q.in}-${q.out}] ${q.by ? q.by + ' : ' : ''}« ${q.text} »`).join(' ')}`); else if (!r.unread?.includes('paroles') && r.words === undefined && r.kind !== 'image') L.push('sans parole')
  if (r.bpm) L.push(`${r.bpm} temps par minute`); if (r.defects) L.push(`défauts : ${r.defects.join(', ')}`); if (r.unread) L.push(`pas encore lu : ${r.unread.join(', ')}`)
  L.push(r.used ? `déjà monté : ${r.used.slice(0, 4).map(u => `${u[0]}-${u[1]}`).join(', ')}${r.used.length > 4 ? ` et ${r.used.length - 4} autres` : ''}` : 'pas monté'); return L.join(' | ')
}
/** Répliques dites plusieurs fois dans les rushes : autant de prises à départager. */
export interface Repeat { text: string; takes: { media: string; from: number; to: number }[] }
let last: { of: unknown[]; r: Repeat[] } | undefined
export function repeats(p: Project, max = 6): Repeat[] { const of = Object.values(p.media).map(m => m.transcript); if (!last || last.of.length !== of.length || of.some((t, i) => t !== last!.of[i])) last = { of, r: again(p) }; return last.r.slice(0, max) }
function again(p: Project): Repeat[] {
  const df = new Map<string, number>(), rarest = (w: Iterable<string>) => [...w].sort((a, b) => df.get(a)! - df.get(b)! || (a < b ? -1 : 1)).slice(0, 3); for (const m of Object.values(p.media)) if (m.transcript) for (const [w, k] of counts(m).of) df.set(w, (df.get(w) ?? 0) + k)
  const at = new Map<string, { m: string; s: Segment; w: Set<string> }[]>(), g: { w: Set<string>; text: string; takes: { media: string; from: number; to: number }[] }[] = []
  for (const m of Object.values(p.media)) for (const s of m.transcript?.segments ?? []) { const w = new Set(wordsAt(s)); if (w.size < 4) continue; const x = { m: m.id, s, w }, keys = rarest(w); const tried = new Set<object>(); let home: typeof g[number] | undefined
    for (const k of keys) for (const y of at.get(k) ?? []) { if (tried.has(y)) continue; tried.add(y); let c = 0; for (const q of w) if (y.w.has(q)) c++; if (c / (w.size + y.w.size - c) >= 0.6) { home = g.find(z => z.w === y.w || z.takes.some(t => t.media === y.m && t.from === y.s.t)); if (!home) g.push(home = { w: y.w, text: y.s.text.trim(), takes: [{ media: y.m, from: y.s.t, to: y.s.t + y.s.d }] }); break } if (home) break }
    if (home) home.takes.push({ media: m.id, from: s.t, to: s.t + s.d }); for (const k of keys) { const l = at.get(k) ?? []; if (l.length < 12) { l.push(x); at.set(k, l) } } }
  return g.sort((a, b) => b.takes.length - a.takes.length).slice(0, 12).map(({ text, takes }) => ({ text: cut(text, 110), takes: takes.map(t => ({ media: t.media, from: n1(t.from), to: n1(t.to) })) }))
}
/** Le montage ouvert, en deux lignes. */
export function cutText(p: Project): string {
  const tl = active(p), l = shots(tl), d = duration(tl); if (!d) return ''; const sec = l.map(c => toSec(tl, c.dur)), end = toSec(tl, d), at = (c: { start: number }) => n1(toSec(tl, c.start)), k = sec.indexOf(Math.max(...sec)), titles = Object.values(tl.clips).filter(c => c.kind === 'title').length, sound = new Set(Object.values(tl.clips).filter(c => c.media && p.media[c.media]?.kind === 'audio').map(c => p.media[c.media!].name))
  return [`Montage ouvert : ${plural(l.length, 'plan')}, ${long(end)}${l.length ? `, ${n1(sec.reduce((a, b) => a + b, 0) / l.length)} s par plan en moyenne, le plus long dure ${n1(sec[k])} s (à ${at(l[k])} s)` : ''}`, titles ? plural(titles, 'titre') : '', sound.size ? `sons posés : ${[...sound].slice(0, 5).map(s => cut(s, 40)).join(', ')}` : '', tl.markers.length ? `repères : ${tl.markers.slice(0, 6).map(m => `${n1(toSec(tl, m.t))} s ${cut(m.text, 30)}`.trim()).join(', ')}` : ''].filter(Boolean).join(' ; ')
}
/** Résumé court, pour accompagner chaque demande. Les rushes utiles passent d'abord ; ce qui ne tient pas est compté. */
export function digest(p: Project, o: { ask?: string; selected?: string[]; max?: number } = {}): string {
  const M = Object.values(p.media).filter(m => !m.comp); if (!M.length) return ''; const max = o.max ?? 3600, rows = rowsOf(p, o), pic = M.filter(m => m.kind !== 'audio'), talk = M.filter(m => m.hasAudio), L: string[] = []
  L.push(`${plural(pic.length, 'rush').replace('rushs', 'rushes')} dont ${pic.filter(m => p.film?.cards?.[m.id]?.length).length} lus en images, ${plural(M.length - pic.length, 'son')}, ${talk.filter(m => m.transcript).length} transcrits sur ${talk.length}, ${long(M.reduce((s, m) => s + m.duration, 0))} en tout`); const c = cutText(p); if (c) L.push(c)
  const rep = repeats(p, 3); if (rep.length) L.push(`Répliques en plusieurs prises : ${rep.map(r => `« ${cut(r.text, 70)} » (${r.takes.slice(0, 4).map(t => `${t.media} à ${t.from} s`).join(', ')})`).join(' ; ')}`)
  let size = L.join('\n').length, k = 0; for (const r of rows) { const t = cut(rowText(r), k < 3 ? 900 : 420); if (size + t.length > max && k) break; L.push(t); size += t.length + 1; k++ }
  if (k < rows.length) L.push(`et ${rows.length - k} autres : get_project_context avec query ou offset`); return L.join('\n')
}
