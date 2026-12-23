import { createFalClient } from '@fal-ai/client'
import fs from 'node:fs'
import path from 'node:path'
import { CLOUD } from '../src/core/catalog'

const MIME: Record<string, string> = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.png': 'image/png', '.jpg': 'image/jpeg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.webp': 'image/webp' }
const urls = (o: any, out: { url: string; name?: string }[] = []): { url: string; name?: string }[] => { if (o && typeof o === 'object') { if (typeof o.url === 'string' && /^https?:/.test(o.url)) out.push({ url: o.url, name: o.file_name }); else for (const v of Object.values(o)) urls(v, out) } return out }
/** Lance un modèle en ligne. `files` : chemins locaux envoyés avant l'appel ; seuls ces fichiers quittent la machine. */
export async function generate(key: string, model: string, a: any, files: { video?: string; mask?: string; audio?: string; images?: string[] }, dir: string, onP: (f: number, m?: string) => void, signal: AbortSignal): Promise<string[]> {
  if (!key) throw new Error('Aucune clé fal.ai enregistrée. Ajoutez-la dans Réglages > Modèles en ligne.')
  const m = CLOUD.find(x => x.id === model); if (!m) throw new Error(`Modèle inconnu : ${model}`)
  const to = process.env.CONTRECHAMP_FAL, get: typeof fetch = to ? (u: any, o: any) => fetch(String(u).replace(/^https:\/\//, to + '/'), o) : fetch, fal = createFalClient({ credentials: key, fetch: get }), up = async (f?: string) => f && fal.storage.upload(new File([await fs.openAsBlob(f)], path.basename(f), { type: MIME[path.extname(f).toLowerCase()] ?? 'application/octet-stream' }))
  onP(0.03, 'Envoi du plan'); const [video, mask, audio] = await Promise.all([up(files.video), up(files.mask), up(files.audio)]), images = files.images?.length ? await Promise.all(files.images.map(up)) : undefined
  if (signal.aborted) throw new Error('Annulé')
  let n = 0; const res: any = await fal.subscribe(model, { input: m.build({ ...a, video, mask, audio, images }), abortSignal: signal, onQueueUpdate: (s: any) => { n++; onP(Math.min(0.9, 0.12 + 0.78 * (1 - Math.exp(-n / 60))), s.status === 'IN_QUEUE' ? `${m.label} : en file${s.queue_position ? ` (${s.queue_position})` : ''}` : `${m.label} : calcul`) } }).catch((e: any) => { const d = e?.body?.detail; throw new Error(e?.status === 401 ? 'Clé fal.ai refusée. Vérifiez-la dans les réglages.' : e?.status === 402 || /balance|exhausted/i.test(String(d)) ? 'Crédit fal.ai épuisé.' : Array.isArray(d) ? d.map((x: any) => `${x.loc?.slice(-1)} : ${x.msg}`).join(' ; ') : d ?? e.message) })
  const list = urls(res.data); if (!list.length) throw new Error('Le modèle n’a rien renvoyé.')
  onP(0.92, 'Téléchargement du résultat'); fs.mkdirSync(dir, { recursive: true }); const out: string[] = []
  for (const u of m.out === 'image' ? list : list.slice(0, 1)) { const q = await fetch(u.url, { signal }); if (!q.ok) throw new Error(`Résultat inaccessible (${q.status}).`); const ext = path.extname(new URL(u.url).pathname) || { video: '.mp4', image: '.png', audio: '.mp3' }[m.out], f = path.join(dir, `${m.label.replace(/[^\w]+/g, '-').toLowerCase()}-${Date.now().toString(36)}${out.length || ''}${ext}`); fs.writeFileSync(f, Buffer.from(await q.arrayBuffer())); out.push(f) }
  return out
}
