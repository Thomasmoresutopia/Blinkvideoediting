// Le bus de commandes. L'interface, la voix et l'agent passent tous par ici : ce que l'un sait faire, l'autre aussi.
import { boardSign, layout as layBoard } from './assemble'
import { Script, matchScript, conflicts } from './script'
import { z } from 'zod'
import { EFFECTS, effectDef } from '../engine/effects'
import { checkExpr, inputsOf, loops, MERGE, nodeDef, NODES, outNode } from '../engine/nodes'
import { layout, templateDef, TEMPLATES } from '../engine/templates'
import { allParams, FAMILIES, transitionDef, TRANSITIONS } from '../engine/transitions'
import { SPACES } from '../engine/color'
import { ZONES } from '../engine/curves'
import { shapeOf, varsOf } from '../comp/types'
import * as ops from './ops'
import * as post from './post'
import { spaceCommands } from './commands-space'
import { rhythmCommands } from './rhythm'
import { filmCommands } from './commands-film'
import { groupOf } from './grades'
import { creditRows, rollFrames, rollStep } from './credits'
import type { Author, Clip, Effect, Grade, GradeNode, Graph, GraphNode, Mask, ParamDef, Project, Timeline, Zone } from './types'
import { at, clamp, clipEnd, clipsOn, duration, fpsOf, frameOf, isAnim, parseTime, prevClip, nextClip, speedOf, srcSpan, tc, toFrame, toSec, uid, wordsIn } from './util'

export interface Ctx { p: Project; tl: Timeline; by: Author; playhead: number; selection: string[]; /** Sélection à appliquer après la commande. */ select?: string[]; seek?: number }
export interface Command<A = any> { name: string; label: (a: A) => string; doc: string; args: z.ZodType<A>; run: (c: Ctx, a: A) => any }

const reg: Command[] = []
function cmd<S extends z.ZodRawShape>(name: string, label: string | ((a: z.infer<z.ZodObject<S>>) => string), doc: string, shape: S, run: (c: Ctx, a: z.infer<z.ZodObject<S>>) => any) {
  reg.push({ name, doc, label: typeof label === 'string' ? () => label : (label as any), args: z.strictObject(shape) as any, run: run as any })
}
const Time = z.union([z.number(), z.string()]).describe('Images (120), secondes ("4.5s") ou timecode ("00:00:04:12")')
const Ids = z.array(z.string()).min(1).describe('Identifiants de plans')
const Key = z.object({ t: Time, v: z.any(), ease: z.any().optional() })
/** Remet d'aplomb une valeur fixe ou animée venue de l'extérieur ; une forme inutilisable est refusée ici, jamais au rendu. */
export function animated(v: any, one: (v: any) => any): any {
  if (v === null || v === undefined) return v
  const keys = Array.isArray(v) && v.length && v[0] && typeof v[0] === 'object' && 't' in v[0] ? v : typeof v === 'object' && Array.isArray(v.k) ? v.k : null
  if (!keys) return one(v)
  if (!keys.length) throw new Error('liste d’images clés vide')
  return { k: keys.map((k: any) => {
    const t = Number(k?.t), e = k?.e ?? k?.ease; if (!Number.isFinite(t)) throw new Error('chaque image clé veut un temps t, en images')
    if (e !== undefined && !(Array.isArray(e) ? e.length === 4 && e.every(Number.isFinite) : ['linear', 'in', 'out', 'inout', 'hold'].includes(e))) throw new Error('e : linear, in, out, inout, hold ou [x1,y1,x2,y2]')
    return { t: Math.round(t), v: one(k.v), ...(e !== undefined && { e }) }
  }).sort((a: any, b: any) => a.t - b.t) }
}
const num = (v: any) => { const n = typeof v === 'string' && v.trim() ? Number(v) : v; if (typeof n !== 'number' || !Number.isFinite(n)) throw new Error('un nombre est attendu'); return n }
const colour = (v: any) => { if (typeof v !== 'string' || !/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v.trim())) throw new Error('une couleur #rrvvbb est attendue'); return v.trim() }
const list = (n: number) => (v: any) => { if (!Array.isArray(v) || v.length !== n) throw new Error(`une liste de ${n} nombres est attendue`); return v.map(num) }
const WHEELS = ['lift', 'gamma', 'gain', 'offset', 'logLow', 'logMid', 'logHigh', ...ZONES.map(z => z.id)]
const wheel = (v: any) => {
  if (typeof v === 'number') return [0, 0, 0, v]
  if (v && typeof v === 'object' && !Array.isArray(v)) v = [v.r ?? 0, v.g ?? 0, v.b ?? 0, v.m ?? v.master ?? 0]
  if (!Array.isArray(v) || v.length < 3 || v.length > 4) throw new Error('[r, v, b, maître] est attendu'); return [...v, 0].slice(0, 4).map(num)
}
const points = (v: any) => { if (!Array.isArray(v) || !v.every(p => Array.isArray(p) && p.length >= 2)) throw new Error('une liste de points [[x,y],…] est attendue'); return v.map(p => p.map(num)) }
const checked = (f: (v: any) => any, doc?: string) => { const s = z.any().transform((v, x) => { try { return f(v) } catch (e: any) { x.addIssue({ code: 'custom', message: e.message }); return z.NEVER } }); return doc ? s.describe(doc) : s }
const animatable = (d: string, one: (v: any) => any = num) => checked(v => animated(v, one), d + ' Accepte aussi {k:[{t,v,e}]} : images clés, t en images depuis le début du plan, e = linear|in|out|inout|hold.')
const Curve = checked(v => v === null || v === undefined ? v : points(v).sort((a, b) => a[0] - b[0]))
const T = (c: Ctx, v: number | string) => Math.max(0, parseTime(c.tl, v))
const brief = (c: Ctx, x: Clip) => ({ id: x.id, name: x.name, track: ops.getTrack(c.tl, x.track).name, start: x.start, end: clipEnd(x), tc: tc(c.tl, x.start) })
const sel = (c: Ctx, ids?: string[]) => { const i = ids?.length ? ids : c.selection; if (!i.length) ops.err('Aucun plan indiqué ni sélectionné.'); i.forEach(x => ops.getClip(c.tl, x)); return i }
const vis = (c: Ctx, id: string) => { const x = ops.getClip(c.tl, id); if (ops.getTrack(c.tl, x.track).kind === 'video') return x; return ops.linked(c.tl, x).find(o => ops.getTrack(c.tl, o.track).kind === 'video') ?? ops.err(`${x.name} est un plan sonore : cette commande demande un plan image.`) }
const snd = (c: Ctx, id: string) => { const x = ops.getClip(c.tl, id); return ops.getTrack(c.tl, x.track).kind === 'audio' ? x : ops.linked(c.tl, x).find(o => ops.getTrack(c.tl, o.track).kind === 'audio') }
// Le conducteur monté : une nouvelle timeline à chaque fois, l'ancienne reste dans le projet.
cmd('build_board', 'Monter le conducteur', 'Monte un conducteur dans une nouvelle timeline : paroles, respirations, images de coupe. Refait la recherche des répliques au moment de monter. Rien n’est retiré des autres timelines.', { board: z.string(), name: z.string().max(80).optional(), subtitles: z.boolean().default(false), markers: z.boolean().default(false), open: z.boolean().default(true) }, (c, a) => {
  const b = c.p.film?.boards?.find(b => b.id === a.board || b.name === a.board) ?? ops.err('Conducteur introuvable.'), L = layBoard(c.p, c.tl, b), bad = L.items.filter(i => i.issue); if (bad.length) ops.err(`À corriger dans le conducteur avant de monter : ${bad.slice(0, 5).map(i => `ligne ${b.lines.indexOf(i.line) + 1}, ${i.issue}`).join(' ; ')}.`); if (!L.clips.length) ops.err('Ce conducteur est vide.')
  const same = Object.values(c.p.timelines).filter(t => t.name === (a.name ?? b.name) || t.name.startsWith((a.name ?? b.name) + ' v')).length, tl = newTimeline((a.name ?? b.name) + (same ? ` v${same + 1}` : ''), c.tl.width, c.tl.height, [...c.tl.fps]); tl.output = c.tl.output; if (c.tl.peak !== undefined) tl.peak = c.tl.peak; tl.tracks[1].role = 'dialogue'; const ctx = { ...c, tl, selection: [], playhead: 0 }, add = COMMANDS.get('add_clips')!, voice = L.clips.filter(x => !x.cover), over = L.clips.filter(x => x.cover)
  const put = (l: typeof voice, o: any) => { if (!l.length) return; const had = new Set(Object.keys(tl.clips)); add.run(ctx, add.args.parse({ clips: l.map(x => ({ media: x.media, at: x.at, in: x.in, duration: x.duration, ...o })) })); for (const x of Object.values(tl.clips)) if (!had.has(x.id)) x.line = l.find(k => k.at === x.start && k.media === x.media)?.line }
  put(voice, {}); put(over, { track: 'V2', video_only: true }); smoothCuts(tl); for (const i of L.items) if (i.line.lock) for (const x of Object.values(tl.clips)) if (x.line === i.line.id && x.media === i.media) x.hold = true; if (a.markers) for (const x of voice) { const l = b.lines.find(l => l.id === x.line)!; tl.markers.push({ id: uid('k'), by: c.by === 'agent' ? 'agent' : 'user', t: x.at, dur: x.duration, text: [l.scene, l.why].filter(Boolean).join(', ') || 'Conducteur' }) }
  let subtitles = 0; if (a.subtitles) { const sub = COMMANDS.get('add_subtitles')!; subtitles = sub.run(ctx, sub.args.parse({})).subtitles } c.p.timelines[tl.id] = tl; if (a.open) { c.p.active = tl.id; c.select = [] } b.timeline = tl.id; b.sign = boardSign(tl); return { timeline: tl.id, name: tl.name, seconds: +toSec(tl, L.frames).toFixed(2), shots: L.clips.length, subtitles }
})
const merge = (a: any, b: any) => { for (const [k, v] of Object.entries(b)) { if (v === null) delete a[k]; else if (v !== undefined) a[k] = v } return a }

// ——— Timelines et pistes
cmd('create_timeline', a => `Créer la timeline ${a.name}`, "Crée une timeline vide et l'active.", { name: z.string(), width: z.number().int().min(16).max(8192).optional(), height: z.number().int().min(16).max(8192).optional(), fps: z.union([z.number(), z.tuple([z.number(), z.number()])]).optional() }, (c, a) => {
  const t = newTimeline(a.name, a.width ?? c.tl.width, a.height ?? c.tl.height, a.fps ? ratio(a.fps as any) : c.tl.fps); c.p.timelines[t.id] = t; c.p.active = t.id; return { timeline: t.id }
})
cmd('duplicate_timeline', 'Dupliquer la timeline', "Duplique la timeline active (version courte, verticale, variante d'étalonnage) puis active la copie. L'original reste intact.", { name: z.string(), width: z.number().int().optional(), height: z.number().int().optional() }, (c, a) => {
  const t: Timeline = JSON.parse(JSON.stringify(c.tl)); t.id = uid('tl'); t.name = a.name; if (a.width) t.width = a.width; if (a.height) t.height = a.height; c.p.timelines[t.id] = t; c.p.active = t.id; return { timeline: t.id, note: 'Les identifiants de plans sont les mêmes que dans la timeline d’origine.' }
})
cmd('open_timeline', 'Changer de timeline', 'Active une timeline existante.', { timeline: z.string() }, (c, a) => { const t = c.p.timelines[a.timeline] ?? Object.values(c.p.timelines).find(t => t.name === a.timeline) ?? ops.err('Timeline introuvable.'); c.p.active = t.id; return { timeline: t.id } })
cmd('update_timeline', 'Régler la timeline', "Nom, format, cadence, espace de sortie. Changer la cadence recale les plans à durée égale. output pq ou hlg = HDR.", { name: z.string().optional(), width: z.number().int().min(16).max(8192).optional(), height: z.number().int().min(16).max(8192).optional(), fps: z.union([z.number(), z.tuple([z.number(), z.number()])]).optional(), output: z.enum(['rec709', 'p3d65', 'pq', 'hlg']).optional(), peak: z.number().min(100).max(10000).optional().describe('Pic HDR en nits') }, (c, a) => {
  if (a.fps) { const f = ratio(a.fps as any), k = f[0] / f[1] / fpsOf(c.tl); if (k !== 1) for (const t of c.tl.tracks) for (const x of clipsOn(c.tl, t.id)) { const s = Math.round(x.start * k), e = Math.round(clipEnd(x) * k); x.start = s; x.dur = Math.max(1, e - s) } c.tl.fps = f }
  const { fps: _, ...r } = a; merge(c.tl, r); return { width: c.tl.width, height: c.tl.height, fps: c.tl.fps }
})
cmd('delete_timeline', 'Supprimer la timeline', 'Supprime une timeline (il doit en rester une).', { timeline: z.string() }, (c, a) => { const user = Object.values(c.p.timelines).find(t => t.id !== a.timeline && Object.values(t.clips).some(x => x.nest === a.timeline)); if (user) ops.err(`Ce montage est posé dans « ${user.name} ». Défaites-le d’abord avec break_compound.`); if (Object.keys(c.p.timelines).length < 2) ops.err('C’est la seule timeline du projet.'); if (!c.p.timelines[a.timeline]) ops.err('Timeline introuvable.'); delete c.p.timelines[a.timeline]; if (c.p.active === a.timeline) c.p.active = Object.keys(c.p.timelines)[0] })
cmd('add_track', a => `Ajouter une piste ${a.kind === 'video' ? 'image' : 'son'}`, 'Ajoute une piste image (au-dessus) ou son (en dessous).', { kind: z.enum(['video', 'audio']), name: z.string().optional(), id: z.string().optional() }, (c, a) => { const t = ops.addTrack(c.tl, a.kind, a.name); if (a.id && !c.tl.tracks.some(x => x.id === a.id)) t.id = a.id; return { track: t.id, name: t.name } })
cmd('update_track', 'Régler la piste', 'Nom, muet/masqué, solo, verrou, gain (dB), panoramique, duck : baisse automatique (dB) quand une piste de dialogue parle.', { track: z.string(), name: z.string().optional(), mute: z.boolean().optional(), solo: z.boolean().optional(), lock: z.boolean().optional(), role: z.enum(['dialogue', 'musique', 'effets', 'ambiance']).optional().describe('Ce que porte la piste, pour les pistes séparées à la livraison'), gain: animatable('dB.').optional(), pan: animatable('-1 à 1.').optional(), duck: z.number().min(-40).max(0).optional() }, (c, a) => { const { track, ...r } = a; merge(ops.getTrack(c.tl, track), r) })
cmd('delete_track', 'Supprimer la piste', 'Supprime une piste et ses plans.', { track: z.string() }, (c, a) => { const t = ops.getTrack(c.tl, a.track); if (c.tl.tracks.filter(x => x.kind === t.kind).length < 2) ops.err('Il faut garder au moins une piste de ce type.'); for (const x of clipsOn(c.tl, t.id)) delete c.tl.clips[x.id]; c.tl.tracks = c.tl.tracks.filter(x => x.id !== t.id) })

