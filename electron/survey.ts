// Premier regard par accès directs. Aucun besoin de convertir le rush entier.
// Les vignettes ne remplacent jamais les mesures ou les coupes de F.analyze.
import fs from 'node:fs/promises'
import type { Media, MediaAnalysis } from '../src/core/types'
import { analyze, cached, once, run } from './ffmpeg'

export type Sample = { t: number; jpeg: string }
const stop = (signal?: AbortSignal) => { if (signal?.aborted) throw new Error('Annulé') }

// Deux extractions au plus, y compris si plusieurs agents demandent des planches.
let active = 0
const waiting: (() => void)[] = []
async function slot<T>(work: () => Promise<T>) {
  if (active >= 2) await new Promise<void>(resolve => waiting.push(resolve))
  else active++
  try { return await work() } finally {
    const next = waiting.shift()
    if (next) next()
    else active--
  }
}

async function sample(m: Media, at: number, fast: boolean, signal?: AbortSignal): Promise<Sample> {
  stop(signal)
  const chunks: Buffer[] = []
  const args = ['-threads', '1', '-filter_threads', '1', '-ss', at.toFixed(4)]
  if (fast) args.push('-noaccurate_seek')
  const log = await run([...args, '-i', m.path, '-map', '0:V:0', '-an', '-sn',
    '-vf', 'scale=256:160:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=fast_bilinear,showinfo',
    '-frames:v', '1', '-fps_mode', 'passthrough', '-c:v', 'mjpeg', '-threads', '1', '-q:v', '5', '-f', 'image2pipe', '-'],
    { signal, onStdout: b => chunks.push(b) })
  const delta = Number(log.match(/\bpts_time:\s*([-+.\deE]+)/)?.[1])
  // Une clé trop éloignée du point visé fausserait le survol.
  if (fast && (!chunks.length || !Number.isFinite(delta) || Math.abs(delta) > Math.min(2, m.duration / 24)))
    return sample(m, at, false, signal)
  if (!chunks.length) throw new Error('Aucune image lisible dans ' + m.name)
  const t = Math.max(0, at + (Number.isFinite(delta) ? delta : 0))
  return { t: +t.toFixed(3), jpeg: Buffer.concat(chunks).toString('base64') }
}

async function memo<T>(file: string, compute: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  stop(signal)
  // once partage aussi les requêtes simultanées et publie le résultat par renommage.
  for (let attempt = 0; ; attempt++) {
    await once(file, async tmp => {
      const result = await compute()
      stop(signal)
      await fs.writeFile(tmp, JSON.stringify(result))
    })
    stop(signal)
    try { return JSON.parse(await fs.readFile(file, 'utf8')) as T }
    catch (e) {
      if (attempt || !(e instanceof SyntaxError)) throw e
      await fs.rm(file, { force: true })
    }
  }
}

export function previewFrames(m: Media, count: number, signal?: AbortSignal) {
  if (m.kind !== 'video' || !Number.isFinite(m.duration) || m.duration <= 0 ||
    !Number.isInteger(count) || count < 1 || count > 12) throw new Error('Aperçu vidéo invalide.')
  const n = Math.min(count, Math.max(1, Math.floor(m.duration * (m.fps || 25))))
  return memo(cached(m.path, 'survey1-' + n, '.json'), async () => {
    const frames: Sample[] = []
    // Les accès d'un même fichier restent ordonnés. Deux rushes peuvent avancer ensemble.
    for (let i = 0; i < n; i++) {
      const at = Math.min(m.duration * (i + 0.5) / n, Math.max(0, m.duration - 1 / (m.fps || 25)))
      const f = await slot(() => sample(m, at, m.duration >= n * 4, signal))
      if (i && f.t <= frames[i - 1].t) frames.push(await slot(() => sample(m, at, false, signal)))
      else frames.push(f)
    }
    return frames
  }, signal)
}

// La clé de cached inclut le chemin, la taille et la date de modification.
// Un changement de version de l'algorithme doit changer le suffixe.
export function fullAnalysis(m: Media, progress: (f: number) => void, signal?: AbortSignal): Promise<MediaAnalysis> {
  // Réutiliser la copie optimisée lorsqu’elle existe déjà. La copie avec alpha
  // empile l'image et le masque, donc elle ne convient pas à la détection.
  const src = m.proxy && !m.hasAlpha ? m.proxy : m.path
  return memo(cached(m.path, 'analysis2', '.json'), () => analyze(m, src, progress, signal), signal)
}
