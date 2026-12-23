// Opérations de montage élémentaires. Toutes travaillent sur un brouillon Immer et gardent la timeline cohérente :
// deux plans d'une même piste ne se chevauchent jamais, et les plans liés (image + son) bougent ensemble.
import type { Clip, Media, Project, Timeline, Track } from './types'
import { at, clipEnd, clipsOn, isAnim, nextClip, prevClip, speedOf, toSec, uid } from './util'

/** Erreur destinée à l'utilisateur ou à l'agent, avec de quoi se corriger. */
export class EditError extends Error { name = 'EditError' }
export const err = (m: string): never => { throw new EditError(m) }

export function getClip(tl: Timeline, id: string): Clip { return tl.clips[id] ?? err(`Plan introuvable : ${id}. Appelez get_timeline pour voir les identifiants.`) }
export function getTrack(tl: Timeline, id: string): Track {
  return tl.tracks.find(t => t.id === id || t.name.toLowerCase() === id.toLowerCase()) ?? err(`Piste introuvable : ${id}. Pistes : ${tl.tracks.map(t => t.name).join(', ')}.`)
}
export function linked(tl: Timeline, c: Clip): Clip[] { return c.link ? Object.values(tl.clips).filter(o => o.link === c.link) : [c] }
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
  !Object.values(tl.clips).some(c => c.track === track && !ignore.includes(c.id) && c.start < to && clipEnd(c) > from)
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
const animated = (c: Clip) => [c.tf, c.fx, c.grade, c.mask, c.title, c.gen, c.audio]

