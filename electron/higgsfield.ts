// Compte Higgsfield, par son serveur MCP officiel. La personne se connecte dans son navigateur ; Contrechamp ne voit jamais son mot de passe, et garde les jetons dans le trousseau.
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import card from '../docs/oauth/contrechamp.json'

/** Les essais remplacent Higgsfield par un serveur local. */
const FAKE = process.env.CONTRECHAMP_HIGGSFIELD, URL_ = new URL(FAKE ?? 'https://mcp.higgsfield.ai/mcp'), BACK = card.redirect_uris[0]
/** Jetons et identité, écrits d'un bloc dans le trousseau. */
export interface Vault { read: () => string; write: (v: string) => void }
interface Held { tokens?: any; client?: any }
const AGAIN = 'La connexion à Higgsfield a expiré. Reconnectez-vous dans Réglages, Comptes de génération.'

function door(v: Vault, open?: (u: URL) => void): OAuthClientProvider & { expects: string } {
  let held: Held = {}, proof = ''; try { held = JSON.parse(v.read() || '{}') } catch { /* rien de lisible : on repart de zéro */ }
  // Une connexion en cours n'écrit rien avant d'avoir abouti : « connecté » veut dire que des jetons existent.
  const keep = (x: Held) => { held = { ...held, ...x }; if (held.tokens) v.write(JSON.stringify(held)) }; if (open) held = {}
  return {
    expects: crypto.randomUUID(), get redirectUrl() { return BACK }, clientMetadataUrl: card.client_id, get clientMetadata() { const { client_id: _, ...m } = card; return m },
    state() { return this.expects }, clientInformation: () => held.client, saveClientInformation: client => keep({ client }), tokens: () => held.tokens, saveTokens: tokens => keep({ tokens }),
    redirectToAuthorization: u => { if (!open) throw new Error(AGAIN); open(u) }, saveCodeVerifier: x => { proof = x }, codeVerifier: () => proof,
  }
}

let busy: AbortController | null = null, line: { client: Client; at: string } | null = null
/** Ouvre la page de connexion, attend le retour du navigateur sur cet ordinateur, puis garde les jetons. */
export async function connect(v: Vault, browse: (u: string) => void): Promise<void> {
  busy?.abort(); const stop = busy = new AbortController(); drop()
  const d = door(v, u => { if (FAKE) void fetch(u).catch(() => {}); else if (u.protocol === 'https:') browse(u.href); else throw new Error('Adresse de connexion inattendue.') })
  let got!: (c: string) => void, lost!: (e: Error) => void; const code = new Promise<string>((ok, no) => { got = ok; lost = no }); code.catch(() => {})
  const s = http.createServer((q, a) => {
    const u = new URL(q.url ?? '/', BACK), p = u.searchParams; if (u.pathname !== new URL(BACK).pathname || p.get('state') !== d.expects) { a.writeHead(404).end(); return }
    const bad = p.get('error'), c = p.get('code'); a.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' }).end(`<!doctype html><meta charset=utf-8><title>Contrechamp</title><body style="font:18px system-ui;margin:20vh auto;max-width:30em">${c ? 'C’est fait. Vous pouvez revenir dans Contrechamp.' : 'La connexion n’a pas abouti. Revenez dans Contrechamp pour réessayer.'}`)
    c ? got(c) : lost(new Error(bad === 'access_denied' ? 'Vous avez refusé l’accès à Higgsfield.' : `Higgsfield a refusé la connexion${bad ? ` (${bad.slice(0, 80)})` : ''}.`))
  })
  const late = setTimeout(() => lost(new Error('Personne ne s’est connecté en cinq minutes. Réessayez.')), 3e5); stop.signal.addEventListener('abort', () => lost(new Error('Connexion abandonnée.')))
  try {
    await new Promise<void>((ok, no) => { s.once('error', (e: any) => no(new Error(e.code === 'EADDRINUSE' ? 'Une autre connexion est déjà en cours sur cet ordinateur. Fermez-la, puis réessayez.' : e.message))); s.listen(+new URL(BACK).port, '127.0.0.1', ok) })
    const first = await auth(d, { serverUrl: URL_ }).catch(e => { throw new Error(/client|registration|metadata/i.test(e.message) ? `Higgsfield ne reconnaît pas encore Contrechamp. (${e.message.slice(0, 160)})` : `Higgsfield est injoignable. (${e.message.slice(0, 160)})`) })
    if (first !== 'AUTHORIZED') await auth(d, { serverUrl: URL_, authorizationCode: await code })
  } finally { clearTimeout(late); s.close(); if (busy === stop) busy = null }
}
export function cancel() { busy?.abort() }
/** Ferme la ligne ouverte, à la déconnexion par exemple. */
export function drop() { const l = line; line = null; void l?.client.close().catch(() => {}) }

