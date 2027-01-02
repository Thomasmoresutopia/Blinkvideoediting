// Trucages qui gardent la prise de vue : rééclairer, changer le décor, et n'accepter d'une IA que ce qui devait changer. L'écran et l'agent appellent les mêmes fonctions.
import { range, ready, track, vclip } from '../agent/tools'
import { rank, type KeepReport } from '../core/keep'
import { bright, mean, noise } from '../core/plate'
import type { Clip, Matte, Media } from '../core/types'
import { clipEnd, speedOf, uid } from '../core/util'
import { LAMPS, LIGHTS, lighting, sunWords } from '../engine/studio'
import { callUntil } from './native'
import { player } from './player'
import { addMedia, commit, get, resource, tlOf } from './store'

const bad = (m: string): never => { throw new Error(m) }, r = (v: number, d = 3) => +v.toFixed(d)
type Ctx = { turn?: string; signal?: AbortSignal }
const by = (c: Ctx) => ({ by: c.turn ? 'agent' as const : 'user' as const, turn: c.turn, select: false })
const known = (id: string | undefined, m: Media): Matte | undefined => { if (!id) return; const x = get().project.mattes[id] ?? bad(`Matte inconnu : ${id}.`); if (x.kind !== 'object') bad('Il faut un détourage (segment_object), pas une profondeur.'); if (x.media !== m.id) bad('Ce détourage appartient à un autre média.'); return x }

/** Calcule le relief d'un plan, ou reprend celui qui le couvre déjà. */
export async function analyzeSurface(id: string | undefined, fine: 'rapide' | 'fin' = 'fin', signal?: AbortSignal, again = false) {
  const c = vclip(id), { m, r: q } = range(c, 0.1), have = Object.values(get().project.mattes).findLast(x => x.kind === 'relief' && x.media === m.id && x.from <= q.from + 0.12 && x.to >= q.to - 0.12)
  if (have?.relief && !again) return { clip: c.id, matte: have.id, reused: true, original_light: sunWords(have.relief.sun, have.relief.sure) }
  const o = await callUntil(signal, 'ai.surface', m, q, fine), mid = uid('mt'); resource(p => { p.mattes[mid] = { id: mid, media: m.id, label: `Relief ${m.name}`, kind: 'relief', path: o.path, from: o.from, to: o.to, fps: o.fps, width: o.width, height: o.height, relief: o.relief } })
  return { clip: c.id, matte: mid, reused: undefined, original_light: sunWords(o.relief.sun, o.relief.sure) }
}

export interface Lamp { x?: number; y?: number; front?: number; power?: number; color?: string; soft?: number }
export interface RelightOpts { clip?: string; look?: string; mirror?: boolean; key?: Lamp; fill?: Lamp; rim?: Lamp; ambient?: number; flatten?: number; shadows?: number; shine?: number; falloff?: number; relief?: number; matte?: string; quality?: 'rapide' | 'fin' }
/** Rééclaire un plan : relief au besoin, éclairage de départ, puis réglages donnés. Relancé, il règle l'effet déjà posé. */
export async function relight(o: RelightOpts, c: Ctx = {}) {
  const k = vclip(o.clip), { m } = range(k, 0.1), subject = known(o.matte, m), was = k.fx?.find(e => e.type === 'studio'), doubts: string[] = []
  const params: Record<string, any> = o.look || !was ? lighting(o.look ?? 'portrait', o.mirror) ?? bad(`Éclairage inconnu : ${o.look}. Éclairages : ${LIGHTS.map(l => l.id).join(', ')}.`) : {}
  const from = (id: string) => ({ ...(was?.params ?? {}), ...params } as any)[id]
  for (const l of LAMPS) { const q = o[l.id]; if (!q) continue; if (q.x !== undefined || q.y !== undefined) { const p = from(`${l.id}_at`) ?? l.at; params[`${l.id}_at`] = [q.x ?? p[0], q.y ?? p[1]] } if (q.front !== undefined) params[`${l.id}_front`] = q.front; if (q.power !== undefined) params[l.id] = q.power; if (q.color) params[`${l.id}_color`] = q.color; if (q.soft !== undefined) params[`${l.id}_soft`] = q.soft }
  for (const q of ['ambient', 'flatten', 'shadows', 'shine', 'falloff', 'relief'] as const) if (o[q] !== undefined) params[q] = o[q]
  const s = await analyzeSurface(k.id, o.quality, c.signal), now = vclip(k.id), fx = now.fx?.find(e => e.type === 'studio'), mask = subject ? { matte: subject.id, feather: 2 } : undefined
  if (s.original_light.sure < 0.15) doubts.push('La lumière du tournage n’a pas de direction nette : il y a peu d’ombres à gommer.')
  const done = fx ? commit([['update_effect', { clip: k.id, effect: fx.id, params }], ...(mask ? [['set_mask', { clip: k.id, target: `fx:${fx.id}`, mask }] as [string, any]] : [])], { ...by(c), label: 'Régler l’éclairage' }) : commit([['add_effect', { clips: [k.id], type: 'studio', params, ...(mask ? { mask } : {}) }]], { ...by(c), label: `Rééclairer « ${k.name} »` })
  const e = tlOf().clips[k.id].fx!.find(q => q.type === 'studio')!; void done
  return { clip: k.id, effect: e.id, relief: s.matte, original_light: s.original_light, lamps: Object.fromEntries(LAMPS.map(l => [l.id, { power: e.params[l.id], at: e.params[`${l.id}_at`], front: e.params[`${l.id}_front`], color: e.params[`${l.id}_color`], soft: e.params[`${l.id}_soft`] }])), ambient: e.params.ambient, flatten: e.params.flatten, subject_only: !!subject || undefined, doubts: doubts.length ? doubts : undefined }
}