/** Coupe un plan à l'image f (timeline). Les images clés sont conservées des deux côtés. */
export function splitClip(tl: Timeline, c: Clip, f: number, link?: string): Clip | null {
  if (f <= c.start || f >= clipEnd(c)) return null
  const off = f - c.start, right: Clip = JSON.parse(JSON.stringify(c))
  right.id = uid('c'); right.start = f; right.dur = c.dur - off
  for (const o of animated(right)) shiftKeys(o, -off)
  const s = speedOf(c)
  if (s >= 0) right.in = c.in + toSec(tl, off) * s
  else c.in = c.in + toSec(tl, c.dur - off) * -s
  if (right.title?.words) right.title.words = right.title.words.map(w => ({ ...w, t: w.t - toSec(tl, off) }))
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
export function splitAt(tl: Timeline, f: number, ids?: string[]): Clip[] {
  const pool = ids ? withLinks(tl, ids) : Object.values(tl.clips).filter(c => !getTrack(tl, c.track).lock)
  const links = new Map<string, string>(), out: Clip[] = []
  for (const c of pool) {
    if (c.link && !links.has(c.link)) links.set(c.link, uid('l'))
    const r = splitClip(tl, c, f, c.link && links.get(c.link)); if (r) out.push(r)
  }
  return out
}
/** Vide l'intervalle [from, to[ d'une piste. */
export function carve(tl: Timeline, track: string, from: number, to: number, ignore: string[] = []) {
  for (const c of clipsOn(tl, track)) {
    if (ignore.includes(c.id) || c.start >= to || clipEnd(c) <= from) continue
    if (c.start < from && clipEnd(c) > to) { splitClip(tl, c, to, c.link && uid('l')); trimEnd(tl, c, from) }
    else if (c.start < from) trimEnd(tl, c, from)
    else if (clipEnd(c) > to) trimStart(tl, c, to)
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
  if (s >= 0) c.in += toSec(tl, d) * s
  c.start += d; c.dur -= d; delete c.tin
  for (const o of animated(c)) shiftKeys(o, -d)
  if (c.title?.words) c.title.words = c.title.words.map(w => ({ ...w, t: w.t - toSec(tl, d) }))
}
/** Images de source disponibles avant et après la partie utilisée. */
export function handles(p: Project, tl: Timeline, c: Clip): [number, number] {
  const m = c.media ? p.media[c.media] : undefined
  if (!m || m.kind === 'image' || speedOf(c) === 0) return [Infinity, Infinity]
  const s = Math.abs(speedOf(c)), f = tl.fps[0] / tl.fps[1]
  const a = Math.floor(c.in / s * f + 1e-3), b = Math.floor((m.duration - c.in) / s * f - c.dur + 1e-3)
  return speedOf(c) >= 0 ? [a, b] : [b, a]
}
export function limitToSource(p: Project, tl: Timeline, c: Clip) {
  const m = c.media ? p.media[c.media] : undefined
  if (!m || m.kind === 'image' || !speedOf(c)) return
  c.in = Math.max(0, c.in)
  const max = Math.floor((m.duration - c.in) / Math.abs(speedOf(c)) * tl.fps[0] / tl.fps[1] + 1e-3)
  if (max < 1) err(`« ${m.name} » ne dure que ${m.duration.toFixed(2)} s : rien à prendre à partir de ${c.in.toFixed(2)} s.`)
  c.dur = Math.min(c.dur, max)
}
/** Ouvre un trou de `d` images à `f` sur toutes les pistes déverrouillées, sauf les nappes non liées qui couvrent le point. */
export function openGap(tl: Timeline, f: number, d: number) {
  for (const t of tl.tracks) {
    if (t.lock) continue
    for (const c of clipsOn(tl, t.id)) {
      if (c.start >= f) continue
      if (clipEnd(c) > f && !isBed(tl, c)) splitClip(tl, c, f, c.link && c.link + '+')
    }
  }
  for (const t of tl.tracks) if (!t.lock && !clipsOn(tl, t.id).some(c => c.start < f && clipEnd(c) > f))
    for (const c of clipsOn(tl, t.id)) if (c.start >= f) c.start += d
  for (const m of tl.markers) if (m.t >= f) m.t += d
}
/** Une nappe : musique ou ambiance, son seul sans image liée. */
export const isBed = (tl: Timeline, c: Clip) => getTrack(tl, c.track).kind === 'audio' && linked(tl, c).length < 2

/** Referme [from, to[ : les plans suivants avancent, sauf sur les pistes occupées par une nappe qui traverse l'intervalle. */
export function closeGap(tl: Timeline, from: number, to: number) {
  const d = to - from
  for (const t of tl.tracks) {
    if (t.lock || !isFree(tl, t.id, from, to)) continue
    for (const c of clipsOn(tl, t.id)) if (c.start >= to) c.start -= d
  }
  tl.markers = tl.markers.filter(m => m.t < from || m.t >= to)
  for (const m of tl.markers) if (m.t >= to) m.t -= d
}
/** Supprime un intervalle de temps et referme. Les nappes sont laissées en place, sauf celles dont le média est dans `cut` : une voix off se coupe, une musique non. */
export function rippleRange(tl: Timeline, from: number, to: number, cut?: Set<string>) {
  if (to <= from) return
  for (const t of tl.tracks) {
    if (t.lock) continue
    if (clipsOn(tl, t.id).some(c => c.start < to && clipEnd(c) > from && isBed(tl, c) && !cut?.has(c.media ?? ''))) continue
    carve(tl, t.id, from, to)
  }
  closeGap(tl, from, to)
}
export function removeClips(tl: Timeline, ids: string[], ripple = false) {
  const cs = withLinks(tl, ids)
  for (const c of cs) unlocked(tl, c.track)
  const spans = cs.map(c => [c.start, clipEnd(c)] as [number, number]).sort((a, b) => a[0] - b[0])
  for (const c of cs) delete tl.clips[c.id]
  if (!ripple) return
  const merged: [number, number][] = []
  for (const s of spans) { const l = merged[merged.length - 1]; if (l && s[0] <= l[1]) l[1] = Math.max(l[1], s[1]); else merged.push([...s]) }
  for (const [a, b] of merged.reverse()) closeGap(tl, a, b)
}
/** Pose un plan déjà construit. */
export function place(tl: Timeline, cs: Clip[], mode: 'overwrite' | 'insert') {
  for (const c of cs) unlocked(tl, c.track)
  const start = Math.min(...cs.map(c => c.start)), d = Math.max(...cs.map(clipEnd)) - start
  if (mode === 'insert') openGap(tl, start, d)
  for (const c of cs) { carve(tl, c.track, c.start, clipEnd(c), cs.map(x => x.id)); tl.clips[c.id] = c }
}
export function moveClips(tl: Timeline, ids: string[], delta: number, trackDelta = 0, mode: 'overwrite' | 'insert' = 'overwrite') {
  const cs = withLinks(tl, ids), main = new Set(ids)
  const min = Math.min(...cs.map(c => c.start)); delta = Math.max(delta, -min)
  for (const c of cs) {
    unlocked(tl, c.track)
    if (trackDelta && main.has(c.id)) {
      const same = tl.tracks.filter(t => t.kind === getTrack(tl, c.track).kind), i = same.findIndex(t => t.id === c.track) + trackDelta
      while (i >= tl.tracks.filter(t => t.kind === same[0].kind).length) addTrack(tl, same[0].kind)
      c.track = unlocked(tl, tl.tracks.filter(t => t.kind === same[0].kind)[Math.max(0, i)].id).id
    }
  }
  if (mode === 'insert') {
    const spans = cs.map(c => ({ c, s: c.start })), lo = Math.min(...cs.map(c => c.start)), hi = Math.max(...cs.map(clipEnd))
    for (const c of cs) delete tl.clips[c.id]
    closeGap(tl, lo, hi)
    let dest = lo + delta; if (dest >= hi) dest -= hi - lo
    dest = Math.max(0, dest)
    openGap(tl, dest, hi - lo)
    for (const { c, s } of spans) { c.start = dest + s - lo; delete c.tin; delete c.tout; tl.clips[c.id] = c }
    return
  }
  for (const c of cs) { c.start += delta; if (delta) { delete c.tin; delete c.tout } }
  for (const c of cs) carve(tl, c.track, c.start, clipEnd(c), cs.map(x => x.id))
}
/** Rogne un bord. `ripple` décale la suite, `roll` déplace la coupe avec le voisin. Renvoie le décalage réellement appliqué. */
export function trimClip(p: Project, tl: Timeline, id: string, edge: 'start' | 'end', delta: number, mode: 'normal' | 'ripple' | 'roll' = 'normal'): number {
  const c = getClip(tl, id), group = linked(tl, c).filter(o => edge === 'start' ? o.start === c.start : clipEnd(o) === clipEnd(c))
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
  const cutAt = edge === 'start' ? c.start : clipEnd(c)
  const grow = (o: Clip, e: 'start' | 'end', n: number) => {
    const s = speedOf(o)
    if (e === 'end') { if (s < 0) o.in -= toSec(tl, n) * -s; o.dur += n }
    else { if (s >= 0) o.in += toSec(tl, n) * s; o.start += n; o.dur -= n; for (const a of animated(o)) shiftKeys(a, -n) }
    o.in = Math.max(0, o.in)
  }
  if (mode === 'ripple') {
    const ids = new Set(group.map(o => o.id)), change = edge === 'start' ? -d : d
    if (edge === 'end') { if (change < 0) shiftAfter(tl, cutAt, change, ids, cutAt + change); else shiftAfter(tl, cutAt, change, ids, cutAt) }
    for (const o of group) { grow(o, edge, d); if (edge === 'start') o.start -= d }
    if (edge === 'start') shiftAfter(tl, cutAt + 1, change, ids, cutAt + 1)
  } else {
    for (const [o, nb] of pairs) { grow(o, edge, d); if (mode === 'roll' && nb) grow(nb, edge === 'start' ? 'end' : 'start', d) }
  }
  return d
}
function shiftAfter(tl: Timeline, f: number, d: number, skip: Set<string>, freeFrom: number) {
  for (const t of tl.tracks) {
    if (t.lock) continue
    const own = clipsOn(tl, t.id).some(c => skip.has(c.id))
    const later = clipsOn(tl, t.id).filter(c => c.start >= f && !skip.has(c.id))
    if (!own && clipsOn(tl, t.id).some(c => c.start < f && clipEnd(c) > f)) continue
    if (d < 0 && !own && !isFree(tl, t.id, Math.min(freeFrom, f), f)) continue
    for (const c of later) c.start = Math.max(0, c.start + d)
  }
  for (const m of tl.markers) if (m.t >= f) m.t = Math.max(0, m.t + d)
}
/** Glisse le contenu d'un plan sans changer sa place. */
export function slipClip(p: Project, tl: Timeline, id: string, delta: number) {
  for (const c of linked(tl, getClip(tl, id))) {
    const [a, b] = handles(p, tl, c), d = Math.min(b, Math.max(-a, delta))
    if (isFinite(d)) c.in = Math.max(0, c.in + toSec(tl, d) * Math.abs(speedOf(c)))
  }
}
export function setSpeed(p: Project, tl: Timeline, id: string, speed: number, ripple = true, keepDur = false) {
  for (const c of linked(tl, getClip(tl, id))) {
    const old = speedOf(c), end = clipEnd(c)
    if (speed === 0) { if (getTrack(tl, c.track).kind === 'audio') { delete tl.clips[c.id]; continue } c.speed = 0; continue }
    const span = old ? toSec(tl, c.dur) * Math.abs(old) : toSec(tl, c.dur)
    c.speed = speed
    if (!keepDur) c.dur = Math.max(1, Math.round(span / Math.abs(speed) * tl.fps[0] / tl.fps[1]))
    limitToSource(p, tl, c)
    const d = clipEnd(c) - end
    if (d > 0) { if (ripple) shiftAfterTrack(tl, c, end, d); else carve(tl, c.track, end, clipEnd(c), [c.id]) }
    else if (d < 0 && ripple) shiftAfterTrack(tl, c, end, d)
  }
}
function shiftAfterTrack(tl: Timeline, c: Clip, f: number, d: number) { for (const o of clipsOn(tl, c.track)) if (o.id !== c.id && o.start >= f) o.start += d }

/** Contrôle de cohérence, utilisé par les tests et par qc_check. */
export function invariants(p: Project, tl: Timeline): string[] {
  const out: string[] = []
  for (const t of tl.tracks) { const cs = clipsOn(tl, t.id); for (let i = 1; i < cs.length; i++) if (cs[i].start < clipEnd(cs[i - 1])) out.push(`Chevauchement sur ${t.name} : ${cs[i - 1].id} / ${cs[i].id}`) }
  for (const c of Object.values(tl.clips)) {
    if (c.dur < 1 || !Number.isInteger(c.dur) || !Number.isInteger(c.start) || c.start < 0) out.push(`Durée ou position invalide : ${c.id} (${c.start}, ${c.dur})`)
    if (!tl.tracks.some(t => t.id === c.track)) out.push(`Piste absente : ${c.id}`)
    const m = c.media && p.media[c.media]
    if (c.media && !m) out.push(`Média absent : ${c.id}`)
    if (m && m.kind !== 'image' && c.in + toSec(tl, c.dur) * Math.abs(speedOf(c)) > m.duration + 0.05) out.push(`Hors source : ${c.id}`)
  }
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