// ——— Montage
const Add = z.strictObject({ media: z.string(), in: z.number().optional().describe('Début dans la source, en secondes'), out: z.number().optional().describe('Fin dans la source, en secondes'), at: Time.optional().describe('Position ; par défaut à la suite'), track: z.string().optional(), duration: Time.optional().describe('Durée (images fixes)'), name: z.string().optional(), hp: z.number().min(0).max(1000).optional().describe('Coupe-bas du son, Hz'), until: Time.optional().describe('Montage à quatre points : le passage in-out remplit exactement de at à until, en changeant de vitesse'), video_only: z.boolean().optional(), audio_only: z.boolean().optional() })
cmd('add_clips', a => a.clips.length > 1 ? `Monter ${a.clips.length} plans` : 'Monter un plan', "Pose des plans dans la timeline, dans l'ordre donné, en une seule étape annulable. Sans `at`, chaque plan suit le précédent (bout à bout). mode insert décale la suite, overwrite recouvre. Le son synchrone est posé et lié automatiquement.", { clips: z.array(Add).min(1), mode: z.enum(['overwrite', 'insert']).default('overwrite') }, (c, a) => {
  const out: any[] = [], ends = ops.trackEnds(c.tl); let cursor: number | null = null
  // « V2 » demandé alors que seule V1 existe : on ajoute la piste au lieu d'échouer.
  for (const s of a.clips) { const w = /^([VA])([1-9])$/.exec(s.track ?? ''), kind = w?.[1] === 'V' ? 'video' as const : 'audio' as const; if (w) while (!c.tl.tracks.some(t => t.name === s.track || t.id === s.track) && c.tl.tracks.filter(t => t.kind === kind).length < +w[2]) ops.addTrack(c.tl, kind) }
  for (const s of a.clips) {
    const m = c.p.media[s.media] ?? Object.values(c.p.media).find(x => x.name === s.media) ?? ops.err(`Média introuvable : ${s.media}`)
    if (m.kind !== 'image' && !m.duration) ops.err(`${m.name} n'est pas encore analysé.`)
    const inn = clamp(s.in ?? 0, 0, m.duration || 1e9), len = m.kind === 'image' ? (s.duration !== undefined ? T(c, s.duration) : toFrame(c.tl, 5)) : s.duration !== undefined ? T(c, s.duration) : Math.floor((Math.min(s.out ?? m.duration, m.duration) - inn) * fpsOf(c.tl) + 1e-3)
    if (len < 1) ops.err(`Plan vide : ${m.name} de ${inn} à ${s.out}.`)
    const hasV = m.kind !== 'audio' && !s.audio_only, hasA = (m.hasAudio || !!m.sync && m.kind === 'video') && !s.video_only
    const vt: any = hasV ? s.track && ops.getTrack(c.tl, s.track).kind === 'video' ? ops.getTrack(c.tl, s.track) : c.tl.tracks.find(t => t.kind === 'video' && !t.lock) : undefined
    const at0: number = s.at !== undefined ? T(c, s.at) : cursor ?? (hasV ? ends.get(vt.id) ?? 0 : s.track ? ends.get(ops.getTrack(c.tl, s.track).id) ?? 0 : 0)
    const set: Clip[] = [], link = hasV && hasA ? uid('l') : undefined
    if (hasV) set.push({ ...ops.mediaClip(m, vt.id, at0, len, inn, s.name), link })
    if (hasA) { const vi = hasV ? c.tl.tracks.filter(t => t.kind === 'video').indexOf(vt) : 0, as = c.tl.tracks.filter(t => t.kind === 'audio'); let atk = s.track && ops.getTrack(c.tl, s.track).kind === 'audio' ? ops.getTrack(c.tl, s.track) : hasV ? as[vi] : undefined; const own = as[vi], bed = own && a.mode === 'insert' && clipsOn(c.tl, own.id).some(x => x.start < at0 && clipEnd(x) > at0 && ops.isBed(c.tl, x)); if (!atk || atk.lock) atk = hasV && own && !own.lock && !bed ? own : ops.freeTrack(c.tl, 'audio', at0, at0 + len); const q = hasV ? post.soundFor(c.p, m, inn, toSec(c.tl, len)) : null; if (q || m.hasAudio) set.push({ ...ops.mediaClip(q?.media ?? m, atk.id, at0, len, q?.in ?? inn, s.name), link, ...(s.hp ? { audio: { hp: s.hp } } : {}) }) }
    if (s.until !== undefined) { const n = T(c, s.until) - at0; if (n < 1) ops.err('until doit venir après at.'); if (m.kind !== 'image') { const v = len / n; if (v < 0.05 || v > 20) ops.err(`Il faudrait une vitesse de ${v.toFixed(2)} : choisissez un passage plus proche de la durée à remplir.`); if (Math.abs(v - 1) > 1e-6) for (const x of set) x.speed = v } for (const x of set) x.dur = n }
    for (const x of set) ops.limitToSource(c.p, c.tl, x)
    ops.place(c.tl, set, a.mode, ends); cursor = Math.max(...set.map(clipEnd)); out.push(...set.map(x => brief(c, x)))
  }
  c.select = out.map(x => x.id); return { clips: out }
})
const TitleShape = z.strictObject({ text: z.string(), font: z.string(), size: animatable('Corps en pixels pour une image de 1080 lignes.'), weight: z.number(), italic: z.boolean(), color: z.string(), align: z.enum(['left', 'center', 'right']), tracking: animatable('Interlettrage en % du corps.'), leading: z.number(), upper: z.boolean(), x: z.number().describe('0-1'), y: z.number().describe('0-1'), width: z.number().describe('Largeur max 0-1'), stroke: z.object({ color: z.string(), width: z.number() }), shadow: z.object({ color: z.string(), blur: z.number(), x: z.number(), y: z.number() }), box: z.object({ color: z.string(), pad: z.number(), radius: z.number() }), in: z.object({ type: z.enum(['none', 'fade', 'rise', 'drop', 'slide', 'blur', 'scale', 'type', 'track']), per: z.enum(['all', 'line', 'word', 'char']).optional(), dur: z.number().optional().describe('images'), stagger: z.number().optional() }), out: z.object({ type: z.enum(['none', 'fade', 'rise', 'drop', 'slide', 'blur', 'scale', 'type', 'track']), per: z.enum(['all', 'line', 'word', 'char']).optional(), dur: z.number().optional(), stagger: z.number().optional() }), highlight: z.string(), roll: z.object({ step: z.number().min(0).max(60), hold: z.number().optional(), from: z.number().optional() }).describe('Générique, posé par add_credits.') }).partial()
cmd('add_title', a => `Titre « ${(a.title.text ?? '').slice(0, 24)} »`, 'Ajoute un titre sur une piste libre au-dessus. Polices embarquées : Archivo ; toute police installée sur la machine fonctionne.', { title: TitleShape, at: Time.optional(), duration: Time.default('4s'), track: z.string().optional() }, (c, a) => {
  const s = a.at === undefined ? c.playhead : T(c, a.at), d = Math.max(1, T(c, a.duration)), top = topVideo(c, s, s + d), t = a.track ? ops.getTrack(c.tl, a.track) : ops.freeTrack(c.tl, 'video', s, s + d, top)
  const x: Clip = { id: uid('c'), kind: 'title', name: (a.title.text ?? 'Titre').split('\n')[0].slice(0, 40), track: t.id, start: s, dur: d, in: 0, title: { size: 84, weight: 650, ...(a.title as any), text: a.title.text ?? 'Titre' } }
  ops.place(c.tl, [x], 'overwrite'); c.select = [x.id]; return brief(c, x)
})
const CREDITS = 'Texte du générique, une ligne par ligne : « # Titre du film » en grand, « ## Rubrique » en petites capitales, « Rôle | Nom » sur deux colonnes (« Rôle | Nom 1 | Nom 2 » met les noms l’un sous l’autre), ligne vide entre deux paragraphes, toute autre ligne centrée.'
cmd('add_credits', 'Générique', `Pose un générique de fin déroulant, ou des cartons fixes, sur fond noir après le dernier plan (ou à l'instant at). Le défilement avance d'un nombre entier de pixels par image, donc sans saccade en salle ; la durée voulue est approchée au plus près. ${CREDITS} Pour le modifier ensuite : update_clips avec title.text, la durée suit.`, { text: z.string().min(1), style: z.enum(['deroulant', 'cartons']).default('deroulant'), at: Time.optional(), duration: Time.optional().describe('Durée totale voulue. Par défaut 3 pixels par image, un rythme de lecture confortable.'), hold: Time.optional().describe('Le dernier paragraphe s’arrête au centre pendant ce temps au lieu de sortir.'), size: z.number().min(14).max(120).default(38), title: TitleShape.optional().describe('Police, couleur, graisse, interligne.') }, (c, a) => {
  const s = a.at === undefined ? duration(c.tl) : T(c, a.at), H = c.tl.height, look = (text: string) => ({ weight: 600, leading: 1.35, ...(a.title as any), size: a.size, text }), put = (text: string, x: any, at: number, d: number, track?: string) => { const t = track ? ops.getTrack(c.tl, track) : ops.freeTrack(c.tl, 'video', at, at + d, topVideo(c, at, at + d)), k: Clip = { id: uid('c'), kind: 'title', name: 'Générique', track: t.id, start: at, dur: d, in: 0, title: { ...look(text), ...x } }; ops.place(c.tl, [k], 'overwrite'); return k }
  if (!creditRows(look(a.text) as any).rows.length) ops.err('Le générique est vide.')
  if (a.style === 'cartons') {
    const parts = a.text.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean), d = Math.max(12, Math.round(a.duration === undefined ? 3 * fpsOf(c.tl) : T(c, a.duration) / parts.length)), f = Math.min(12, Math.floor(d / 4)); let t: string | undefined
    const ks = parts.map((x, i) => { const k = put(x, { roll: { step: 0 }, in: { type: 'fade', dur: f }, out: { type: 'fade', dur: f } }, s + i * d, d, t); t = k.track; return k }); c.select = ks.map(k => k.id); return { clips: ks.map(k => brief(c, k)), cartons: ks.length, end: s + parts.length * d }
  }
  const base = { ...look(a.text), roll: { step: 3, ...(a.hold !== undefined ? { hold: Math.max(1, T(c, a.hold)) } : {}) } } as any; if (a.duration !== undefined) base.roll.step = rollStep(base, H, T(c, a.duration)); const k = put(a.text, { roll: base.roll }, s, rollFrames(base, H))
  c.select = [k.id]; return { ...(brief(c, k) as any), pixels_per_frame: Math.max(1, Math.round(base.roll.step * H / 1080)), seconds: +toSec(c.tl, k.dur).toFixed(2) }
})
const topVideo = (c: Ctx, from: number, to: number) => { let r: string | undefined; for (const t of c.tl.tracks) if (t.kind === 'video' && !ops.isFree(c.tl, t.id, from, to)) r = t.id; return r }
cmd('add_generator', a => `Ajouter ${effectDef(a.type)?.label ?? a.type}`, `Ajoute un plan généré (${EFFECTS.filter(e => e.kind === 'generator').map(e => e.id).join(', ')}, ou un shader sur mesure) au-dessus de l'image.`, { type: z.string(), params: z.record(z.string(), z.any()).default({}), at: Time.optional(), duration: Time.default('5s'), track: z.string().optional(), blend: z.string().optional() }, (c, a) => {
  if (effectDef(a.type)?.kind !== 'generator' && c.p.shaders[a.type]?.kind !== 'generator') ops.err(`Générateur inconnu : ${a.type}`)
  const s = a.at === undefined ? c.playhead : T(c, a.at), d = Math.max(1, T(c, a.duration)), t = a.track ? ops.getTrack(c.tl, a.track) : ops.freeTrack(c.tl, 'video', s, s + d, topVideo(c, s, s + d))
  const x: Clip = { id: uid('c'), kind: 'generator', name: effectDef(a.type)?.label ?? c.p.shaders[a.type].label, track: t.id, start: s, dur: d, in: 0, gen: { type: a.type, params: checkParams(c.p, a.type, a.params) }, blend: a.blend as any }
  ops.place(c.tl, [x], 'overwrite'); c.select = [x.id]; return brief(c, x)
})
cmd('add_adjustment', 'Calque de réglage', "Ajoute un calque de réglage : son étalonnage et ses effets s'appliquent à tout ce qui est dessous.", { at: Time.optional(), duration: Time.optional(), name: z.string().default('Réglage') }, (c, a) => {
  const s = a.at === undefined ? 0 : T(c, a.at), d = Math.max(1, a.duration === undefined ? duration(c.tl) - s : T(c, a.duration)), t = ops.freeTrack(c.tl, 'video', s, s + d, topVideo(c, s, s + d))
  const x: Clip = { id: uid('c'), kind: 'adjustment', name: a.name, track: t.id, start: s, dur: d, in: 0 }; ops.place(c.tl, [x], 'overwrite'); c.select = [x.id]; return brief(c, x)
})
cmd('split', 'Couper', 'Coupe à un instant tous les plans non verrouillés, ou seulement ceux indiqués.', { at: Time.optional(), clips: z.array(z.string()).optional() }, (c, a) => { const f = a.at === undefined ? c.playhead : T(c, a.at), r = ops.splitAt(c.tl, f, a.clips); if (!r.length) ops.err(`Aucun plan à couper à ${tc(c.tl, f)}.`); return { at: f, right: r.map(x => brief(c, x)) } })
cmd('trim', 'Rogner', "Rogne un bord d'un plan. delta en images (positif = vers la droite), ou `to` pour une position absolue. ripple referme/ouvre la suite, roll déplace la coupe entre deux plans.", { clip: z.string(), edge: z.enum(['start', 'end']), delta: z.number().int().optional(), to: Time.optional(), mode: z.enum(['normal', 'ripple', 'roll']).default('normal') }, (c, a) => { const x = ops.getClip(c.tl, a.clip), d = a.to !== undefined ? T(c, a.to) - (a.edge === 'start' ? x.start : clipEnd(x)) : a.delta ?? 0; const r = ops.trimClip(c.p, c.tl, a.clip, a.edge, d, a.mode); return { applied: r, requested: d, clip: brief(c, x) } })
cmd('split_edit', a => a.type === 'J' ? 'Coupe en J' : 'Coupe en L', "Décale le son par rapport à l'image à une coupe. J : le son du plan entrant commence avant son image. L : le son du plan sortant continue sous l'image suivante. C'est ce qui rend un dialogue naturel.", { clip: z.string().describe('Le plan entrant (à droite de la coupe)'), type: z.enum(['J', 'L']), frames: z.number().int().min(1).max(250).default(12) }, (c, a) => {
  const v = vis(c, a.clip), s = snd(c, a.clip) ?? ops.err('Ce plan n’a pas de son.'), links = Object.values(c.tl.clips).filter(x => x.link && x.link === s.link).map(x => [x, x.link] as const), pv = prevClip(c.tl, s) ?? ops.err('Pas de son adjacent avant ce plan.'), pl = pv.link
  for (const [x] of links) delete x.link; delete pv.link
  const pvPartners = pl ? Object.values(c.tl.clips).filter(x => x.link === pl) : []; for (const x of pvPartners) delete x.link
  const d = ops.trimClip(c.p, c.tl, s.id, 'start', a.type === 'J' ? -a.frames : a.frames, 'roll'); for (const [x, l] of links) x.link = l; for (const x of pvPartners) x.link = pl; if (pl) pv.link = pl
  if (!d) ops.err('Pas assez de matière pour décaler le son.'); (s.audio ??= {}).fadeIn = Math.max(s.audio.fadeIn ?? 0, 2); (pv.audio ??= {}).fadeOut = Math.max(pv.audio.fadeOut ?? 0, 2); return { applied: Math.abs(d), picture: v.id, sound: s.id }
})
cmd('slip', 'Glisser le contenu', 'Change le passage utilisé de la source sans bouger le plan.', { clip: z.string(), delta: z.number().int() }, (c, a) => { ops.slipClip(c.p, c.tl, a.clip, a.delta); return { in: ops.getClip(c.tl, a.clip).in } })
cmd('move_clips', a => a.clips.length > 1 ? 'Déplacer des plans' : 'Déplacer un plan', 'Déplace des plans : `to` (position du premier), ou delta en images ; track_delta change de piste. mode insert déplace le plan dans le récit avec les titres et bruitages qu’il porte, et referme son ancien emplacement ; `to` se donne dans la timeline actuelle.', { clips: Ids, to: Time.optional(), delta: z.number().int().optional(), track_delta: z.number().int().default(0), mode: z.enum(['overwrite', 'insert']).default('overwrite') }, (c, a) => { const m = Math.min(...a.clips.map(i => ops.getClip(c.tl, i).start)); ops.moveClips(c.tl, a.clips, a.to !== undefined ? T(c, a.to) - m : a.delta ?? 0, a.track_delta, a.mode); return a.clips.filter(i => c.tl.clips[i]).map(i => brief(c, c.tl.clips[i])) })
cmd('delete_clips', a => (a.clips?.length ?? 1) > 1 ? 'Supprimer des plans' : 'Supprimer un plan', 'Supprime des plans (sélection par défaut). ripple referme le trou sur toutes les pistes : les titres et bruitages qui tenaient dans le passage partent avec lui (also_removed), la musique reste. Retirer un titre ou une musique ne décale jamais le film.', { clips: z.array(z.string()).optional(), ripple: z.boolean().default(false) }, (c, a) => { const i = sel(c, a.clips); const gone = ops.removeClips(c.tl, i, a.ripple); c.select = []; return { duration: duration(c.tl), ...(gone.length ? { also_removed: gone.map(x => x.name) } : {}) } })
cmd('delete_ranges', a => a.ranges.length > 1 ? `Retirer ${a.ranges.length} passages` : 'Retirer un passage', 'Retire un ou plusieurs intervalles de temps sur toutes les pistes et referme. La musique (son non lié) reste en place. Positions données avant toute suppression.', { ranges: z.array(z.tuple([Time, Time])).min(1), cut_media: z.array(z.string()).optional().describe('Sons non liés à couper aussi, par média : une voix off') }, (c, a) => {
  const r = a.ranges.map(([x, y]) => [T(c, x), T(c, y)] as [number, number]).filter(([x, y]) => y > x).sort((x, y) => x[0] - y[0]), m: [number, number][] = []; for (const q of r) { const l = m[m.length - 1]; if (l && q[0] <= l[1]) l[1] = Math.max(l[1], q[1]); else m.push([...q]) }
  const b = duration(c.tl); for (const [x, y] of m.reverse()) ops.rippleRange(c.tl, x, y, new Set(a.cut_media)); return { removed_frames: m.reduce((s, [x, y]) => s + y - x, 0), before: tc(c.tl, b), after: tc(c.tl, duration(c.tl)) }
})
cmd('close_gaps', 'Refermer les trous', 'Referme les trous d’une piste image (la première par défaut), sauf là où une autre piste montre quelque chose.', { track: z.string().optional() }, (c, a) => ({ closed: ops.closeGaps(c.tl, (a.track ? ops.getTrack(c.tl, a.track) : c.tl.tracks.find(t => t.kind === 'video')!).id) }))
cmd('set_speed', a => a.speed === 0 ? 'Arrêt sur image' : `Vitesse ${Math.round(a.speed * 100)} %`, 'Vitesse : 0.5 ralenti, 2 accéléré, -1 à l’envers, 0 image figée. La hauteur de la voix est préservée. Pour un ralenti fluide sous 50 %, préférez slow_motion.', { clips: z.array(z.string()).optional(), speed: z.number().min(-20).max(20), ripple: z.boolean().default(true) }, (c, a) => { for (const i of new Set(sel(c, a.clips).map(i => ops.linked(c.tl, ops.getClip(c.tl, i))[0].id))) ops.setSpeed(c.p, c.tl, i, a.speed, a.ripple) })
cmd('link', a => a.link ? 'Lier' : 'Délier', 'Lie ou délie image et son.', { clips: z.array(z.string()).optional(), link: z.boolean() }, (c, a) => { const l = a.link ? uid('l') : undefined; for (const x of a.link ? sel(c, a.clips).map(i => c.tl.clips[i]) : ops.withLinks(c.tl, sel(c, a.clips))) { if (l) x.link = l; else delete x.link } })
const Tf = z.strictObject({ x: animatable('Décalage horizontal, fraction de la largeur.'), y: animatable('Décalage vertical, fraction de la hauteur (positif = bas).'), scale: animatable('Échelle, 1 = ajusté.'), sx: animatable('Étirement horizontal.'), sy: animatable('Étirement vertical.'), rot: animatable('Degrés.'), ax: z.number(), ay: z.number(), opacity: animatable('0-1.'), crop: animatable('[gauche, haut, droite, bas] 0-1.', list(4)), fit: z.enum(['fit', 'fill', 'stretch', 'none']), flipX: z.boolean(), flipY: z.boolean(), motionBlur: z.number().min(0).max(2).describe('0,5 = obturateur 180°') }).partial()
const Au = z.strictObject({ gain: animatable('dB.'), pan: animatable('-1 à 1.'), fadeIn: z.number().min(0).describe('images'), fadeOut: z.number().min(0), low: z.number().min(-24).max(24).describe('dB'), mid: z.number().min(-24).max(24), high: z.number().min(-24).max(24), hp: z.number().min(0).max(1000).describe('Coupe-bas, Hz'), comp: z.number().min(0).max(1), denoise: z.number().min(0).max(1), mute: z.boolean() }).partial()
cmd('update_clips', 'Régler le plan', 'Transformation (transform), mélange (blend), son (audio), titre (title), paramètres de générateur (gen), nom, activation. Seuls les champs donnés changent ; null efface.', { clips: z.array(z.string()).optional(), transform: Tf.optional(), blend: z.enum(['normal', 'add', 'screen', 'multiply', 'overlay', 'softlight', 'hardlight', 'lighten', 'darken', 'difference', 'color', 'luminosity']).optional(), audio: Au.optional(), title: TitleShape.optional(), gen: z.record(z.string(), z.any()).optional(), name: z.string().optional(), on: z.boolean().optional(), color: z.string().optional() }, (c, a) => {
  const out = []
  for (const i of sel(c, a.clips)) {
    const x = ops.getClip(c.tl, i)
    if (a.transform) { const v = vis(c, i); merge(v.tf ??= {}, a.transform) }
    if (a.blend) vis(c, i).blend = a.blend
    if (a.audio) { const s = snd(c, i) ?? ops.err(`${x.name} n’a pas de son.`); merge(s.audio ??= {}, a.audio) }
    if (a.title) { if (!x.title) ops.err(`${x.name} n’est pas un titre.`); merge(x.title!, a.title); if (x.title!.roll?.step && (a.title.text || a.title.roll || a.title.size || a.title.leading)) { const next = Math.min(Infinity, ...clipsOn(c.tl, x.track).filter(o => o.start > x.start).map(o => o.start)); x.dur = Math.max(1, Math.min(rollFrames(x.title!, c.tl.height) - (x.title!.roll.from ?? 0), next - x.start)) } else if (a.title.text && !x.title!.roll) x.name = a.title.text.split('\n')[0].slice(0, 40) }
    if (a.gen) { if (!x.gen) ops.err(`${x.name} n’est pas un générateur.`); merge(x.gen!.params, checkParams(c.p, x.gen!.type, a.gen)) }
    if (a.name) x.name = a.name; if (a.color) x.color = a.color; if (a.on !== undefined) for (const l of ops.linked(c.tl, x)) l.on = a.on
    out.push(i)
  }
  return { updated: out }
})
cmd('set_keyframes', a => `Animer ${a.param}`, 'Anime un paramètre. param : chemin dans le plan, ex. "tf.scale", "tf.opacity", "audio.gain", "fx.<id>.radius", "grade.<id>.exposure", "title.size", "gen.density", "graph.<nœud>.scale". Temps relatifs au début du plan. Une liste vide retire l’animation.', { clip: z.string(), param: z.string(), keys: z.array(Key) }, (c, a) => {
  const x = ops.getClip(c.tl, a.clip), [o, k] = resolveParam(x, a.param, c.tl)
  const w = a.param.split('.'), fx = w[0] === 'fx' && !['mix', 'mask'].includes(w[2]) ? x.fx!.find(e => e.id === w[1] || e.type === w[1])!.type : w[0] === 'gen' ? x.gen!.type : null, gn = w[0] === 'graph' && !['mix', 'mask'].includes(w[2]) ? x.graph!.nodes.find(n => n.id === w[1])! : null
  if (!a.keys.length) { o[k] = isAnim(o[k]) ? at(o[k], 0, o[k].k[0]?.v) : o[k]; return { param: a.param, static: o[k] } }
  o[k] = { k: a.keys.map(q => ({ t: parseTime(c.tl, q.t), v: q.v, ...(q.ease ? { e: q.ease } : {}) })).sort((p, q) => p.t - q.t) }
  if (fx) o[k] = checkParams(c.p, fx, { [k]: o[k] })[k]; else if (gn) o[k] = checkParams(c.p, gn.type, { [k]: o[k] }, nodeDef(gn.type, c.p.shaders)!.params)[k]; else try { o[k] = animated(o[k], WHEELS.includes(k) && w[0] === 'grade' ? wheel : k === 'crop' ? list(4) : k === 'pts' ? points : num) } catch (e: any) { ops.err(`${a.param} : ${e.message}.`) }
  return { param: a.param, keys: o[k].k.length }
})
export function resolveParam(x: Clip, path: string, tl?: Pick<Timeline, 'groups'>): [any, string] {
  const p = path.replace(/^transform\./, 'tf.').split('.')
  if (p[0] === 'tf') return [(x.tf ??= {}), p[1]]; if (p[0] === 'audio') return [(x.audio ??= {}), p[1]]
  if (p[0] === 'title' && x.title) return [x.title, p[1]]; if (p[0] === 'gen' && x.gen) return [x.gen.params, p[1]]
  if (p[0] === 'fx') { const e = x.fx?.find(e => e.id === p[1] || e.type === p[1]) ?? ops.err(`Effet introuvable : ${p[1]}`); return p[2] === 'mix' ? [e, 'mix'] : p[2] === 'mask' ? [e.mask!.shapes[+p[3]], p[4]] : [e.params, p[2]] }
  if (p[0] === 'grade') { const n = x.grade?.nodes.find((n, i) => n.id === p[1] || String(i) === p[1]) ?? (tl && groupNode(tl, x, p[1])) ?? ops.err(`Nœud introuvable : ${p[1]}`); return p[2] === 'mask' ? [n.mask!.shapes[+p[3]], p[4]] : [n, p[2]] }
  if (p[0] === 'graph') { const n = x.graph?.nodes.find(n => n.id === p[1]) ?? ops.err(`Nœud introuvable dans la composition : ${p[1]}`); return p[2] === 'mix' ? [n, 'mix'] : p[2] === 'mask' ? [n.mask!.shapes[+p[3]], p[4]] : [n.params, p[2]] }
  if (p[0] === 'mask' && x.mask) return [x.mask.shapes[+p[1]], p[2]]
  return ops.err(`Paramètre inconnu : ${path}`)
}
/** Réglages d'une transition, vérifiés : une faute de frappe de l'agent ne passe pas en silence. */
function transitionParams(c: Ctx, type: string, v?: Record<string, any>) {
  if (!v || !Object.keys(v).length) return undefined; const d = transitionDef(type), ps = d ? allParams(d) : c.p.shaders[type]?.params ?? [], o: Record<string, any> = {}
  for (const [k, x] of Object.entries(v)) { const q = ps.find(q => q.id === k); if (!q) ops.err(`Réglage inconnu pour ${type} : ${k}. Possibles : ${ps.map(q => q.id).join(', ')}`); if (q!.type === 'enum' && !q!.opts!.includes(x)) ops.err(`${k} : ${q!.opts!.join(', ')}`); if ((q!.type === 'float' || q!.type === 'angle') && !Number.isFinite(+x)) ops.err(`${k} attend un nombre`); if (q!.type === 'point' && !(Array.isArray(x) && x.length === 2)) ops.err(`${k} attend [x, y], de 0 à 1`); o[k] = q!.type === 'float' ? Math.max(q!.min!, Math.min(q!.max!, +x)) : x }
  return o
}
cmd('set_transition', a => a.type === 'none' ? 'Retirer la transition' : `Transition ${transitionDef(a.type)?.label ?? a.type}`, `Transition à l'entrée (edge in) ou à la sortie (out) d'un plan. Entre deux plans adjacents, elle se pose en « in » sur le plan de droite, centrée sur la coupe. Types : ${FAMILIES.map(k => `${k} : ${TRANSITIONS.filter(t => t.cat === k).map(t => t.id).join(', ')}`).join('. ')}. none retire. Réglages propres à chacune : list_effects avec category « transitions ». Tous acceptent params.ease (allure) et params.reverse (jouer à l'envers). Une transition se justifie par le récit : la coupe franche reste la règle.`, { clips: z.array(z.string()).optional(), type: z.string(), duration: Time.default('0.5s'), edge: z.enum(['in', 'out']).default('in'), params: z.record(z.string(), z.any()).optional() }, (c, a) => {
  const out: any[] = []
  if (a.type !== 'none') a.params = transitionParams(c, a.type, a.params)
  for (const i of sel(c, a.clips)) {
    const v = vis(c, i), k = a.edge === 'in' ? 'tin' : 'tout'
    if (a.type === 'none') { delete v[k]; if (a.edge === 'out') { const n = nextClip(c.tl, v); if (n) delete n.tin } continue }
    if (!transitionDef(a.type) && c.p.shaders[a.type]?.kind !== 'transition') ops.err(`Transition inconnue : ${a.type}`)
    const pv = a.edge === 'in' ? prevClip(c.tl, v) : nextClip(c.tl, v)
    if (a.edge === 'out' && pv) { pv.tin = { type: a.type, dur: Math.max(2, Math.min(T(c, a.duration), v.dur, pv.dur)), params: a.params }; out.push({ clip: pv.id, dur: pv.tin.dur }); continue }
    const d = Math.max(2, Math.min(T(c, a.duration), v.dur, pv ? pv.dur * 2 : 1e9)); v[k] = { type: a.type, dur: d, params: a.params }
    const short = pv && ops.handles(c.p, c.tl, pv)[1] < d / 2 ? 'Le plan sortant manque de matière après la coupe : sa dernière image sera figée.' : undefined; out.push({ clip: v.id, dur: d, warning: short })
  }
  return out
})
cmd('add_markers', 'Poser des repères', 'Pose des repères commentés sur la timeline.', { markers: z.array(z.object({ at: Time, text: z.string(), color: z.string().optional() })).min(1) }, (c, a) => { for (const m of a.markers) c.tl.markers.push({ id: uid('k'), t: T(c, m.at), text: m.text, color: m.color, by: c.by === 'user' ? 'user' : 'agent' }); c.tl.markers.sort((x, y) => x.t - y.t) })
cmd('delete_markers', 'Retirer des repères', 'Retire des repères (tous par défaut).', { ids: z.array(z.string()).optional() }, (c, a) => { c.tl.markers = a.ids ? c.tl.markers.filter(m => !a.ids!.includes(m.id)) : [] })
cmd('delete_words', a => `Couper ${a.words.length} passage(s) dans le texte`, "Montage par le texte : retire des mots prononcés. Chaque entrée vise un plan et un intervalle [de, à] en secondes de la source (voir get_transcript). Les coupes sont adoucies pour éviter les clics.", { words: z.array(z.object({ clip: z.string(), from: z.number(), to: z.number() })).min(1) }, (c, a) => {
  const r: [number, number][] = []
  for (const w of a.words) { const x = ops.getClip(c.tl, w.clip), s = speedOf(x); if (s <= 0) continue; const f = (t: number) => clamp(x.start + Math.round(frameOf(c.tl, x, t)), x.start, clipEnd(x)); const q: [number, number] = [f(w.from), f(w.to)]; if (q[1] > q[0]) r.push(q) }
  const said = new Set(a.words.map(w => c.tl.clips[w.clip]?.media ?? ''))
  if (!r.length) ops.err('Ces passages ne sont pas dans la timeline.')
  const u = r.sort((x, y) => x[0] - y[0]).reduce((m: [number, number][], q) => { const l = m[m.length - 1]; if (l && q[0] <= l[1]) l[1] = Math.max(l[1], q[1]); else m.push(q); return m }, [])
  for (const [x, y] of [...u].reverse()) ops.rippleRange(c.tl, x, y, said); smoothCuts(c.tl); return { removed: u.length, duration: tc(c.tl, duration(c.tl)) }
})
export function smoothCuts(tl: Timeline) { for (const x of Object.values(tl.clips)) if (x.link && ops.getTrack(tl, x.track).kind === 'audio') { if (prevClip(tl, x)) (x.audio ??= {}).fadeIn = Math.max(1, x.audio?.fadeIn ?? 0); if (nextClip(tl, x)) (x.audio ??= {}).fadeOut = Math.max(1, x.audio?.fadeOut ?? 0) } }

