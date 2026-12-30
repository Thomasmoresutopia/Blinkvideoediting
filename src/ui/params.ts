// Lecture et écriture des réglages d'un plan, avec ou sans images clés.
import { attempt, commit, get, tlOf } from '../app/store'
import { resolveParam } from '../core/commands'
import type { Clip, Mask, Shape } from '../core/types'
import { fullGrade } from '../core/grades'
import { at, clamp, isAnim } from '../core/util'

const local = (c: Clip) => clamp(get().playhead - c.start, 0, c.dur - 1)
const raw = (c: Clip, path: string): any => { const w = path.split('.'); if (w[0] === 'tf') return (c.tf as any)?.[w[1]]; if (w[0] === 'audio') return (c.audio as any)?.[w[1]]; try { const [o, p] = resolveParam(c, path, tlOf()); return o?.[p] } catch { return undefined } }
export const read = <T,>(c: Clip | undefined, path: string, def: T): T => c ? at(raw(c, path), local(c), def) : def
export const animState = (c: Clip | undefined, path: string): 'no' | 'yes' | 'here' => { if (!c) return 'no'; const v = raw(c, path); return !isAnim(v) ? 'no' : v.k.some((k: any) => k.t === local(c)) ? 'here' : 'yes' }
/** `ids` : applique la même valeur à plusieurs plans. */
export function write(c: Clip, path: string, v: any, ids: string[] = [c.id]) {
  const r = raw(c, path), key = `p:${c.id}:${path}`; if (isAnim(r)) { const t = local(c), k = [...r.k.filter((q: any) => q.t !== t), { ...(r.k.find((q: any) => q.t === t) ?? {}), t, v }]; return attempt(() => commit([['set_keyframes', { clip: c.id, param: path, keys: k.map((q: any) => ({ t: q.t, v: q.v, ...(q.e ? { ease: q.e } : {}) })) }]], { key, select: false })) }
  const p = path.split('.'), o = { key, select: false }
  if (p[0] === 'tf') return attempt(() => commit([['update_clips', { clips: ids, transform: { [p[1]]: v } }]], o)); if (p[0] === 'audio') return attempt(() => commit([['update_clips', { clips: ids, audio: { [p[1]]: v } }]], o)); if (p[0] === 'title') return attempt(() => commit([['update_clips', { clips: ids, title: { [p[1]]: v } }]], o)); if (p[0] === 'gen') return attempt(() => commit([['update_clips', { clips: ids, gen: { [p[1]]: v } }]], o))
  if (p[0] === 'graph') return attempt(() => commit([['edit_graph', { clip: c.id, update: [{ id: p[1], ...(p[2] === 'mix' ? { mix: v } : { params: { [p[2]]: v } }) }], label: 'Régler le nœud' }]], o))
  if (p[0] === 'fx') return attempt(() => commit([['update_effect', { clip: c.id, effect: p[1], ...(p[2] === 'mix' ? { mix: v } : { params: { [p[2]]: v } }) }]], o)); if (p[0] === 'grade') return attempt(() => commit([['grade', { clips: [c.id], ...(p[1] ? { node: p[1] } : {}), set: { [p[2]]: v } }]], o))
}
export function toggleKey(c: Clip, path: string, def: any) { const r = raw(c, path), t = local(c), v = at(r, t, def); let k: any[] = isAnim(r) ? r.k : []; k = k.some(q => q.t === t) ? k.filter(q => q.t !== t) : [...k, { t, v }]; attempt(() => commit([['set_keyframes', { clip: c.id, param: path, keys: k.map(q => ({ t: q.t, v: q.v, ...(q.e ? { ease: q.e } : {}) })) }]], { select: false, label: 'Image clé' })) }
export const maskOf = (c: Clip | undefined, target: string): Mask | undefined => { if (!c) return; const [k, id] = target.split(':'); return k === 'clip' ? c.mask : k === 'fx' ? c.fx?.find(e => e.id === id)?.mask : k === 'node' ? c.graph?.nodes.find(n => n.id === id)?.mask : fullGrade(tlOf(), c)?.nodes.find(n => n.id === id)?.mask }
export const setMask = (c: Clip, target: string, mask: Mask | null, key?: string) => attempt(() => commit([['set_mask', { clip: c.id, target, mask }]], { key, select: false }))
export const shapeAt = (s: Shape, t: number): Shape => ({ ...s, x: at(s.x, t, 0.5), y: at(s.y, t, 0.5), w: at(s.w, t, 0.25), h: at(s.h, t, 0.25), rot: at(s.rot, t, 0), soft: at(s.soft, t, 0.05), pts: at(s.pts, t, [] as number[][]) })
export const clipOf = (id: string) => tlOf().clips[id]
