// Calculs longs : les voir, les arrêter, les reprendre. Et savoir ce qu'une opération coûtera avant de la lancer.
import { z } from 'zod'
import { remarks } from '../app/watch'
import { get, tlOf } from '../app/store'
import { affordable, budget } from '../app/usage'
import { clipEnd, fpsOf, tc } from '../core/util'
import type { RunCtx, Tool } from './tools'

export interface Kept { name: string; args: any; at: number; state: 'encours' | 'fini' | 'echec' | 'arrete'; error?: string; stop: () => void }
/** Calculs d'outils rendus avant leur fin, gardés pour être suivis, arrêtés ou relancés. */
export const JOBS = new Map<string, Kept>()
/** Garde la trace d'un calcul long. */
export function keepJob(id: string, name: string, args: any, stop: () => void, done: Promise<any>) {
  const k: Kept = { name: name === 'call_tool' ? args?.name ?? name : name, args: name === 'call_tool' ? args?.args ?? args?.arguments ?? {} : args, at: Date.now(), state: 'encours', stop }; JOBS.set(id, k); for (const q of [...JOBS.keys()].slice(0, -40)) if (JOBS.get(q)!.state !== 'encours') JOBS.delete(q)
  void done.then(r => { if (k.state !== 'encours') return; k.state = r?.isError ? 'echec' : 'fini'; if (r?.isError) k.error = String(r.content?.[0]?.text ?? '').slice(0, 300) }, e => { if (k.state === 'encours') { k.state = 'echec'; k.error = String(e?.message ?? e).slice(0, 300) } })
}
const bad = (m: string): never => { throw new Error(m) }, r2 = (v: number) => Math.round(v * 100) / 100
/** Secondes de calcul par image, sans puis avec une machine lente : mesurées sur quatre cœurs sans carte graphique, et sur un portable. */
const PACE: Record<string, [number, number]> = { segment_object: [0.6, 4.5], estimate_depth: [0.4, 4], solve_camera: [0.05, 0.5], track_motion: [0.01, 0.08], stabilize: [0.01, 0.08], remove_object: [0.5, 6], slow_motion: [0.4, 5], upscale: [1.5, 25], analyze_surface: [0.8, 3], relight_shot: [0.8, 3], replace_background: [0.9, 3.2], protect_edit: [0.4, 1.5], check_edit: [0.4, 1.5], place_object: [0.1, 1], export_video: [0.03, 1.5], understand_rushes: [0.02, 0.12], transcribe: [0.01, 0.06], qc_check: [0.02, 0.1] }

