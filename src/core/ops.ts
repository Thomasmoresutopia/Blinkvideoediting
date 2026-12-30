// Opérations de montage élémentaires. Toutes travaillent sur un brouillon Immer et gardent la timeline cohérente :
// deux plans d'une même piste ne se chevauchent jamais, et les plans liés (image + son) bougent ensemble.
import type { Clip, Key, Media, Project, Timeline, Track } from './types'
import { advance, at, bare, clipEnd, clipsOn, frameOf, framesFor, isAnim, nextClip, pick, prevClip, speedAt, speedOf, toSec, uid } from './util'

/** Erreur destinée à l'utilisateur ou à l'agent, avec de quoi se corriger. */
export class EditError extends Error { name = 'EditError' }
export const err = (m: string): never => { throw new EditError(m) }

export function getClip(tl: Timeline, id: string): Clip { return tl.clips[id] ?? err(`Plan introuvable : ${id}. Appelez get_timeline pour voir les identifiants.`) }
export function getTrack(tl: Timeline, id: string): Track {
  const i = bare(tl.tracks).findIndex(t => t.id === id || t.name.toLowerCase() === id.toLowerCase()); return tl.tracks[i] ?? err(`Piste introuvable : ${id}. Pistes : ${tl.tracks.map(t => t.name).join(', ')}.`)
}
export function linked(tl: Timeline, c: Clip): Clip[] { return c.link ? pick(tl, o => o.link === c.link) : [c] }
export function withLinks(tl: Timeline, ids: string[]): Clip[] {
  const s = new Set<string>()
  for (const id of ids) for (const l of linked(tl, getClip(tl, id))) s.add(l.id)
  return [...s].map(i => tl.clips[i])
}
const unlocked = (tl: Timeline, id: string) => { const t = getTrack(tl, id); if (t.lock) err(`La piste ${t.name} est verrouillée.`); return t }

export function addTrack(tl: Timeline, kind: Track['kind'], name?: string, atTop = true): Track {
  const n = tl.tracks.filter(t => t.kind === kind).length + 1
  const t: Track = { id: uid('t'), kind, name: name ?? (kind === 'video' ? 'V' : 'A') + n }
  while (!name && tl.tracks.some(o => o.name === t.name)) t.name = (kind === 'video' ? 'V' : 'A') + (parseInt(t.name.slice(1)) + 1)
  // Vidéo d'abord (bas → haut), puis audio (haut → bas).
  const v = tl.tracks.filter(x => x.kind === 'video'), a = tl.tracks.filter(x => x.kind === 'audio')
  if (kind === 'video') atTop ? v.push(t) : v.unshift(t); else a.push(t)
  tl.tracks = [...v, ...a]
  return t
}
export const isFree = (tl: Timeline, track: string, from: number, to: number, ignore: string[] = []) =>
  !Object.values(bare(tl.clips)).some(c => c.track === track && !ignore.includes(c.id) && c.start < to && clipEnd(c) > from)
/** Image et son liés : un seul tenant pour tout ce qui décale la suite. `start` et `end` sont ceux de l'image, `row` le rang de sa piste (-1 pour un son seul). */
interface Block { cs: Clip[]; start: number; end: number; row: number }
/** Sans liste, les blocs portent des plans en lecture seule : `open` les rend modifiables. */
function blocksOf(tl: Timeline, pool: Clip[] = Object.values(bare(tl.clips))): Block[] {
  const rows = new Map(tl.tracks.filter(t => t.kind === 'video').map((t, i) => [t.id, i])), by = new Map<string, Clip[]>()
  for (const c of pool) { const k = c.link ? 'l:' + c.link : c.id, l = by.get(k); if (l) l.push(c); else by.set(k, [c]) }
  return [...by.values()].map(cs => { const v = cs.filter(c => rows.has(c.track)), k = v.length ? v : cs; return { cs, start: Math.min(...k.map(c => c.start)), end: Math.max(...k.map(clipEnd)), row: v.length ? Math.min(...v.map(c => rows.get(c.track)!)) : -1 } })
}
const open = (tl: Timeline, b: Block) => b.cs.map(c => tl.clips[c.id])
/** Un bloc porte le récit s'il n'y a pas d'autre image dessous. Lui seul peut décaler la suite : retirer un titre ou une musique ne doit jamais faire bouger le film. */
function tellsStory(tl: Timeline, b: Block, ids: Set<string>) {
  const rows = new Map(tl.tracks.filter(t => t.kind === 'video').map((t, i) => [t.id, i]))
  return !Object.values(bare(tl.clips)).some(c => {
    if (ids.has(c.id) || c.start >= b.end || clipEnd(c) <= b.start) return false
    const r = rows.get(c.track); if (r !== undefined) return b.row < 0 || r < b.row
    return b.row < 0 && !(c.start <= b.start && clipEnd(c) >= b.end)
  })
}
/** Première piste libre sur l'intervalle, au-dessus de `above` pour l'image ; en crée une au besoin. */
export function freeTrack(tl: Timeline, kind: Track['kind'], from: number, to: number, above?: string): Track {
  const ts = tl.tracks.filter(t => t.kind === kind), i = above ? ts.findIndex(t => t.id === above) + 1 : 0
  return ts.slice(i).find(t => !t.lock && t.name !== 'Sous-titres' && isFree(tl, t.id, from, to)) ?? addTrack(tl, kind)
}

