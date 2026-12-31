// Outils de finition : sous-titres écrits, plaques et retours de trucage, dialogues au même niveau, versions comparées, file d'exports.
import { z } from 'zod'
import { call } from '../app/native'
import { player } from '../app/player'
import { addMedia, commit, get, set, tlOf } from '../app/store'
import { mixdown } from '../audio/graph'
import { loudness } from '../audio/loudness'
import { compare } from '../core/compare'
import { FORMATS } from '../core/formats'
import { getClip, getTrack, linked } from '../core/ops'
import { readSubtitles } from '../core/subtitles'
import type { Clip, InputSpace, Media, Timeline } from '../core/types'
import { active, clipEnd, clipsOn, duration, fpsOf, isAnim, parseTime, shotNo, speedOf, srcSpan, srcTime, tc, toSec, uid } from '../core/util'
import { SPACES } from '../engine/color'
import { ready, type Tool } from './tools'

interface Kit { tool: (name: string, doc: string, shape: z.ZodRawShape, run: Tool['run'], ro?: boolean) => void; Time: z.ZodType; exportFile: (o: any) => Promise<any> }
type By = { turn?: string; signal?: AbortSignal; /** Sans tour d'agent : à la main ou à la voix. */ by?: 'user' | 'voice'; order?: string }
const bad = (m: string): never => { throw new Error(m) }, P = () => get().project, who = (c: By) => ({ by: c.turn ? 'agent' as const : c.by ?? 'user' as const, turn: c.turn, order: c.order }), safe = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '')
const base = () => P().name === 'Sans titre' ? 'Contrechamp' : P().name

// ——— Sous-titres
export async function loadSubtitles(path: string, o: { track?: string; offset?: number; style?: any } = {}, c: By = {}) {
  const l = readSubtitles(await call<string>('text.read', path)); if (!l.length) bad('Aucun sous-titre lisible dans ce fichier.')
  return commit([['import_subtitles', { items: l, track: o.track ?? 'Sous-titres', offset: o.offset ?? 0, ...(o.style ? { style: o.style } : {}) }]], { ...who(c), select: false })[0]
}

