// Retrouve le décalage entre deux enregistrements d'une même scène, par ce qu'on y entend : caméra et enregistreur, ou plusieurs caméras.
import { spawn } from 'node:child_process'
import * as F from './ffmpeg'

const RATE = 8000, HOP = 80, WIN = 256, FPS = RATE / HOP, EDGES = [120, 250, 450, 750, 1200, 1800, 2600, 3700]
export interface Sound { /** 8 kHz, mono. */ pcm: Int16Array; n: number; bands: Float32Array[]; /** Énergie cumulée des traits, pour normer sur la partie commune. */ sum: Float64Array }
export interface Match { /** Temps dans b = temps dans a × (1 + drift) + offset, en secondes. */ offset: number; drift: number; /** Netteté du pic : au-dessus de SURE, c'est la même scène. */ score: number; /** Partie commune, en secondes. */ overlap: number }
/** Mesuré sur 80 paires vraies et 60 fausses, avec écho, bruit et prises courtes : une paire étrangère plafonne à 5,5, une vraie commence à 8. */
export const SURE = 7

/** Transformée de Fourier sur place, taille en puissance de deux. */
export function fft(re: Float32Array | Float64Array, im: Float32Array | Float64Array, back = false) {
  const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t } }
  const half = n >> 1, cos = new Float64Array(half), sin = new Float64Array(half); for (let i = 0; i < half; i++) { const a = 2 * Math.PI * i / n; cos[i] = Math.cos(a); sin[i] = back ? Math.sin(a) : -Math.sin(a) }
  for (let len = 2; len <= n; len <<= 1) { const h = len >> 1, step = n / len; for (let i = 0; i < n; i += len) for (let k = 0, w = 0; k < h; k++, w += step) { const a = i + k, b = a + h, x = re[b] * cos[w] - im[b] * sin[w], y = re[b] * sin[w] + im[b] * cos[w]; re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y } }
  if (back) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n }
}
const pow2 = (n: number) => { let p = 1; while (p < n) p <<= 1; return p }