// ——— Étalonnage
const W4 = animatable('[r, v, b, maître], neutre 0, réglages fins de l’ordre de ±0.02 à ±0.15.', wheel)
const Range = z.tuple([z.number(), z.number(), z.number()])
export const KEY0 = { on: true, h: [0, 1, 0.05], s: [0, 1, 0.05], l: [0, 1, 0.05] }
const NodeShape = z.object({ name: z.string(), on: z.boolean(), mix: animatable('Dosage 0-1.'), exposure: animatable('Diaphs.'), temp: animatable('-100 froid à 100 chaud.'), tint: animatable('-100 vert à 100 magenta.'), contrast: animatable('1 = neutre.'), pivot: animatable('Pivot du contraste.'), sat: animatable('1 = neutre.'), vib: animatable('-1 à 1.'), hue: animatable('Degrés.'), shadows: animatable('-1 à 1.'), highlights: animatable('-1 à 1.'), lift: W4, gamma: W4, gain: W4, offset: W4,
  join: z.enum(['serie', 'parallele', 'calque', 'exterieur']).describe('serie (défaut) : à la suite. parallele : part de la même image que le nœud précédent, les corrections s’ajoutent. calque : part de la même image et se pose par-dessus, à travers sa sélection. exterieur : tout ce que la sélection du nœud précédent a laissé.'),
  logLow: W4.describe('Roue logarithmique des basses lumières, [r, v, b, maître], ±0.02 à ±0.2'), logMid: W4, logHigh: W4, logRange: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).describe('Seuils des roues logarithmiques, défaut [0.33, 0.62]'),
  ...Object.fromEntries(ZONES.map(z => [z.id, W4.describe(`Zone « ${z.label} » : [r, v, b, exposition] en diaphragmes, ${z.up ? 'au-dessus' : 'au-dessous'} de ${z.at} diaph. du gris moyen`)])) as Record<Zone, typeof W4>,
  zones: z.partialRecord(z.enum(ZONES.map(z => z.id) as [Zone, ...Zone[]]), z.tuple([z.number().min(-10).max(10), z.number().min(0.05).max(6), z.number().min(0).max(3)])).describe('Par zone : [seuil en diaphragmes, douceur, saturation]'),
  detail: animatable('Détail des tons moyens, -1 (peau douce) à 1 (relief).'),
  warp: z.object({ pts: checked(points).describe('[[teinte, saturation, Δteinte, Δsaturation, Δlumière]…], teinte et saturation de 0 à 1. Un point à zéro protège sa couleur.'), size: z.number().min(0.03).max(0.6).optional().describe('Étendue du voisinage, défaut 0.16') }).nullable().describe('Maillage de couleur : déplace des couleurs précises, le reste ne bouge pas.'),
  curves: z.object({ m: Curve, r: Curve, g: Curve, b: Curve, hh: Curve, hs: Curve, hl: Curve, ls: Curve, ss: Curve }).partial().nullable().describe('Points [[x,y]…] de 0 à 1. m/r/g/b : tons. hh/hs/hl : teinte→teinte/saturation/luminance, ls : luminance→saturation, ss : saturation→saturation ; pour ces cinq-là 0,5 = neutre. Teintes : 0 rouge, .17 jaune, .33 vert, .5 cyan, .67 bleu, .83 magenta. Peau ≈ 0.05.'),
  key: z.object({ on: z.boolean(), mode: z.enum(['hsl', 'rgb', 'lum', 'points']).describe('points : couleurs prélevées, voir pick_color'), h: Range.describe('[centre, largeur, douceur] 0-1'), s: Range.describe('[bas, haut, douceur]'), l: Range, r: Range, g: Range, b: Range, add: checked(points), sub: checked(points), tol: z.number().min(0).max(1).describe('Mode points : écart accepté, défaut 0.05'), soft: z.number().min(0).max(1),
    denoise: z.number().min(0).max(1).describe('Le grain ne troue plus la sélection'), clean: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).describe('[noir, blanc] : en dessous tout est exclu, au-dessus tout est pris'), grow: z.number().min(-60).max(60).describe('px, étend ou contracte'), blur: z.number().min(0).max(200).describe('px'), invert: z.boolean(), show: z.boolean() }).partial().nullable().describe('Qualificateur : limite le nœud à une couleur. Les champs absents gardent leur valeur.'), mask: z.any().describe('Fenêtre : voir set_mask'), lut: z.object({ path: z.string(), mix: z.number().optional(), space: z.enum(['rec709', 'acescct', 'source']).optional().describe('source = LUT caméra log→709') }).nullable() }).partial()
