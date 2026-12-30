// Conséquences d'une modification : la différence exacte entre deux états du projet. Rien n'est estimé ; tout est compté sur le résultat de la simulation.
import { drift } from './ops'
import type { Clip, Matte, Project, Timeline, Tracker } from './types'
import { clipEnd, fpsOf, isAnim, lane, lastFrame, shotNo, srcSpan, toSec, wordsIn } from './util'
import { nestedIn } from './nest'

export interface Ref { id: string; name: string; plan?: number; at?: number; note?: string }
export interface Impact {
  /** Images. */ duration: { before: number; after: number }
  added: Ref[]; removed: Ref[]; moved: Ref[]; trimmed: Ref[]; restyled: Ref[]
  sound: { moved: number; changed: number; desync: Ref[] }; subtitles: { shifted: number; removed: number; changed: number }; markers: { shifted: number; removed: number }
  transitions: { removed: number; changed: number; added: number }; animated: number
  compositions: Ref[]; tracking: Ref[]; nests: Ref[]; deliveries: Ref[]; words: Ref[]; held: Ref[]; gaps: Ref[]
  timelines: { created: string[]; deleted: string[] }; /** Phrases prêtes à dire. */ lines: string[]
}
const j = (x: any) => JSON.stringify(x) ?? '', keep = 60
/** Empreinte d'un montage : ce qui change l'image ou le son, rien d'autre. */
export function signOf(p: Project, tl: Timeline | undefined): string {
  if (!tl) return ''; let h = 0x811c9dc5, g = 0; const eat = (s: string) => { for (let i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); g = (Math.imul(g, 31) + s.charCodeAt(i)) | 0 } }
  for (const t of nestedIn(p, tl)) { const { markers: _, name: _n, ...r } = t as any; eat(j(r)); for (const c of Object.values(t.clips)) if (c.media) eat((p.media[c.media]?.path ?? '') + (p.media[c.media]?.rendered ?? '') + (p.media[c.media]?.space ?? '')) }
  return (h >>> 0).toString(36) + (g >>> 0).toString(36)
}
const LOOK = ['tf', 'blend', 'graph', 'fx', 'grade', 'group', 'mask', 'title', 'gen', 'follow', 'on'] as const
const uses = (c: Clip): Set<string> => { const s = new Set<string>(); if (c.follow) s.add(c.follow.tracker); const go = (o: any): void => { if (!o || typeof o !== 'object') return; for (const [k, v] of Object.entries(o)) { if (typeof v === 'string' && v && (k === 'tracker' || k === 'matte' || k === 'solve')) s.add(v); else if (typeof v === 'object') go(v) } }; go(c.graph); go(c.fx); go(c.grade); go(c.mask); return s }
const spanOf = (p: Project, id: string): { media: string; from: number; to: number; label: string } | undefined => { const t: Tracker | undefined = p.trackers[id], m: Matte | undefined = p.mattes[id], s = p.solves?.[id]; return t ? { media: t.media, from: t.from, to: t.from + t.m.length / t.fps, label: t.label } : m ? { media: m.media, from: m.from, to: m.to, label: m.label } : s ? { media: s.media, from: s.from, to: s.from + s.poses.length / s.fps, label: s.label } : undefined }
/** Suivis, détourages et caméras qui ne couvrent plus le plan qui s'en sert. */
export function uncovered(p: Project, tl: Timeline, c: Clip): string[] { if (!c.media) return []; const e = 1.5 / fpsOf(tl), a = c.in, b = c.in + srcSpan(tl, c); return [...uses(c)].flatMap(i => { const s = spanOf(p, i); return s && s.media === c.media && (a < s.from - e || b > s.to + e) ? [s.label] : [] }) }
const holes = (tl: Timeline) => { const v = tl.tracks.filter(t => t.kind === 'video' && !t.mute).flatMap(t => lane(tl, t.id)).filter(c => c.on !== false && c.kind !== 'adjustment').sort((a, b) => a.start - b.start), out: [number, number][] = []; let e = 0; for (const c of v) { if (c.start > e) out.push([e, c.start]); e = Math.max(e, clipEnd(c)) } return out }