// ——— Plaques
const rate = (f: number): [number, number] => ([[24000, 1001], [30000, 1001], [60000, 1001]] as [number, number][]).find(([a, b]) => Math.abs(a / b - f) < 0.02) ?? [Math.round(f * 100), 100]
export interface Plate { clip: string; name: string; media: string; from: number; frames: number; handles: number; dir: string; files: string }
/** Sort chaque plan tel que tourné, avec ses marges, pour être truqué ailleurs. */
export async function sendVfx(o: { clips: string[]; handles?: number; dir?: string; prefix?: string; format?: string; names?: string[]; first?: number }, c: By = {}, prog?: (n: number, of: number) => void): Promise<{ dir: string; shots: Plate[]; sheet: string }> {
  const p = P(), tl = tlOf(), f = FORMATS.find(x => x.id === (o.format ?? 'exr'))!, pre = safe(o.prefix ?? base()).toUpperCase().slice(0, 12), root = o.dir ?? `${get().boot.videos}/${safe(base())}_vfx`, out: Plate[] = [], h0 = o.handles ?? 12, used = new Set(Object.values(tl.clips).map(x => x.vfx?.name).filter(Boolean))
  const cs = [...new Map(o.clips.map(i => { const x = getClip(tl, i), v = linked(tl, x).find(k => getTrack(tl, k.track).kind === 'video') ?? x; return [v.id, v] as const })).values()].sort((a, b) => a.start - b.start); if (!cs.length) bad('Aucun plan à envoyer.')
  for (const x of cs) if (!x.media || p.media[x.media]?.kind !== 'video') bad(`${x.name} n’est pas un plan filmé.`)
  for (const [i, x] of cs.entries()) {
    if (c.signal?.aborted) bad('Annulé'); prog?.(i, cs.length); const m = p.media[x.media!], F = m.fps || 25, N = Math.max(1, Math.floor(m.duration * F + 0.02)); let a = Infinity, b = -Infinity; for (let q = 0; q < x.dur; q++) { const t = Math.floor(srcTime(tl, x, q) * F + 1e-3); a = Math.min(a, t); b = Math.max(b, t) }
    const s = Math.max(0, a - h0), e = Math.min(N, b + 1 + h0); let name = x.vfx?.name ?? o.names?.[i]; if (!name) { let n = (shotNo(tl, x.id) || i + 1) * 10; do name = `${pre}_${String(n).padStart(4, '0')}`; while (used.has(name) && (n += 1)) } name = safe(name); used.add(name)
    const dir = `${root}/${name}/plaque`, file = `${name}_plaque_v001`, W = m.width - m.width % 2, H = m.height - m.height % 2, sub: Timeline = { id: 'plaque', name, width: W, height: H, fps: rate(F), output: 'rec709', markers: [], tracks: [{ id: 'v', kind: 'video', name: 'V1' }], clips: { x: { id: 'x', kind: 'media', name, media: m.id, track: 'v', start: 0, dur: e - s, in: s / F } } }
    const r = await call<{ file: string; warnings: string[] }>('export.start', { ...p, timelines: { plaque: sub }, active: 'plaque' }, { timeline: 'plaque', format: f.id, out: `${dir}/${file}.${f.ext}`, name: file, first: o.first ?? 1001, raw: f.id === 'exr', loudness: null }, {}); if (r.warnings?.length) bad(`${name} : ${r.warnings.join(', ')}`)
    out.push({ clip: x.id, name, media: m.id, from: s / F, frames: e - s, handles: h0, dir: `${root}/${name}`, files: r.file })
  }
  commit([['set_vfx', { shots: out.map(({ files: _, ...x }) => x) }]], { ...who(c), select: false, label: `Envoyer ${out.length} plan${out.length > 1 ? 's' : ''} aux trucages` })
  const t2 = tlOf(), row = (l: (string | number)[]) => l.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';'), sheet = `${root}/plans.csv`
  await call('file.write', sheet, '\ufeff' + [row(['Plan', 'Début film', 'Fin film', 'Images', 'Première image', 'Marge avant', 'Marge après', 'Cadence', 'Taille', 'Couleur', 'Rush', 'TC rush', 'Note']), ...out.map(q => { const x = t2.clips[q.clip], m = p.media[q.media], F = m.fps || 25; return row([q.name, tc(t2, x.start), tc(t2, clipEnd(x)), q.frames, o.first ?? 1001, Math.round((x.in - q.from) * F), q.frames - Math.round((x.in - q.from) * F) - Math.round(srcSpan(t2, x) * F), +F.toFixed(3), `${m.width}x${m.height}`, f.id === 'exr' ? 'ACEScg linéaire' : `${SPACES[m.space].label}, vers Rec.709`, m.name, tc({ fps: [Math.round(F * 1000), 1000] }, Math.round(((m.tc ?? 0) + q.from) * F)), t2.markers.filter(k => k.t >= x.start && k.t < clipEnd(x)).map(k => k.text).join(' / ')]) })].join('\r\n') + '\r\n')
  return { dir: root, shots: out, sheet }
}
/** Remonte les plans revenus des trucages : la version la plus récente de chacun prend la place du rush, au même endroit. */
export async function returnVfx(o: { path?: string; clips?: string[] }, c: By = {}) {
  const tl = tlOf(), l = Object.values(tl.clips).filter(x => x.vfx && (!o.clips || o.clips.includes(x.id))); if (!l.length) bad('Aucun plan n’est parti aux trucages dans cette timeline : vfx_send d’abord.')
  const roots = o.path ? [o.path] : [...new Set(l.map(x => x.vfx!.dir))], found = await call<{ name: string; path: string; version: number; at: number }[]>('vfx.scan', roots, l.map(x => x.vfx!.name)), out: any[] = [], wait: string[] = []
  for (const x of l) {
    const v = x.vfx!, best = found.filter(f => f.name === v.name).sort((a, b) => b.version - a.version || b.at - a.at)[0]; if (!best) { wait.push(v.name); continue } const cur = x.media && P().media[x.media]; if (cur && (cur.seq?.files ?? cur.path) === best.path) { out.push({ plan: v.name, clip: x.id, note: 'déjà à jour', version: best.version || undefined }); continue }
    const src = P().media[v.media], scene = SPACES[src?.space ?? 'rec709'].scene, sp: InputSpace = scene === 1 ? 'acescct' : scene === 2 ? 'acescct2' : 'acescct0', exr = /\.exr$/i.test(best.path)
    const m = await call<Media>('media.sequence', best.path, { fps: src?.fps || 25, ...(exr ? { space: sp } : {}), origin: { by: 'derived', from: v.media, at: v.from } }); addMedia(m); await ready(m.id, c.signal)
    const n = Math.round(m.duration * (m.fps || 25)), now = tlOf().clips[x.id]; if (!now) continue; const prev = now.media === v.media ? v.from : 0
    // Un retour livré sans ses marges se cale sur le début du plan.
    const bare = Math.abs(n - v.frames) > 1 && n < v.frames, off = bare && now.media === v.media ? now.in : prev, notes = [...(m.seq?.notes ?? []), ...(bare ? [`${n} images au lieu de ${v.frames} : calé sur le début du plan, sans marge.`] : n > v.frames + 1 ? [`${n} images au lieu de ${v.frames}.`] : []), ...(src && Math.abs((m.width / m.height) / (src.width / src.height) - 1) > 0.01 ? [`Cadre différent : ${m.width}×${m.height}.`] : [])]
    commit([['replace_media', { clips: [x.id], media: m.id, offset: off }]], { ...who(c), select: false, label: `Retour de ${v.name}` }); out.push({ plan: v.name, clip: x.id, media: m.id, version: best.version || undefined, file: best.path, ...(notes.length ? { notes } : {}) })
  }
  return { returned: out, waiting: wait }
}