/** Nœud commun au groupe du plan. */
const groupNode = (tl: Pick<Timeline, 'groups'>, x: Clip, k: string | number): GradeNode | undefined => { const g = groupOf(tl, x); return [...(g?.before?.nodes ?? []), ...(g?.after?.nodes ?? [])].find(n => n.id === k || n.name === k) }
const nodeOf = (x: Clip | Timeline, k?: string | number, tl?: Timeline): GradeNode => {
  if (tl && k !== undefined && 'track' in x && !x.grade?.nodes.some((n, i) => n.id === k || n.name === k || i === k)) { const n = groupNode(tl, x, k); if (n) return n }
  const g: Grade = (x.grade ??= { nodes: [] })
  if (k === undefined) { if (!g.nodes.length) g.nodes.push({ id: uid('n'), name: 'Primaire', on: true }); return g.nodes[0] }
  return (typeof k === 'number' ? g.nodes[k] : g.nodes.find(n => n.id === k || n.name === k)) ?? ops.err(`Nœud introuvable : ${k}. Nœuds : ${g.nodes.map(n => `${n.id} (${n.name})`).join(', ') || 'aucun'}.`)
}
cmd('grade', a => a.new_node ? `Nœud « ${a.new_node} »` : 'Étalonner', "Règle l'étalonnage d'un ou plusieurs plans (ou de la timeline entière avec clips:[\"timeline\"]). Sans node : le premier nœud. new_node crée un nœud nommé à la suite ; where le pose dans le groupe du plan (voir group_clips), avant ou après les nœuds de chaque plan : un seul geste règle alors toute la scène. Un nœud de groupe se règle ensuite par son identifiant, depuis n’importe quel plan du groupe. Ordre conseillé : équilibre (exposition, température, contraste) → secondaires (peau, ciel) → look. Vérifiez avec look et scopes.", { clips: z.array(z.string()).optional(), node: z.union([z.string(), z.number()]).optional(), new_node: z.string().optional(), where: z.enum(['plan', 'groupe-avant', 'groupe-apres']).default('plan').describe('Où créer new_node'), set: NodeShape, rolloff: z.number().min(0).max(1).optional().describe('Adoucit les hautes lumières écrêtées') }, (c, a) => {
  const targets: (Clip | Timeline)[] = a.clips?.length === 1 && a.clips[0] === 'timeline' ? [c.tl] : sel(c, a.clips).map(i => vis(c, i)), out = []
  const made = new Map<string, GradeNode>()
  for (const x of new Set(targets)) {
    let n: GradeNode; if (a.new_node && a.where !== 'plan') { const g = 'track' in x ? groupOf(c.tl, x) : undefined; if (!g) ops.err(`${x.name} n’est dans aucun groupe : group_clips d’abord.`); if (made.has(g!.id)) continue; const k = a.where === 'groupe-avant' ? 'before' : 'after'; n = { id: uid('n'), name: a.new_node, on: true }; (g![k] ??= { nodes: [] }).nodes.push(n); made.set(g!.id, n) } else if (a.new_node) { n = { id: uid('n'), name: a.new_node, on: true }; (x.grade ??= { nodes: [] }).nodes.push(n) } else n = nodeOf(x, a.node, c.tl)
    const s: any = { ...a.set }; if (s.curves && n.curves) s.curves = merge({ ...n.curves }, s.curves); if (s.key) s.key = { ...JSON.parse(JSON.stringify(n.key ?? KEY0)), ...s.key }; if (s.zones) s.zones = { ...n.zones, ...s.zones }; for (const k of WHEELS) if (Array.isArray(s[k])) { while (s[k].length < 4) s[k].push(0) } else if (typeof s[k] === 'number') s[k] = [0, 0, 0, s[k]]
    if (s.lut) s.lut = { ...s.lut }; if (s.mask) s.mask = checkMask(c.p, s.mask); merge(n, s); if (a.rolloff !== undefined) x.grade!.rolloff = a.rolloff; out.push({ target: x.id, node: n.id })
  }
  return out
})
cmd('update_nodes', 'Organiser les nœuds', 'Supprime, réordonne ou vide les nœuds d’un plan.', { clip: z.string(), remove: z.array(z.string()).optional(), order: z.array(z.string()).optional(), reset: z.boolean().optional() }, (c, a) => { const x = a.clip === 'timeline' ? c.tl : vis(c, a.clip); if (a.reset) { delete x.grade; return } const gr = 'track' in x ? groupOf(c.tl, x) : undefined, ask = [...(a.remove ?? []), ...(a.order ?? [])]; if (gr) for (const k of ['before', 'after'] as const) { const l = gr[k]; if (!l) continue; if (a.remove) l.nodes = l.nodes.filter(n => !a.remove!.includes(n.id)); if (a.order && l.nodes.some(n => ask.includes(n.id))) l.nodes.sort((p, q) => a.order!.indexOf(p.id) - a.order!.indexOf(q.id)); if (!l.nodes.length) delete gr[k] } const g = x.grade ?? (gr ? { nodes: [] } as Grade : ops.err('Pas d’étalonnage.')); if (a.remove) g.nodes = g.nodes.filter(n => !a.remove!.includes(n.id)); if (a.order) g.nodes.sort((p, q) => a.order!.indexOf(p.id) - a.order!.indexOf(q.id)); return g.nodes.map(n => ({ id: n.id, name: n.name })) })
const cloneGrade = (g: Grade): Grade => ({ ...JSON.parse(JSON.stringify(g)), nodes: g.nodes.map(n => ({ ...JSON.parse(JSON.stringify(n)), id: uid('n') })) })
cmd('copy_grade', 'Copier l’étalonnage', "Copie l'étalonnage d'un plan vers d'autres.", { from: z.string(), to: Ids }, (c, a) => { const g = vis(c, a.from).grade ?? ops.err('Le plan de référence n’est pas étalonné.'); for (const i of a.to) vis(c, i).grade = cloneGrade(g) })
cmd('save_look', a => `Enregistrer le look ${a.name}`, "Enregistre l'étalonnage d'un plan comme look réutilisable.", { clip: z.string(), name: z.string() }, (c, a) => { const g = vis(c, a.clip).grade ?? ops.err('Pas d’étalonnage à enregistrer.'); c.p.looks.push({ id: uid('k'), name: a.name, grade: cloneGrade(g) }) })
cmd('still', a => a.remove ? 'Retirer une référence' : 'Garder une référence', "Garde un plan étalonné comme image de référence, pour comparer d'autres plans avec look compare:\"still\". remove retire une référence.", { clip: z.string().optional(), at: Time.optional(), name: z.string().optional(), remove: z.string().optional() }, (c, a) => {
  const l = (c.p.stills ??= []); if (a.remove) { if (!l.some(s => s.id === a.remove)) ops.err(`Référence introuvable : ${a.remove}`); c.p.stills = l.filter(s => s.id !== a.remove); return {} }
  const x = vis(c, a.clip ?? sel(c, undefined)[0]), f = a.at === undefined ? x.dur >> 1 : Math.min(x.dur - 1, Math.max(0, parseTime(c.tl, a.at) - x.start)), k: Clip = JSON.parse(JSON.stringify(x)); delete k.tin; delete k.tout; delete k.link; delete k.audio; delete k.follow
  const s = { id: uid('r'), name: a.name ?? `${x.name} ${l.length + 1}`, clip: k, f, width: c.tl.width, height: c.tl.height }; l.push(s); return { still: s.id, name: s.name }
})
cmd('apply_still', 'Reprendre une référence', "Donne à des plans l'étalonnage d'une référence gardée avec still.", { clips: z.array(z.string()).optional(), still: z.string() }, (c, a) => { const g = c.p.stills?.find(s => s.id === a.still || s.name === a.still)?.clip.grade ?? ops.err(`Référence introuvable ou sans étalonnage : ${a.still}`); for (const i of sel(c, a.clips)) vis(c, i).grade = cloneGrade(g) })
cmd('apply_look', a => `Appliquer le look ${a.look}`, `Ajoute un look à la suite des nœuds existants. Looks fournis : ${'{looks}'} ; ou un look du projet.`, { clips: z.array(z.string()).optional(), look: z.string(), strength: z.number().min(0).max(1).default(1) }, (c, a) => {
  const l = c.p.looks.find(l => l.id === a.look || l.name === a.look)?.grade ?? LOOKS.find(l => l.id === a.look || l.name === a.look)?.grade ?? ops.err(`Look inconnu : ${a.look}`)
  const ts = a.clips?.[0] === 'timeline' ? [c.tl] : sel(c, a.clips).map(i => vis(c, i)); for (const x of new Set<Clip | Timeline>(ts)) { const g = cloneGrade(l); for (const n of g.nodes) n.mix = (typeof n.mix === 'number' ? n.mix : 1) * a.strength; (x.grade ??= { nodes: [] }).nodes.push(...g.nodes) }
})