const shiftKeys = (o: any, d: number): any => {
  if (!o || typeof o !== 'object') return o
  if (isAnim(o)) { for (const k of o.k) k.t += d; return o }
  for (const v of Object.values(o)) shiftKeys(v, d)
  return o
}
/** Le début du plan se déplace de d images : ses images clés gardent leur place, et les nœuds de temps aussi. */
const shiftClip = (tl: Timeline, c: Clip, d: number) => {
  for (const o of animated(c)) shiftKeys(o, -d)
  if (c.ramp) c.ramp = { k: c.ramp.k.map(k => ({ ...k, t: k.t - d })) }
  for (const n of c.graph?.nodes ?? []) {
    if (n.type === 'hold' && !isAnim(n.params.frame)) n.params.frame = +(n.params.frame ?? 0) - d
    if (n.type === 'media' && !isAnim(n.params.start)) n.params.start = +(n.params.start ?? 0) + toSec(tl, d) * (isAnim(n.params.speed) ? 1 : +(n.params.speed ?? 1))
  }
}
const animated = (c: Clip) => [c.tf, c.fx, c.grade, c.mask, c.title, c.gen, c.audio, c.graph]

/** Coupe un plan à l'image f (timeline). Les images clés sont conservées des deux côtés. */
export function splitClip(tl: Timeline, c: Clip, f: number, link?: string): Clip | null {
  if (f <= c.start || f >= clipEnd(c)) return null
  const off = f - c.start, right: Clip = JSON.parse(JSON.stringify(c))
  const s = speedOf(c); right.id = uid('c'); right.start = f; right.dur = c.dur - off
  shiftClip(tl, right, off)
  if (s >= 0) right.in = c.in + advance(tl, c, off)
  else c.in = c.in + toSec(tl, c.dur - off) * -s
  if (right.title?.words) right.title.words = right.title.words.map(w => ({ ...w, t: w.t - toSec(tl, off) }))
  if (right.title?.roll) right.title.roll.from = (right.title.roll.from ?? 0) + off
  c.dur = off
  delete right.tin; delete c.tout
  if (right.audio) delete right.audio.fadeIn
  if (c.audio) delete c.audio.fadeOut
  if (c.link) right.link = link ?? c.link + '~'
  if (right.fx) for (const e of right.fx) e.id = uid('e')
  if (right.grade) for (const n of right.grade.nodes) n.id = uid('n')
  tl.clips[right.id] = right
  return right
}
/** Coupe un bloc : ce qui commence à f ou après suit la moitié droite, pour que chaque image garde le son qui est sous elle. */
function cutBlock(tl: Timeline, cs: Clip[], f: number): Clip[] {
  const link = uid('l'), free = cs.filter(c => !getTrack(tl, c.track).lock), out = free.map(c => splitClip(tl, c, f, link)).filter(c => c !== null)
  if (out.length) for (const c of free) if (c.link && c.start >= f) c.link = link
  return out
}
export function splitAt(tl: Timeline, f: number, ids?: string[]): Clip[] {
  const hit = new Set<string>(); if (!ids) for (const c of Object.values(bare(tl.clips))) if (c.start < f && clipEnd(c) > f) hit.add(c.link ? 'l:' + c.link : c.id)
  return blocksOf(tl, ids ? withLinks(tl, ids) : pick(tl, c => hit.has(c.link ? 'l:' + c.link : c.id))).flatMap(b => cutBlock(tl, b.cs, f))
}
/** Ramène les transitions d'un plan raccourci à ce que lui et son voisin peuvent montrer. */
function fitFades(tl: Timeline, c: Clip) {
  const pv = c.tin && pick(tl, o => o.track === c.track && clipEnd(o) === c.start)[0]
  for (const k of ['tin', 'tout'] as const) { const t = c[k]; if (!t) continue; const d = Math.min(t.dur, c.dur, k === 'tin' && pv ? pv.dur * 2 : Infinity); if (d < 2) delete c[k]; else t.dur = d }
}
/** Vide l'intervalle [from, to[ d'une piste. `join` : le trou va être refermé, un plan raccourci garde donc sa transition avec ce qui l'entoure. */
export function carve(tl: Timeline, track: string, from: number, to: number, ignore: string[] = [], join = false) {
  for (const c of pick(tl, c => c.track === track && c.start < to && clipEnd(c) > from && !ignore.includes(c.id)).sort((a, b) => a.start - b.start)) {
    if (c.start < from && clipEnd(c) > to) { cutBlock(tl, linked(tl, c), to); trimEnd(tl, c, from) }
    else if (c.start < from) { const t = c.tout; trimEnd(tl, c, from); if (join && t) c.tout = t }
    else if (clipEnd(c) > to) { const t = c.tin; trimStart(tl, c, to); if (join && t) c.tin = t }
    else delete tl.clips[c.id]
  }
}
export function trimEnd(tl: Timeline, c: Clip, f: number) {
  const d = Math.max(1, f - c.start), s = speedOf(c)
  if (s < 0) c.in += toSec(tl, c.dur - d) * -s
  c.dur = d; delete c.tout
}
export function trimStart(tl: Timeline, c: Clip, f: number) {
  const d = Math.min(f - c.start, c.dur - 1), s = speedOf(c)
  if (s >= 0) c.in += advance(tl, c, d)
  c.start += d; c.dur -= d; delete c.tin
  shiftClip(tl, c, d)
  if (c.title?.words) c.title.words = c.title.words.map(w => ({ ...w, t: w.t - toSec(tl, d) }))
  if (c.title?.roll) c.title.roll.from = (c.title.roll.from ?? 0) + d
}
/** Images de source disponibles avant et après la partie utilisée. */
export function handles(p: Project, tl: Timeline, c: Clip): [number, number] {
  const m = sourceOf(p, tl, c)
  if (!m || m.kind === 'image' || speedOf(c) === 0) return [Infinity, Infinity]
  if (c.ramp) { const v = speedAt(c, 0); return [v > 1e-6 ? Math.floor(c.in / v * tl.fps[0] / tl.fps[1] + 1e-3) : Infinity, Math.max(0, Math.floor(framesFor(tl, c, m.duration - c.in) + 1e-3) - c.dur)] }
  const s = Math.abs(speedOf(c)), f = tl.fps[0] / tl.fps[1]
  const a = Math.floor(c.in / s * f + 1e-3), b = Math.floor((m.duration - c.in) / s * f - c.dur + 1e-3)
  return speedOf(c) >= 0 ? [a, b] : [b, a]
}
/** Durée et nature de ce que montre un plan : son rush, ou le montage qu'il contient. */
export function sourceOf(p: Project, tl: Timeline, c: Clip): Pick<Media, 'kind' | 'duration' | 'name'> | undefined {
  if (c.media) return p.media[c.media]; const n = c.nest && p.timelines[c.nest]; void tl
  return n ? { kind: 'video', name: n.name, duration: toSec(n, Object.values(n.clips).reduce((m, x) => Math.max(m, clipEnd(x)), 0)) } : undefined
}
export function limitToSource(p: Project, tl: Timeline, c: Clip) {
  const m = sourceOf(p, tl, c)
  if (!m || m.kind === 'image' || !speedOf(c)) return
  c.in = Math.max(0, c.in)
  const max = Math.floor(framesFor(tl, c, m.duration - c.in) + 1e-3)
  if (max < 1) err(`« ${m.name} » ne dure que ${m.duration.toFixed(2)} s : rien à prendre à partir de ${c.in.toFixed(2)} s.`)
  c.dur = Math.min(c.dur, max)
}
/** Lève les chevauchements entre des plans donnés dans l'ordre du récit : le suivant l'emporte sur la queue du précédent. */
function untangle(tl: Timeline, order: Clip[]) {
  const later = new Map<string, Clip[]>() // par piste, du plus tardif au plus proche
  for (let c of [...order].reverse()) {
    const live = () => c = tl.clips[c.id]
    let l = later.get(c.track), gone = false; if (!l) later.set(c.track, l = [])
    if (c.start < 0) { if (clipEnd(c) > 0) trimStart(tl, live(), 0); else gone = true }
    for (let i = l.length - 1; i >= 0 && !gone && l[i].start < clipEnd(c); i--) {
      const n = l[i]; if (c.start >= clipEnd(n)) continue
      if (n.start > c.start) trimEnd(tl, live(), n.start); else if (clipEnd(c) > clipEnd(n)) trimStart(tl, live(), clipEnd(n)); else gone = true
    }
    if (gone) { delete tl.clips[c.id]; continue }
    let k = l.length; while (k && l[k - 1].start < c.start) k--; l.splice(k, 0, c)
  }
}
/** Décale chaque bloc de `by(bloc)` images. */
function shiftBlocks(tl: Timeline, by: (b: Block) => number) {
  const lock = new Set(tl.tracks.filter(t => t.lock).map(t => t.id)), order = Object.values(bare(tl.clips)).filter(c => !lock.has(c.track)).sort((a, b) => a.start - b.start).map(c => c.id); let moved = false
  for (const b of blocksOf(tl)) { const d = by(b); if (d) for (const c of b.cs) if (!lock.has(c.track)) { tl.clips[c.id].start += d; moved = true } }
  if (moved) { const r = bare(tl.clips); untangle(tl, order.map(i => r[i])) }
}
interface Ripple { skip?: Set<string>; split?: boolean; drop?: boolean }
/** Ouvre un trou de `d` images à `f` : tout ce qui suit recule, sur toutes les pistes. L'image qui passe sur le point est coupée, une nappe reste entière. */
export function openGap(tl: Timeline, f: number, d: number, { skip, split = true }: Ripple = {}, target?: Set<string>) {
  if (split) for (const b of blocksOf(tl)) if (b.start < f && b.end > f && (b.row >= 0 || b.cs.some(c => target?.has(c.track)))) cutBlock(tl, open(tl, b), f)
  shiftBlocks(tl, b => b.start >= f && !b.cs.some(c => skip?.has(c.id)) ? d : 0)
  for (const m of tl.markers) if (m.t >= f) m.t += d
}
/** Une nappe : musique ou ambiance, son seul sans image liée. */
export const isBed = (tl: Timeline, c: Clip) => getTrack(tl, c.track).kind === 'audio' && !linked(tl, c).some(o => getTrack(tl, o.track).kind === 'video')

