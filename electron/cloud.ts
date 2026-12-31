// Modèles en ligne : fal.ai, Google, ElevenLabs et Replicate, chacun avec la clé de l'utilisateur. Les clés ne quittent ce fichier que vers leur fournisseur.
import { createFalClient } from '@fal-ai/client'
import fs from 'node:fs'
import path from 'node:path'
import { fill, PROVIDERS, readSchema, viaOf, type CloudModel, type Custom, type Kind, type Via } from '../src/core/catalog'

const MIME: Record<string, string> = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.webp': 'image/webp' }, mime = (f: string) => MIME[path.extname(f).toLowerCase()] ?? 'application/octet-stream'
const EXT: Record<string, string> = { 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/wave': '.wav', 'audio/flac': '.flac', 'audio/ogg': '.ogg' }
const GOOGLE = 'https://generativelanguage.googleapis.com', ELEVEN = 'https://api.elevenlabs.io', REPL = 'https://api.replicate.com/v1'
/** Les essais remplacent les fournisseurs par un serveur local. */
const net: typeof fetch = (u: any, o: any) => { const to = process.env.CONTRECHAMP_FAL; return fetch(to ? String(u).replace(/^https:\/\//, to + '/') : u, o) }
const auth = (v: Via, key: string): Record<string, string> => v === 'google' ? { 'x-goog-api-key': key } : v === 'eleven' ? { 'xi-api-key': key } : { authorization: `${v === 'fal' ? 'Key' : 'Bearer'} ${key}` }
type Bit = { url: string } | { data: Buffer; type: string }
type Progress = (f: number, m?: string) => void

const pause = (ms: number, s?: AbortSignal) => new Promise<void>((ok, no) => { if (s?.aborted) return no(new Error('Annulé')); const stop = () => { clearTimeout(t); no(new Error('Annulé')) }, t = setTimeout(() => { s?.removeEventListener('abort', stop); ok() }, ms); s?.addEventListener('abort', stop, { once: true }) })
/** Ce que répond un fournisseur quand il refuse, en une phrase. */
function said(b: any): string {
  const d = b?.detail ?? b?.error ?? b?.message ?? b?.title; if (Array.isArray(d)) return d.map((x: any) => x.msg ? `${x.loc?.slice(-1) ?? ''} : ${x.msg}` : String(x)).join(' ; ')
  if (d && typeof d === 'object') return [d.message ?? d.status, d.data?.prompt_suggestion && `Essayez plutôt : ${d.data.prompt_suggestion}`].filter(Boolean).join('. '); return d ? String(d) : ''
}
function refused(v: Via, status: number, body: any): Error {
  const n = PROVIDERS[v].label, t = said(body).slice(0, 400)
  if (status === 402 || status !== 429 && /balance|exhausted|quota_exceeded|insufficient credit/i.test(JSON.stringify(body ?? ''))) return new Error(`Crédit ${n} épuisé.`)
  if (status === 401 || /API key not valid|API_KEY_INVALID/i.test(JSON.stringify(body ?? ''))) return new Error(/permission/i.test(t) ? `La clé ${n} n’a pas ce droit : ${t}` : `Clé ${n} refusée. Vérifiez-la dans les réglages.`)
  if (status === 429) return new Error(`${n} limite le nombre de demandes pour l’instant, ou votre quota est atteint.${t ? ` ${t}` : ''}`)
  return Object.assign(new Error(t || `${n} a répondu par une erreur (${status}).`), { status })
}
async function ask(v: Via, key: string, url: string, o: { body?: any; form?: FormData; method?: string; signal?: AbortSignal } = {}): Promise<Response> {
  const q = await net(url, { method: o.method ?? (o.body || o.form ? 'POST' : 'GET'), headers: { ...auth(v, key), ...(o.body ? { 'content-type': 'application/json' } : {}) }, body: o.form ?? (o.body ? JSON.stringify(o.body) : undefined), signal: o.signal }).catch(e => { throw new Error(o.signal?.aborted ? 'Annulé' : `${PROVIDERS[v].label} est injoignable. Vérifiez la connexion. (${e.cause?.code ?? e.message})`) })
  if (!q.ok) throw refused(v, q.status, await q.json().catch(() => null)); return q
}
/** Suit un travail déjà lancé : une panne de réseau passagère ne perd pas un résultat payé. */
async function follow<T>(look: () => Promise<T | null>, signal: AbortSignal, tick: (n: number) => void): Promise<T> {
  let miss = 0; for (let n = 1, t0 = Date.now(); Date.now() - t0 < 2.4e6; n++) { await pause(process.env.CONTRECHAMP_FAL ? 30 : n < 10 ? 2000 : 6000, signal); try { const r = await look(); miss = 0; if (r) return r } catch (e: any) { if (signal.aborted || e.fin || ++miss > 5) throw e } tick(n) } throw new Error('Le modèle n’a pas répondu en quarante minutes.')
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

/** Lance un modèle en ligne. `files` : chemins locaux envoyés avant l'appel ; seuls ces fichiers quittent la machine. */
export async function generate(key: string, m: CloudModel, a0: any, files: { video?: string; mask?: string; audio?: string; images?: string[] }, dir: string, onP: Progress, signal: AbortSignal): Promise<string[]> {
  const via = viaOf(m), a = fill(m, a0); if (!key) throw new Error(`Aucune clé ${PROVIDERS[via].label} enregistrée. Ajoutez-la dans Réglages, Comptes de génération.`)
  const fal = createFalClient({ credentials: key, fetch: net }), up = async (f?: string): Promise<any> => {
    if (!f) return undefined; if (via === 'google') return { data: fs.readFileSync(f).toString('base64'), mimeType: mime(f) }; const file = new File([await fs.openAsBlob(f)], path.basename(f), { type: mime(f) })
    if (via === 'replicate') { const form = new FormData(); form.append('content', file, path.basename(f)); return ((await (await ask('replicate', key, `${REPL}/files`, { form, signal })).json()) as any).urls.get } return fal.storage.upload(file)
  }
  onP(0.03, 'Envoi'); const [video, mask, audio] = await Promise.all([up(files.video), up(files.mask), up(files.audio)]), images = files.images?.length ? await Promise.all(files.images.map(up)) : undefined
  if (signal.aborted) throw new Error('Annulé')
  const body = m.build({ ...a, video, mask, audio, images }), tick = (n: number, t: string) => onP(Math.min(0.9, 0.12 + 0.78 * (1 - Math.exp(-n / 60))), `${m.label} : ${t}`)
  const list = via === 'google' ? await viaGoogle(key, m, body, tick, signal) : via === 'eleven' ? await viaEleven(key, m, body, a, tick, signal) : via === 'replicate' ? await viaReplicate(key, m, body, tick, signal) : await viaFal(key, m, body, tick, signal); if (!list.length) throw new Error('Le modèle n’a rien renvoyé.')
  onP(0.92, 'Téléchargement du résultat'); fs.mkdirSync(dir, { recursive: true }); const out: string[] = []
  for (const u of m.out === 'image' ? list : list.slice(0, 1)) {
    const x = 'data' in u ? u : await fetched(u.url, via, key, signal), ext = ('url' in u && path.extname(new URL(u.url).pathname).match(/^\.\w{2,4}$/)?.[0]) || EXT[x.type] || { video: '.mp4', image: '.png', audio: '.mp3' }[m.out], f = path.join(dir, `${m.label.replace(/[^\w]+/g, '-').toLowerCase()}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}${ext}`); fs.writeFileSync(f, x.data); out.push(f)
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
export async function check(via: Via, key: string): Promise<void> {
  const url = { fal: 'https://api.fal.ai/v1/models/pricing?endpoint_id=fal-ai/flux/dev', google: `${GOOGLE}/v1beta/models?pageSize=1`, eleven: `${ELEVEN}/v2/voices?page_size=1`, replicate: `${REPL}/account` }[via]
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