const vague = (v: number) => `Le détourage hésite sur ${Math.round(v * 100)} % du sujet : ajoute des points sur les parties oubliées, ou détoure les objets à part.`
/** Relit les bords d'un détourage : cheveux, fourrure, flou de bougé. Rend celui qui existe déjà s'il couvre le plan. */
export async function refineMatte(o: { clip?: string; matte: string; hair?: number }, c: Ctx = {}) {
  const k = vclip(o.clip), { m, r: q } = range(k, 0.1), x = known(o.matte, m)!; if (m.kind !== 'video') bad('Affiner les bords demande une vidéo.'); const M = get().project.mattes
  if (o.hair === undefined) { const have = x.of ? x : Object.values(M).findLast(y => y.of === x.id && y.from <= q.from + 0.12 && y.to >= q.to - 0.12); if (have) return { matte: have.id, reused: true } }
  const src = x.of ? M[x.of] ?? x : x, a = await callUntil(c.signal, 'ai.refine', m, q, { path: src.path, from: src.from, to: src.to, fps: src.fps }, o.hair ?? 1.6, src.label), id = uid('mt'); resource(p => { p.mattes[id] = { id, media: m.id, label: `${src.label}, bords fins`, kind: 'object', of: src.id, path: a.path, from: a.from, to: a.to, fps: a.fps, width: a.width, height: a.height } })
  return { matte: id, coverage: a.coverage, edge: a.edge, unsure: a.unsure, doubts: a.unsure > 0.08 ? [vague(a.unsure)] : undefined }
}
export interface DecorOpts { /** Relire les bords avant de poser, oui par défaut. */ edges?: boolean; clip?: string; media: string; matte: string; follow?: boolean; blur?: number; direction?: number; colour?: number; level?: number; neutral?: boolean; wrap?: number; quality?: 'rapide' | 'fin' }
/** Change le décor derrière un sujet détouré. Le sujet garde ses pixels ; sa lumière, elle, s'accorde au nouveau décor. */
export async function replaceBackground(o: DecorOpts, c: Ctx = {}) {
  const k = vclip(o.clip), { m } = range(k, 0.1), p = get().project, back = p.media[o.media] ?? Object.values(p.media).find(x => x.name === o.media) ?? bad(`Média inconnu : ${o.media}.`), doubts: string[] = []; let subject = known(o.matte, m)!
  if (back.kind === 'audio') bad('Le décor doit être une image ou une vidéo.'); if (k.graph?.nodes.some(n => !['plan', 'sortie', 'decor', 'place', 'flou', 'grain', 'relief', 'lumiere', 'sujet', 'bords', 'debord', 'fusion', 'matte'].includes(n.id))) bad('Ce plan a déjà une composition : ajoute le décor dedans avec edit_graph, ou retire-la d’abord.')
  if (o.edges !== false && m.kind === 'video') try { const fine = await refineMatte({ clip: k.id, matte: subject.id }, c); subject = known(fine.matte, m)!; if (fine.doubts) doubts.push(...fine.doubts) } catch (e: any) { if (c.signal?.aborted) throw e; doubts.push(`Les bords n’ont pas pu être affinés : ${e.message}`) }
  const s = await analyzeSurface(k.id, o.quality, c.signal), tl = tlOf(); let tracker: string | undefined, still = m.kind === 'image'
  if (o.follow !== false && !still) {
    // Le mouvement se mesure sur tout le plan ; si la caméra ne bouge pas, inutile d'accrocher quoi que ce soit.
    try { const t = await track(k.id, undefined, 'similarity', `Caméra de ${k.name}`, k.start + (k.dur >> 1), c.signal), T = get().project.trackers[t.tracker], far = Math.max(...T.m.map(h => Math.hypot(h[0] * 0.5 + h[1] * 0.5 + h[2] - 0.5, h[3] * 0.5 + h[4] * 0.5 + h[5] - 0.5))); if (far > 0.002) { tracker = t.tracker; if (t.quality < 0.45) doubts.push('Le mouvement de la caméra a été mal reconnu : regarde si le décor glisse, et coupe follow s’il le faut.') } else still = true } catch (e: any) { if (c.signal?.aborted) throw e; doubts.push(`Le décor ne suit pas la caméra : ${e.message}`) }
  }
  const f = k.start + (k.dur >> 1), plate = await player.plate(get().project, tl, k, f, Math.min(1920, m.width)), n = noise(plate), green = screen(plate), neutral = o.neutral ?? green, grain = n.sigma ? r(Math.min(1, n.sigma / 0.042), 3) : 0
  if (green && o.neutral === undefined) doubts.push('Fond vert ou bleu reconnu : sa couleur n’est pas prise pour de la lumière.')
  const set = { flou: { radius: o.blur ?? 0 }, grain: { amount: grain, size: r(Math.min(4, Math.max(0.5, n.size * 1080 / plate.h)), 2) }, lumiere: { direction: o.direction ?? 1, colour: o.colour ?? 0.75, level: o.level ?? 0.5, neutral }, debord: { amount: o.wrap ?? 0.35 } }
  commit([['edit_graph', { clip: k.id, template: 'nouveau-decor', options: { media: back.id, matte: subject.id, ...(tracker ? { tracker } : {}) }, update: Object.entries(set).map(([id, params]) => ({ id, params })), label: 'Nouveau décor' }]], { ...by(c), label: `Nouveau décor derrière « ${subject.label} »` })
  return { clip: k.id, background: back.id, relief: s.matte, follows_camera: !!tracker, camera: still ? 'fixe' : tracker ? 'suivie' : 'non suivie', grain_added: grain || undefined, neutral_backdrop: neutral || undefined, nodes: { light: 'lumiere', blur: 'flou', place: 'place', wrap: 'debord' }, doubts: doubts.length ? doubts : undefined }
}
/** Tournage devant un fond vert ou bleu : une même teinte vive tient les quatre bords. */
function screen(p: { data: Float32Array; w: number; h: number }) { let n = 0; const l = [[0.06, 0.1], [0.94, 0.1], [0.06, 0.5], [0.94, 0.5], [0.3, 0.05], [0.7, 0.05]]; for (const [x, y] of l) { const q = mean(p, x, y, 0.03), m = bright(q); if (m > 0.01 && (q[1] > 1.7 * Math.max(q[0], q[2]) || q[2] > 2 * Math.max(q[0], q[1]))) n++ } return n >= 4 }
/** Instants utiles pour juger un plan : début, milieu, fin. */
export const moments = (c: Clip) => [c.start + Math.min(3, c.dur - 1), c.start + (c.dur >> 1), Math.max(c.start, clipEnd(c) - 4)]

