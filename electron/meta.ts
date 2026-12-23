// Fiche d'un fichier sans l'ouvrir en entier : taille d'image et date de prise de vue lues dans l'en-tête, le reste par FFmpeg.
import fs from 'node:fs/promises'
import path from 'node:path'
import { probe } from './ffmpeg'

export interface Card { duration: number; width: number; height: number; fps: number; date: number; tags: string; audio: boolean; codec: string }
const card = (x: Partial<Card>): Card => ({ duration: 0, width: 0, height: 0, fps: 0, date: 0, tags: '', audio: false, codec: '', ...x })
/** « 2024:07:14 18:30:02 » est l'heure locale de l'appareil. */
const exifDate = (s: string) => { const m = s.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/); return m && +m[1] > 1900 ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : 0 }
export function exif(b: Buffer): { date: number; turned: boolean } {
  const r = { date: 0, turned: false }; try {
    const le = b.toString('latin1', 0, 2) === 'II', u16 = (p: number) => le ? b.readUInt16LE(p) : b.readUInt16BE(p), u32 = (p: number) => le ? b.readUInt32LE(p) : b.readUInt32BE(p)
    const dir = (p: number, f: (tag: number, at: number) => void) => { const n = Math.min(200, u16(p)); for (let i = 0; i < n; i++) f(u16(p + 2 + i * 12), p + 2 + i * 12) }, text = (at: number) => { const n = u32(at + 4), p = n > 4 ? u32(at + 8) : at + 8; return b.toString('latin1', p, p + n) }; let sub = 0
    dir(u32(4), (t, at) => { if (t === 0x112) r.turned = u16(at + 8) >= 5; if (t === 0x132) r.date ||= exifDate(text(at)); if (t === 0x8769) sub = u32(at + 8) }); if (sub) dir(sub, (t, at) => { if (t === 0x9003) r.date = exifDate(text(at)) || r.date })
  } catch { /* balises abîmées : on garde ce qui est lu */ } return r
}
/** Dimensions lues dans l'en-tête, ou rien si le format demande FFmpeg. */
export async function header(file: string): Promise<Card | null> {
  const f = await fs.open(file, 'r'); try {
    const get = async (p: number, n: number) => { const b = Buffer.alloc(n), { bytesRead } = await f.read(b, 0, n, p); return b.subarray(0, bytesRead) }, b = await get(0, 4096); if (b.length < 30) return null
    if (b.readUInt32BE(0) === 0x89504e47) return card({ width: b.readUInt32BE(16), height: b.readUInt32BE(20), codec: 'png' })
    if (b.toString('latin1', 0, 3) === 'GIF') return null // une image animée se lit comme une vidéo
    if (b.toString('latin1', 0, 2) === 'BM') return card({ width: Math.abs(b.readInt32LE(18)), height: Math.abs(b.readInt32LE(22)), codec: 'bmp' })
    if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
      const k = b.toString('latin1', 12, 16); if (k === 'VP8X') return card({ width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3), codec: 'webp' }); if (k === 'VP8 ') return card({ width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff, codec: 'webp' }); if (k === 'VP8L') { const v = b.readUInt32LE(21); return card({ width: 1 + (v & 0x3fff), height: 1 + ((v >>> 14) & 0x3fff), codec: 'webp' }) } return null
    }
    if (b[0] === 0xff && b[1] === 0xd8) {
      let p = 2, e = { date: 0, turned: false }; for (let i = 0; i < 400; i++) {
        const h = p + 20 <= b.length ? b.subarray(p, p + 20) : await get(p, 20); if (h.length < 10 || h[0] !== 0xff) return null; const m = h[1]; if (m === 0xff) { p++; continue } if (m === 0x01 || m >= 0xd0 && m <= 0xd9) { p += 2; continue } const n = h.readUInt16BE(2)
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { const H = h.readUInt16BE(5), W = h.readUInt16BE(7); return card({ width: e.turned ? H : W, height: e.turned ? W : H, date: e.date, codec: 'mjpeg' }) }
        if (m === 0xda) return null; if (m === 0xe1 && h.toString('latin1', 4, 8) === 'Exif') e = exif(await get(p + 10, n - 8)); p += 2 + n
      }
    }
    return null
  } finally { await f.close() }
}
export async function readCard(file: string, image: boolean): Promise<Card> {
  if (image) { const h = await header(file).catch(() => null); if (h && h.width) return h }
  const p = await probe(file), v = p.video, tag = (k: string) => p.raw.match(new RegExp(`^\\s+${k}\\s*: (.+)$`, 'im'))?.[1].trim() ?? '', made = tag('com\\.apple\\.quicktime\\.creationdate') || tag('creation_time'), date = made && +made.slice(0, 4) > 1990 ? Date.parse(made.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) || 0 : 0
  return card({ duration: image ? 0 : p.duration, width: v?.width ?? 0, height: v?.height ?? 0, fps: image ? 0 : v?.fps ?? 0, date, audio: !!p.audio, codec: v?.codec ?? p.audio?.codec ?? '', tags: ['title', 'artist', 'album', 'genre', 'comment', 'description', 'keywords'].map(tag).filter(Boolean).join(' ').slice(0, 400) })
}
/** Un fichier .ts est souvent du code : on ne garde que les vrais flux vidéo. */
export const EXTS: Record<'video' | 'audio' | 'image', string> = { video: 'mp4 mov m4v mkv avi webm mxf mts m2ts ts wmv flv mpg mpeg 3gp gif r3d braw', audio: 'wav mp3 m4a aac flac ogg opus aif aiff wma', image: 'png jpg jpeg webp bmp tif tiff heic heif avif exr dpx tga psd jxl hdr' }
const KIND = new Map(Object.entries(EXTS).flatMap(([k, v]) => v.split(' ').map(e => [e, k] as [string, 'video' | 'audio' | 'image'])))
export const kindOf = (name: string) => KIND.get(path.extname(name).slice(1).toLowerCase())