/** Referme [from, to[ : tout ce qui suit avance d'autant, sur toutes les pistes. Ce qui traverse l'intervalle reste en place, ce qui y commence se cale sur la coupe. `drop` retire ce qui y tient en entier (sous-titres, bruitages du passage) et le renvoie. */
export function closeGap(tl: Timeline, from: number, to: number, { skip, drop }: Ripple = {}): Clip[] {
  const d = to - from, gone: Clip[] = []; if (d <= 0) return gone
  const own = (b: Block) => b.cs.some(c => skip?.has(c.id))
  if (drop) for (const b of blocksOf(tl)) if (!own(b) && b.cs.every(c => c.start >= from && clipEnd(c) <= to && !getTrack(tl, c.track).lock)) for (const c of b.cs) { gone.push(c); delete tl.clips[c.id] }
  shiftBlocks(tl, b => own(b) ? 0 : b.start >= to ? -d : b.start > from ? from - b.start : 0)
  if (drop) tl.markers = tl.markers.filter(m => m.t <= from || m.t >= to)
  for (const m of tl.markers) if (m.t >= to) m.t -= d; else if (m.t > from) m.t = from
  return gone
}
/** Supprime un intervalle de temps et referme. Une nappe qui dépasse de l'intervalle est laissée entière, sauf si son média est dans `cut` : une voix off se coupe, une musique non. */
export function rippleRange(tl: Timeline, from: number, to: number, cut?: Set<string>) {
  if (to <= from) return
  // Les nappes se repèrent avant toute coupe : un son dont l'image vient d'être retirée passerait sinon pour une musique.
  const beds = blocksOf(tl).filter(b => b.row < 0).flatMap(b => b.cs).filter(c => (c.start < from || clipEnd(c) > to) && !cut?.has(c.media ?? '')).map(c => c.id)
  for (const t of tl.tracks) if (!t.lock) carve(tl, t.id, from, to, beds, true)
  closeGap(tl, from, to, { drop: true })
  for (const c of pick(tl, c => (c.tin || c.tout) && (c.start === from || clipEnd(c) === from))) fitFades(tl, c)
}
const mergeSpans = (s: [number, number][]) => s.sort((a, b) => a[0] - b[0]).reduce((m: [number, number][], q) => { const l = m[m.length - 1]; if (l && q[0] <= l[1]) l[1] = Math.max(l[1], q[1]); else m.push([...q]); return m }, [])
/** Retire des plans. `ripple` referme là où le récit s'interrompt, et renvoie ce qui est parti avec le passage. */
export function removeClips(tl: Timeline, ids: string[], ripple = false): Clip[] {
  const cs = withLinks(tl, ids), own = new Set(cs.map(c => c.id))
  for (const c of cs) unlocked(tl, c.track)
  const spans = ripple ? mergeSpans(blocksOf(tl, cs).filter(b => tellsStory(tl, b, own)).map(b => [b.start, b.end])) : []
  // Couper puis jeter un bout, c'est raccourcir le plan : le morceau qui reste reprend la transition du bord disparu.
  const heirs = ripple ? cs.flatMap(c => (['tin', 'tout'] as const).flatMap(k => { const o = c[k] && rest(tl, c, k === 'tin' ? 1 : -1, own); return o && !o[k] ? [{ o, k, t: c[k]! }] : [] })) : []
  for (const c of cs) delete tl.clips[c.id]
  const gone = spans.reverse().flatMap(([a, b]) => closeGap(tl, a, b, { drop: true }))
  if (spans.length) for (const { o, k, t } of heirs) if (tl.clips[o.id]) { o[k] = t; fitFades(tl, o) }
  return gone
}
/** Morceau restant du même plan, de l'autre côté d'une coupe faite dans la matière. */
function rest(tl: Timeline, c: Clip, way: 1 | -1, own: Set<string>): Clip | undefined {
  for (let a = c; ;) {
    const b = pick(tl, o => o.track === c.track && (way > 0 ? o.start === clipEnd(a) : clipEnd(o) === a.start))[0]; if (!b) return
    const [l, r] = way > 0 ? [a, b] : [b, a], s = speedOf(l), near = 1.5 * toSec(tl, 1) * Math.max(1, Math.abs(s))
    if (b.kind !== c.kind || b.media !== c.media || !c.media || speedOf(r) !== s || Math.abs(s >= 0 ? r.in - l.in - toSec(tl, l.dur) * s : l.in - r.in + toSec(tl, r.dur) * s) > near) return
    if (!own.has(b.id)) return b; a = b
  }
}
/** Referme les trous d'une piste, sauf là où une autre piste image montre quelque chose. */
export function closeGaps(tl: Timeline, track: string): number {
  const holes: [number, number][] = [], others = mergeSpans(Object.values(bare(tl.clips)).filter(c => c.track !== track && getTrack(tl, c.track).kind === 'video').map(c => [c.start, clipEnd(c)])); let e = 0
  for (const c of clipsOn(tl, track)) {
    for (const [a, b] of others) { if (b <= e || e >= c.start) continue; if (a >= c.start) break; if (a > e) holes.push([e, a]); e = Math.max(e, b) }
    if (c.start > e) holes.push([e, c.start]); e = Math.max(e, clipEnd(c))
  }
  for (const [a, b] of holes.reverse()) closeGap(tl, a, b)
  return holes.length
}
/** Fin de chaque piste. Tenue à jour pendant une longue pose, elle évite de relire tout le montage à chaque plan. */
export const trackEnds = (tl: Timeline) => { const m = new Map<string, number>(); for (const c of Object.values(bare(tl.clips))) m.set(c.track, Math.max(m.get(c.track) ?? 0, clipEnd(c))); return m }
/** Pose un plan déjà construit. */
export function place(tl: Timeline, cs: Clip[], mode: 'overwrite' | 'insert', ends?: Map<string, number>) {
  for (const c of cs) unlocked(tl, c.track)
  const start = Math.min(...cs.map(c => c.start)), d = Math.max(...cs.map(clipEnd)) - start
  if (mode === 'insert') openGap(tl, start, d, {}, new Set(cs.map(c => c.track)))
  for (const c of cs) { if (mode === 'insert' || !ends || c.start < (ends.get(c.track) ?? 0)) carve(tl, c.track, c.start, clipEnd(c), cs.map(x => x.id)); tl.clips[c.id] = c; ends?.set(c.track, Math.max(ends.get(c.track) ?? 0, clipEnd(c))) }
  if (mode === 'insert' && ends) { ends.clear(); for (const [k, v] of trackEnds(tl)) ends.set(k, v) }
}
export function moveClips(tl: Timeline, ids: string[], delta: number, trackDelta = 0, mode: 'overwrite' | 'insert' = 'overwrite') {
  let cs = withLinks(tl, ids); const main = new Set(ids), own = new Set(cs.map(c => c.id)), bs = blocksOf(tl, cs)
  const story = mode === 'insert' && bs.every(b => tellsStory(tl, b, own)), spans = mergeSpans(bs.map(b => [b.start, b.end]))
  delta = Math.max(delta, -Math.min(...(story ? spans.map(q => q[0]) : cs.map(c => c.start))))
  // Dans le récit, un plan emporte ce qui tient tout entier au-dessus de lui : ses titres, ses bruitages.
  const riders = story ? blocksOf(tl).filter(b => !b.cs.some(c => own.has(c.id)) && b.cs.every(c => !getTrack(tl, c.track).lock && spans.some(([x, y]) => c.start >= x && clipEnd(c) <= y))) : []
  for (const c of cs) {
    unlocked(tl, c.track)
    if (trackDelta && main.has(c.id)) {
      const same = tl.tracks.filter(t => t.kind === getTrack(tl, c.track).kind), i = same.findIndex(t => t.id === c.track) + trackDelta
      while (i >= tl.tracks.filter(t => t.kind === same[0].kind).length) addTrack(tl, same[0].kind)
      c.track = unlocked(tl, tl.tracks.filter(t => t.kind === same[0].kind)[Math.max(0, i)].id).id
    }
  }
  if (story) {
    const packed = (t: number) => spans.reduce((s, [x, y]) => s + Math.max(0, Math.min(t, y) - x), 0), to = spans[0][0] + delta, dest = to - packed(to), total = packed(Infinity)
    if (dest === spans[0][0] && spans.length === 1 && !trackDelta) return
    const all = [...bs, ...riders.map(b => ({ ...b, cs: open(tl, b) }))].map(b => ({ b, at: dest + packed(b.start) })); cs = all.flatMap(x => x.b.cs)
    for (const c of cs) delete tl.clips[c.id]
    for (const [x, y] of [...spans].reverse()) closeGap(tl, x, y)
    openGap(tl, dest, total)
    for (const { b, at } of all) for (const c of b.cs) { c.start += at - b.start; if (own.has(c.id)) { delete c.tin; delete c.tout } tl.clips[c.id] = c }
    untangle(tl, [...cs].sort((a, b) => a.start - b.start))
    const keep = cs.map(c => c.id); for (const c of cs) if (tl.clips[c.id]) carve(tl, c.track, c.start, clipEnd(c), keep)
    return
  }
  for (const c of cs) { c.start += delta; if (delta) { delete c.tin; delete c.tout } }
  for (const c of cs) carve(tl, c.track, c.start, clipEnd(c), cs.map(x => x.id))
}
/** Déplace un bord de n images dans la matière du plan. */
function grow(tl: Timeline, o: Clip, e: 'start' | 'end', n: number) {
  const s = speedOf(o)
  if (e === 'end') { if (s < 0) o.in -= toSec(tl, n) * -s; o.dur += n }
  else { if (s >= 0) o.in += advance(tl, o, n); o.start += n; o.dur -= n; shiftClip(tl, o, n) }
  o.in = Math.max(0, o.in)
}
/** Rogne un bord. `ripple` décale la suite, `roll` déplace la coupe avec le voisin. Renvoie le décalage réellement appliqué. */
export function trimClip(p: Project, tl: Timeline, id: string, edge: 'start' | 'end', delta: number, mode: 'normal' | 'ripple' | 'roll' = 'normal'): number {
  const c = getClip(tl, id), all = linked(tl, c), ids = new Set(all.map(o => o.id)), block = blocksOf(tl, all)[0]
  // En ripple, tout le bloc est rogné d'autant : une coupe en J ou en L garde son décalage. Un plan posé par-dessus le récit se rogne sans rien décaler.
  if (mode === 'ripple' && !tellsStory(tl, block, ids)) mode = 'normal'
  const group = mode === 'ripple' ? all : all.filter(o => edge === 'start' ? o.start === c.start : clipEnd(o) === clipEnd(c))
  let lo = -Infinity, hi = Infinity
  const pairs: [Clip, Clip | undefined][] = group.map(o => [o, edge === 'start' ? prevClip(tl, o) : nextClip(tl, o)])
  for (const [o, nb] of pairs) {
    unlocked(tl, o.track)
    const [hb, ha] = handles(p, tl, o)
    if (edge === 'start') { lo = Math.max(lo, -hb, mode === 'ripple' ? -Infinity : -o.start); hi = Math.min(hi, o.dur - 1) }
    else { lo = Math.max(lo, 1 - o.dur); hi = Math.min(hi, ha) }
    if (mode === 'roll' && nb) {
      const [nh, na] = handles(p, tl, nb)
      if (edge === 'start') { lo = Math.max(lo, 1 - nb.dur); hi = Math.min(hi, na) } else { lo = Math.max(lo, -nh); hi = Math.min(hi, nb.dur - 1) }
    } else if (mode !== 'ripple') {
      const others = clipsOn(tl, o.track).filter(x => x.id !== o.id)
      if (edge === 'start') { const b = others.filter(x => clipEnd(x) <= o.start).pop(); if (b) lo = Math.max(lo, clipEnd(b) - o.start) }
      else { const b = others.find(x => x.start >= clipEnd(o)); if (b) hi = Math.min(hi, b.start - clipEnd(o)) }
    }
  }
  const d = Math.round(Math.min(hi, Math.max(lo, delta))); if (!d) return 0
  if (mode === 'ripple') {
    for (const o of group) { grow(tl, o, edge, d); if (edge === 'start') o.start -= d }
    for (const o of group) fitFades(tl, o)
    const at = edge === 'start' ? block.start : block.end, more = edge === 'start' ? -d : d
    if (more > 0) openGap(tl, at, more, { skip: ids, split: false }); else if (edge === 'start') closeGap(tl, at, at - more, { skip: ids, drop: true }); else closeGap(tl, at + more, at, { skip: ids, drop: true })
  } else {
    for (const [o, nb] of pairs) { grow(tl, o, edge, d); if (mode === 'roll' && nb) grow(tl, nb, edge === 'start' ? 'end' : 'start', d) }
  }
  return d
}
/** Glisse le contenu d'un plan sans changer sa place. */
export function slipClip(p: Project, tl: Timeline, id: string, delta: number) {
  const cs = linked(tl, getClip(tl, id)).filter(c => (c.nest || c.media && p.media[c.media]?.kind !== 'image') && speedOf(c) !== 0); let lo = -Infinity, hi = Infinity
  // Le même glissement pour l'image et le son, borné par celui qui a le moins de matière.
  for (const c of cs) { const s = Math.abs(speedOf(c)), f = tl.fps[0] / tl.fps[1]; lo = Math.max(lo, -Math.floor(c.in / s * f + 1e-3)); hi = Math.min(hi, Math.max(0, Math.floor((sourceOf(p, tl, c)!.duration - c.in) / s * f - c.dur + 1e-3))) }
  const d = Math.min(hi, Math.max(lo, delta)); for (const c of cs) c.in = Math.max(0, c.in + toSec(tl, d) * Math.abs(speedOf(c)))
}
export function setSpeed(p: Project, tl: Timeline, id: string, speed: number, ripple = true) {
  const cs = linked(tl, getClip(tl, id)), ids = new Set(cs.map(c => c.id)), b = blocksOf(tl, cs)[0], story = tellsStory(tl, b, ids)
  if (speed === 0) { for (const c of cs) delete c.ramp; for (const c of cs) if (getTrack(tl, c.track).kind === 'audio') delete tl.clips[c.id]; else c.speed = 0; return }
  for (const c of cs) {
    const old = speedOf(c), span = c.ramp ? advance(tl, c, c.dur) : toSec(tl, c.dur) * (Math.abs(old) || 1), k = (Math.abs(old) || 1) / Math.abs(speed), flip = old * speed < 0
    // Le décalage d'une coupe en J ou en L change d'échelle avec la vitesse, et de côté à l'envers.
    c.start = Math.max(0, b.start + Math.round((flip ? b.end - clipEnd(c) : c.start - b.start) * k)); c.speed = speed; delete c.ramp
    c.dur = Math.max(1, Math.round(span / Math.abs(speed) * tl.fps[0] / tl.fps[1])); limitToSource(p, tl, c)
  }
  settle(tl, cs, b, story, ripple)
}
/** Après un changement de durée : décale la suite du récit, ou s'arrête au voisin quand le plan est posé par-dessus. */
function settle(tl: Timeline, cs: Clip[], b: Block, story: boolean, ripple: boolean) {
  const ids = new Set(cs.map(c => c.id)), end = blocksOf(tl, cs)[0].end
  if (ripple && story) { if (end > b.end) openGap(tl, b.end, end - b.end, { skip: ids, split: false }); else closeGap(tl, end, b.end, { skip: ids }) }
  // Au-dessus du récit, un plan ralenti s'arrête au suivant plutôt que de le recouvrir ou de tout décaler.
  else if (ripple) { const room = Math.min(...cs.map(c => (clipsOn(tl, c.track).find(o => !ids.has(o.id) && o.start >= b.end)?.start ?? Infinity) - clipEnd(c))); if (room < 0) for (const c of cs) trimEnd(tl, c, clipEnd(c) + room) }
  for (const c of cs) carve(tl, c.track, c.start, clipEnd(c), [...ids])
}