export function impact(a: Project, b: Project, id = b.active): Impact {
  const x = a.timelines[id], y = b.timelines[id], out: Impact = { duration: { before: x ? lastFrame(x) : 0, after: y ? lastFrame(y) : 0 }, added: [], removed: [], moved: [], trimmed: [], restyled: [], sound: { moved: 0, changed: 0, desync: [] }, subtitles: { shifted: 0, removed: 0, changed: 0 }, markers: { shifted: 0, removed: 0 }, transitions: { removed: 0, changed: 0, added: 0 }, animated: 0, compositions: [], tracking: [], nests: [], deliveries: [], words: [], held: [], gaps: [], timelines: { created: Object.values(b.timelines).filter(t => !a.timelines[t.id]).map(t => t.name), deleted: Object.values(a.timelines).filter(t => !b.timelines[t.id]).map(t => t.name) }, lines: [] }
  const ref = (t: Timeline, c: Clip, note?: string): Ref => ({ id: c.id, name: c.name, plan: shotNo(t, c.id) || undefined, at: c.start, ...(note ? { note } : {}) }), add = (l: Ref[], r: Ref) => { l.push(r) }
  if (x && y && x !== y) {
    const kind = new Map([...x.tracks, ...y.tracks].map(t => [t.id, t])), sub = (c: Clip) => kind.get(c.track)?.name === 'Sous-titres' || c.kind === 'title' && !!c.title?.words, snd = (c: Clip) => kind.get(c.track)?.kind === 'audio'
    const count = (c: Clip | undefined) => (c?.tin ? 1 : 0) + (c?.tout ? 1 : 0)
    for (const c of Object.values(x.clips)) { const d = y.clips[c.id]; if (d === c) continue
      if (!d) { if (c.hold) add(out.held, ref(x, c, 'retiré')); if (sub(c)) out.subtitles.removed++; else if (!snd(c)) add(out.removed, ref(x, c)); else { out.sound.changed++; if (!c.link) add(out.removed, ref(x, c)) } out.transitions.removed += count(c); continue }
      const at = d.start !== c.start || d.track !== c.track, cut = d.dur !== c.dur || Math.abs(d.in - c.in) > 1e-4 || d.speed !== c.speed || d.media !== c.media || j(d.ramp) !== j(c.ramp), look = LOOK.some(k => c[k] !== d[k] && j(c[k]) !== j(d[k])), sound = c.audio !== d.audio && j(c.audio) !== j(d.audio)
      if (c.hold && (cut || look || sound)) add(out.held, ref(y, d, cut ? 'raccourci ou remplacé' : 'réglé'))
      if (sub(c)) { if (cut || look) out.subtitles.changed++; else if (at) out.subtitles.shifted++ } else if (snd(c)) { if (cut || sound) out.sound.changed++; if (at && !cut) out.sound.moved++; if (!c.link) { if (cut) add(out.trimmed, ref(y, d)); else if (at) add(out.moved, ref(y, d)) } }
      else { if (cut) add(out.trimmed, ref(y, d, `${toSec(y, d.dur - c.dur) >= 0 ? '+' : '−'}${Math.abs(toSec(y, d.dur - c.dur)).toFixed(2).replace('.', ',')} s`)); else if (at) add(out.moved, ref(y, d)); if (look) add(out.restyled, ref(y, d)) }
      for (const k of ['tin', 'tout'] as const) { if (c[k] && !d[k]) out.transitions.removed++; else if (!c[k] && d[k]) out.transitions.added++; else if (c[k] && j(c[k]) !== j(d[k])) out.transitions.changed++ }
      if (cut && [d.tf, d.fx, d.grade, d.graph, d.title, d.gen, d.mask, d.audio].some(o => o && j(o).includes('"k":[{'))) out.animated++
      if (cut) { const was = new Set(uncovered(a, x, c)); for (const l of uncovered(b, y, d)) if (!was.has(l)) add(out.tracking, ref(y, d, l)) }
    }
    for (const d of Object.values(y.clips)) if (!x.clips[d.id]) { if (sub(d)) out.subtitles.changed++; else if (!snd(d) || !d.link) add(out.added, ref(y, d)); else out.sound.changed++; out.transitions.added += count(d); for (const l of uncovered(b, y, d)) add(out.tracking, ref(y, d, l)) }
    const mk = new Map(y.markers.map(m => [m.id, m])); for (const m of x.markers) { const n = mk.get(m.id); if (!n) out.markers.removed++; else if (n.t !== m.t) out.markers.shifted++ }
    const old = new Set(drift(x).map(d => d.clip.id)); for (const d of drift(y)) if (!old.has(d.clip.id)) add(out.sound.desync, ref(y, d.clip, `${d.frames > 0 ? '+' : '−'}${Math.abs(d.frames)} images`))
    // Un mot dont le plan ne montre plus que la moitié : la coupe tombe dans la parole.
    const edge = (p: Project, t: Timeline, c: Clip) => { const m = c.media ? p.media[c.media] : undefined; if (!m?.transcript || c.speed && c.speed !== 1 || c.ramp) return []; const s = c.in, e = c.in + srcSpan(t, c); return wordsIn(t, m, { ...c, in: Math.max(0, s - 1), dur: c.dur + Math.round(2 * fpsOf(t)) }).filter(w => w.t < s - 0.06 && w.t + Math.min(w.d, 0.6) > s + 0.08 || w.t < e - 0.08 && w.t + Math.min(w.d, 0.6) > e + 0.1).map(w => w.w.trim()) }
    for (const d of Object.values(y.clips)) { if (!snd(d)) continue; const c = x.clips[d.id]; if (c && c.in === d.in && c.dur === d.dur) continue; const was = c ? edge(a, x, c) : []; for (const w of edge(b, y, d)) if (!was.includes(w)) add(out.words, ref(y, d, w)) }
    const h0 = new Set(holes(x).map(q => q[1] - q[0])); for (const [s, e] of holes(y)) if (!h0.has(e - s)) add(out.gaps, { id: '', name: 'trou', at: s, note: `${toSec(y, e - s).toFixed(2).replace('.', ',')} s` })
    for (const t of Object.values(b.timelines)) if (t.id !== id && Object.values(t.clips).some(c => c.nest === id)) out.nests.push({ id: t.id, name: t.name })
  }
  for (const [i, m] of Object.entries(b.media)) { const o = a.media[i]; if (m.comp && o && o.comp !== m.comp && j(o.comp) !== j(m.comp)) out.compositions.push({ id: i, name: m.name }) }
  for (const d of b.film?.deliveries ?? []) { const t = b.timelines[d.timeline]; if (d.sign === signOf(a, a.timelines[d.timeline]) && d.sign !== signOf(b, t)) out.deliveries.push({ id: d.id, name: d.name, note: d.format }) }
  out.lines = say(out, y ?? x); return out
}
const n = (k: number, one: string, many: string) => `${k} ${k > 1 ? many : one}`
/** Les conséquences en phrases courtes, les plus graves d'abord. */
export function say(i: Impact, tl?: Timeline): string[] {
  const L: string[] = [], d = i.duration.after - i.duration.before, s = (f: number) => tl ? (f / fpsOf(tl)).toFixed(1).replace('.', ',') : String(f)
  if (i.held.length) L.push(`${n(i.held.length, 'plan protégé touché', 'plans protégés touchés')}`)
  if (d) L.push(`Film ${d < 0 ? 'raccourci' : 'allongé'} de ${s(Math.abs(d))} s, soit ${s(i.duration.after)} s`)
  if (i.removed.length) L.push(n(i.removed.length, 'plan retiré', 'plans retirés')); if (i.added.length) L.push(n(i.added.length, 'plan ajouté', 'plans ajoutés')); if (i.trimmed.length) L.push(n(i.trimmed.length, 'plan recoupé', 'plans recoupés')); if (i.moved.length) L.push(n(i.moved.length, 'plan déplacé', 'plans déplacés')); if (i.restyled.length) L.push(n(i.restyled.length, 'plan réglé autrement', 'plans réglés autrement'))
  if (i.words.length) L.push(`${n(i.words.length, 'mot coupé', 'mots coupés')} : « ${[...new Set(i.words.map(w => w.note))].slice(0, 4).join(' », « ')} »`); if (i.sound.desync.length) L.push(n(i.sound.desync.length, 'son décalé de son image', 'sons décalés de leur image')); if (i.gaps.length) L.push(n(i.gaps.length, 'trou d’image', 'trous d’image'))
  if (i.sound.changed) L.push(n(i.sound.changed, 'son modifié', 'sons modifiés')); if (i.subtitles.removed) L.push(n(i.subtitles.removed, 'sous-titre retiré', 'sous-titres retirés')); if (i.subtitles.shifted) L.push(n(i.subtitles.shifted, 'sous-titre décalé', 'sous-titres décalés')); if (i.subtitles.changed) L.push(n(i.subtitles.changed, 'sous-titre modifié ou ajouté', 'sous-titres modifiés ou ajoutés'))
  const t = i.transitions; if (t.removed) L.push(n(t.removed, 'transition retirée', 'transitions retirées')); if (t.changed) L.push(n(t.changed, 'transition modifiée', 'transitions modifiées')); if (t.added) L.push(n(t.added, 'transition ajoutée', 'transitions ajoutées'))
  if (i.markers.removed) L.push(n(i.markers.removed, 'repère retiré', 'repères retirés')); if (i.markers.shifted) L.push(n(i.markers.shifted, 'repère décalé', 'repères décalés')); if (i.animated) L.push(n(i.animated, 'plan animé recoupé, animation à revoir', 'plans animés recoupés, animations à revoir'))
  if (i.tracking.length) L.push(n(i.tracking.length, 'suivi ou détourage ne couvre plus son plan', 'suivis ou détourages ne couvrent plus leur plan')); if (i.compositions.length) L.push(n(i.compositions.length, 'composition à recalculer', 'compositions à recalculer')); if (i.nests.length) L.push(`Change aussi dans ${i.nests.map(x => `« ${x.name} »`).slice(0, 3).join(', ')}`)
  if (i.deliveries.length) L.push(n(i.deliveries.length, 'export devenu ancien', 'exports devenus anciens')); if (i.timelines.created.length) L.push(`Nouvelle timeline : ${i.timelines.created.map(x => `« ${x} »`).join(', ')}`); if (i.timelines.deleted.length) L.push(`Timeline supprimée : ${i.timelines.deleted.map(x => `« ${x} »`).join(', ')}`)
  return L
}
/** Version réduite pour un message ou un journal : les comptes, et les premiers plans de chaque liste. */
export const brief = (i: Impact) => ({ summary: i.lines, duration_frames: i.duration, ...Object.fromEntries((['added', 'removed', 'trimmed', 'moved', 'restyled', 'words', 'tracking', 'held', 'gaps', 'compositions', 'deliveries'] as const).filter(k => i[k].length).map(k => [k, { count: i[k].length, first: i[k].slice(0, 6) }])) })
/** Une liste de mille plans n'apprend rien de plus que ses premiers éléments : le reste ne va pas dans le fichier du projet. */
export function trim(i: Impact): Impact { const o: any = { ...i }; for (const k of ['added', 'removed', 'moved', 'trimmed', 'restyled', 'compositions', 'tracking', 'nests', 'deliveries', 'words', 'held', 'gaps']) o[k] = o[k].slice(0, keep); return o }
/** Une modification est lourde quand elle retire ou recoupe une bonne part de ce qui était monté. */
export function heavy(i: Impact, tl: Timeline | undefined): string | null {
  if (!tl) return null; const total = lane2(tl), hit = i.removed.length + i.trimmed.length; if (i.held.length) return 'elle touche un plan protégé'
  if (total >= 4 && i.removed.length >= Math.max(3, total * 0.2)) return `elle retire ${i.removed.length} plans sur ${total}`; if (total >= 8 && hit >= Math.max(8, total * 0.4)) return `elle recoupe ou retire ${hit} plans sur ${total}`; if (i.duration.before && total >= 4 && i.duration.after < i.duration.before * 0.7) return 'elle raccourcit le film de plus de 30 %'; if (i.timelines.deleted.length) return 'elle supprime une timeline'; return null
}
const lane2 = (tl: Timeline) => tl.tracks.filter(t => t.kind === 'video' && t.name !== 'Sous-titres').reduce((s, t) => s + lane(tl, t.id).length, 0)
void isAnim