export function jobTools({ tool, run, price, credits }: { tool: (name: string, doc: string, shape: z.ZodRawShape, run: Tool['run'], ro?: boolean) => void; run: (name: string, args: any, c: RunCtx) => Promise<any>; price: (model: string, seconds: number, a: any) => number | null; credits: (model: string, seconds: number, a: any) => number | null }) {
  tool('jobs', 'Calculs longs. list : ceux qui tournent, avec leur avancement, et les derniers finis ou échoués ; cancel arrête un calcul ; resume relance un calcul arrêté ou échoué avec les mêmes réglages (ce qui était déjà en réserve n’est pas recalculé).', { action: z.enum(['list', 'cancel', 'resume']).default('list'), job: z.string().optional() }, async (a, c) => {
    if (a.action === 'list') return { tools: [...JOBS].map(([id, k]) => ({ job: id, tool: k.name, state: k.state, seconds: Math.round((Date.now() - k.at) / 1000), error: k.error })).reverse().slice(0, 12), machine: Object.values(get().jobs).slice(-12).map(j => ({ what: j.label, state: j.state, progress: Math.round(j.progress * 100), detail: (j as any).note, error: (j as any).error })) }
    const k = JOBS.get(a.job ?? bad('Donne job.')) ?? bad(`Calcul inconnu : ${a.job}.`); if (a.action === 'cancel') { if (k.state !== 'encours') bad('Ce calcul ne tourne plus.'); k.state = 'arrete'; k.stop(); return { job: a.job, state: k.state } }
    if (k.state === 'encours') bad('Ce calcul tourne encore : attends-le avec wait_job, ou arrête-le.'); if (k.state === 'fini') bad('Ce calcul a réussi : inutile de le relancer.'); const r = await run(k.name, k.args, c); if (r.isError) bad(r.content?.[0]?.text ?? 'Le calcul a encore échoué.'); JOBS.delete(a.job); try { return JSON.parse(r.content.find((x: any) => x.type === 'text').text) } catch { return r.content }
  })
  tool('estimate_cost', 'Avant de lancer : argent, durée et envoi de données de chaque opération. operations : le nom d’un outil, et clip ou seconds ; pour ai_generate, model. Les durées sont une fourchette entre une machine correcte et une machine lente, pas une promesse.', { operations: z.array(z.strictObject({ tool: z.string(), clip: z.string().optional(), seconds: z.number().positive().optional(), model: z.string().optional(), resolution: z.string().optional() })).min(1).max(20) }, async a => {
    const tl = tlOf(), fps = fpsOf(tl), l = a.operations.map((o: any) => { const c = o.clip ? tl.clips[o.clip] ?? bad(`Plan inconnu : ${o.clip}.`) : undefined, sec = o.seconds ?? (c ? c.dur / fps : Math.max(0, ...Object.values(tl.clips).map(clipEnd)) / fps), p = PACE[o.tool]
      if (o.tool === 'ai_generate') { const usd = price(o.model ?? bad('Donne model pour ai_generate.'), sec, { ...o, fps: (c?.media && get().project.media[c.media]?.fps) || fps }); return { tool: o.tool, model: o.model, usd: usd === null ? null : r2(usd * 100) / 100, online: true, credits: credits(o.model!, sec, o) ?? undefined, note: usd === null && credits(o.model!, sec, o) === null ? 'Prix non publié.' : undefined } } return { tool: o.tool, usd: 0, online: false, compute_seconds: p ? [Math.ceil(sec * fps * p[0]), Math.ceil(sec * fps * p[1])] : undefined } })
    const usd = l.reduce((s: number, x: any) => s + (x.usd ?? 0), 0), b = budget(); let blocked: string | undefined; if (usd) try { affordable(usd) } catch (e: any) { blocked = e.message } if (!blocked && get().settings.localOnly && l.some((x: any) => x.online)) blocked = 'Le mode local strict interdit cet envoi.'; return { operations: l, usd: r2(usd * 100) / 100, unknown_price: l.some((x: any) => x.usd === null) || undefined, budget: b, blocked }
  }, true)
  tool('inspect_selection', 'Ce que l’utilisateur a sous les yeux et sous la main : plans choisis avec tous leurs réglages, tête de lecture, passage marqué, zone montrée dans l’image, nœuds choisis, conducteur ouvert, remarques sur ces plans. À lire quand il dit « ça », « ici », « ce plan ».', {}, async (_, c) => {
    const s = get(), tl = tlOf(), ids = s.selection.filter(i => tl.clips[i]), at = ids.length ? ids : Object.values(tl.clips).filter(k => s.playhead >= k.start && s.playhead < clipEnd(k)).map(k => k.id), clips = []; for (const id of at.slice(0, 8)) { const r = await run('get_clip', { clip: id }, c); clips.push(JSON.parse(r.content[0].text)) }
    return { timeline: tl.name, page: s.page, playhead: s.playhead, playhead_tc: tc(tl, s.playhead), range: s.inOut ?? undefined, selected: ids.length > 0, note: ids.length ? undefined : 'Rien n’est choisi : voici les plans sous la tête de lecture.', clips, more: at.length > 8 ? at.length - 8 : undefined, zone: s.zone ? { frame: s.zone.f, x: s.zone.x, y: s.zone.y, w: s.zone.w, h: s.zone.h } : undefined, nodes: s.gsel.length ? s.gsel : undefined, board: s.board ?? undefined, remarks: remarks().filter(r => r.clip && at.includes(r.clip)).slice(0, 8).map(r => ({ level: r.level, text: r.text })) }
  }, true)
}
