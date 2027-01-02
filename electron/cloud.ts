// Modèles en ligne : fal.ai, Google, ElevenLabs et Replicate, chacun avec la clé de l'utilisateur. Les clés ne quittent ce fichier que vers leur fournisseur.
import { createFalClient } from '@fal-ai/client'
import fs from 'node:fs'
import path from 'node:path'
import { accountOf, fill, PROVIDERS, readSchema, viaOf, type CloudModel, type Custom, type Kind, type Via } from '../src/core/catalog'
import { failure, fillGraph, outputsOf, refusal } from '../src/core/comfy'
import * as higgs from './higgsfield'
import { apiRoot, dig, fillBody, findResults, isLocal, type Provider, type Recipe, isRouter, routerMedia, type OwnModel } from '../src/core/providers'
export { isLocal }

const MIME: Record<string, string> = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.webp': 'image/webp' }, mime = (f: string) => MIME[path.extname(f).toLowerCase()] ?? 'application/octet-stream'
const EXT: Record<string, string> = { 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/wave': '.wav', 'audio/flac': '.flac', 'audio/ogg': '.ogg' }
const GOOGLE = 'https://generativelanguage.googleapis.com', ELEVEN = 'https://api.elevenlabs.io', REPL = 'https://api.replicate.com/v1', BEEBLE = 'https://api.beeble.ai/v1', WAN = 'https://dashscope-intl.aliyuncs.com/api/v1'
/** Les essais remplacent les fournisseurs par un serveur local. */
const net: typeof fetch = (u: any, o: any) => { const to = process.env.CONTRECHAMP_FAL; return fetch(to ? String(u).replace(/^https:\/\//, to + '/') : u, o) }
const auth = (v: Via, key: string): Record<string, string> => v === 'google' ? { 'x-goog-api-key': key } : v === 'eleven' ? { 'xi-api-key': key } : v === 'beeble' ? { 'x-api-key': key } : { authorization: `${v === 'fal' ? 'Key' : 'Bearer'} ${key}` }
type Bit = { url: string } | { data: Buffer; type: string }
type Progress = (f: number, m?: string) => void

const pause = (ms: number, s?: AbortSignal) => new Promise<void>((ok, no) => { if (s?.aborted) return no(new Error('Annulé')); const stop = () => { clearTimeout(t); no(new Error('Annulé')) }, t = setTimeout(() => { s?.removeEventListener('abort', stop); ok() }, ms); s?.addEventListener('abort', stop, { once: true }) })
/** Ce que répond un fournisseur quand il refuse, en une phrase. */
function said(b: any): string {
  const d = b?.detail ?? b?.error ?? b?.message ?? b?.title; if (Array.isArray(d)) return d.map((x: any) => x.msg ? `${x.loc?.slice(-1) ?? ''} : ${x.msg}` : String(x)).join(' ; ')
  if (d && typeof d === 'object') return [d.message ?? d.status, d.data?.prompt_suggestion && `Essayez plutôt : ${d.data.prompt_suggestion}`].filter(Boolean).join('. '); return d ? String(d) : ''
}
function refused(v: Via | { label: string }, status: number, body: any): Error {
  const n = typeof v === 'string' ? PROVIDERS[v].label : v.label, t = said(body).slice(0, 400)
  if (status === 402 || status !== 429 && /balance|exhausted|quota_exceeded|insufficient credit/i.test(JSON.stringify(body ?? ''))) return new Error(`Crédit ${n} épuisé.`)
  if (status === 401 || /API key not valid|API_KEY_INVALID/i.test(JSON.stringify(body ?? ''))) return new Error(/permission/i.test(t) ? `La clé ${n} n’a pas ce droit : ${t}` : `Clé ${n} refusée. Vérifiez-la dans les réglages.`)
  if (status === 429) return new Error(`${n} limite le nombre de demandes pour l’instant, ou votre quota est atteint.${t ? ` ${t}` : ''}`)
  return Object.assign(new Error(t || `${n} a répondu par une erreur (${status}).`), { status, body })
}
async function ask(v: Via, key: string, url: string, o: { body?: any; form?: FormData; method?: string; signal?: AbortSignal; headers?: Record<string, string> } = {}): Promise<Response> {
  const q = await net(url, { method: o.method ?? (o.body || o.form ? 'POST' : 'GET'), headers: { ...auth(v, key), ...o.headers, ...(o.body ? { 'content-type': 'application/json' } : {}) }, body: o.form ?? (o.body ? JSON.stringify(o.body) : undefined), signal: o.signal }).catch(e => { throw new Error(o.signal?.aborted ? 'Annulé' : `${PROVIDERS[v].label} est injoignable. Vérifiez la connexion. (${e.cause?.code ?? e.message})`) })
  if (!q.ok) throw refused(v, q.status, await q.json().catch(() => null)); return q
}
/** Suit un travail déjà lancé : une panne de réseau passagère ne perd pas un résultat payé. */
async function follow<T>(look: () => Promise<T | null>, signal: AbortSignal, tick: (n: number) => void, hours = 2 / 3): Promise<T> {
  let miss = 0; for (let n = 1, t0 = Date.now(); Date.now() - t0 < hours * 3.6e6; n++) { await pause(process.env.CONTRECHAMP_FAL ? 30 : n < 10 ? 2000 : 6000, signal); try { const r = await look(); miss = 0; if (r) return r } catch (e: any) { if (signal.aborted || e.fin || ++miss > 5) throw e } tick(n) } throw new Error(`Le modèle n’a pas répondu en ${hours < 1 ? 'quarante minutes' : `${hours} heures`}.`)
}
const final = (m: string) => Object.assign(new Error(m), { fin: true })

const urls = (o: any, out: Bit[] = []): Bit[] => { if (o && typeof o === 'object') { if (typeof o.url === 'string' && /^https?:/.test(o.url)) out.push({ url: o.url }); else for (const v of Object.values(o)) urls(v, out) } return out }
const links = (o: any): Bit[] => typeof o === 'string' ? /^https?:/.test(o) ? [{ url: o }] : [] : o && typeof o === 'object' ? Object.values(o).flatMap(links) : []
const parts = (r: any, want: string): Bit[] => (r.candidates?.[0]?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.inlineData ?? p.inline_data).filter((d: any) => String(d?.mimeType ?? d?.mime_type).startsWith(want)).map((d: any) => ({ data: Buffer.from(d.data, 'base64'), type: d.mimeType ?? d.mime_type }))

async function viaFal(key: string, m: CloudModel, body: any, tick: (n: number, t: string) => void, signal: AbortSignal): Promise<Bit[]> {
  const fal = createFalClient({ credentials: key, fetch: net }); let n = 0
  const res: any = await fal.subscribe(m.id.replace(/^fal:/, ''), { input: body, abortSignal: signal, onQueueUpdate: (s: any) => tick(++n, s.status === 'IN_QUEUE' ? `en file${s.queue_position ? ` (${s.queue_position})` : ''}` : 'calcul') }).catch((e: any) => { throw signal.aborted ? new Error('Annulé') : e?.status ? refused('fal', e.status, e.body) : e }); return urls(res.data)
}
async function viaGoogle(key: string, m: CloudModel, body: any, tick: (n: number, t: string) => void, signal: AbortSignal): Promise<Bit[]> {
  if (m.out !== 'video') { tick(4, 'calcul'); const r: any = await (await ask('google', key, `${GOOGLE}/${m.out === 'image' ? 'v1' : 'v1beta'}/models/${m.id}:generateContent`, { body, signal })).json(), l = parts(r, m.out); if (!l.length) throw new Error(`Google n’a rien créé. ${r.promptFeedback?.blockReason || (r.candidates?.[0]?.finishReason ?? 'STOP') !== 'STOP' ? 'La demande a été écartée par son filtre : reformulez-la.' : 'Reformulez la demande.'}`); return m.out === 'audio' ? l.slice(0, 1) : l }
  const op: any = await (await ask('google', key, `${GOOGLE}/v1beta/models/${m.id}:predictLongRunning`, { body, signal })).json(); if (!op.name) throw new Error('Google n’a pas lancé la génération.')
  const end: any = await follow(async () => { const r: any = await (await ask('google', key, `${GOOGLE}/v1beta/${op.name}`, { signal })).json(); if (r.error) throw final(said(r) || 'Google a échoué.'); return r.done ? r : null }, signal, n => tick(n * 2, 'calcul'))
  const v = end.response?.generateVideoResponse, l = (v?.generatedSamples ?? []).map((x: any) => x.video?.uri).filter(Boolean).map((url: string) => ({ url })); if (!l.length) throw new Error(`Google n’a rendu aucune vidéo. ${v?.raiMediaFilteredReasons?.join(' ') ?? 'Reformulez la demande.'}`); return l
}
async function viaEleven(key: string, m: CloudModel, body: any, a: any, tick: (n: number, t: string) => void, signal: AbortSignal): Promise<Bit[]> {
  let at = m.task === 'sound' ? 'sound-generation' : 'music'
  if (m.task === 'voice') { const l = await voices(key), v = a.voice ? l.find(x => x.id === a.voice) ?? l.find(x => x.name.toLowerCase().startsWith(String(a.voice).toLowerCase())) : l[0]; if (!v) throw new Error(a.voice ? `Voix introuvable dans votre compte ElevenLabs : ${a.voice}. Voix : ${l.slice(0, 20).map(x => x.name).join(', ') || 'aucune'}.` : 'Votre compte ElevenLabs n’a aucune voix.'); at = `text-to-speech/${encodeURIComponent(v.id)}` }
  tick(4, 'calcul'); const q = await ask('eleven', key, `${ELEVEN}/v1/${at}`, { body, signal }), b = Buffer.from(await q.arrayBuffer()); return b.length ? [{ data: b, type: q.headers.get('content-type')?.split(';')[0] ?? 'audio/mpeg' }] : []
}
async function viaReplicate(key: string, m: CloudModel, body: any, tick: (n: number, t: string) => void, signal: AbortSignal): Promise<Bit[]> {
  const id = m.id.replace(/^replicate:/, ''), info: any = await (await ask('replicate', key, `${REPL}/models/${id}`, { signal })).json(), version = info.latest_version?.id
  // Les modèles officiels se lancent par leur nom, les autres par le numéro de leur version.
  const go = async (v: string) => (await ask('replicate', key, `${REPL}/predictions`, { body: { version: v, input: body }, signal })).json(); let p: any
  try { p = await go(info.is_official || !version ? id : version) } catch (e: any) { if (!version || info.is_official || ![404, 422].includes(e.status) || !/version|official/i.test(e.message)) throw e; p = await go(id) }
  try { p = await follow(async () => { const r: any = await (await ask('replicate', key, `${REPL}/predictions/${encodeURIComponent(p.id)}`, { signal })).json(); if (['failed', 'canceled', 'aborted'].includes(r.status)) throw final(String(r.error ?? 'Replicate a échoué.').slice(0, 400)); return r.status === 'succeeded' ? r : null }, signal, n => tick(n * 2, 'calcul')) }
  catch (e) { if (signal.aborted) await ask('replicate', key, `${REPL}/predictions/${encodeURIComponent(p.id)}/cancel`, { method: 'POST' }).catch(() => {}); throw e } return links(p.output)
}

async function viaBeeble(key: string, body: any, tick: (n: number, t: string) => void, signal: AbortSignal): Promise<Bit[]> {
  const j: any = await (await ask('beeble', key, `${BEEBLE}/switchx/generations`, { body: { ...body, idempotency_key: crypto.randomUUID() }, signal })).json(); if (!j.id) throw new Error('Beeble n’a pas lancé la génération.')
  const end: any = await follow(async () => { const r: any = await (await ask('beeble', key, `${BEEBLE}/switchx/generations/${encodeURIComponent(j.id)}`, { signal })).json(); if (r.status === 'failed') throw final(String(r.error || 'Beeble a échoué.').slice(0, 400)); return r.status === 'completed' ? r : null }, signal, n => tick(n * 2, 'calcul')); return links(end.output?.render)
}

// ——— Higgsfield
/** Envoie les fichiers, vérifie le prix, lance une seule fois, puis suit le travail. */
async function viaHiggs(v: higgs.Vault, m: CloudModel, a: any, files: { video?: string; images?: string[] }, tick: (n: number, t: string) => void, signal: AbortSignal): Promise<Bit[]> {
  const l = [files.video!, ...(files.images ?? [])]; tick(1, 'envoi'); const [video, ...images] = await higgs.upload(v, l.map(path => ({ path, type: mime(path) })), signal), id = await higgs.launch(v, m.build({ ...a, video, images }), m.credits!(a.seconds, a), signal)
  return [{ url: await follow(() => higgs.look(v, id, signal), signal, n => tick(n * 2, 'calcul')) }]
}
// ——— Wan, chez Alibaba
const wanPolicy = async (key: string, signal?: AbortSignal): Promise<any> => (await (await ask('wan', key, `${WAN}/uploads?action=getPolicy&model=wan2.7-videoedit`, { signal })).json() as any).data
/** Dépôt temporaire, effacé par Alibaba au bout de 48 heures. */
async function wanUpload(key: string, f: string, signal: AbortSignal): Promise<string> {
  const d = await wanPolicy(key, signal), at = `${d.upload_dir}/contrechamp-${crypto.randomUUID()}${path.extname(f)}`, form = new FormData(); if (!/^https:\/\/[\w.-]+\.aliyuncs\.com\/?$/.test(d.upload_host)) throw new Error('Adresse d’envoi inattendue.')
  for (const [k, v] of Object.entries({ OSSAccessKeyId: d.oss_access_key_id, policy: d.policy, Signature: d.signature, key: at, 'x-oss-object-acl': d.x_oss_object_acl, 'x-oss-forbid-overwrite': d.x_oss_forbid_overwrite, success_action_status: '200' })) form.append(k, String(v)); form.append('file', new File([await fs.openAsBlob(f)], path.basename(f), { type: mime(f) }))
  const q = await net(d.upload_host, { method: 'POST', body: form, signal }); if (!q.ok) throw new Error(`Alibaba n’a pas pris le fichier (${q.status}).`); return `oss://${at}`
}
async function viaWan(key: string, body: any, tick: (n: number, t: string) => void, signal: AbortSignal): Promise<Bit[]> {
  const j: any = await (await ask('wan', key, `${WAN}/services/aigc/video-generation/video-synthesis`, { body, signal, headers: { 'x-dashscope-async': 'enable', 'x-dashscope-ossresourceresolve': 'enable' } })).json(), id = j.output?.task_id; if (!id) throw new Error(said(j) || 'Wan n’a pas lancé la génération.')
  const end: any = await follow(async () => { const r: any = (await (await ask('wan', key, `${WAN}/tasks/${encodeURIComponent(id)}`, { signal })).json() as any).output ?? {}; if (/FAILED|CANCELED|UNKNOWN/.test(r.task_status)) throw final(said(r) || 'Wan a échoué.'); return r.task_status === 'SUCCEEDED' ? r : null }, signal, n => tick(n * 2, 'calcul')); return links(end.video_url)
}

// ——— Serveur ComfyUI
/** Envoie les fichiers, lance le workflow, attend sa fin, puis prend ce qu'il a enregistré. */
async function viaComfy(key: string, m: CloudModel, a: any, files: { video?: string; mask?: string; images?: string[] }, tick: (n: number, t: string) => void, signal: AbortSignal, local: boolean): Promise<Bit[]> {
  const { provider: p, model } = m.own!, c = model.comfy!, go = (path: string, o: { body?: any; form?: FormData; signal?: AbortSignal } = {}) => reach(p, key, p.url + path, { signal, ...o, local })
  const up = async (f?: string) => { if (!f) return undefined; const form = new FormData(); form.append('image', new File([await fs.openAsBlob(f)], `contrechamp-${path.basename(f)}`, { type: mime(f) })); form.append('type', 'input'); const r: any = await (await go('/upload/image', { form })).json(); return r.subfolder ? `${r.subfolder}/${r.name}` : String(r.name) }
  tick(2, 'envoi'); const [video, mask] = await Promise.all([up(c.slots.video && files.video), up(c.slots.mask && files.mask)]), images: string[] = []; for (const f of (files.images ?? []).slice(0, c.slots.images.length)) images.push((await up(f))!)
  const rate = c.slots.fps && +c.graph[c.slots.fps[0]].inputs[c.slots.fps[1]], fps = a.fps ?? (rate || 24), graph = fillGraph(c, { prompt: a.prompt || undefined, video, mask, images, seed: Math.floor(Math.random() * 2 ** 32), frames: a.seconds ? Math.round(a.seconds * fps) : undefined, fps })
  const q: any = await go('/prompt', { body: { prompt: graph, client_id: crypto.randomUUID() } }).then(r => r.json(), (e: any) => { const t = refusal(e.body, graph); throw t ? new Error(`ComfyUI refuse ce workflow. ${t}`) : e }), id = String(q.prompt_id ?? ''); if (!id) throw new Error(`ComfyUI refuse ce workflow. ${refusal(q, graph)}`)
  const waiting = async (): Promise<{ run: boolean; rank: number }> => { const r: any = await (await go('/queue', { signal: AbortSignal.timeout(5000) })).json(), l = (r.queue_pending ?? []).map((x: any) => [x[0], String(x[1])]).sort((x: any, y: any) => x[0] - y[0]); return { run: (r.queue_running ?? []).some((x: any) => String(x[1]) === id), rank: l.findIndex((x: any) => x[1] === id) } }
  let at = 'calcul'
  try {
    const h: any = await follow(async () => { const r: any = (await (await go(`/history/${encodeURIComponent(id)}`)).json())[id]; if (r) { const bad = failure(r); if (bad) throw final(`ComfyUI a échoué. ${bad}`); if (r.status?.completed !== false) return r } const w = await waiting(); at = w.rank >= 0 ? `en file (${w.rank + 1})` : 'calcul'; return null }, signal, n => tick(n * 2, at), 12), l = outputsOf(h, model.kind as 'video')
    if (!l.length) throw new Error(`Le workflow est allé au bout, mais n’a enregistré aucune ${model.kind === 'video' ? 'vidéo : termine-le par un nœud qui en écrit une, comme « Save Video » ou « Video Combine »' : 'image : termine-le par « Save Image »'}.`)
    return l.map(f => ({ url: `${p.url}/view?${new URLSearchParams({ filename: f.filename, subfolder: f.subfolder, type: f.type })}` }))
  } catch (e) {
    // On n'arrête que notre travail : le serveur peut en faire d'autres pour la même personne.
    if (signal.aborted) { const quiet = { signal: AbortSignal.timeout(5000) }, w = await waiting().catch(() => null); if (w?.run) await go('/interrupt', { body: { prompt_id: id }, ...quiet }).catch(() => {}); else await go('/queue', { body: { delete: [id] }, ...quiet }).catch(() => {}) }
    throw e
  }
}
/** Un serveur ComfyUI répond-il, et a-t-il tous les nœuds de ce workflow ? */
export async function comfyCheck(p: Provider, key: string, local: boolean, classes: string[] = []): Promise<{ online: boolean; version?: string; gpu?: string; missing: string[] }> {
  const get = async (path: string): Promise<any> => (await reach(p, key, p.url + path, { signal: AbortSignal.timeout(20000), local })).json(), s = await get('/system_stats').catch(() => null); if (!s?.system) return { online: false, missing: [] }
  const all = classes.length ? await get('/object_info').catch(() => null) : null; return { online: true, version: s.system.comfyui_version, gpu: s.devices?.[0]?.name, missing: all ? [...new Set(classes)].filter(c => !(c in all)) : [] }
}

// ——— Fournisseurs ajoutés par l'utilisateur
/** La clé ne part que vers l'adresse du fournisseur, y compris après une redirection. */
async function reach(p: Provider, key: string, url: string, o: { body?: any; form?: FormData; signal?: AbortSignal; local?: boolean } = {}): Promise<Response> {
  let at = new URL(url), method = o.body || o.form ? 'POST' : 'GET'; const home = new URL(p.url).origin
  for (let hop = 0; hop < 5; hop++) {
    if (o.local && !isLocal(at.href)) throw new Error('Le mode local strict est actif, et ce serveur renvoie vers une adresse en ligne.')
    if (!/^https?:$/.test(at.protocol)) throw new Error('Adresse de résultat inattendue.')
    const mine = at.origin === home, headers: Record<string, string> = { ...(mine && key ? p.header ? { [p.header]: key } : { authorization: `Bearer ${key}` } : {}), ...(method === 'POST' && o.body ? { 'content-type': 'application/json' } : {}) }
    // Anthropic liste ses modèles avec ses propres en-têtes, pas avec ceux d'OpenAI.
    if (mine && key && method === 'GET' && at.hostname === 'api.anthropic.com') { delete headers.authorization; Object.assign(headers, { 'x-api-key': key, 'anthropic-version': '2023-06-01' }) }
    const q = await fetch(at, { method, headers, body: method === 'POST' ? o.form ?? JSON.stringify(o.body) : undefined, signal: o.signal, redirect: 'manual' }).catch(e => { throw new Error(o.signal?.aborted ? 'Annulé' : `${p.label} est injoignable à l’adresse ${at.origin}. (${e.cause?.code ?? e.message})`) })
    if (q.status >= 300 && q.status < 400 && q.headers.get('location')) { if (method === 'POST' && !mine) throw new Error(`${p.label} redirige la demande ailleurs : vérifiez son adresse.`); at = new URL(q.headers.get('location')!, at); if (q.status < 307) method = 'GET'; continue }
    if (!q.ok) throw refused(p, q.status, await q.json().catch(() => null)); return q
  }
  throw new Error(`${p.label} redirige sans fin.`)
}
const join = (p: Provider, path: string) => /^https?:\/\//.test(path) ? path : p.url + '/' + path.replace(/^\/+/, '')
const DONE = /^(succeeded|success|completed|complete|done|finished|ready)$/i, LOST = /^(failed|failure|error|canceled|cancelled|expired)$/i
const media = async (q: Response) => /^(audio|video|image)\/|octet-stream/.test(q.headers.get('content-type') ?? '')
const bytes = async (q: Response): Promise<Bit> => ({ data: Buffer.from(await q.arrayBuffer()), type: q.headers.get('content-type')?.split(';')[0] ?? '' })
/** Résultat écrit dans la réponse : adresse, données en clair ou base64. */
const bit = (s: string, p: Provider, out: CloudModel['out']): Bit => { const d = s.match(/^data:([^;,]+);base64,(.*)$/s); if (d) return { type: d[1], data: Buffer.from(d[2], 'base64') }; return /^(https?:\/\/|\/)/.test(s) && s.length < 4000 ? { url: new URL(s, p.url + '/').href } : { data: Buffer.from(s, 'base64'), type: { video: 'video/mp4', image: 'image/png', audio: 'audio/mpeg' }[out] } }
async function viaOwn(key: string, m: CloudModel, a: any, files: { video?: string; mask?: string; images?: string[] }, tick: (n: number, t: string) => void, signal: AbortSignal, local: boolean): Promise<Bit[]> {
  const { provider: p, model } = m.own!, root = apiRoot(p.url), go = (url: string, o: { body?: any; form?: FormData } = {}) => reach(p, key, url, { ...o, signal, local }), uri = (f: string) => `data:${mime(f)};base64,${fs.readFileSync(f).toString('base64')}`, pics = files.images ?? []
  if (model.comfy) return viaComfy(key, m, a, files, tick, signal, local)
  tick(2, 'envoi')
  if (model.recipe) return custom_(p, model.recipe, m, fillBody(model.recipe.body, { prompt: a.prompt, model: model.name, seconds: a.seconds, image: pics[0] && uri(pics[0]), image_end: pics[1] && uri(pics[1]) }), go, tick, signal)
  const router = isRouter(p.url)
  if (model.kind === 'voice') {
    const say = (format?: string) => go(`${root}/audio/speech`, { body: { model: model.name, input: a.prompt, voice: a.voice || model.voices?.[0] || 'alloy', ...(format ? { response_format: format } : {}) } })
    // OpenRouter rend du son brut par défaut : on demande du MP3, et on emballe le brut des modèles qui n'ont que lui.
    return [wav(await bytes(await (router ? say('mp3').catch(e => { if (e.status !== 400) throw e; return say('pcm') }) : say())))]
  }
  if (model.kind === 'music' && router) return [await sung(await go(`${root}/chat/completions`, { body: { model: model.name, messages: [{ role: 'user', content: a.prompt + (a.instrumental ?? true ? '\nInstrumental only, no vocals.' : '') }], modalities: ['audio', 'text'], stream: true } }), p)]
  if (model.kind === 'image' && router) {
    const r: any = await (await go(`${root}/images`, { body: { model: model.name, prompt: a.prompt, ...(a.aspect ? { aspect_ratio: a.aspect } : {}), ...(pics.length ? { input_references: pics.map(f => ({ type: 'image_url', image_url: { url: uri(f) } })) } : {}) } })).json()
    return (r.data ?? []).map((d: any) => d.b64_json ? bit(`data:${d.media_type || 'image/png'};base64,${d.b64_json}`, p, 'image') : d.url && bit(d.url, p, 'image')).filter(Boolean)
  }
  if (model.kind === 'image') {
    let q: Response; if (pics.length) { const form = new FormData(); form.append('model', model.name); form.append('prompt', a.prompt); for (const f of pics) form.append(pics.length > 1 ? 'image[]' : 'image', new File([await fs.openAsBlob(f)], path.basename(f), { type: mime(f) })); q = await go(`${root}/images/edits`, { form }) } else q = await go(`${root}/images/generations`, { body: { model: model.name, prompt: a.prompt } })
    const r: any = await q.json(); return (r.data ?? []).map((d: any) => d.b64_json ? bit(`data:image/png;base64,${d.b64_json}`, p, 'image') : d.url && bit(d.url, p, 'image')).filter(Boolean)
  }
  const frame = (f: string, i: number) => ({ type: 'image_url', image_url: { url: uri(f) }, frame_type: i ? 'last_frame' : 'first_frame' })
  const job: any = await (await go(`${root}/videos`, { body: router ? { model: model.name, prompt: a.prompt, duration: a.seconds, aspect_ratio: a.aspect, ...(pics.length ? { frame_images: pics.map(frame) } : {}) } : { model: model.name, prompt: a.prompt, seconds: String(a.seconds) } })).json(); if (!job.id) throw new Error(`${p.label} n’a pas lancé la génération.`)
  const here = `${root}/videos/${encodeURIComponent(job.id)}`, at = job.polling_url ? new URL(job.polling_url, here).href : here, end: any = await follow(async () => { const r: any = await (await go(at)).json(); if (LOST.test(r.status)) throw final(said(r) || `${p.label} a échoué.`); return DONE.test(r.status) ? r : null }, signal, n => tick(n * 2, 'calcul'))
  return [{ url: end.unsigned_urls?.[0] ?? `${here}/content` }]
}
async function custom_(p: Provider, r: Recipe, m: CloudModel, body: any, go: (url: string, o?: { body?: any }) => Promise<Response>, tick: (n: number, t: string) => void, signal: AbortSignal): Promise<Bit[]> {
  const q = await go(join(p, r.path), { body }); if (await media(q)) return [await bytes(q)]
  let res: any = await q.json().catch(() => { throw new Error(`${p.label} n’a répondu ni un fichier, ni du JSON.`) })
  const read = (x: any): string[] => { if (!r.result) return findResults(x); const v = dig(x, r.result); return (Array.isArray(v) ? v : [v]).filter(y => typeof y === 'string' && y) }
  if (r.poll) {
    const id = dig(res, r.id || 'id'); if (id === undefined || id === null) throw new Error(`Numéro du travail introuvable dans la réponse de ${p.label} (champ ${r.id || 'id'}).`); const at = (s: string) => join(p, s.replace('{id}', encodeURIComponent(String(id))))
    res = await follow(async () => { const w = await go(at(r.poll!)); if (await media(w)) return { bit: await bytes(w) }; const x: any = await w.json(), s = String(dig(x, r.status || 'status') ?? ''); if (LOST.test(s)) throw final(said(x) || `${p.label} a échoué.`); return DONE.test(s) || !s && read(x).length ? x : null }, signal, n => tick(n * 2, 'calcul'))
    if (res.bit) return [res.bit]; if (r.file) return [{ url: at(r.file) }]
  }
  const l = read(res); if (!l.length) throw new Error(`Résultat introuvable dans la réponse de ${p.label}. Indiquez « Où lire le résultat ». Réponse reçue : ${JSON.stringify(res).slice(0, 300)}`)
  return l.map(s => bit(s, p, m.out))
}
/** Du son brut (PCM 16 bits mono) reçoit un en-tête WAV, sans quoi rien ne sait le lire. */
function wav(b: Bit): Bit {
  if (!('data' in b) || !/pcm|L16/i.test(b.type)) return b
  const rate = +(b.type.match(/rate=(\d+)/)?.[1] ?? 24000), h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + b.data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(b.data.length, 40)
  return { type: 'audio/wav', data: Buffer.concat([h, b.data]) }
}
/** La musique d'OpenRouter arrive en conversation, par morceaux en base64 à décoder un à un. */
async function sung(q: Response, p: Provider): Promise<Bit> {
  const parts: Buffer[] = []
  for (const line of (await q.text()).split('\n')) {
    if (!line.startsWith('data:')) continue
    let x: any; try { x = JSON.parse(line.slice(5)) } catch { continue }
    if (x.error) throw new Error(said(x) || `${p.label} a échoué.`)
    const d = x.choices?.[0]?.delta?.audio?.data; if (d) parts.push(Buffer.from(d, 'base64'))
  }
  const data = Buffer.concat(parts); if (!data.length) throw new Error(`${p.label} n’a renvoyé aucun son.`)
  return { data, type: data.subarray(0, 4).toString() === 'RIFF' ? 'audio/wav' : 'audio/mpeg' }
}
/** Les modèles que liste un fournisseur, sans rien dépenser. */
export async function listModels(p: Provider, key: string, local: boolean): Promise<{ names: string[]; media: OwnModel[]; checked: boolean }> {
  const root = apiRoot(p.url), router = isRouter(p.url), get = async (path: string): Promise<any[]> => { const r: any = await (await reach(p, key, root + path, { signal: AbortSignal.timeout(15000), local })).json().catch(() => null); return r?.data ?? r?.models ?? [] }
  // La liste d'OpenRouter est publique : elle ne prouve rien sur la clé, qu'on essaie à part.
  if (router && key) await reach(p, key, `${root}/key`, { signal: AbortSignal.timeout(15000), local })
  const names = (await get(router ? '/models?supported_parameters=tools' : '/models')).map(x => x.id ?? x.name).filter(x => typeof x === 'string')
  const media = router ? routerMedia(...await Promise.all(['/images/models', '/videos/models', '/audio/speech/models', '/models?output_modalities=audio'].map(u => get(u).catch(() => [])))) : []
  return { names, media, checked: router && !!key }
}

/** Lance un modèle en ligne. `files` : chemins locaux envoyés avant l'appel ; seuls ces fichiers quittent la machine. */
export async function generate(key: string, m: CloudModel, a0: any, files: { video?: string; mask?: string; audio?: string; images?: string[] }, dir: string, onP: Progress, signal: AbortSignal, local = false, vault?: higgs.Vault): Promise<string[]> {
  const via = viaOf(m), a = fill(m, a0), tick = (n: number, t: string) => onP(Math.min(0.9, 0.12 + 0.78 * (1 - Math.exp(-n / 60))), `${m.label} : ${t}`); if (via === 'own') return save(await viaOwn(key, m, a, files, tick, signal, local), m, dir, onP, async url => { const q = await reach(m.own!.provider, key, url, { signal, local }); return { data: Buffer.from(await q.arrayBuffer()), type: q.headers.get('content-type')?.split(';')[0] ?? '' } })
  if (!key) throw new Error(`Aucune clé ${accountOf(m).label} enregistrée. Ajoutez-la dans Réglages, Comptes de génération.`)
  if (via === 'higgsfield') return save(await viaHiggs(vault!, m, a, files, tick, signal), m, dir, onP, url => fetched(url, via, '', signal))
  const fal = createFalClient({ credentials: key, fetch: net }), up = async (f?: string): Promise<any> => {
    if (!f) return undefined; if (via === 'google') return { data: fs.readFileSync(f).toString('base64'), mimeType: mime(f) }; const file = new File([await fs.openAsBlob(f)], path.basename(f), { type: mime(f) })
    if (via === 'beeble') { const r: any = await (await ask('beeble', key, `${BEEBLE}/uploads`, { body: { filename: path.basename(f) }, signal })).json(), q = await net(r.upload_url, { method: 'PUT', headers: { 'content-type': mime(f) }, body: file, signal }); if (!q.ok) throw new Error(`Beeble n’a pas pris le fichier (${q.status}).`); return r.beeble_uri }
    if (via === 'wan') return wanUpload(key, f, signal)
    if (via === 'replicate') { const form = new FormData(); form.append('content', file, path.basename(f)); return ((await (await ask('replicate', key, `${REPL}/files`, { form, signal })).json()) as any).urls.get } return fal.storage.upload(file)
  }
  onP(0.03, 'Envoi'); const [video, mask, audio] = await Promise.all([up(files.video), up(files.mask), up(files.audio)]), images = files.images?.length ? await Promise.all(files.images.map(up)) : undefined
  if (signal.aborted) throw new Error('Annulé')
  const body = m.build({ ...a, video, mask, audio, images })
  const list = via === 'google' ? await viaGoogle(key, m, body, tick, signal) : via === 'eleven' ? await viaEleven(key, m, body, a, tick, signal) : via === 'replicate' ? await viaReplicate(key, m, body, tick, signal) : via === 'beeble' ? await viaBeeble(key, body, tick, signal) : via === 'wan' ? await viaWan(key, body, tick, signal) : await viaFal(key, m, body, tick, signal); return save(list, m, dir, onP, url => fetched(url, via, key, signal))
}
/** Écrit les fichiers rendus. */
async function save(list: Bit[], m: CloudModel, dir: string, onP: Progress, get: (url: string) => Promise<{ data: Buffer; type: string }>): Promise<string[]> {
  if (!list.length || list.some(x => 'data' in x && !x.data.length)) throw new Error('Le modèle n’a rien renvoyé.')
  onP(0.92, 'Téléchargement du résultat'); fs.mkdirSync(dir, { recursive: true }); const out: string[] = []
  for (const u of m.out === 'image' ? list : list.slice(0, 1)) {
    const x = 'data' in u ? u : await get(u.url), ext = ('url' in u && path.extname(new URL(u.url).searchParams.get('filename') || new URL(u.url).pathname).match(/^\.\w{2,4}$/)?.[0]) || EXT[x.type] || { video: '.mp4', image: '.png', audio: '.mp3' }[m.out], f = path.join(dir, `${m.label.replace(/[^\w]+/g, '-').toLowerCase()}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}${ext}`); fs.writeFileSync(f, x.data); out.push(f)
  }
  return out
}
/** La clé n'accompagne le téléchargement que chez son propre fournisseur. */
async function fetched(url: string, via: Via, key: string, signal: AbortSignal): Promise<{ data: Buffer; type: string }> {
  const h = new URL(url), mine = h.protocol === 'https:' && (via === 'google' && h.hostname === 'generativelanguage.googleapis.com' || via === 'replicate' && /(^|\.)replicate\.(com|delivery)$/.test(h.hostname))
  for (let i = 0; ; i++) try { const q = await net(url, { signal, headers: mine ? auth(via, key) : {} }); if (!q.ok) throw new Error(`Résultat inaccessible (${q.status}).`); return { data: Buffer.from(await q.arrayBuffer()), type: q.headers.get('content-type')?.split(';')[0] ?? '' } } catch (e: any) { if (signal.aborted) throw new Error('Annulé'); if (i > 2) throw new Error(`Le résultat est prêt chez ${PROVIDERS[via].label}, mais son téléchargement a échoué. Adresse : ${url.split('?')[0]}. ${e.message}`); await pause(1500 * (i + 1), signal) }
}
export async function voices(key: string): Promise<{ id: string; name: string; about?: string }[]> { if (!key) throw new Error('Aucune clé ElevenLabs enregistrée.'); const r: any = await (await ask('eleven', key, `${ELEVEN}/v2/voices?page_size=100`)).json(); return (r.voices ?? []).map((v: any) => ({ id: v.voice_id, name: v.name, about: [v.labels?.gender, v.labels?.accent, v.labels?.language].filter(Boolean).join(', ') || undefined })) }
/** Essaie une clé sans rien dépenser. */
export async function check(via: Exclude<Via, 'higgsfield'>, key: string): Promise<void> {
  const url = { fal: 'https://api.fal.ai/v1/models/pricing?endpoint_id=fal-ai/flux/dev', google: `${GOOGLE}/v1beta/models?pageSize=1`, eleven: `${ELEVEN}/v2/voices?page_size=1`, replicate: `${REPL}/account`, beeble: `${BEEBLE}/account/info`, wan: `${WAN}/uploads?action=getPolicy&model=wan2.7-videoedit` }[via]
  await ask(via, key, url).catch(e => { if (!/n’a pas ce droit/.test(e.message)) throw e })
}
/** Lit la fiche d'un modèle chez son fournisseur, pour savoir le remplir. Rien n'est généré. */
export async function describe(via: 'fal' | 'replicate', name: string, kind: Kind, key: string): Promise<Custom> {
  const id = name.trim().replace(/^https?:\/\/(www\.)?(fal\.ai\/models|replicate\.com)\//, '').replace(/^(fal|replicate):/, '').replace(/[?#].*$/, '').replace(/\/(api|playground|llms\.txt)?$/, ''); if (!/^[\w.-]+(\/[\w.-]+)+$/.test(id) || /(^|\/)\.\.?(\/|$)/.test(id) || via === 'replicate' && id.split('/').length !== 2) throw new Error('Nom attendu : auteur/modèle, ou l’adresse de sa page.')
  if (via === 'replicate') { if (!key) throw new Error('Enregistrez d’abord votre clé Replicate.'); const r: any = await (await ask(via, key, `${REPL}/models/${id}`)).json(), doc = r.latest_version?.openapi_schema; if (!doc?.components?.schemas?.Input) throw new Error('Ce modèle ne publie pas la liste de ses réglages.'); return { id: `replicate:${id}`, via, label: r.name ?? id, kind, fields: readSchema(doc, doc.components.schemas.Input) } }
  if (!key) throw new Error('Enregistrez d’abord votre clé fal.ai.'); const r: any = await (await ask(via, key, `https://api.fal.ai/v1/models?endpoint_id=${encodeURIComponent(id)}&expand=openapi-3.0`)).json(), m = r.models?.find((x: any) => x.endpoint_id === id), doc = m?.openapi; if (!m) throw new Error(`Modèle introuvable chez fal.ai : ${id}.`)
  const post: any = Object.values(doc?.paths ?? {}).map((x: any) => x.post).find((x: any) => x?.requestBody), input = post?.requestBody?.content?.['application/json']?.schema; if (!input) throw new Error('Ce modèle ne publie pas la liste de ses réglages.')
  const p: any = await ask(via, key, `https://api.fal.ai/v1/models/pricing?endpoint_id=${encodeURIComponent(id)}`).then(q => q.json()).catch(() => null), u = p?.prices?.find((x: any) => x.endpoint_id === id && x.currency === 'USD'); return { id: `fal:${id}`, via, label: m.metadata?.display_name ?? id, kind, fields: readSchema(doc, input), ...(u ? { usd: { price: u.unit_price, unit: u.unit } } : {}) }
}