filmCommands({ cmd: cmd as any, Time, Ids, T, sel, vis, snd, merge, brief, animatable, cloneGrade, title: () => TitleShape, num })
rhythmCommands({ cmd: cmd as any, Time, Ids, T, sel, vis, snd, merge, brief, animatable, cloneGrade, title: () => TitleShape, num })
spaceCommands({ cmd: cmd as any, Time, Ids, T, sel, vis, snd, merge, brief, animatable, cloneGrade, title: () => TitleShape, num }, { checkParams: (c, type, v) => nodeParams(c.p, type, v), topVideo })

// ——— Effets, masques, suivi
export function checkParams(p: Project, type: string, params: Record<string, any>, defs?: ParamDef[]) {
  const d = defs ?? effectDef(type)?.params ?? p.shaders[type]?.params ?? ops.err(`Effet inconnu : ${type}. Voir list_effects.`)
  for (const [k, v] of Object.entries(params)) { const q = d.find(x => x.id === k); if (!q && k !== 'tracker') ops.err(`« ${k} » n'existe pas pour ${type}. Paramètres : ${d.map(x => x.id).join(', ')}.`); if (q?.type === 'enum' && typeof v === 'string' && !q.opts!.includes(v)) ops.err(`${k} : valeurs possibles ${q.opts!.join(', ')}.`); if (!q || v === null) continue
    const list0: any = q.type === 'media' ? p.media : q.type === 'matte' ? p.mattes : q.type === 'tracker' ? p.trackers : q.type === 'model' ? p.models ?? {} : q.type === 'solve' ? p.solves ?? {} : null; if (list0 && v !== '' && !list0[String(v)]) ops.err(`${k} : ${q.type === 'media' ? 'média' : q.type === 'matte' ? 'matte' : q.type === 'model' ? 'modèle 3D' : q.type === 'solve' ? 'caméra retrouvée' : 'suivi'} inconnu (${v}).`)
    if (type === 'expr') { const w = checkExpr(String(v)); if (w) ops.err(`${k} : ${w}.`) }
    try { params[k] = q.type === 'float' || q.type === 'angle' ? animated(v, x => clamp(num(x), q.min ?? -Infinity, q.max ?? Infinity)) : q.type === 'point' ? animated(v, list(2)) : q.type === 'vec' ? animated(v, list(3)) : q.type === 'bool' ? animated(v, x => x === true || x === 1 || x === 'true') : q.type === 'color' ? animated(v, colour) : v } catch (e: any) { ops.err(`${k} : ${e.message}.`) } }
  return params
}
cmd('add_effect', a => `Effet ${effectDef(a.type)?.label ?? a.type}`, 'Ajoute un effet à un ou plusieurs plans. list_effects donne la bibliothèque et les paramètres. Un masque peut limiter l’effet.', { clips: z.array(z.string()).optional(), type: z.string(), params: z.record(z.string(), z.any()).default({}), mask: z.any().optional(), mix: animatable('Dosage 0-1.').optional(), index: z.number().int().optional() }, (c, a) => {
  const out = []; for (const i of new Set(sel(c, a.clips).map(i => vis(c, i).id))) { const x = c.tl.clips[i], e: Effect = { id: uid('e'), type: a.type, on: true, params: checkParams(c.p, a.type, { ...a.params }), mask: a.mask && checkMask(c.p, a.mask), mix: a.mix }; const f = (x.fx ??= []); a.index === undefined ? f.push(e) : f.splice(a.index, 0, e); out.push({ clip: i, effect: e.id }) } return out
})
cmd('update_effect', 'Régler l’effet', 'Modifie les paramètres, le masque, le dosage (mix) ou l’activation d’un effet.', { clip: z.string(), effect: z.string(), params: z.record(z.string(), z.any()).optional(), on: z.boolean().optional(), mix: animatable('Dosage 0-1.').optional(), mask: z.any().optional() }, (c, a) => { const e = vis(c, a.clip).fx?.find(e => e.id === a.effect || e.type === a.effect) ?? ops.err('Effet introuvable sur ce plan.'); if (a.params) merge(e.params, checkParams(c.p, e.type, a.params)); if (a.on !== undefined) e.on = a.on; if (a.mix !== undefined) e.mix = a.mix; if (a.mask !== undefined) e.mask = a.mask ? checkMask(c.p, a.mask) : undefined })
cmd('remove_effects', 'Retirer des effets', 'Retire des effets d’un plan (tous par défaut).', { clip: z.string(), effects: z.array(z.string()).optional() }, (c, a) => { const x = vis(c, a.clip); x.fx = a.effects ? x.fx?.filter(e => !a.effects!.includes(e.id) && !a.effects!.includes(e.type)) : [] })
const checkMask = (p: Project, m: any): Mask => {
  if (typeof m !== 'object' || (m.shapes && !Array.isArray(m.shapes))) ops.err('Masque : {shapes:[…], matte, tracker, invert, grow, feather}.')
  const o: Mask = { ...m, shapes: m.shapes ?? [] }
  if (o.matte && !p.mattes[o.matte]) ops.err(`Matte inconnu : ${o.matte}`); if (o.tracker && !p.trackers[o.tracker]) ops.err(`Tracker inconnu : ${o.tracker}`)
  for (const s of o.shapes) if (!['ellipse', 'rect', 'poly', 'gradient'].includes(s.type)) ops.err('Forme de masque : ellipse, rect, poly ou gradient.')
  try { o.shapes = o.shapes.map(s => { const q: any = { ...s }; for (const k of ['x', 'y', 'w', 'h', 'rot', 'soft', 'opacity']) if (q[k] !== undefined) q[k] = animated(q[k], num); if (q.pts) q.pts = Array.isArray(q.pts) && Array.isArray(q.pts[0]) ? points(q.pts) : animated(q.pts, points); if (q.type === 'poly' && !q.pts) throw new Error('poly veut pts'); return q }) } catch (e: any) { ops.err(`Masque : ${e.message}.`) }
  return o
}
cmd('set_mask', 'Poser un masque', `Masque un plan entier (target "clip"), un effet ("fx:<id>") un nœud d'étalonnage ("grade:<id>") ou un nœud de composition ("node:<id>" : contenu d'une rotoscopie, ou zone où le nœud agit). mask = {shapes:[{type, x, y, w, h, rot, soft, pts, op}], matte, tracker, invert, grow, feather}. Coordonnées 0-1, origine en haut à gauche ; w/h sont des demi-axes ; gradient va de (x,y) opaque à (w,h) transparent ; poly prend pts [[x,y],…], ou [x,y, poignée entrante dx,dy, poignée sortante dx,dy, adoucissement du point en px] pour des courbes de Bézier. opacity 0-1 et pts s'animent. matte vient de segment_object, tracker de track_motion : le masque suit alors le sujet. mask null retire.`, { clip: z.string(), target: z.string().default('clip'), mask: z.any() }, (c, a) => {
  const x = vis(c, a.clip), [k, id] = a.target.split(':'), m = a.mask ? checkMask(c.p, a.mask) : undefined
  if (k === 'clip') x.mask = m; else if (k === 'fx') (x.fx?.find(e => e.id === id || e.type === id) ?? ops.err('Effet introuvable.')).mask = m; else if (k === 'grade') nodeOf(x, id, c.tl).mask = m; else if (k === 'node') (x.graph?.nodes.find(n => n.id === id) ?? ops.err('Nœud introuvable.')).mask = m; else ops.err('target : clip, fx:<id>, grade:<id> ou node:<id>.')
})

