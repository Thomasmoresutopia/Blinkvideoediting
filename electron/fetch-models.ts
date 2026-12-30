import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { net } from 'electron'

const HF = /^https:\/\/huggingface\.co\/([^/]+\/[^/]+)\/resolve\/([^/]+)\/(.+?)(?:\?.*)?$/
/** Fichier d'un modèle déjà reçu, quelle que soit la version demandée. */
export function received(url: string, dirs: string[]): string | undefined {
  const m = HF.exec(url); if (!m) return; const [, repo, rev, name] = m; if (name.split('/').includes('..') || repo.includes('..')) return
  for (const d of dirs) { const R = path.join(d, repo); let revs: string[] = []; try { revs = fs.readdirSync(R).filter(x => /^[0-9a-f]{40}$/.test(x)) } catch { continue } for (const r of revs.includes(rev) ? [rev] : rev === 'main' ? revs : []) { const f = path.join(R, r, name); if (fs.existsSync(f)) return f } }
}
/** Les modèles viennent d'abord du disque : une fois reçus, ils servent sans réseau. Sinon ils se téléchargent par la pile réseau du système, avec son proxy et ses certificats ; celle de Node prend le relais si besoin.
 *  transformers.js interroge la version « main » avant d'ouvrir un modèle, même complet : sans cette réponse locale, la transcription échouait hors ligne. */
export function modelsFetch(dirs: () => string[]) {
  const direct = globalThis.fetch
  globalThis.fetch = async (u: any, o?: any) => {
    const url = u instanceof URL ? u.href : typeof u === 'string' ? u : u.url, f = (o?.method ?? 'GET') === 'GET' ? received(url, dirs()) : undefined
    if (f) return new Response(Readable.toWeb(fs.createReadStream(f)) as any, { status: 200, headers: { 'content-length': String(fs.statSync(f).size), 'content-type': 'application/octet-stream' } })
    try { return await net.fetch(u instanceof URL ? u.href : u, o) } catch (e) {
      if (o?.signal?.aborted) throw e; try { return await direct(u, o) } catch (x: any) { if (o?.signal?.aborted || !HF.test(url)) throw x; throw new Error('Ce modèle n’est pas encore sur votre machine, et huggingface.co ne répond pas. Vérifiez la connexion, puis relancez : la suite marchera sans réseau.') }
    }
  }
}
