// La vue de la timeline : où l'on regarde dans le film, et de combien on zoome. L'interface, la voix et l'agent passent par ici.
import { clamp, clipEnd, lastFrame, tc } from '../core/util'
import { fitTo, hold, least, MOST, places, reveal, whole, zoomAt, type Place, type View } from '../core/view'
import { current, get, seek, seeks, set, tlOf, useStore } from './store'

/** Un geste tient la timeline : elle ne bouge que par lui. */
export const gripped = { on: false }
/** Pendant la lecture, regarder ailleurs suspend le suivi jusqu'à ce que la tête revienne à l'écran, ou qu'on la déplace. */
let away = false
/** Vue quittée pour voir tout le film. */
let back: View | null = null
const size = () => ({ w: get().span || 1000, d: lastFrame(tlOf()) }), seen = (): View => ({ x0: get().x0, z: get().zoom })
const headIn = (s = get()) => { const px = (s.playhead - s.x0) * s.zoom; return px >= 0 && px <= (s.span || 1000) }
export const setView = (v: View) => { const { w, d } = size(), z = clamp(v.z, least(w, d), MOST); set({ zoom: z, x0: hold(v.x0, z, w, d), fit: false }); away = get().playing && !headIn() }
export const pan = (px: number) => { const v = seen(), { w, d } = size(), x0 = hold(v.x0 + px / v.z, v.z, w, d); if (x0 !== v.x0) setView({ z: v.z, x0 }) }
/** Écran suivant ou précédent, avec un peu de recouvrement. */
export const pageBy = (dir: 1 | -1) => pan(dir * size().w * 0.85)
/** Zoome autour d'un point, sinon autour de la tête de lecture si elle se voit, sinon du milieu. */
export function zoomBy(k: number, px?: number) { const { w, d } = size(), v = seen(); if (d) setView(zoomAt(v, k, px ?? (headIn() ? (get().playhead - v.x0) * v.z : w / 2), w, d)) }
export function showAll() { const { w, d } = size(); if (!get().fit) back = seen(); set({ fit: true, x0: 0, ...(d ? { zoom: whole(w, d) } : {}) }) }
/** Rend la vue d'avant « tout voir ». */
export function showBack() { if (!get().fit || !back) return false; setView(back); return true }
export const toggleAll = () => { if (!showBack()) showAll() }
export const showRange = (a: number, b: number) => { const { w, d } = size(); setView(fitTo(a, b, w, d)) }
/** Cadre la sélection, sinon le passage marqué, sinon le plan sous la tête de lecture. */
export function showSelection() { const s = get(), tl = tlOf(s), l = s.selection.map(i => tl.clips[i]).filter(Boolean), c = current(s); if (l.length) showRange(Math.min(...l.map(x => x.start)), Math.max(...l.map(clipEnd))); else if (s.inOut) showRange(...s.inOut); else if (c) showRange(c.start, clipEnd(c)); else return false; return true }
/** Va à un endroit trouvé par `places`. Un plan trop étroit pour être reconnu est agrandi. */
export function goTo(p: Place) { set({ selection: p.clip ? [p.clip] : [], goto: false }); seek(p.at); if (p.clip && p.end !== undefined && (p.end - p.at) * get().zoom < 24) showRange(p.at - (p.end - p.at) * 3, p.end + (p.end - p.at) * 3) }
export const find = (q: string, max?: number) => places(tlOf(), q, max)
/** Partie du film à l'écran. */
export function visible() { const s = get(), tl = tlOf(s), { w, d } = size(), from = Math.round(s.x0), to = Math.round(Math.min(d, s.x0 + w / s.zoom)); return { from, to, from_tc: tc(tl, from), to_tc: tc(tl, to), whole_film: from === 0 && to >= d } }

/** Ramène la tête de lecture à l'écran si elle en est sortie. */
function follow() { const s = get(), x = reveal({ x0: s.x0, z: s.zoom }, s.playhead, s.span); if (x !== null) set({ x0: hold(x, s.zoom, s.span, lastFrame(tlOf(s))) }) }

/** Chaque timeline retrouve sa vue : ouvrir un sous-montage puis en sortir ne perd pas l'endroit où l'on travaillait. */
const views = new Map<string, View & { fit: boolean }>(), nameOf = (p: { id: string; active: string }) => `${p.id}/${p.active}`
useStore.subscribe((s, o) => {
  const a = nameOf(s.project), b = nameOf(o.project)
  if (a !== b) { views.set(b, { x0: o.x0, z: o.zoom, fit: o.fit }); if (views.size > 60) views.delete(views.keys().next().value!); const v = views.get(a), d = lastFrame(tlOf(s)); back = null; away = false; set(v && !v.fit ? { x0: v.x0, zoom: v.z, fit: false } : { x0: 0, fit: true, ...(d ? { zoom: whole(s.span || 1000, d) } : {}) }); return }
  if (s.playing !== o.playing) away = false
  if (s.playhead === o.playhead || gripped.on || s.fit) return
  if (s.playing) { const w = s.span || 1000, px = (s.playhead - s.x0) * s.zoom; if (px >= 0 && px <= w - 40) away = false; else if (!away) set({ x0: hold(s.playhead - 40 / s.zoom, s.zoom, w, lastFrame(tlOf(s))) }) }
  else follow()
})
// Une touche ou un ordre qui vise l'image où l'on est déjà y ramène aussi la vue.
seeks.add(() => { away = false; if (!gripped.on && !get().playing && !get().fit) follow() })
if (typeof window !== 'undefined') addEventListener('timeline', e => { const k = (e as CustomEvent).detail; if (k === 'all') showAll(); else zoomBy(k === 'in' ? 1.8 : 1 / 1.8) })