// ——— Compositing par nœuds
const NodeIn = z.strictObject({ id: z.string().regex(/^[\w-]{1,40}$/).optional().describe('Nom court choisi par toi, pour le relier'), type: z.string(), name: z.string().max(80).optional(), in: z.record(z.string(), z.string()).optional().describe('entrée → nœud : { image, A, mask… }'), after: z.string().optional().describe('S’insère sur le fil principal, juste après ce nœud'), params: z.record(z.string(), z.any()).optional(), mask: z.any().optional(), mix: animatable('Dosage 0-1.').optional(), on: z.boolean().optional(), x: z.number().optional(), y: z.number().optional() })
const gnodeOf = (g: Graph, id: string) => g.nodes.find(n => n.id === id) ?? ops.err(`Nœud introuvable dans la composition : ${id}. Présents : ${g.nodes.map(n => `${n.id} (${n.type})`).join(', ')}`)
const nodeParams = (p: Project, type: string, v: Record<string, any>) => checkParams(p, type, v, nodeDef(type, p.shaders)!.params)
function plug(p: Project, g: Graph, to: string, input: string, from: string | null) {
  const n = gnodeOf(g, to), d = nodeDef(n.type, p.shaders)!, ok = inputsOf(d).map(q => q.id); if (!ok.includes(input)) ops.err(ok.length ? `${to} n’a pas d’entrée « ${input} ». Entrées : ${ok.join(', ')}.` : `${to} n’a pas d’entrée.`)
  if (!from) { delete n.in[input]; return } gnodeOf(g, from); if (loops(g, from, to)) ops.err(`Relier ${from} à ${to} fermerait une boucle.`); n.in[input] = from
}
cmd('edit_graph', a => a.label ?? (a.template ? `Composition « ${templateDef(a.template)?.label ?? a.template} »` : a.remove?.length && !a.add ? 'Retirer des nœuds' : a.add?.length === 1 ? `Nœud ${nodeDef(a.add[0].type)?.label ?? a.add[0].type}` : 'Modifier la composition'),
  `Compositing par nœuds d'un plan, calculé avant ses effets et son étalonnage. Crée, relie, règle et retire des nœuds en une seule étape. Un graphe neuf contient « plan » (l'image du plan) et « sortie » (le résultat). Chaque nœud a ses entrées : image (fond ou image principale), A (devant ou seconde image), et mask (l'alpha d'un autre nœud limite l'action). list_nodes donne la bibliothèque. template pose un graphe prêt : ${TEMPLATES.map(t => t.id).join(', ')}. Ordre appliqué : template, remove, add, connect, update.`,
  { clip: z.string().optional(), template: z.string().optional(), options: z.strictObject({ media: z.string().optional(), tracker: z.string().optional(), matte: z.string().optional(), color: z.string().optional(), frame: z.number().optional(), model: z.string().optional(), solve: z.string().optional(), text: z.string().optional(), floor: z.enum(['visible', 'ombres', 'aucun']).optional() }).optional().describe('Pour template'), from_effects: z.boolean().optional().describe('Passe les effets du plan dans le graphe, en nœuds'), remove: z.array(z.string()).optional(), add: z.array(NodeIn).optional(), connect: z.array(z.strictObject({ to: z.string(), input: z.string().default('image'), from: z.string().nullable() })).optional().describe('from null débranche'), update: z.array(z.strictObject({ id: z.string(), name: z.string().max(80).nullable().optional(), params: z.record(z.string(), z.any()).optional().describe('null rend la valeur d’origine'), mask: z.any().optional(), mix: animatable('Dosage 0-1.').optional(), on: z.boolean().optional(), x: z.number().optional(), y: z.number().optional() })).optional(), on: z.boolean().optional().describe('Active ou coupe toute la composition'), arrange: z.boolean().optional().describe('Range les nœuds'), delete: z.boolean().optional().describe('Supprime la composition'), label: z.string().max(80).optional() }, (c, a) => {
    const x = vis(c, sel(c, a.clip ? [a.clip] : undefined)[0]); if (a.delete) { delete x.graph; return }
    if (a.options) for (const [k, l] of [['media', c.p.media], ['tracker', c.p.trackers], ['matte', c.p.mattes], ['model', c.p.models ?? {}], ['solve', c.p.solves ?? {}]] as [string, Record<string, any>][]) if ((a.options as any)[k] && !l[(a.options as any)[k]]) ops.err(`${k} inconnu : ${(a.options as any)[k]}`)
    const fresh = !x.graph || !!a.template, t = a.template ? templateDef(a.template) ?? ops.err(`Modèle inconnu : ${a.template}. Modèles : ${TEMPLATES.map(t => t.id).join(', ')}`) : templateDef('vide')!
    if (fresh) x.graph = { nodes: t!.build(a.options ?? {}).map(n => ({ ...n, in: n.in ?? {}, params: n.params ?? {} })) as GraphNode[] }
    const g = x.graph!, made: string[] = []; if (a.on !== undefined) g.on = a.on
    // Un nœud retiré ne coupe pas le fil : ce qui le suivait reçoit son image principale.
    for (const id of a.remove ?? []) { const n = gnodeOf(g, id); if (n.type === 'sortie') ops.err('La sortie ne se retire pas.'); g.nodes = g.nodes.filter(q => q !== n); for (const q of g.nodes) for (const [i, v] of Object.entries(q.in)) if (v === id) { if (n.in.image && i !== 'mask') q.in[i] = n.in.image; else delete q.in[i] } }
    const later: [string, string, string][] = []
    for (const s of a.add ?? []) {
      const d = nodeDef(s.type, c.p.shaders) ?? ops.err(`Nœud inconnu : ${s.type}. Voir list_nodes.`); if (s.type === 'sortie' && outNode(g)) ops.err('La composition a déjà une sortie.')
      const base = s.id ?? s.type; let id = base; for (let i = 2; g.nodes.some(n => n.id === id); i++) { if (s.id) ops.err(`Le nœud ${s.id} existe déjà.`); id = `${base}-${i}` }
      const n: GraphNode = { id, type: s.type, in: {}, params: nodeParams(c.p, s.type, { ...(s.params ?? {}) }), ...(s.name && { name: s.name }), ...(s.mix !== undefined && { mix: s.mix }), ...(s.on === false && { on: false }), ...(s.mask && { mask: checkMask(c.p, s.mask) }), ...(s.x !== undefined && { x: s.x }), ...(s.y !== undefined && { y: s.y }) }
      g.nodes.push(n); made.push(id)
      if (s.after) { const p0 = gnodeOf(g, s.after), wires = g.nodes.flatMap(q => q === n ? [] : Object.entries(q.in).filter(([i, v]) => i !== 'mask' && v === p0.id).map(([i]) => [q, i] as const)), main = wires.filter(([, i]) => i === 'image'), cut = main.length ? main : wires.length === 1 ? wires : [], user = cut.map(([q]) => q); if (!d.inputs.length) ops.err(`${s.type} n’a pas d’entrée : relie-le avec in ou connect.`); n.in.image = p0.id; for (const [q, i] of cut) q.in[i] = id; if (n.x === undefined && p0.x !== undefined) { n.x = p0.x; n.y = p0.y! + 72; const push = (q: GraphNode, y: number, k = 0) => { if (q.y === undefined || q.y >= y || k > 200) return; q.y = y; for (const w of g.nodes) if (Object.values(w.in).includes(q.id)) push(w, y + 72, k + 1) }; for (const q of user) push(q, n.y + 72) } }
      for (const [i, v] of Object.entries(s.in ?? {})) later.push([id, i, v])
    }
    for (const [to, i, from] of later) plug(c.p, g, to, i, from)
    for (const k of a.connect ?? []) plug(c.p, g, k.to, k.input, k.from)
    for (const u of a.update ?? []) { const n = gnodeOf(g, u.id); if (u.params) merge(n.params, nodeParams(c.p, n.type, u.params)); if (u.name !== undefined) { if (u.name) n.name = u.name; else delete n.name } if (u.mask !== undefined) n.mask = u.mask ? checkMask(c.p, u.mask) : undefined; if (u.mix !== undefined) n.mix = u.mix; if (u.on !== undefined) n.on = u.on; if (u.x !== undefined) n.x = u.x; if (u.y !== undefined) n.y = u.y }
    if (a.from_effects && x.fx?.length) { const o = outNode(g)!; for (const e of x.fx) { let id = e.type; for (let i = 2; g.nodes.some(n => n.id === id); i++) id = `${e.type}-${i}`; g.nodes.push({ id, type: e.type, in: o.in.image ? { image: o.in.image } : {}, params: e.params, mask: e.mask, mix: e.mix, on: e.on }); o.in.image = id; made.push(id) } x.fx = [] }
    if (!outNode(g)) ops.err('La composition n’a plus de sortie.')
    layout(g, fresh || !!a.arrange || !!a.from_effects)
    return { clip: x.id, ...(made.length ? { added: made } : {}), nodes: g.nodes.map(n => ({ id: n.id, type: n.type, ...(Object.keys(n.in).length ? { in: n.in } : {}) })), ...(outNode(g)!.in.image ? {} : { attention: 'La sortie n’est reliée à rien : le plan est vide.' }) }
  })
cmd('copy_graph', 'Copier la composition', "Copie la composition par nœuds d'un plan vers d'autres.", { from: z.string(), to: Ids }, (c, a) => { const g = vis(c, a.from).graph ?? ops.err('Ce plan n’a pas de composition.'); for (const i of a.to) vis(c, i).graph = JSON.parse(JSON.stringify(g)) })
cmd('follow', 'Accrocher à un mouvement', "Accroche un titre, une image ou un générateur à un point suivi d'un autre plan (track_motion). position : suit le point ; full : épouse aussi l'échelle, la rotation et la perspective.", { clip: z.string(), tracker: z.string().nullable(), host: z.string().optional().describe('Plan suivi'), mode: z.enum(['position', 'full']).default('position') }, (c, a) => { const x = vis(c, a.clip); if (!a.tracker) { delete x.follow; return } const t = c.p.trackers[a.tracker] ?? ops.err('Tracker inconnu.'), h = a.host ? vis(c, a.host) : Object.values(c.tl.clips).find(o => o.media === t.media && o.start < clipEnd(x) && clipEnd(o) > x.start && ops.getTrack(c.tl, o.track).kind === 'video') ?? ops.err('Le plan suivi n’est pas sous cet élément.'); x.follow = { tracker: t.id, clip: h.id, mode: a.mode } })

// ——— Médias
cmd('update_media', 'Annoter le média', 'Nom, étiquettes, notes, espace colorimétrique d’entrée.', { media: z.array(z.string()).min(1), name: z.string().optional(), tags: z.array(z.string()).optional(), notes: z.string().optional(), space: z.enum(Object.keys(SPACES) as [string, ...string[]]).optional() }, (c, a) => { const { media, ...r } = a; for (const i of media) merge(c.p.media[i] ?? ops.err(`Média introuvable : ${i}`), r) })
cmd('remove_media', 'Retirer du projet', 'Retire un média du projet et ses plans. Le fichier reste sur le disque.', { media: z.array(z.string()).min(1) }, (c, a) => { for (const i of a.media) { for (const t of Object.values(c.p.timelines)) for (const x of Object.values(t.clips)) if (x.media === i) delete t.clips[x.id]; delete c.p.media[i] } })
cmd('replace_media', 'Remplacer la source', 'Remplace la source de plans par un autre média (version nettoyée ou truquée) sans toucher au montage. offset : décalage en secondes si le nouveau média ne couvre que le passage utilisé.', { clips: Ids, media: z.string(), offset: z.number().default(0) }, (c, a) => { const m = c.p.media[a.media] ?? ops.err('Média introuvable.'); for (const i of a.clips) { const x = vis(c, i); x.media = m.id; x.in = Math.max(0, x.in - a.offset); if (m.kind !== 'image' && x.in + srcSpan(c.tl, x) > m.duration + 0.05) x.in = Math.max(0, m.duration - srcSpan(c.tl, x)); ops.limitToSource(c.p, c.tl, x) } })
// Seule la validation du conducteur crée la timeline. Refaire la recherche
// empêche une transcription modifiée de déplacer silencieusement une coupe.
cmd('assemble_script', a => `Prémontage · ${a.name}`, 'Interne.', {
  ...Script.shape, markers: z.boolean().default(true), subtitles: z.boolean().default(false)
}, (c, a) => {
  const takes = matchScript(c.p, c.tl, a).map(({ line, takes }, i) => {
    const t = takes[0]
    if (!t || line.media !== t.media || line.near !== t.from)
      ops.err(`Réplique ${i + 1} à vérifier. La prise a changé ou n’est plus disponible.`)
    return t
  })
  if (conflicts(takes).size) ops.err('Deux répliques reprennent les mêmes mots dans une prise.')
  const tl = newTimeline(a.name, c.tl.width, c.tl.height, [...c.tl.fps])
  tl.output = c.tl.output
  if (c.tl.peak !== undefined) tl.peak = c.tl.peak
  tl.tracks[1].role = 'dialogue'
  const ctx = { ...c, tl, selection: [], playhead: 0 }
  const clips = takes.map(t => ({ media: t.media, in: toSec(tl, t.start), duration: t.frames }))
  const add = COMMANDS.get('add_clips')!
  add.run(ctx, add.args.parse({ clips }))
  let pos = 0
  takes.forEach((take, i) => {
    const line = a.lines[i]
    if (a.markers) tl.markers.push({ id: uid('k'), by: c.by === 'agent' ? 'agent' : 'user', t: pos, dur: take.frames,
      text: [line.why, take.text, c.p.media[take.media].name + ' · ' + tc(tl, take.start)].filter(Boolean).join(' — ') })
    pos += take.frames
  })
  smoothCuts(tl)
  let subtitles = 0
  if (a.subtitles) {
    const sub = COMMANDS.get('add_subtitles')!
    subtitles = sub.run(ctx, sub.args.parse({})).subtitles
    if (!subtitles) ops.err('Aucun sous-titre lisible pour ces prises.')
  }
  // Le prémontage validé reste dans les conducteurs du film : il se reprend, se décline et se compare.
  const lines = takes.map((t, i) => ({ id: uid('li'), quote: a.lines[i].quote, media: t.media, near: t.from, ...(a.lines[i].why ? { why: a.lines[i].why } : {}), by: 'dit' as const })), first = tl.tracks[0].id
  for (const x of Object.values(tl.clips)) { const i = Object.values(tl.clips).filter(y => y.track === first || !tl.clips[x.id].link).filter(y => y.track === (x.link ? first : x.track)).sort((m, n) => m.start - n.start).findIndex(y => y.start === x.start); if (i >= 0 && lines[i] && x.media === lines[i].media) x.line = lines[i].id }
  const film = c.p.film ??= {}; film.boards = [...(film.boards ?? []), { id: uid('bd'), name: a.name, at: Date.now(), by: c.by === 'agent' ? 'agent' : 'user', margin: a.margin, ...(a.target ? { target: a.target } : {}), lines, timeline: tl.id, sign: boardSign(tl) }]
  c.p.timelines[tl.id] = tl
  c.p.active = tl.id
  c.select = []
  return { timeline: tl.id, plans: takes.length, frames: pos, subtitles }
})
cmd('add_subtitles', 'Sous-titrer', "Crée des sous-titres modifiables sur une piste dédiée à partir des transcriptions des plans montés. Style : objet de titre facultatif ; karaoke colore le mot prononcé.", { max_chars: z.number().int().min(10).max(80).default(38), lines: z.number().int().min(1).max(3).default(2), style: TitleShape.optional(), karaoke: z.boolean().default(false) }, (c, a) => {
  let t = c.tl.tracks.find(t => t.name === 'Sous-titres') ?? ops.addTrack(c.tl, 'video', 'Sous-titres'); for (const x of clipsOn(c.tl, t.id)) delete c.tl.clips[x.id]
  // Si la perche liée n'est pas transcrite, garder les mots de la caméra.
  const spoken = Object.values(c.tl.clips).filter(x => x.on !== false && x.media && c.p.media[x.media]?.transcript?.segments.length && speedOf(x) > 0)
  const audio = new Set(spoken.filter(x => x.link && ops.getTrack(c.tl, x.track).kind === 'audio').map(x => x.link))
  const src = spoken.filter(x => !x.link || !audio.has(x.link) || ops.getTrack(c.tl, x.track).kind === 'audio').sort((x, y) => x.start - y.start)
  if (!src.length) ops.err('Aucune transcription : lancez transcribe sur les médias montés.')
  let n = 0, last = 0; const fps = fpsOf(c.tl), max = a.max_chars * a.lines, base = { size: 46, weight: 600, y: 0.88, width: 0.8, color: '#ffffff', stroke: { color: '#000000d0', width: 5 }, shadow: { color: '#000000aa', blur: 12, x: 0, y: 2 }, ...(a.style ?? {}) } as any
  // Les mots sont groupés dans le temps du montage : une coupe au milieu d'une phrase ne la hache pas.
  const said = src.flatMap(x => { const f = (u: number) => clamp(x.start + Math.round(frameOf(c.tl, x, u)), x.start, clipEnd(x)); return wordsIn(c.tl, c.p.media[x.media!], x).map(w => ({ w: w.w.trim(), s: f(w.t), e: f(w.t + w.d), m: x.media, t: w.t, u: w.t + w.d })) }).sort((p, q) => p.s - q.s)
  const groups: typeof said[] = []; let g: typeof said = []; const flush = () => { if (g.length) groups.push(g); g = [] }
  // Un saut de plus de 4 s dans le rush, un retour en arrière ou un autre rush : c'est une autre phrase.
  for (const w of said) { const l = g[g.length - 1]; if (l && (l.m !== w.m || w.t < l.t || w.t - l.u > 4)) flush(); if (g.length && (g.map(q => q.w).join(' ').length + w.w.length > max || w.s - g[g.length - 1].e > 0.7 * fps)) flush(); g.push(w); if (/[.!?…]$/.test(w.w)) flush() } flush()
  groups.forEach((q, i) => {
    const st = Math.max(last, q[0].s), e = Math.min(groups[i + 1]?.[0].s ?? duration(c.tl), q[q.length - 1].e + Math.round(fps * 0.4)); if (e - st < 2) return
    const text = q.map(w => w.w).join(' '), k: Clip = { id: uid('c'), kind: 'title', name: text.slice(0, 40), track: t.id, start: st, dur: e - st, in: 0, title: { ...base, text, ...(a.karaoke ? { highlight: base.highlight ?? '#ffd27a', words: q.map(w => ({ w: w.w, t: Math.max(0, w.s - st) / fps, d: Math.max(1, w.e - w.s) / fps })) } : {}) } }
    c.tl.clips[k.id] = k; last = e; n++
  })
  return { subtitles: n, track: t.name }
})
cmd('create_shader', a => `Créer l’effet « ${a.label} »`, `Écrit un effet, un générateur ou une transition sur mesure en GLSL ES 3.00, aussitôt réglable dans l'interface. Fournissez void main() qui écrit dans \`o\` (vec4, linéaire ACEScg, alpha prémultiplié) ; \`vUv\` a son origine en haut à gauche. Effet/générateur : S(uv) image d'entrée, D(uv) profondeur si uHasDepth, trackP(p) point suivi, uTime, uFrame, uDur (s), uRes, uPx (pixels pour 1080 lignes). Transition : A(uv), B(uv), uT 0→1. Utilitaires : toCode()/fromCode() (linéaire↔gamma 2.4), hash(vec2), noise(vec3), fbm(vec3), LUM. Chaque paramètre devient l'uniform p_<id>. Le shader est compilé avant d'être accepté.`, { id: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/), label: z.string(), kind: z.enum(['effect', 'generator', 'transition']), glsl: z.string().max(20000), params: z.array(z.object({ id: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/), label: z.string(), type: z.enum(['float', 'color', 'bool', 'enum', 'point', 'angle']), min: z.number().optional(), max: z.number().optional(), def: z.any(), opts: z.array(z.string()).optional(), unit: z.string().optional() })).default([]), doc: z.string().optional() }, (c, a) => { if (effectDef(a.id) || transitionDef(a.id)) ops.err('Cet identifiant est celui d’un effet fourni.'); c.p.shaders[a.id] = a as any; return { id: a.id, use: a.kind === 'generator' ? 'add_generator' : a.kind === 'transition' ? 'set_transition' : 'add_effect' } })