/** Vitesse variable. `keys` : t en images depuis le début du plan image, v de 0 à 20. `keep` : le plan garde sa durée ; sinon il garde son passage source et la suite se recale. */
export function setRamp(p: Project, tl: Timeline, id: string, keys: Key<number>[], ripple = true, keep = false) {
  const cs = linked(tl, getClip(tl, id)), ids = new Set(cs.map(c => c.id)), b = blocksOf(tl, cs)[0], story = tellsStory(tl, b, ids), v = cs.find(c => getTrack(tl, c.track).kind === 'video') ?? cs[0], t0 = v.start
  if (cs.some(c => speedOf(c) < 0)) err('Un plan à l’envers ne prend pas de vitesse variable. Remettez-le à l’endroit d’abord.'); if (cs.some(c => p.media[c.media ?? '']?.kind === 'image')) err('Une image fixe n’a pas de vitesse.')
  // Une coupe en J ou en L garde son décalage : la courbe est la même, vue depuis le début de chaque plan.
  for (const c of cs) { const span = advance(tl, c, c.dur); c.ramp = { k: keys.map(k => ({ ...k, t: k.t - (c.start - t0) })) }; delete c.speed; if (!keep) { const n = framesFor(tl, c, span); if (Number.isFinite(n)) c.dur = Math.max(1, Math.round(n)) } limitToSource(p, tl, c) }
  settle(tl, cs, b, story, ripple); for (const c of cs) carve(tl, c.track, c.start, clipEnd(c), [...ids])
}
/** Glisse un plan entre ses voisins, qui s'allongent et se raccourcissent : la durée du film ne change pas. */
export function slideClip(p: Project, tl: Timeline, id: string, delta: number): number {
  const all = linked(tl, getClip(tl, id)), own = new Set(all.map(c => c.id)); let lo = -Infinity, hi = Infinity
  const sides = all.map(c => { unlocked(tl, c.track); const a = prevClip(tl, c), z = nextClip(tl, c); return { c, a: a && !own.has(a.id) ? a : undefined, z: z && !own.has(z.id) ? z : undefined } })
  for (const { c, a, z } of sides) { lo = Math.max(lo, a ? 1 - a.dur : -(c.start - Math.max(0, ...clipsOn(tl, c.track).filter(o => clipEnd(o) <= c.start).map(clipEnd))), z ? -handles(p, tl, z)[0] : -Infinity); hi = Math.min(hi, z ? z.dur - 1 : Math.min(Infinity, ...clipsOn(tl, c.track).filter(o => o.start >= clipEnd(c)).map(o => o.start)) - clipEnd(c), a ? handles(p, tl, a)[1] : Infinity) }
  const d = Math.round(Math.min(hi, Math.max(lo, delta))); if (!d) return 0
  for (const { c, a, z } of sides) { if (a) grow(tl, a, 'end', d); if (z) grow(tl, z, 'start', d); c.start += d }
  return d
}

