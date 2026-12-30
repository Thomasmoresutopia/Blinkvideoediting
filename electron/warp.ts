// Vitesse variable du son : la durée suit la courbe, la hauteur ne bouge pas. Recouvrement de fragments calés sur la forme d'onde (WSOLA).
import fs from 'node:fs'
import crypto from 'node:crypto'
import type { Warp } from '../src/audio/graph'
import * as F from './ffmpeg'

const RATE = 48000, HOP = 480, WIN = 960, SEEK = 480
/** `read(at, n)` : échantillons stéréo entrelacés du rush, silence hors du fichier. */
export function warp(read: (at: number, n: number) => Float32Array, w: Warp): Float32Array {
  const total = Math.round(w.v.length / w.fps * RATE), out = new Float32Array(total * 2), hann = Float32Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / WIN)), pos = new Float64Array(w.v.length + 1)
  for (let i = 0; i < w.v.length; i++) pos[i + 1] = pos[i] + w.v[i] / w.fps
  const at = (s: number) => { const f = Math.min(w.v.length, Math.max(0, s / RATE * w.fps)), i = Math.min(w.v.length - 1, Math.floor(f)); return (w.in + pos[i] + (pos[i + 1] - pos[i]) * (f - i)) * RATE }
  const speed = (s: number) => w.v[Math.min(w.v.length - 1, Math.max(0, Math.floor(s / RATE * w.fps)))]
  let follow = Math.round(at(0) - HOP) // où continuerait le fragment précédent
  for (let k = -1; k * HOP < total; k++) {
    const t = k * HOP, want = Math.round(at(t + HOP) - HOP), v = speed(t + HOP); let best = want
    if (Math.abs(want - follow) <= 1) best = follow // vitesse normale : le son passe intact
    else {
      const ref = read(follow, WIN), zone = read(want - SEEK, WIN + 2 * SEEK); let top = -Infinity
      const score = (d: number, st: number) => { let c = 0, e = 1e-6; for (let i = 0; i < WIN; i += st) { const j = (d + SEEK + i) * 2, x = zone[j] + zone[j + 1]; c += x * (ref[i * 2] + ref[i * 2 + 1]); e += x * x } return c / Math.sqrt(e) - Math.abs(d) * 1e-7 }
      let near = 0; for (let d = -SEEK; d <= SEEK; d += 6) { const s = score(d, 4); if (s > top) { top = s; near = d } } top = -Infinity; for (let d = Math.max(-SEEK, near - 6); d <= Math.min(SEEK, near + 6); d++) { const s = score(d, 2); if (s > top) { top = s; best = want + d } }
    }
    // Presque arrêté, le son s'éteint : répéter le même fragment ne donnerait qu'un bourdonnement.
    const g = Math.min(1, Math.max(0, (v - 0.04) / 0.12)), x = read(best, WIN); for (let i = 0; i < WIN; i++) { const j = (t + i) * 2; if (j >= 0 && j < out.length) { const h = hann[i] * g; out[j] += x[i * 2] * h; out[j + 1] += x[i * 2 + 1] * h } }
    follow = best + HOP
  }
  return out
}
/** Fichier de son prêt à lire : débruité, à vitesse constante ou variable. */
export async function prepared(path: string, filter: string | undefined, w?: Warp): Promise<string> {
  const base = path.endsWith('.f32') && !filter ? path : await F.pcm(path, filter); if (!w) return base
  return F.once(F.cached(base, 'vitesse' + crypto.createHash('sha1').update(JSON.stringify(w)).digest('hex').slice(0, 16), '.f32'), async t => {
    const fd = fs.openSync(base, 'r'), size = Math.floor(fs.fstatSync(fd).size / 8), B = 1 << 18; let from = -1, buf = new Float32Array(0)
    const read = (at: number, n: number) => { const o = new Float32Array(n * 2); if (from < 0 || at < from || at + n > from + buf.length / 2) { from = Math.max(0, at - B / 4); const k = Math.max(0, Math.min(Math.max(B, n * 2), size - from)), b = Buffer.alloc(k * 8); if (k) fs.readSync(fd, b, 0, k * 8, from * 8); buf = new Float32Array(b.buffer, b.byteOffset, k * 2) } const a = Math.max(0, at), z = Math.min(size, at + n, from + buf.length / 2); if (z > a) o.set(buf.subarray((a - from) * 2, (z - from) * 2), (a - at) * 2); return o }
    try { const o = warp(read, w); fs.writeFileSync(t, Buffer.from(o.buffer, o.byteOffset, o.byteLength)) } finally { fs.closeSync(fd) }
  })
}
