// Prélève quelques images ou quelques secondes de son dans un fichier, sans le décoder en entier.
import { spawn } from 'node:child_process'
import { SIZE, RATE } from './embed'
import { beats, RATE as BEAT } from './beats'
import { ffmpegPath } from './ffmpeg'
import type { Entry } from './library'

const BYTES = SIZE * SIZE * 3, VF = `scale=${SIZE}:${SIZE}:flags=area,format=rgb24`
/** Codecs où chaque image est complète : on saute directement aux instants voulus au lieu de tout lire. */
const INTRA = /^(prores|dnxhd|mjpeg|cfhd|dvvideo|jpeg2000|rawvideo|v210|ffv1|huffyuv|utvideo|qtrle|png|hap|exr|r10k|magicyuv)/
function read(args: string[], size: number, on: (b: Buffer) => Promise<void> | void): Promise<string> {
  return new Promise((ok, no) => {
    const c = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', '-nostats', '-threads', '2', ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); let err = '', buf: Buffer[] = [], n = 0, work: Promise<any> = Promise.resolve(), bad: any
    c.stderr.on('data', d => { err += d }); c.on('error', no); c.stdout.on('data', (d: Buffer) => { buf.push(d); n += d.length; if (n < size) return; const all = Buffer.concat(buf); let p = 0; for (; p + size <= n; p += size) { const x = Buffer.from(all.subarray(p, p + size)); work = work.then(() => bad ? undefined : on(x)).catch(e => { bad = e; c.kill('SIGKILL') }) } buf = [all.subarray(p)]; n -= p; c.stdout.pause(); work.then(() => c.stdout.resume()) })
    c.on('close', () => { const last = Buffer.concat(buf); work.then(() => { if (bad) no(bad); else { if (last.length && size !== BYTES) return Promise.resolve(on(last)).then(() => ok(err), no); ok(err) } }) })
  })
}
/** Une image par plan environ : les images clés, espacées d'au moins deux secondes, 400 au plus. */
export async function frames(e: Entry, on: (rgb: Buffer, t: number) => Promise<void>, at?: number) {
  if (e.kind === 'image' || at !== undefined) return void await read([...(at ? ['-ss', String(at)] : []), '-i', e.path, '-an', '-sn', '-frames:v', '1', '-vf', VF, '-f', 'rawvideo', '-'], BYTES, b => on(b, at ?? 0))
  const D = e.duration, one = (t: number) => read(['-ss', t.toFixed(3), '-i', e.path, '-an', '-sn', '-frames:v', '1', '-vf', VF, '-f', 'rawvideo', '-'], BYTES, b => on(b, t))
  if (INTRA.test(e.codec) || D < 4) { const n = Math.max(1, Math.min(60, Math.round(D / 3))); for (let i = 0; i < n; i++) await one(D * (i + 0.5) / n); return }
  const step = Math.max(2, D / 400), ts: number[] = []; let k = 0, tail = ''
  await new Promise<void>((ok, no) => {
    const c = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', '-nostats', '-threads', '2', '-skip_frame', 'nokey', '-i', e.path, '-an', '-sn', '-fps_mode', 'passthrough', '-vf', `select='isnan(prev_selected_t)+gte(t-prev_selected_t\\,${step.toFixed(2)})',${VF},showinfo`, '-f', 'rawvideo', '-'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); let buf: Buffer[] = [], n = 0, bad: any, work: Promise<any> = Promise.resolve()
    c.stderr.on('data', d => { tail += d; for (;;) { const m = tail.match(/pts_time:\s*(-?[\d.]+)/); if (!m) break; ts.push(Math.max(0, +m[1])); tail = tail.slice(m.index! + m[0].length) } if (tail.length > 4000) tail = tail.slice(-2000) }); c.on('error', no)
    const time = async (i: number) => { for (let w = 0; ts[i] === undefined && w < 100; w++) await new Promise(r => setTimeout(r, 10)); return ts[i] ?? i * step }
    c.stdout.on('data', (d: Buffer) => { buf.push(d); n += d.length; if (n < BYTES) return; const all = Buffer.concat(buf); let p = 0; for (; p + BYTES <= n; p += BYTES) { const x = Buffer.from(all.subarray(p, p + BYTES)), i = k++; work = work.then(async () => { if (!bad) await on(x, await time(i)) }).catch(e => { bad = e; c.kill('SIGKILL') }) } buf = [all.subarray(p)]; n -= p; c.stdout.pause(); work.then(() => c.stdout.resume()) }); c.on('close', () => work.then(() => bad ? no(bad) : ok()))
  }); if (!k) await one(D / 2)
}
/** Allure et force d'une musique, mesurées sur la minute du milieu. La force réunit le niveau et la part d'aigus : c'est ce que l'oreille appelle « calme » ou « énergique », bien plus que le nombre de battements. */
export async function tone(e: Entry): Promise<{ bpm: number; sure: number; force: number } | null> {
  const n = Math.min(60, e.duration), at = Math.max(0, e.duration / 2 - 30), b: Buffer[] = []; await read([...(at ? ['-ss', at.toFixed(2)] : []), '-t', String(n), '-i', e.path, '-vn', '-sn', '-map', '0:a:0', '-ac', '1', '-ar', String(BEAT), '-f', 'f32le', '-'], BEAT * 40, x => { b.push(x) })
  const all = Buffer.concat(b), x = new Float32Array(Uint8Array.from(all.subarray(0, all.length - all.length % 4)).buffer); if (x.length < BEAT * 6) return null; let p = 0, z = 0; for (let i = 1; i < x.length; i++) { p += x[i] * x[i]; z += (x[i] - x[i - 1]) ** 2 } if (p / x.length < 1e-7) return null
  const r = beats(x), db = 10 * Math.log10(p / x.length); return { bpm: r.bpm, sure: r.sure, force: Math.max(-3, Math.min(3, ((db + 11) / 5 + Math.log(Math.max(1e-6, z / p) / 0.07) / 0.9) / 2)) }
}
/** Fenêtres de dix secondes, 60 au plus par fichier, sans les silences. */
export async function windows(e: Entry, on: (a: Float32Array, t: number) => Promise<void>) {
  const D = e.duration || 10, n = 10 * RATE * 4, take = async (b: Buffer, t: number) => { const a = new Float32Array(Uint8Array.from(b.subarray(0, b.length - b.length % 4)).buffer); if (a.length < RATE / 4) return; let s = 0; for (let i = 0; i < a.length; i += 7) s += a[i] * a[i]; if (Math.sqrt(s / (a.length / 7)) > 0.0006) await on(a, t) }
  const out = ['-vn', '-sn', '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-']; if (D <= 600) { let k = 0; await read(['-i', e.path, ...out], n, b => take(b, 10 * k++)); return }
  for (let i = 0; i < 60; i++) { const t = Math.floor((D - 10) * i / 59); await read(['-ss', String(t), '-t', '10', '-i', e.path, ...out], n + 4, b => take(b, t)) }
}