async function open(v: Vault): Promise<Client> {
  const now = v.read(); if (!now) throw new Error('Connectez d’abord votre compte Higgsfield dans Réglages, Comptes de génération.'); if (line) return line.client
  const c = new Client({ name: 'contrechamp', version: '1' }); c.onclose = () => { if (line?.client === c) line = null }; await c.connect(new StreamableHTTPClientTransport(URL_, { authProvider: door(v) })); line = { client: c, at: now }; return c
}
/** Appelle un outil et rend sa réponse en données. */
export async function tool(v: Vault, name: string, args: any, signal?: AbortSignal): Promise<any> {
  let r: any; try { r = await (await open(v)).callTool({ name, arguments: args }, undefined, { timeout: 120000, signal }) } catch (e: any) { if (signal?.aborted) throw new Error('Annulé'); drop(); throw new Error(/Unauthorized|expiré/i.test(`${e.name} ${e.message}`) ? AGAIN : e.message.startsWith('Connectez') ? e.message : `Higgsfield n’a pas répondu. (${e.message})`) }
  const texts: string[] = (r.content ?? []).filter((x: any) => x.type === 'text').map((x: any) => x.text); if (r.isError) throw Object.assign(new Error(`Higgsfield refuse : ${texts.join(' ').slice(0, 400) || 'sans explication'}`), { fin: true })
  if (r.structuredContent) return r.structuredContent; for (const t of texts) try { return JSON.parse(t) } catch { /* du texte pour un humain */ } return { text: texts.join('\n') }
}
export async function credits(v: Vault): Promise<number | null> { const r = await tool(v, 'balance', {}); return typeof r.credits === 'number' ? r.credits : null }

const ID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i, WHY = 'Change one shot inside a video editor.'
/** Travaux lancés. Higgsfield les nomme `results[].id` pour un envoi seul, et `job_id` dans ses listes d'attente. */
export function jobsOf(o: any): string[] { const l: any[] = [...(o?.results ?? []).map((x: any) => x?.job_id ?? x?.id), ...(o?.wait_args?.jobs ?? o?.jobs ?? []).map((x: any) => x?.job_id)]; return [...new Set(l.filter(x => ID.test(x)))] }
/** Envoie des fichiers, et rend leurs identifiants dans le même ordre. Les jetons n'accompagnent pas les fichiers. */
export async function upload(v: Vault, files: { path: string; type: string }[], signal: AbortSignal): Promise<string[]> {
  const r = await tool(v, 'media_upload', { files: files.map((f, i) => ({ filename: `contrechamp-${i + 1}${path.extname(f.path).toLowerCase()}`, content_type: f.type })) }, signal), ups: any[] = r.uploads ?? []; if (ups.length !== files.length) throw new Error('Higgsfield n’a pas donné où envoyer les fichiers.')
  for (const [i, u] of ups.entries()) { const to = new URL(u.upload_url); if (to.protocol !== 'https:' && !FAKE) throw new Error('Adresse d’envoi inattendue.'); const q = await fetch(to, { method: 'PUT', headers: { 'content-type': files[i].type }, body: await fs.openAsBlob(files[i].path), signal }).catch(e => { throw new Error(signal.aborted ? 'Annulé' : `L’envoi vers Higgsfield a échoué. (${e.cause?.code ?? e.message})`) }); if (!q.ok) throw new Error(`Higgsfield n’a pas pris le fichier (${q.status}).`) }
  for (const kind of ['video', 'image']) { const ids = ups.filter((_, i) => files[i].type.startsWith(kind)).map(u => u.media_id); if (ids.length) await tool(v, 'media_confirm', { type: kind, media_ids: ids }, signal) } return ups.map(u => String(u.media_id))
}
/** Demande le prix exact, et ne lance rien s'il dépasse ce que la personne a accepté. */
export async function launch(v: Vault, params: any, max: number, signal: AbortSignal): Promise<string> {
  const q = await tool(v, 'estimate_video_cost', { params, context: WHY }, signal), n = q.cost?.credits_exact ?? q.cost?.credits; if (typeof n !== 'number') throw new Error('Higgsfield n’a pas annoncé son prix : rien n’a été lancé.'); if (n > max) throw new Error(`Higgsfield demande ${n} crédits, plus que les ${max} acceptés. Rien n’a été lancé.`)
  // Passé ce point, une panne ne doit jamais relancer la même demande : elle serait payée deux fois.
  const r = await tool(v, 'generate_video', { params: { ...params, use_unlim: false }, context: WHY }, signal), id = jobsOf(r)[0]; if (!id) throw new Error(`Higgsfield n’a pas confirmé le lancement. Vérifiez votre historique chez eux avant de recommencer. ${(r.message ?? r.text ?? '').slice(0, 300)}`); return id
}
const LOST = /fail|error|nsfw|ip_detected|cancel/i
/** L'adresse du résultat, ou null tant qu'il n'est pas prêt. */
export async function look(v: Vault, id: string, signal: AbortSignal): Promise<string | null> {
  const j = (await tool(v, 'jobs_wait', { jobs: [{ index: 0, job_id: id }], timeout_seconds: FAKE ? 0 : 15 }, signal)).jobs?.[0]; if (!j) return null
  if (LOST.test(j.status)) throw Object.assign(new Error(j.status === 'nsfw' || j.status === 'ip_detected' ? 'Le filtre de Higgsfield a écarté cette demande : reformulez-la.' : `Higgsfield a échoué. ${String(j.error ?? '').slice(0, 300)}`), { fin: true }); return j.status === 'completed' && j.result_url ? j.result_url : null
}