export function listen(pcm: Int16Array): Sound {
  const n = Math.max(0, Math.floor((pcm.length - WIN) / HOP)), nb = EDGES.length - 1, bin = EDGES.map(f => Math.round(f / RATE * WIN)), w = Float32Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / WIN)), raw = Array.from({ length: nb }, () => new Float32Array(n)), re = new Float32Array(WIN), im = new Float32Array(WIN)
  for (let t = 0; t < n; t += 2) { // deux trames réelles par transformée
    const a = t * HOP, b = Math.min(n - 1, t + 1) * HOP; for (let i = 0; i < WIN; i++) { re[i] = pcm[a + i] / 32768 * w[i]; im[i] = pcm[b + i] / 32768 * w[i] } fft(re, im)
    for (let q = 0; q < nb; q++) { let x = 0, y = 0; for (let k = bin[q]; k < bin[q + 1]; k++) { const j = WIN - k, ar = (re[k] + re[j]) / 2, ai = (im[k] - im[j]) / 2, br = (im[k] + im[j]) / 2, bi = (re[j] - re[k]) / 2; x += ar * ar + ai * ai; y += br * br + bi * bi } raw[q][t] = x; if (t + 1 < n) raw[q][t + 1] = y }
  }
  // La montée du son dans chaque bande : ni le niveau, ni le timbre du micro n'y changent grand-chose.
  const bands = raw.map(r => {
    const s = Float32Array.from(r).sort(), floor = (s[s.length >> 1] || 0) * 0.3 + 1e-7, o = new Float32Array(n); for (let i = 0; i < n; i++) r[i] = Math.log(r[i] + floor)
    for (let i = 2; i < n; i++) o[i] = Math.max(-1.5, Math.min(1.5, r[i] - r[i - 2])); return o
  })
  const sum = new Float64Array(n + 1); for (let i = 0; i < n; i++) { let e = 0; for (const b of bands) e += b[i] * b[i]; sum[i + 1] = sum[i] + e } return { pcm, n, bands, sum }
}
/** Tout le son d'un fichier en mono, à la fréquence voulue. */
export async function decode(file: string, rate: number, signal?: AbortSignal): Promise<Float32Array> {
  const parts: Buffer[] = []; await new Promise<void>((ok, no) => { const c = spawn(F.ffmpegPath(), ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', file, '-vn', '-map', '0:a:0', '-af', `aresample=${rate}:async=1:first_pts=0`, '-ac', '1', '-f', 'f32le', 'pipe:1'], { windowsHide: true }), stop = () => c.kill('SIGKILL'); signal?.addEventListener('abort', stop); c.stdout.on('data', d => parts.push(d)); c.on('error', no); c.on('close', x => { signal?.removeEventListener('abort', stop); signal?.aborted ? no(new Error('Annulé')) : x && !parts.length ? no(new Error('Son illisible.')) : ok() }) })
  const b = Buffer.concat(parts), u = new Uint8Array(b.length & ~3); u.set(b.subarray(0, u.length)); return new Float32Array(u.buffer)
}
export async function load(file: string, signal?: AbortSignal): Promise<Sound> {
  const parts: Buffer[] = []; await new Promise<void>((ok, no) => { const c = spawn(F.ffmpegPath(), ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', file, '-vn', '-map', '0:a:0', '-af', 'aresample=8000:async=1:first_pts=0', '-ac', '1', '-f', 's16le', 'pipe:1'], { windowsHide: true }), stop = () => c.kill('SIGKILL'); signal?.addEventListener('abort', stop); c.stdout.on('data', d => parts.push(d)); c.on('error', no); c.on('close', x => { signal?.removeEventListener('abort', stop); signal?.aborted ? no(new Error('Annulé')) : x && !parts.length ? no(new Error('Son illisible.')) : ok() }) })
  const b = Buffer.concat(parts), u = new Uint8Array(b.length & ~1); u.set(b.subarray(0, u.length)); return listen(new Int16Array(u.buffer))
}

/** Décalage au centième de seconde, cherché sur toute la durée des deux sons. */
function coarse(a: Sound, b: Sound) {
  const n = a.n, m = b.n, need = Math.min(3 * FPS, 0.5 * Math.min(n, m)), N = pow2(n + m), cr = new Float32Array(N), ci = new Float32Array(N); if (Math.min(n, m) < FPS) return null
  for (let q = 0; q < a.bands.length; q++) {
    // a dans la partie réelle, b dans l'imaginaire : une transformée pour les deux.
    const re = new Float32Array(N), im = new Float32Array(N); re.set(a.bands[q]); im.set(b.bands[q]); fft(re, im)
    for (let k = 0; k < N; k++) { const j = (N - k) & (N - 1), ar = (re[k] + re[j]) / 2, ai = (im[k] - im[j]) / 2, br = (im[k] + im[j]) / 2, bi = (re[j] - re[k]) / 2; cr[k] += ar * br + ai * bi; ci[k] += ar * bi - ai * br }
  }
  fft(cr, ci, true)
  const z = new Float32Array(n + m - 1).fill(NaN); let best = -1
  for (let lag = -(n - 1); lag < m; lag++) { const x0 = Math.max(0, -lag), x1 = Math.min(n, m - lag), len = x1 - x0; if (len < need) continue; const e = Math.sqrt((a.sum[x1] - a.sum[x0]) * (b.sum[x1 + lag] - b.sum[x0 + lag])), i = lag + n - 1; z[i] = e > 1e-6 ? cr[(lag + N) & (N - 1)] / e * Math.sqrt(len) : 0; if (best < 0 || z[i] > z[best]) best = i }
  if (best < 0) return null; const step = Math.max(1, Math.floor(z.length / 50000)), dev: number[] = []; for (let i = 0; i < z.length; i += step) if (z[i] === z[i] && Math.abs(i - best) > FPS) dev.push(Math.abs(z[i])); dev.sort((x, y) => x - y)
  // Deux sons à peine plus longs que leur partie commune laissent peu de décalages à comparer : l'écart attendu du hasard prend le relais.
  const spread = dev.length > 200 ? Math.max(dev[dev.length >> 1] * 1.4826, 0.2) : 0.6; return { lag: best - (n - 1), score: z[best] / spread }
}
/** Décalage fin d'une fenêtre, par la phase : au dixième de milliseconde. */
function fine(a: Int16Array, b: Int16Array, at: number, guess: number, reach: number, W: number) {
  const N = pow2(W * 2), re = new Float64Array(N), im = new Float64Array(N), from = at + guess; for (let i = 0; i < W; i++) { const h = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / W); re[i] = (a[at + i] ?? 0) * h; im[i] = (b[from + i] ?? 0) * h } fft(re, im)
  const x = new Float64Array(N), y = new Float64Array(N); for (let k = 0; k < N; k++) { const j = (N - k) & (N - 1), f = Math.min(k, N - k) / N * RATE; if (f < 100 || f > 3700) continue; const ar = (re[k] + re[j]) / 2, ai = (im[k] - im[j]) / 2, br = (im[k] + im[j]) / 2, bi = (re[j] - re[k]) / 2, r = ar * br + ai * bi, i = ar * bi - ai * br, g = Math.hypot(r, i) ** 0.8 || 1; x[k] = r / g; y[k] = i / g }
  fft(x, y, true); let m = 0, v = -Infinity, rms = 0; for (let l = -reach; l <= reach; l++) { const c = x[(l + N) & (N - 1)]; rms += c * c; if (c > v) { v = c; m = l } } rms = Math.sqrt(rms / (2 * reach + 1)) || 1
  const p = x[(m - 1 + N) & (N - 1)], q = x[(m + 1 + N) & (N - 1)], d = p - 2 * v + q; return { lag: guess + m + (d ? (p - q) / 2 / d : 0), sharp: v / rms }
}
export function align(a: Sound, b: Sound): Match | null {
  const c = coarse(a, b); if (!c) return null; const g = Math.round(c.lag * HOP), x0 = Math.max(0, -g), x1 = Math.min(a.pcm.length, b.pcm.length - g), L = x1 - x0, out: Match = { offset: g / RATE, drift: 0, score: c.score, overlap: L / RATE }; if (c.score < SURE) return out
  const W = Math.min(4 * RATE, L), slots = Math.max(1, Math.min(16, Math.floor(L / W))), reach = Math.min(W >> 1, Math.round(RATE * (0.03 + 1.5e-4 * L / RATE))), pts: { t: number; o: number; w: number }[] = []
  for (let i = 0; i < slots; i++) {
    // Dans chaque tranche, la fenêtre la plus sonore : un silence n'apprend rien.
    const lo = x0 + Math.floor(i * L / slots), hi = Math.min(x1 - W, x0 + Math.floor((i + 1) * L / slots) - W); let at = lo, top = -1; for (let s = lo; s <= Math.max(lo, hi); s += RATE) { let e = 0; for (let k = 0; k < W; k += 16) e += Math.abs(a.pcm[s + k] ?? 0); if (e > top) { top = e; at = s } }
    const f = fine(a.pcm, b.pcm, at, g, reach, W); if (f.sharp > 4) pts.push({ t: (at + W / 2) / RATE, o: f.lag / RATE, w: f.sharp })
  }
  if (!pts.length) return out; const med = (v: number[]) => v.sort((x, y) => x - y)[v.length >> 1]
  // Deux horloges ne battent jamais tout à fait ensemble : sur une longue prise, l'écart grandit. Pente médiane, insensible aux fenêtres trompées.
  if (pts.length >= 4 && L / RATE > 120) { const s: number[] = []; for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) if (pts[j].t - pts[i].t > L / RATE / 4) s.push((pts[j].o - pts[i].o) / (pts[j].t - pts[i].t)); const k = s.length ? med(s) : 0, near = pts.filter(p => Math.abs(p.o - k * p.t - med(pts.map(q => q.o - k * q.t))) < 0.004).length; if (Math.abs(k) < 3e-4 && near >= pts.length * 0.6 && Math.abs(k) * L / RATE > 0.002) out.drift = k }
  out.offset = med(pts.map(p => p.o - out.drift * p.t)); return out
}