/** Contrôle de cohérence, utilisé par les tests et par qc_check. */
export function invariants(p: Project, tl: Timeline): string[] {
  const out: string[] = []
  for (const t of tl.tracks) { const cs = clipsOn(tl, t.id); for (let i = 1; i < cs.length; i++) if (cs[i].start < clipEnd(cs[i - 1])) out.push(`Chevauchement sur ${t.name} : ${cs[i - 1].id} / ${cs[i].id}`) }
  for (const c of Object.values(tl.clips)) {
    if (c.dur < 1 || !Number.isInteger(c.dur) || !Number.isInteger(c.start) || c.start < 0) out.push(`Durée ou position invalide : ${c.id} (${c.start}, ${c.dur})`)
    if (!tl.tracks.some(t => t.id === c.track)) out.push(`Piste absente : ${c.id}`)
    const m = c.media ? p.media[c.media] : sourceOf(p, tl, c)
    if ((c.media || c.nest) && !m) out.push(`Média absent : ${c.id}`)
    if (m && m.kind !== 'image' && !c.ramp && c.in + toSec(tl, c.dur) * Math.abs(speedOf(c)) > m.duration + 0.05) out.push(`Hors source : ${c.id}`)
  }
  return out
}
/** Écart en images entre un plan et le son qui lui est lié, quand ils viennent du même enregistrement. */
export function drift(tl: Timeline): { clip: Clip; frames: number }[] {
  const f = tl.fps[0] / tl.fps[1], out: { clip: Clip; frames: number }[] = []
  for (const b of blocksOf(tl)) { const v = b.row < 0 ? undefined : b.cs.find(c => getTrack(tl, c.track).kind === 'video' && c.media && speedOf(c) > 0); if (v) for (const a of b.cs) if (a !== v && a.media === v.media && speedOf(a) === speedOf(v) && getTrack(tl, a.track).kind === 'audio') { const n = (a.start - v.start) - (a.in - v.in) / speedOf(v) * f; if (Math.abs(n) >= 1.5) out.push({ clip: v, frames: Math.round(n) }) } }
  return out
}
export function mediaClip(m: Media, track: string, start: number, dur: number, inn: number, name?: string): Clip {
  return { id: uid('c'), kind: 'media', media: m.id, name: name ?? m.name.replace(/\.[^.]+$/, ''), track, start, dur, in: inn }
}
export const gainAt = (c: Clip, f: number) => {
  const a = c.audio; if (a?.mute) return 0
  let g = 10 ** (at(a?.gain, f, 0) / 20)
  if (a?.fadeIn && f < a.fadeIn) g *= Math.sin(Math.max(0, f) / a.fadeIn * Math.PI / 2)
  if (a?.fadeOut && f > c.dur - a.fadeOut) g *= Math.sin(Math.max(0, c.dur - f) / a.fadeOut * Math.PI / 2)
  return g
}
