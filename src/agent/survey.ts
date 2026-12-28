import { call } from '../app/native'
import { get } from '../app/store'
import type { Media } from '../core/types'

type Sample = { t: number; jpeg: string }
export const SURVEY_MAX = 12

// Une seule image pour tout le lot, jamais plus de 36 cases. Les numéros
// renvoient à la légende textuelle, y compris si plusieurs noms sont identiques.
export async function survey(media: Media[], signal?: AbortSignal) {
  if (!media.length || media.length > SURVEY_MAX || media.some(m => m.kind !== 'video'))
    throw new Error('Choisissez de 1 à 12 vidéos.')
  const project = get().project.id
  const verify = () => {
    if (signal?.aborted) throw new Error('Annulé')
    if (get().project.id !== project || media.some(m => get().project.media[m.id]?.path !== m.path))
      throw new Error('Projet ou rush modifié pendant le survol.')
  }
  verify()
  const count = Math.min(6, Math.floor(36 / media.length))
  const results = await Promise.all(media.map(async m => {
    try {
      return { samples: await call<Sample[]>('media.survey', m.id, m.path, count) }
    } catch { return { samples: [], error: 'Images indisponibles pour ce rush.' } }
  }))
  verify()
  const rows = results.map(({ samples, error }, i) => ({
    row: i + 1, media: media[i].id, name: media[i].name, duration_s: media[i].duration,
    audio: media[i].hasAudio, samples_s: samples.map(s => s.t), error
  }))
  if (!rows.some(r => r.samples_s.length)) throw new Error(rows[0].error || 'Aucune image disponible.')
  const cols = media.length === 1 ? 3 : count
  const width = media.length <= 6 ? 248 : 176, height = Math.round(width * 0.62)
  const canvas = new OffscreenCanvas(cols * width, (media.length === 1 ? 2 : media.length) * height)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#141414'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.font = '12px sans-serif'
  for (const [i, { samples }] of results.entries()) {
    if (!samples.length) {
      ctx.fillStyle = '#aaa'
      ctx.fillText(`#${i + 1} · indisponible`, 6, i * height + 18)
    }
    for (const [j, s] of samples.entries()) {
      verify()
      const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(s.jpeg), c => c.charCodeAt(0))], { type: 'image/jpeg' }))
      const x = j % cols * width, y = (i + Math.floor(j / cols)) * height
      const k = Math.min((width-4) / bmp.width, (height-19) / bmp.height)
      ctx.drawImage(bmp, x + (width - bmp.width*k)/2, y + (height-19 - bmp.height*k)/2, bmp.width*k, bmp.height*k)
      bmp.close()
      ctx.fillStyle = '#ddd'
      ctx.fillText(`#${i + 1}   ${s.t.toFixed(2)} s`, x + 5, y + height - 4)
    }
  }
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 })).arrayBuffer())
  let raw = ''
  for (let i = 0; i < bytes.length; i += 32768) raw += String.fromCharCode(...bytes.subarray(i, i + 32768))
  verify()
  return { data: btoa(raw), rows }
}