// ——— Utilitaires
export const ratio = (f: number | [number, number]): [number, number] => Array.isArray(f) ? f : Math.abs(f - 23.976) < 0.01 ? [24000, 1001] : Math.abs(f - 29.97) < 0.01 ? [30000, 1001] : Math.abs(f - 59.94) < 0.01 ? [60000, 1001] : Math.abs(f - 119.88) < 0.02 ? [120000, 1001] : [Math.round(f * 1000) / 1000, 1]
// ——— Compositions animées et charte de marque
const Files = z.record(z.string(), z.string().nullable()).describe('Fichiers texte par chemin : index.html, compositions/scene.html, style.css… null retire un fichier.')
const CompOpts = { vars: z.record(z.string(), z.any()).optional().describe('Valeurs des réglages déclarés par data-composition-variables. null rend la valeur d’origine.'), width: z.number().int().min(16).max(8192).optional(), height: z.number().int().min(16).max(8192).optional(), fps: z.number().min(1).max(120).optional(), duration: z.number().positive().max(3600).optional().describe('Secondes'), overlay: z.boolean().optional().describe('Fond transparent, à poser sur des images'), scale: z.number().min(0.5).max(4).optional().describe('Rendu agrandi : 2 pour une page 1080p dans une timeline 4K') }
const cleanPath = (f: string) => { const x = f.replace(/\\/g, '/').replace(/^\.?\/+/, ''); return !x || x.split('/').includes('..') ? ops.err(`Chemin refusé : ${f}`) : x }
cmd('add_composition', a => `Créer « ${a.name} »`, 'Enregistre une composition animée dans les médias, à partir de fichiers déjà contrôlés. Utilise plutôt create_composition.', { id: z.string().optional(), name: z.string().min(1), files: Files, dir: z.string().optional(), template: z.string().optional(), sound: z.boolean().default(false), ...CompOpts }, (c, a) => {
  const files = Object.fromEntries(Object.entries(a.files).filter((e): e is [string, string] => e[1] !== null).map(([k, v]) => [cleanPath(k), v])); if (!files['index.html']) ops.err('Il manque index.html.'); const s = shapeOf(files), id = a.id ?? uid('m'), dur = a.duration ?? s.duration ?? 5
  c.p.media[id] = { id, name: a.name, kind: 'video', path: '', duration: dur, width: Math.round((a.width ?? s.width ?? c.tl.width) / 2) * 2, height: Math.round((a.height ?? s.height ?? c.tl.height) / 2) * 2, fps: a.fps ?? s.fps ?? fpsOf(c.tl), hasAudio: a.sound, hasAlpha: true, codec: 'png', bitDepth: 8, space: 'rec709', size: 0, status: 'pending', comp: { files, duration: dur, ...(a.dir && { dir: a.dir }), ...(a.template && { template: a.template }), ...(a.vars && { vars: a.vars }), ...(a.overlay && { overlay: true }), ...(a.scale && a.scale !== 1 && { scale: a.scale }) } }; return { media: id, duration: dur }
})
cmd('update_composition', 'Modifier la composition', "Modifie une composition animée : files remplace des fichiers entiers, edits remplace un extrait exact, vars règle les textes, couleurs et nombres déclarés. Le rendu se refait seul, les plans déjà montés suivent.", { media: z.string(), files: Files.optional(), edits: z.array(z.object({ file: z.string().default('index.html'), old: z.string().min(1), new: z.string() })).optional().describe('old doit exister une seule fois dans le fichier'), name: z.string().optional(), ...CompOpts }, (c, a) => {
  const m = c.p.media[a.media] ?? ops.err('Média introuvable.'), k = m.comp ?? ops.err(`${m.name} n’est pas une composition animée.`), was = k.duration
  for (const [f, v] of Object.entries(a.files ?? {})) { const p = cleanPath(f); if (v === null) { if (p === 'index.html') ops.err('index.html est la page d’entrée, elle ne se retire pas.'); delete k.files[p] } else k.files[p] = v }
  for (const e of a.edits ?? []) { const f = cleanPath(e.file), s = k.files[f] ?? ops.err(`Fichier absent : ${f}. Fichiers : ${Object.keys(k.files).join(', ')}.`), n = s.split(e.old).length - 1; if (n !== 1) ops.err(n ? `L’extrait apparaît ${n} fois dans ${f}, donnez plus de contexte.` : `Extrait introuvable dans ${f} : ${e.old.slice(0, 80)}`); k.files[f] = s.replace(e.old, () => e.new) }
  if (a.vars) { const known = varsOf(k.files).map(v => v.id), odd = Object.keys(a.vars).filter(v => known.length && !known.includes(v)); if (odd.length) ops.err(`Réglage inconnu : ${odd.join(', ')}. Réglages : ${known.join(', ')}.`); k.vars = merge(k.vars ?? {}, a.vars) }
  if (a.name) m.name = a.name; if (a.width) m.width = Math.round(a.width / 2) * 2; if (a.height) m.height = Math.round(a.height / 2) * 2; if (a.fps) m.fps = a.fps; if (a.overlay !== undefined) k.overlay = a.overlay; if (a.scale) k.scale = a.scale
  const d = a.duration ?? (a.files || a.edits ? shapeOf(k.files).duration : undefined); let late: string[] = []; if (d && d !== was) {
    k.duration = m.duration = d; const f = fpsOf(c.tl); for (const t of Object.values(c.p.timelines)) for (const x of Object.values(t.clips)) { if (x.media !== m.id || speedOf(x) !== 1) continue; const max = Math.max(1, Math.floor((d - x.in) * fpsOf(t) + 1e-6)), full = Math.abs(x.in + x.dur / fpsOf(t) - was) < 1.5 / f; if (x.dur > max) x.dur = max; else if (full && max > x.dur) { const n = nextClip(t, x), to = n ? Math.min(max, n.start - x.start) : max; x.dur = Math.max(x.dur, to); if (to < max) late.push(x.id) } }
  }
  return { media: m.id, duration: k.duration, ...(late.length && { note: `Le plan ${late.join(', ')} est bloqué par le suivant : la fin de la composition dépasse.` }) }
})
const Brand = { name: z.string().optional(), colors: z.record(z.string(), z.string().nullable()).optional().describe('Rôles : primaire, secondaire, accent, fond, surface, texte. Valeurs #rrvvbb'), fonts: z.object({ titre: z.string().optional(), texte: z.string().optional() }).optional(), faces: z.array(z.object({ family: z.string(), path: z.string(), weight: z.string().optional(), style: z.string().optional() })).optional().describe('Fichiers de police fournis avec la marque'), logo: z.string().nullable().optional().describe('Chemin absolu d’une image'), radius: z.number().min(0).max(200).nullable().optional().describe('Arrondi des formes, en pixels'), voice: z.string().nullable().optional().describe('Ton des textes, règles à respecter'), source: z.string().nullable().optional() }
cmd('set_brand', 'Régler la charte', "Charte de marque du projet : couleurs, polices, logo, arrondi, ton. Les compositions qui s'en servent se refont seules. replace:true repart d'une charte vide ; clear:true la retire.", { ...Brand, replace: z.boolean().default(false), clear: z.boolean().default(false) }, (c, a) => {
  if (a.clear) { delete c.p.brand; return null } const b = (a.replace ? undefined : c.p.brand) ?? { name: 'Marque', colors: {}, fonts: {} }, { replace: _r, clear: _c, colors, fonts, ...r } = a
  for (const [k, v] of Object.entries(colors ?? {})) { if (v !== null && !/^#[0-9a-f]{6}$/i.test(v)) ops.err(`Couleur illisible : ${v}. Attendu #rrvvbb.`); if (!/^[a-z][\w-]*$/i.test(k)) ops.err(`Nom de couleur refusé : ${k}`) }
  merge(b.colors, colors ?? {}); merge(b.fonts, fonts ?? {}); merge(b, r); c.p.brand = b; return { brand: b }
})

/** Remplace le contenu du projet par celui d'une version gardée, sans perdre les fichiers importés depuis. */
cmd('restore_project', 'Revenir à une version', 'Interne.', { project: z.any() }, (c, a) => { const q = a.project as Project; if (q?.v !== 1 || !q.timelines?.[q.active]) ops.err('Version illisible.'); const keep = { ...c.p.media }; for (const k of ['timelines', 'active', 'shaders', 'looks'] as const) (c.p as any)[k] = q[k]; if (q.brand) c.p.brand = q.brand; else delete c.p.brand; for (const [i, m] of Object.entries(q.media)) c.p.media[i] = keep[i] ? { ...m, ...Object.fromEntries(['path', 'proxy', 'pcm', 'peaks', 'strip', 'status', 'error', 'rendered', 'remarks'].map(k => [k, (keep[i] as any)[k]])) } as any : m; Object.assign(c.p.mattes, { ...q.mattes, ...c.p.mattes }); Object.assign(c.p.trackers, { ...q.trackers, ...c.p.trackers }) })
export function newTimeline(name: string, width = 1920, height = 1080, fps: [number, number] = [25, 1]): Timeline {
  const v = uid('t'), a = uid('t'), b = uid('t'); return { id: uid('tl'), name, width, height, fps, output: 'rec709', clips: {}, markers: [], tracks: [{ id: v, kind: 'video', name: 'V1' }, { id: a, kind: 'audio', name: 'A1' }, { id: b, kind: 'audio', name: 'A2' }] }
}
export function newProject(name: string): Project { const t = newTimeline('Montage'); return { v: 1, id: uid('p'), name, media: {}, timelines: { [t.id]: t }, active: t.id, mattes: {}, trackers: {}, shaders: {}, looks: [] } }

const N = (name: string, o: Partial<GradeNode>): GradeNode => ({ id: name, name, on: true, ...o })
export const LOOKS: { id: string; name: string; doc: string; grade: Grade }[] = [
  { id: 'tirage-2383', name: 'Tirage positif', doc: 'Noirs denses et bleutés, peaux chaudes, hautes lumières douces.', grade: { nodes: [N('Tirage positif', { contrast: 1.12, sat: 1.05, lift: [-0.012, 0, 0.014, -0.01], gain: [0.03, 0.008, -0.04, -0.01], curves: { m: [[0, 0.012], [0.25, 0.215], [0.6, 0.64], [1, 0.965]], hs: [[0.05, 0.53], [0.33, 0.4], [0.62, 0.47], [0.85, 0.42]], hh: [[0.05, 0.5], [0.3, 0.47], [0.62, 0.47], [0.85, 0.5]], ls: [[0, 0.35], [0.35, 0.54], [0.8, 0.46], [1, 0.3]] } })] } },
  { id: 'bleach', name: 'Sans blanchiment', doc: 'Contraste dur, argent conservé, couleurs retenues.', grade: { nodes: [N('Sans blanchiment', { contrast: 1.35, sat: 0.45, highlights: 0.15, shadows: -0.1 })] } },
  { id: 'nuit-americaine', name: 'Nuit américaine', doc: 'Transforme un plan de jour en nuit bleutée.', grade: { nodes: [N('Nuit américaine', { exposure: -2.1, temp: -55, tint: -6, sat: 0.55, contrast: 1.15, highlights: -0.4, curves: { hs: [[0.05, 0.3], [0.33, 0.25], [0.6, 0.55]] } })] } },
  { id: 'heure-doree', name: 'Heure dorée', doc: 'Lumière rasante chaude, ombres gardées froides.', grade: { nodes: [N('Heure dorée', { temp: 28, tint: 5, lift: [-0.012, -0.002, 0.016, 0], gain: [0.05, 0.015, -0.05, 0.01], vib: 0.15, highlights: -0.1 })] } },
  { id: 'froid-clinique', name: 'Froid clinique', doc: 'Neutre froid, verts éteints, contraste net.', grade: { nodes: [N('Froid clinique', { temp: -22, tint: -4, contrast: 1.1, sat: 0.72, curves: { hs: [[0.05, 0.52], [0.3, 0.3], [0.6, 0.55]] } })] } },
  { id: 'super8', name: 'Super 8', doc: 'Noirs relevés, tons chauds passés.', grade: { nodes: [N('Super 8', { temp: 18, sat: 0.85, contrast: 0.92, lift: [0.035, 0.022, 0.012, 0.03], gain: [0.02, 0, -0.07, -0.03], curves: { hh: [[0.6, 0.46], [0.1, 0.5]] } })] } },
  { id: 'neon', name: 'Néon', doc: 'Nuits urbaines : cyans et magentas poussés, noirs profonds.', grade: { nodes: [N('Néon', { contrast: 1.18, vib: 0.4, lift: [-0.01, -0.012, 0.03, -0.015], curves: { hh: [[0.05, 0.47], [0.5, 0.52], [0.66, 0.53], [0.85, 0.5]], hs: [[0.05, 0.55], [0.33, 0.35], [0.5, 0.62], [0.85, 0.64]] } })] } },
  { id: 'noir-blanc', name: 'Noir et blanc', doc: 'Noir et blanc contrasté, ciel assombri, peau lumineuse.', grade: { nodes: [N('Mélange', { curves: { hl: [[0.05, 0.6], [0.33, 0.5], [0.6, 0.36]] } }), N('Noir et blanc', { sat: 0, contrast: 1.22 })] } },
]
for (const c of reg) c.doc = c.doc.replace('{looks}', LOOKS.map(l => `${l.id} (${l.doc})`).join(' '))
cmd('choose_take', a => `Prise ${a.take}`, 'Choisit une autre prise d’une voix enregistrée dans l’application, à la même place.', { take: z.number().int().min(1), clip: z.string().optional() }, (c, a) => {
  const on = (x: Clip) => !!x.media && !!c.p.media[x.media]?.take, x = a.clip ? ops.getClip(c.tl, a.clip) : c.selection.map(i => c.tl.clips[i]).find(x => x && on(x)) ?? Object.values(c.tl.clips).filter(on).sort((p, q) => Math.max(0, p.start - c.playhead, c.playhead - clipEnd(p)) - Math.max(0, q.start - c.playhead, c.playhead - clipEnd(q)))[0] ?? ops.err('Il n’y a pas de voix enregistrée dans le montage.')
  const g = c.p.media[x.media!].take?.group, l = Object.values(c.p.media).filter(m => m.take?.group === g).sort((p, q) => p.take!.n - q.take!.n), m = l.find(m => m.take!.n === a.take) ?? ops.err(`Prises de cette voix : ${l.map(m => m.take!.n).join(', ')}.`), next = clipsOn(c.tl, x.track).find(o => o.start > x.start)
  x.media = m.id; x.in = 0; x.name = m.name.replace(/\.\w+$/, ''); x.dur = Math.max(1, Math.min(Math.floor(m.duration * fpsOf(c.tl)), next ? next.start - x.start : Infinity)); return { ...brief(c, x), prises: l.map(m => m.take!.n) }
})
// ——— Son à part et plusieurs caméras
cmd('set_sync', a => a.links.length > 1 ? `Synchroniser ${a.links.length} rushes` : a.links[0].sound ? 'Synchroniser le son' : 'Revenir au son de la caméra', 'Attache à des rushes leur son enregistré à part.', { links: z.array(z.object({ media: z.string(), sound: z.string().nullable(), offset: z.number().default(0), drift: z.number().optional(), by: z.enum(['son', 'timecode', 'main']).default('main'), score: z.number().optional() })).min(1) }, (c, a) => a.links.map(l => {
  const m = c.p.media[l.media] ?? ops.err(`Média introuvable : ${l.media}`), before = m.sync?.media; if (l.sound && !c.p.media[l.sound]?.hasAudio) ops.err('Ce son est introuvable.')
  if (l.sound) { const { media: _, sound, ...r } = l; m.sync = merge({ media: sound }, r) } else delete m.sync; return { media: m.id, ...post.applySync(c.p, m, before) }
}))
cmd('create_multicam', a => `Scène à ${a.angles.length} caméras`, 'Crée une scène à plusieurs caméras déjà calées et la pose dans la timeline.', { id: z.string().optional(), name: z.string(), angles: z.array(z.object({ media: z.string(), label: z.string(), at: z.number(), drift: z.number().optional() })).min(2).max(16), sound: z.object({ media: z.string(), at: z.number() }).optional(), at: Time.optional(), place: z.boolean().default(true) }, (c, a) => {
  for (const x of [...a.angles, ...(a.sound ? [a.sound] : [])]) if (!c.p.media[x.media]) ops.err(`Média introuvable : ${x.media}`)
  const mc = { id: a.id ?? uid('mc'), name: a.name, angles: a.angles, sound: a.sound }; (c.p.multicams ??= {})[mc.id] = mc; const cs = a.place ? post.placeScene(c.p, c.tl, mc, a.at === undefined ? undefined : T(c, a.at)) : []; if (cs.length) { c.select = []; c.seek = cs[0].start } return { multicam: mc.id, angles: mc.angles.map((x, i) => ({ n: i + 1, label: x.label })), clips: cs.map(x => brief(c, x)) }
})
cmd('switch_angle', a => `Caméra ${a.angle}`, 'Montre une autre caméra au même instant, dans une scène faite avec make_multicam. Sans from : le plan sous la tête de lecture change en entier. from coupe à cet instant et change ce qui suit, jusqu’à la prochaine coupe ou jusqu’à `to`.', { angle: z.union([z.number().int().min(1), z.string()]).describe('Numéro ou nom de la caméra'), clips: z.array(z.string()).optional(), from: Time.optional(), to: Time.optional() }, (c, a) => {
  const vs = new Set(c.tl.tracks.filter(t => t.kind === 'video').map(t => t.id)), under = (f: number) => Object.values(c.tl.clips).filter(x => x.cam && vs.has(x.track) && x.start <= f && clipEnd(x) > f).pop()
  if (a.from !== undefined) { const f = T(c, a.from), x = under(f) ?? ops.err('Pas de scène à plusieurs caméras à cet instant.'), to = a.to === undefined ? clipEnd(x) : T(c, a.to), after = under(to), back = after && post.angleOf(post.multicamOf(c.p, after), after.media!); const r = post.cutScene(c.p, c.tl, [{ at: f, angle: a.angle }, ...(back && to > f ? [{ at: to, angle: back.media }] : [])]); if (!r.shown) ops.err('Cette caméra ne filmait pas à cet instant.'); return { at: f, clips: r.clips.length } }
  const l = (a.clips?.length ? a.clips.map(i => vis(c, i)) : c.selection.map(i => c.tl.clips[i]).filter(x => x?.cam)), xs = l.length ? l : [under(c.playhead) ?? ops.err('Pas de scène à plusieurs caméras à cet instant.')]; for (const x of xs) { const mc = post.multicamOf(c.p, x), after = under(clipEnd(x)), s = x.start, r = post.cutScene(c.p, c.tl, [{ at: s, angle: a.angle }, ...(after && after.cam === x.cam ? [{ at: clipEnd(x), angle: post.angleOf(mc, after.media!).media }] : [])]); if (!r.shown) ops.err('Cette caméra ne filmait pas à cet instant.') } return { angle: a.angle }
})
cmd('cut_multicam', a => `Découper la scène en ${a.cuts.length} plans`, 'Découpe une scène à plusieurs caméras d’un seul coup : à chaque instant donné, passe à la caméra indiquée jusqu’au suivant. Le son reste continu.', { cuts: z.array(z.object({ at: Time, angle: z.union([z.number().int().min(1), z.string()]) })).min(1).max(2000) }, (c, a) => { const r = post.cutScene(c.p, c.tl, a.cuts.map(q => ({ at: T(c, q.at), angle: q.angle }))); return { plans: r.clips.length, ...(r.missing ? { manquants: r.missing, note: 'Certains plans gardent leur caméra : celle demandée ne filmait pas à ce moment.' } : {}) } })

const Fade = z.object({ type: z.string(), dur: z.number().int().min(1) }).optional()
cmd('build_timeline', a => `Reprendre ${a.name}`, 'Recrée une timeline entière, plan par plan.', { name: z.string(), fps: z.tuple([z.number(), z.number()]), width: z.number().int(), height: z.number().int(), markers: z.array(z.object({ t: z.number(), text: z.string() })).default([]), lanes: z.array(z.object({ kind: z.enum(['video', 'audio']), name: z.string().optional(), clips: z.array(z.object({ media: z.string().optional(), title: z.string().optional(), name: z.string(), start: z.number().int(), dur: z.number().int().min(1), in: z.number(), speed: z.number(), on: z.boolean(), gain: z.number().optional(), tf: z.record(z.string(), z.number()).optional(), tin: Fade, tout: Fade })) })) }, (c, a) => {
  const t = newTimeline(a.name, a.width, a.height, a.fps); t.tracks = []; c.p.timelines[t.id] = t; c.p.active = t.id; let plans = 0; const twins = new Map<string, Clip>()
  for (const l of [...a.lanes.filter(l => l.kind === 'video'), ...a.lanes.filter(l => l.kind === 'audio')]) {
    const k = ops.addTrack(t, l.kind, l.name && !t.tracks.some(x => x.name === l.name) ? l.name : undefined); let end = 0
    for (const q of [...l.clips].sort((x, y) => x.start - y.start)) {
      const cut = Math.max(0, end - q.start, -q.start), m = q.media ? c.p.media[q.media] : undefined, start = q.start + cut, dur = q.dur - cut; if (dur < 1 || !m && q.title === undefined) continue
      const x: Clip = m ? { ...ops.mediaClip(m, k.id, start, dur, q.in + (q.speed > 0 ? toSec(t, cut) * q.speed : 0), q.name || undefined) } : { id: uid('c'), kind: 'title', name: q.title!.split('\n')[0].slice(0, 40) || 'Titre', track: k.id, start, dur, in: 0, title: { text: q.title!, size: 84, weight: 650 } }
      if (q.speed !== 1 && m) x.speed = q.speed; if (!q.on) x.on = false; if (q.gain) x.audio = { gain: q.gain }; if (q.tf && Object.keys(q.tf).length) x.tf = q.tf; if (q.tin) x.tin = q.tin; if (q.tout) x.tout = q.tout; try { ops.limitToSource(c.p, t, x) } catch { continue }
      if (m) { const s = `${m.id}|${x.start}|${x.dur}|${x.in.toFixed(2)}`; if (l.kind === 'video') { twins.set(s, x); plans++ } else { const v = twins.get(s); if (v) { twins.delete(s); v.link = x.link = uid('l') } if (x.tin) { (x.audio ??= {}).fadeIn = x.tin.dur >> 1; delete x.tin } if (x.tout) { (x.audio ??= {}).fadeOut = x.tout.dur >> 1; delete x.tout } } } else plans++
      t.clips[x.id] = x; end = clipEnd(x)
    }
  }
  for (const k of ['video', 'audio'] as const) if (!t.tracks.some(x => x.kind === k)) ops.addTrack(t, k)
  t.markers = a.markers.filter(m => m.t >= 0).map(m => ({ id: uid('k'), t: Math.round(m.t), text: m.text, by: 'user' as const })).sort((x, y) => x.t - y.t); c.select = []; c.seek = 0; return { timeline: t.id, plans }
})

export const COMMANDS = new Map(reg.map(c => [c.name, c]))