// ——— Dialogues au même niveau
export async function levelClips(o: { clips?: string[]; target?: number; range?: number }, c: By = {}) {
  const p = P(), tl = tlOf(), as = tl.tracks.filter(t => t.kind === 'audio'), voice = as.filter(t => t.role === 'dialogue'), talk = (x: Clip) => !!x.media && !!p.media[x.media]?.transcript?.segments.length
  let l = o.clips ? [...new Map(o.clips.map(i => { const x = getClip(tl, i), s = linked(tl, x).find(k => getTrack(tl, k.track).kind === 'audio'); return [s?.id, s] as const }).filter(([k]) => k)).values()] as Clip[] : (voice.length ? voice : as.some(t => clipsOn(tl, t.id).some(talk)) ? as.filter(t => clipsOn(tl, t.id).some(talk)) : as.slice(0, 1)).flatMap(t => clipsOn(tl, t.id)); l = l.filter(x => x.on !== false && !x.audio?.mute && speedOf(x) !== 0 && (x.media || x.nest)); if (!l.length) bad('Aucun dialogue à mettre à niveau.')
  const M: { x: Clip; i: number; pk: number }[] = [], quiet: string[] = []; for (const x of l) { if (c.signal?.aborted) bad('Annulé'); const { gain: _, fadeIn: _i, fadeOut: _o, pan: _p, ...a } = x.audio ?? {}, sub: Timeline = { ...tl, master: undefined, buses: undefined, tracks: [{ id: x.track, kind: 'audio', name: 'A' }], clips: { [x.id]: { ...x, audio: a, start: 0, link: undefined } } }, [L, R] = await mixdown(p, sub, 0, Math.min(toSec(tl, x.dur), 120), (k, _m, at, n) => player.audio.read(p, k, at, n, tl), new Map()), r = await loudness(L, R); if (r.integrated < -55) quiet.push(x.id); else M.push({ x, i: r.integrated, pk: r.peak }) }
  if (!M.length) bad('Ces plans sont silencieux.'); const s = M.map(m => m.i + (isAnim(m.x.audio?.gain) ? 0 : m.x.audio?.gain ?? 0)).sort((a, b) => a - b), target = o.target ?? Math.round(s[s.length >> 1] * 2) / 2, lim = o.range ?? 15, out: any[] = []
  const cmds: [string, any][] = []; for (const m of M) { const g = m.x.audio?.gain, was = isAnim(g) ? undefined : g ?? 0; let d = Math.max(-lim, Math.min(lim, target - m.i)); d = Math.min(d, -1 - m.pk < d && d > 0 ? Math.max(0, -1 - m.pk) : d); d = +d.toFixed(1); if (isAnim(g)) { out.push({ clip: m.x.id, name: m.x.name, measured: +m.i.toFixed(1), note: 'volume déjà animé : laissé tel quel' }); continue } if (Math.abs(d - was!) >= 0.3) cmds.push(['update_clips', { clips: [m.x.id], audio: { gain: d } }]); out.push({ clip: m.x.id, name: m.x.name, at: tc(tl, m.x.start), measured: +m.i.toFixed(1), gain_db: d, ...(Math.abs(target - m.i - d) > 0.5 ? { note: 'limité pour ne pas saturer : ajoute un compresseur' } : {}) }) }
  if (cmds.length) commit(cmds, { ...who(c), select: false, label: `Mettre ${cmds.length} plan${cmds.length > 1 ? 's' : ''} au même niveau` }); return { target_lufs: target, changed: cmds.length, clips: out.slice(0, 200), ...(quiet.length ? { silent: quiet } : {}) }
}