// ——— Retouche d'une IA, tenue au vrai plan
export type Keep = 'zone' | 'lumiere'
export interface ProtectOpts { clip?: string; media: string; keep?: Keep; matte?: string; grow?: number; soft?: number; grain?: boolean; start?: number; force?: boolean; /** Relire d'abord les bords du sujet gardé, oui par défaut. */ edges?: boolean }
const filmed = (id: string): Media => { const p = get().project, x = p.media[id] ?? Object.values(p.media).find(m => m.name === id) ?? bad(`Média inconnu : ${id}.`); if (x.kind === 'audio') bad('Il faut une vidéo ou une image.'); return x }
/** Instant du plan où commence la vidéo de l'IA : celui de l'envoi si Contrechamp l'a faite, sinon le début du plan monté. */
const since = (g: Media, m: Media, from: number, start?: number) => start ?? (g.origin?.from === m.id && g.origin.at !== undefined ? g.origin.at : from)
/** Ne prend d'une vidéo d'IA que ce qui devait changer, ou que sa lumière, et le pose dans la composition du plan. */
export async function protectEdit(o: ProtectOpts, c: Ctx = {}) {
  const k = vclip(o.clip), { m, r: q } = range(k, 0), g = filmed(o.media), keep = o.keep ?? 'zone', sp = speedOf(k); let subject = known(o.matte, m), rough = ''; if (g.id === m.id) bad('Cette vidéo est le plan lui-même.'); if (k.ramp || sp <= 0) bad('Ce plan change de vitesse ou tourne à l’envers : remets-le à une vitesse constante le temps du raccord.')
  if (subject && keep === 'lumiere' && o.edges !== false && m.kind === 'video') try { const fine = await refineMatte({ clip: k.id, matte: subject.id }, c); subject = known(fine.matte, m) } catch (e: any) { if (c.signal?.aborted) throw e; rough = `Les bords du sujet n’ont pas pu être affinés : ${e.message}` }
  const s = await callUntil(c.signal, 'ai.keep', m, g, q, subject, { mode: keep, start: since(g, m, q.from, o.start), grow: o.grow ?? 8, soft: o.soft ?? 8, grain: o.grain !== false, strict: !o.force }, true)
  if (rough) s.notes.push(rough); if (!s.made) return { clip: k.id, placed: false, verdict: s.verdict, report: s.report, notes: s.notes, next: 'Rien n’a été posé. Relance l’IA avec une consigne plus étroite (« garde tout le reste identique »), un autre modèle, ou force pour le voir quand même.' }
  addMedia(s.media); await ready(s.media.id); const now = vclip(k.id), name = keep === 'zone' ? 'Retouche' : 'Lumière de l’IA', id = keep === 'zone' ? 'retouche' : 'lumiere-ia', has = new Set(now.graph?.nodes.map(n => n.id)), free = (b: string) => { let x = b; for (let i = 2; has.has(x); i++) x = `${b}-${i}`; return x }, src = free(id), mix = free(`${id}-fusion`), top = now.graph?.nodes.filter(n => n.id.startsWith('retouche-fusion')).at(-1)?.id ?? 'plan'
  commit([['edit_graph', { clip: k.id, add: [{ id: src, type: 'media', name, params: { media: s.media.id, start: r(now.in - s.from, 5), speed: sp, fit: 'étirer', end: 'disparaître' } }, { id: mix, type: 'merge', name: `${name} : dosage`, after: top, in: { A: src } }], label: name }]], { ...by(c), label: keep === 'zone' ? 'Poser la retouche sur le vrai plan' : 'Éclairer le vrai plan comme l’IA' })
  return { clip: k.id, placed: true, media: s.media.id, node: mix, keep, verdict: s.verdict, report: s.report, grain_added: s.grain_added || undefined, notes: s.notes.length ? s.notes : undefined }
}
/** Compare une ou plusieurs vidéos d'IA au vrai plan, sans rien poser. */
export async function checkEdit(o: { clip?: string; media: string[]; keep?: Keep; matte?: string; start?: number }, c: Ctx = {}) {
  const k = vclip(o.clip), { m, r: q } = range(k, 0), keep = o.keep ?? 'zone', subject = known(o.matte, m), l: { id: string; name: string; verdict: string; report: KeepReport; notes?: string[] }[] = []
  for (const id of o.media) { const g = filmed(id), s = await callUntil(c.signal, 'ai.keep', m, g, q, subject, { mode: keep, start: since(g, m, q.from, o.start), grow: 8, soft: 8, grain: false }, false); l.push({ id: g.id, name: g.name, verdict: s.verdict, report: s.report, notes: s.notes.length ? s.notes : undefined }) }
  return { clip: k.id, keep, results: l, order: l.length > 1 ? rank(l) : undefined }
}