// ——— File d'exports
export interface QueueItem { id: string; label: string; timeline: string; opts: any; state: 'attente' | 'encours' | 'fini' | 'erreur'; result?: any; error?: string }
let turning: Promise<void> | null = null, halt = false
const patch = (id: string, x: Partial<QueueItem>) => set(s => ({ queue: s.queue.map(q => q.id === id ? { ...q, ...x } : q) }))
export function enqueue(opts: any, timeline = tlOf().id): QueueItem {
  const f = FORMATS.find(x => x.id === opts.format) ?? bad(`Format inconnu : ${opts.format}. Formats : ${FORMATS.map(x => x.id).join(', ')}.`), t = P().timelines[timeline] ?? Object.values(P().timelines).find(q => q.name === timeline) ?? bad(`Timeline introuvable : ${timeline}`)
  const q: QueueItem = { id: uid('x'), timeline: t.id, opts, state: 'attente', label: `${opts.label ?? t.name}, ${f.label}` }; set(s => ({ queue: [...s.queue, q] })); return q
}
/** Un export après l'autre. Un échec n'arrête pas les suivants. */
export function runQueue(exportFile: Kit['exportFile']): Promise<void> {
  halt = false; return turning ??= (async () => { for (;;) { const q = get().queue.find(x => x.state === 'attente'); if (!q || halt) break; patch(q.id, { state: 'encours' }); try { patch(q.id, { state: 'fini', result: await exportFile({ ...q.opts, timeline: q.timeline }) }) } catch (e: any) { patch(q.id, { state: 'erreur', error: String(e?.message ?? e).replace(/^.*?Error: /, '') }) } } })().finally(() => { turning = null })
}
export const stopQueue = () => { halt = true }
/** Un fichier par plan de la piste principale, ou par passage entre deux marqueurs. */
export function splitJobs(by: 'plan' | 'marqueur', opts: any, tl = tlOf()): QueueItem[] {
  const dir = opts.path ?? `${get().boot.videos}/${safe(base())}_${by === 'plan' ? 'plans' : 'passages'}`, f = FORMATS.find(x => x.id === opts.format) ?? bad(`Format inconnu : ${opts.format}`), D = duration(tl), v = tl.tracks.find(t => t.kind === 'video')!
  const l = by === 'plan' ? clipsOn(tl, v.id).filter(c => c.on !== false).map((c, i) => ({ from: c.start, to: clipEnd(c), name: `${String(i + 1).padStart(3, '0')}_${safe(c.name.replace(/\.\w{2,4}$/, ''))}` })) : tl.markers.slice().sort((a, b) => a.t - b.t).map((m, i, all) => ({ from: m.t, to: m.dur ? m.t + m.dur : all[i + 1]?.t ?? D, name: `${String(i + 1).padStart(3, '0')}_${safe(m.text)}` })).filter(x => x.to - x.from > 0); if (!l.length) bad(by === 'plan' ? 'Aucun plan sur la piste principale.' : 'Aucun marqueur dans la timeline.')
  return l.map(x => enqueue({ ...opts, from: x.from, to: x.to, path: `${dir}/${x.name}.${f.ext}`, label: x.name }, tl.id))
}

export function filmTools({ tool, Time, exportFile }: Kit) {
  tool('load_subtitles', 'Pose un fichier de sous-titres (.srt, .vtt, .ass) sur une piste à lui, un titre modifiable par sous-titre. Une piste par langue. offset décale tout, en secondes. Pour des sous-titres tirés de la parole du film : add_subtitles.', { path: z.string().describe('Chemin absolu'), track: z.string().max(40).optional(), offset: z.number().optional(), style: z.any().optional().describe('Objet de titre : size, color, y…') }, (a, c) => loadSubtitles(a.path, a, c))
  tool('import_sequence', 'Importe une suite d’images numérotées (EXR, DPX, TIFF, PNG, JPEG) comme un seul rush sans perte. path : dossier, une des images, ou nom.%04d.exr. Un EXR est lu en lumière linéaire, avec ses primaires ; layer choisit une couche (diffuse, specular…). space : acescct0 pour une image déjà étalonnée, acescct pour une scène à mettre en image comme un rush log, acescct2 pour une image de synthèse (par défaut). import_media reconnaît aussi les suites. Rend les couches disponibles.', { path: z.string(), fps: z.number().min(1).max(240).optional().describe('Par défaut, la cadence du film'), layer: z.string().optional(), space: z.enum(Object.keys(SPACES) as [string, ...string[]]).optional() }, async (a, c) => { const m = await call<Media>('media.sequence', a.path, { fps: a.fps ?? +fpsOf(tlOf()).toFixed(3), layer: a.layer, space: a.space }); addMedia(m); await ready(m.id, c.signal); return { media: m.id, name: m.name, size: `${m.width}x${m.height}`, frames: m.seq!.to - m.seq!.from + 1, fps: m.fps, space: m.space, alpha: m.hasAlpha || undefined, layers: m.seq!.layers, notes: m.seq!.notes } })
  tool('vfx_send', 'Prépare des plans pour un truquiste ou un logiciel de compositing : une suite EXR par plan, telle que tournée, en ACEScg linéaire et à la taille du rush, avec des marges, et une feuille plans.csv (timecodes, marges, rush, notes des marqueurs). Le montage n’est pas touché ; vfx_return remontera les plans finis.', { clips: z.array(z.string()).min(1), handles: z.number().int().min(0).max(240).default(12).describe('Images de marge de chaque côté'), dir: z.string().optional().describe('Dossier ; par défaut dans Vidéos'), prefix: z.string().optional().describe('Début des noms de plans'), names: z.array(z.string()).optional(), format: z.enum(['exr', 'dpx', 'tiff', 'png']).default('exr'), first: z.number().int().min(0).default(1001).describe('Numéro de la première image') }, async (a, c) => { const r = await sendVfx(a, c); c.file(r.sheet, 'plans.csv'); return { ...r, retour: `Déposer chaque version finie dans ${r.dir}/<plan>/, par exemple <plan>_comp_v001.####.exr, puis vfx_return.` } })
  tool('vfx_return', 'Remonte les plans truqués revenus : cherche dans les dossiers de vfx_send (ou dans path) la version la plus récente de chaque plan, suite d’images ou film, et la met à la place du rush en gardant coupe, étalonnage et effets. À relancer à chaque nouvelle version. waiting liste les plans encore attendus.', { path: z.string().optional(), clips: z.array(z.string()).optional() }, (a, c) => returnVfx(a, c))
  tool('balance_dialogue', 'Met les plans de dialogue au même niveau perçu, sans compression : mesure chaque plan seul puis règle son volume. target en LUFS ; par défaut, le niveau médian du film. À faire avant le mixage ; ensuite add_audio_fx preset voix sur la piste.', { clips: z.array(z.string()).optional().describe('Par défaut, tous les plans parlés'), target: z.number().min(-45).max(-10).optional(), range: z.number().min(1).max(24).optional().describe('Correction maximale en dB, 15 par défaut') }, (a, c) => levelClips(a, c))
  tool('compare_timelines', 'Compare deux versions du montage : plans ajoutés, retirés, déplacés, recoupés, remaniés. a est l’ancienne version, b la nouvelle (la timeline active par défaut).', { a: z.string(), b: z.string().optional() }, async a => { const p = P(), g = (k?: string) => k === undefined ? active(p) : p.timelines[k] ?? Object.values(p.timelines).find(t => t.name === k) ?? bad(`Timeline introuvable : ${k}. Timelines : ${Object.values(p.timelines).map(t => t.name).join(', ')}.`), x = g(a.a), y = g(a.b); if (x.id === y.id) bad('C’est deux fois la même timeline.'); const r = compare(p, x, y), sec = r.shift / fpsOf(y); return { a: x.name, b: y.name, unchanged: r.same, duration_change_s: +sec.toFixed(2), total: r.changes.length, changes: r.changes.slice(0, 200).map(({ f: _, ...q }) => q) } }, true)
  const Opt = { format: z.string().default('h264'), path: z.string().optional(), from: Time.optional(), to: Time.optional(), scale: z.number().min(0.1).max(2).optional(), quality: z.enum(['haute', 'moyenne', 'légère']).optional(), loudness: z.number().nullable().optional(), alpha: z.boolean().optional(), layout: z.enum(['stereo', '5.1']).optional() }
  tool('export_queue', 'File d’attente des exports : plusieurs formats, plusieurs timelines, ou un fichier par plan ou par marqueur, l’un après l’autre. add ajoute (mêmes réglages qu’export_video, plus timeline) ; split plan ou marqueur découpe la timeline en autant de fichiers, path étant alors un dossier ; run lance et attend la fin ; clear vide ce qui n’est pas en cours. Sans argument : l’état de la file.', { add: z.array(z.strictObject({ ...Opt, timeline: z.string().optional(), split: z.enum(['plan', 'marqueur']).optional() })).optional(), run: z.boolean().default(false), clear: z.boolean().default(false), remove: z.array(z.string()).optional() }, async (a, c) => {
    if (a.clear) set(s => ({ queue: s.queue.filter(q => q.state === 'encours') })); if (a.remove) set(s => ({ queue: s.queue.filter(q => q.state === 'encours' || !a.remove.includes(q.id)) }))
    for (const { timeline, split, ...o } of a.add ?? []) { const tl = timeline ? P().timelines[timeline] ?? Object.values(P().timelines).find(t => t.name === timeline) ?? bad(`Timeline introuvable : ${timeline}`) : tlOf(), T = (v: any) => v === undefined ? undefined : frames(tl, v); if (split) splitJobs(split, o, tl); else enqueue({ ...o, from: T(o.from), to: T(o.to) }, tl.id) }
    if (a.run) { const stop = () => { stopQueue(); for (const j of Object.values(get().jobs)) if (j.state === 'run' && j.label.startsWith('Export')) void call('jobs.cancel', j.id) }; c.signal?.addEventListener('abort', stop, { once: true }); try { await runQueue(exportFile) } finally { c.signal?.removeEventListener('abort', stop) } }
    const l = get().queue; for (const q of l) if (q.state === 'fini' && a.run) c.file(q.result.file, q.result.file.split(/[\\/]/).pop()); return { queue: l.map(q => ({ id: q.id, label: q.label, state: q.state, file: q.result?.file, warnings: q.result?.warnings?.length ? q.result.warnings : undefined, error: q.error })) }
  })
}
const frames = (tl: Timeline, v: number | string) => parseTime(tl, v)
