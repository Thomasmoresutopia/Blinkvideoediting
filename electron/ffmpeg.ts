// Tout ce qui passe par FFmpeg : analyse des fichiers, médias optimisés, son, mesures.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import type { InputSpace, Media, MediaAnalysis } from '../src/core/types'
import { lift, settings, type Chip } from './accel'

let FF = 'ffmpeg', CACHE = '.cache'
export const configure = (ffmpeg: string, cache: string) => { FF = ffmpeg; CACHE = cache; fs.mkdirSync(cache, { recursive: true }) }
let straight: Promise<string> | undefined
/** Ramène les couleurs déjà multipliées par la transparence à leur vraie valeur. Depuis FFmpeg 8, le filtre ne fait rien tant que l'image ne se dit pas multipliée. */
export const unpremultiply = () => straight ??= new Promise<string>(ok => execFile(ffmpegPath(), ['-hide_banner', '-h', 'filter=setparams'], { windowsHide: true }, (_e, o) => ok(`format=gbrap,${/alpha_mode/.test(o ?? '') ? 'setparams=alpha_mode=premultiplied,' : ''}unpremultiply=inplace=1,format=rgba`)))
export const ffmpegPath = () => FF
export const cacheDir = () => CACHE
let CHIP: Chip = { reads: [], label: 'processeur' }, seek: Promise<unknown> | (() => Promise<Chip>) | undefined
/** Donne la puce vidéo de la machine, ou la façon de la chercher, une seule fois, au premier travail lourd. */
export const setChip = (c: Chip | (() => Promise<Chip>)) => { if (typeof c === 'function') seek = c; else { CHIP = c; seek = undefined } }
export const chip = async () => { if (typeof seek === 'function') seek = seek().then(c => { CHIP = c }, () => {}); await seek; return CHIP }
/** Options de décodage sur la puce pour cette vidéo, vides si elle ne sait pas la lire à l'identique ou si l'image est trop petite pour que cela serve. */
export const decoding = (codec: string | undefined, pix: string, w: number, h: number): string[] => CHIP.dec && w * h >= 9e5 && CHIP.reads.includes(codec === 'hevc' && /p10le$/.test(pix) ? 'hevc10' : codec ?? '') && /^yuvj?420p(10le)?$/.test(pix) && !(codec === 'h264' && /10le/.test(pix)) ? CHIP.dec : []

const live = new Set<ChildProcess>()
export const killAll = () => { for (const c of live) c.kill('SIGKILL') }
export interface RunOpts { onProgress?: (sec: number) => void; onStdout?: (b: Buffer) => void; signal?: AbortSignal; input?: Buffer; /** Sorties de plus : la n-ième est lue sur pipe:3+n. */ pipes?: ((s: import('node:stream').Readable) => void)[]; /** Priorité basse (0 à 19) : la préparation de fond ne doit pas gêner le montage. */ nice?: number }
/** Lance FFmpeg et renvoie sa sortie d'erreur ; rejette avec un message court et lisible. */
const slow = new Set<ChildProcess>(), UNIX = process.platform !== 'win32'; let held = false
const calmed: (() => void)[] = []
/** Attend la fin d'une lecture ou d'un export avant de poursuivre un calcul de fond. */
export const calm = (signal?: AbortSignal) => !held || signal?.aborted ? Promise.resolve() : new Promise<void>(ok => { calmed.push(ok); signal?.addEventListener('abort', () => ok(), { once: true }) })
/** Suspend les copies de fond pendant un export : toute la machine va au film. Windows ne sait pas suspendre un programme, la priorité basse y suffit. */
export function hold(on: boolean) { if (on === held) return; held = on; if (!on) for (const f of calmed.splice(0)) f(); if (UNIX) for (const c of slow) c.kill(on ? 'SIGSTOP' : 'SIGCONT') }
export function run(args: string[], o: RunOpts = {}): Promise<string> {
  return new Promise((ok, no) => {
    const c = spawn(FF, ['-hide_banner', '-nostdin', ...(o.onProgress ? ['-progress', 'pipe:2', '-nostats'] : []), ...args], { stdio: ['ignore', 'pipe', 'pipe', ...(o.pipes ?? []).map(() => 'pipe' as const)], windowsHide: true }) as ChildProcess; live.add(c); if ((o.nice ?? 0) >= 12) { slow.add(c); c.on('close', () => slow.delete(c)); if (held && UNIX) c.kill('SIGSTOP') } if (o.nice && c.pid) try { os.setPriority(c.pid, o.nice) } catch { /* déjà terminé, ou interdit */ }
    let err = ''; const stop = () => c.kill('SIGKILL'); o.signal?.addEventListener('abort', stop, { once: true })
    if (o.onStdout || !o.pipes) c.stdout!.on('data', d => o.onStdout?.(d)); o.pipes?.forEach((f, i) => f(c.stdio[3 + i] as import('node:stream').Readable))
    c.stderr!.on('data', d => { const s = d.toString(); err = (err + s).slice(-400000); if (o.onProgress) for (const m of s.matchAll(/out_time_us=(\d+)/g)) o.onProgress(+m[1] / 1e6) })
    c.on('error', e => { live.delete(c); no(e) })
    c.on('close', code => { live.delete(c); o.signal?.removeEventListener('abort', stop); if (o.signal?.aborted) no(new Error('Annulé')); else if (code) no(new Error('FFmpeg : ' + (err.split('\n').filter(l => l.trim() && !/^(frame|out_time|bitrate|speed|progress|total_size|dup|drop|fps|stream)/.test(l)).slice(-3).join(' ') || `code ${code}`))); else ok(err) })
  })
}

export interface Probe { duration: number; video?: { codec: string; pix: string; width: number; height: number; fps: number; vfr: boolean; rotation: number; tags: NonNullable<Media['colorTags']>; bits: number; alpha: boolean; still: boolean; interlaced: boolean }; audio?: { codec: string; rate: number; channels: string }; raw: string }
const IMG = /\.(png|jpe?g|webp|bmp|tiff?|heic|heif|avif|exr|dpx|tga|psd|jxl|hdr|cr2|nef|arw|dng)$/i
export const BROWSER_IMG = /\.(png|jpe?g|webp|bmp|avif)$/i
export async function probe(file: string): Promise<Probe> {
  if (!fs.existsSync(file)) throw new Error(`Fichier introuvable : ${file}`)
  const raw = await new Promise<string>((ok, no) => { const c = spawn(FF, ['-hide_banner', '-nostdin', '-i', file], { windowsHide: true }); let e = ''; c.stderr.on('data', d => e += d); c.on('error', no); c.on('close', () => ok(e)) })
  const d = raw.match(/Duration: (\d+):(\d+):([\d.]+)/), duration = d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0, r: Probe = { duration, raw }
  const vl = raw.split('\n').filter(l => /Stream #.*Video:/.test(l) && !/attached pic/.test(l))[0]
  if (vl) {
    const body = vl.split('Video: ')[1], codec = body.match(/^(\w+)/)![1], pm = body.match(/, (\w+)(?:\(([^)]*)\))?(?:, |$)/), pix = pm?.[1] ?? '', tg = (pm?.[2] ?? '').split(/,\s*/), sz = body.match(/, (\d{2,5})x(\d{2,5})/), sar = body.match(/SAR (\d+):(\d+)/)
    let w = +(sz?.[1] ?? 0), h = +(sz?.[2] ?? 0); if (sar && +sar[1] && +sar[2] && sar[1] !== sar[2]) w = Math.round(w * +sar[1] / +sar[2] / 2) * 2
    const num = (x?: string) => { if (!x) return 0; const v = parseFloat(x) * (/k$/.test(x) ? 1000 : 1); return Math.abs(v - 23.98) < 0.01 ? 24000 / 1001 : Math.abs(v - 29.97) < 0.01 ? 30000 / 1001 : Math.abs(v - 59.94) < 0.01 ? 60000 / 1001 : Math.abs(v - 119.88) < 0.01 ? 120000 / 1001 : v }
    const fps = num(body.match(/([\d.]+k?) fps/)?.[1]), tbr = num(body.match(/([\d.]+k?) tbr/)?.[1]), rot = Math.round(+(raw.match(/rotation of (-?[\d.]+) degrees/)?.[1] ?? 0)), rotation = ((-rot % 360) + 360) % 360
    if (rotation % 180) [w, h] = [h, w]
    const tags: any = {}; for (const t of tg) { if (t === 'tv' || t === 'pc') tags.range = t; else if (t.includes('/')) [tags.matrix, tags.primaries, tags.transfer] = t.split('/'); else if (/^(bt|smpte|arib|iec)/.test(t)) tags.matrix = tags.primaries = tags.transfer = t }
    const bits = +(pix.match(/p(9|10|12|14|16)(le|be)?$/)?.[1] ?? (/48|64/.test(pix) ? 16 : /f32|f16/.test(pix) ? 32 : /^(p010|v210|y210)/.test(pix) ? 10 : 8))
    const f = fps && fps < 240 ? fps : tbr && tbr < 240 ? tbr : 25
    r.video = { codec, pix, width: w, height: h, fps: f, vfr: !!(fps && tbr && Math.abs(fps - tbr) / tbr > 0.002), rotation, tags, bits, alpha: /^(yuva|rgba|argb|bgra|abgr|gbrap|ya\d|pal8)/.test(pix), still: IMG.test(file) || (!duration && codec !== 'gif'), interlaced: /top first|bottom first|(top|bottom) coded/.test(body) }
  }
  const al = raw.split('\n').find(l => /Stream #.*Audio:/.test(l)); if (al) { const b = al.split('Audio: ')[1]; r.audio = { codec: b.match(/^(\w+)/)![1], rate: +(b.match(/(\d+) Hz/)?.[1] ?? 48000), channels: b.match(/Hz, ([^,]+)/)?.[1] ?? 'stereo' } }
  if (!r.video && !r.audio) throw new Error(`Format non reconnu : ${path.basename(file)}`)
  return r
}
/** Devine le profil d'entrée : balises HDR, sinon métadonnées de caméra présentes dans le fichier. */
export function guessSpace(file: string, p: Probe): InputSpace {
  const t = p.video?.tags; if (t?.transfer === 'smpte2084') return 'pq'; if (t?.transfer === 'arib-std-b67') return 'hlg'; if (t?.transfer === 'linear') return 'linear'
  if (p.video?.still) return /\.(exr|hdr)$/i.test(file) ? 'linear' : 'rec709'
  try {
    const fd = fs.openSync(file, 'r'), size = fs.fstatSync(fd).size, n = Math.min(size, 1 << 19), a = Buffer.alloc(n), b = Buffer.alloc(n); fs.readSync(fd, a, 0, n, 0); fs.readSync(fd, b, 0, n, Math.max(0, size - n)); fs.closeSync(fd)
    const s = a.toString('latin1') + b.toString('latin1') + p.raw
    for (const [re, sp] of [[/s-?log3/i, 'slog3'], [/V-?Log/, 'vlog'], [/apple[ -]?log/i, 'applelog'], [/LogC4|ARRI LogC4/i, 'logc4'], [/LOG-?C(?!4)/, 'logc3'], [/Canon ?Log ?3|C-?Log3/i, 'clog3'], [/Log3G10/i, 'log3g10'], [/Blackmagic (Design )?Film|bmdfilm/i, 'bmdfilm5'], [/F-?Log2/i, 'flog2'], [/N-?Log\b/, 'nlog'], [/D-?Log\b(?! ?M)/, 'dlog']] as [RegExp, InputSpace][]) if (re.test(s)) return sp
  } catch { /* fichier illisible par morceaux : on garde Rec.709 */ }
  return 'rec709'
}
const id = (file: string, tag: string) => { const s = fs.statSync(file); return crypto.createHash('sha1').update(`${file}|${s.size}|${s.mtimeMs}|${tag}`).digest('hex').slice(0, 16) }
export const cached = (file: string, tag: string, ext: string) => path.join(CACHE, id(file, tag) + '-' + tag.replace(/[^\w.-]/g, '_').slice(0, 40) + ext)
/** Écrit d'abord dans un fichier temporaire : un cache interrompu n'est jamais pris pour un cache complet. */
const making = new Map<string, Promise<string>>()
/** Deux demandes du même fichier attendent le même travail. */
export function once(out: string, make: (tmp: string) => Promise<any>): Promise<string> { let p = making.get(out); if (!p) { making.set(out, p = write(out, make)); p.finally(() => making.delete(out)).catch(() => {}) } return p }
async function write(out: string, make: (tmp: string) => Promise<any>) { if (fs.existsSync(out)) return out; const tmp = out.replace(/(\.\w+)$/, `.${process.pid}.${Math.random().toString(36).slice(2, 7)}.part$1`); try { await make(tmp); fs.renameSync(tmp, out) } catch (e) { fs.rmSync(tmp, { force: true }); throw e } return out }

type Vid = NonNullable<Probe['video']>
export const matrixOf = (t: Media['colorTags'], h: number) => { const m = t?.matrix; return m === 'bt709' ? 'bt709' : m?.startsWith('bt2020') ? 'bt2020' : m === 'smpte170m' || m === 'bt470bg' || m === 'bt601' ? 'bt601' : h >= 720 ? 'bt709' : 'bt601' }
export const inRange = (t: Media['colorTags'], pix = '') => t?.range === 'pc' || /^yuvj/.test(pix) ? 'pc' : 'tv'

export async function describe(file: string, mid: string, p?: Probe): Promise<Media> {
  p ??= await probe(file); const v = p.video, st = fs.statSync(file)
  const kind = v ? (v.still ? 'image' : 'video') : 'audio'
  return { id: mid, name: path.basename(file), kind, path: file, duration: kind === 'image' ? 0 : p.duration, width: v?.width ?? 0, height: v?.height ?? 0, fps: kind === 'video' ? v!.fps : 0, vfr: v?.vfr, rotation: 0, hasAudio: !!p.audio && kind !== 'image', hasAlpha: v?.alpha, codec: v?.codec ?? p.audio!.codec, audioCodec: p.audio?.codec, bitDepth: v?.bits ?? 0, colorTags: v?.tags, space: v ? guessSpace(file, p) : 'rec709', size: st.size, status: 'pending', ...(kind !== 'image' && clock(p) !== undefined && { tc: clock(p) }) }
}
/** Heure de tournage écrite dans le fichier : timecode vidéo, ou repère d'un WAV de prise de son. */
export function clock(p: Probe): number | undefined {
  const s = p.raw.match(/^\s*time_reference\s*:\s*(\d+)/m); if (s && p.audio) return +s[1] / p.audio.rate || undefined
  const t = p.raw.match(/^\s*timecode\s*:\s*(\d+):(\d+):(\d+)([:;.])(\d+)/m), f = p.video?.fps; if (!t || !f) return undefined
  const r = Math.round(f), m = +t[1] * 60 + +t[2], n = (m * 60 + +t[3]) * r + +t[5]; return (t[4] === ':' ? n : n - Math.round(r / 15) * (m - Math.floor(m / 10))) / f
}
/** Lisible tel quel par le décodeur matériel, sans perte de fidélité des couleurs ? */
export const direct = (m: Media, p: Probe) => !!p.video && p.video.codec === 'h264' && p.video.pix === 'yuv420p' && !p.video.rotation && !p.video.vfr && !p.video.interlaced && m.height <= 1200 && matrixOf(m.colorTags, m.height) === 'bt709' && /\.(mp4|mov|m4v)$/i.test(m.path)

const scaleArgs = (m: Media, pix: string) => `in_color_matrix=${matrixOf(m.colorTags, m.height)}:in_range=${inRange(m.colorTags, pix)}`
/** Petit écran et peu de cœurs : une copie de travail en 720p se lit deux fois plus vite, sans différence visible dans la visionneuse. L'export part toujours des rushes. */
let light = false; export const setLight = (on: boolean) => { light = on }
export async function proxy(m: Media, onP: (f: number) => void, signal?: AbortSignal): Promise<string> {
  const p = await probe(m.path), v = p.video!, k = Math.min(1, ...(light ? [Math.max(1280 / m.width, 720 / m.height), 1920 / m.width, 1088 / m.height] : [1920 / m.width, 1088 / m.height])), w = Math.round(m.width * k / 2) * 2, h = Math.round(m.height * k / 2) * 2
  const sc = `scale=${w}:${h}:flags=bicubic+accurate_rnd+full_chroma_int:${/^(rgb|bgr|gbr|argb|abgr|pal|gray)/.test(v.pix) ? '' : scaleArgs(m, v.pix) + ':'}out_color_matrix=bt709:out_range=tv,setsar=1`
  const base = `${v.interlaced ? 'bwdif=mode=send_frame,' : ''}fps=${rat(m.fps)}:start_time=0`
  const vf = (m.hasAlpha ?? v.alpha) ? `[0:v:0]${base},format=${v.bits > 8 ? 'gbrap16le' : 'gbrap'},split[a][b];[b]alphaextract,scale=${w}:${h},format=yuv420p[al];[a]${sc.replace(scaleArgs(m, v.pix) + ':', '')},format=yuv420p[c];[c][al]vstack[o]` : `[0:v:0]${base},${sc},format=yuv420p[o]`
  return once(cached(m.path, light && k < Math.min(1, 1920 / m.width, 1088 / m.height) ? 'proxy4l' : 'proxy4', '.mp4'), async t => {
    const e = (await chip()).enc, tail = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv', '-movflags', '+faststart', t], o: RunOpts = { onProgress: s => onP(Math.min(1, s / m.duration)), signal, nice: 12 }
    // La puce vidéo d'abord : le processeur reste libre pour le montage. Au moindre refus, la voie habituelle.
    if (e?.h264) try { const dec = decoding(v.codec, v.pix, v.width, v.height); return await run(['-y', ...e.pre, ...(e.pre.length ? dec.filter((_, i) => !(dec[i] === '-init_hw_device' || dec[i - 1] === '-init_hw_device')) : dec), '-i', m.path, '-filter_complex', vf.replace(/\[o\]$/, `,${lift(e, 'h264')}[o]`), '-map', '[o]', '-an', ...settings(e, 'h264', 0, true), ...tail], o) } catch (x) { if (signal?.aborted) throw x; fs.rmSync(t, { force: true }) }
    return run(['-y', ...decoding(v.codec, v.pix, v.width, v.height), '-i', m.path, '-filter_complex', vf, '-map', '[o]', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-g', '12', '-bf', '0', ...tail], o)
  })
}
export const rat = (f: number) => { for (const [a, b] of [[24000, 1001], [30000, 1001], [60000, 1001], [120000, 1001]]) if (Math.abs(f - a / b) < 0.005) return `${a}/${b}`; return String(+f.toFixed(4)) }
export const still = (m: Media) => BROWSER_IMG.test(m.path) && m.width <= 8192 && m.height <= 8192 ? Promise.resolve(m.path) : once(cached(m.path, 'still', '.png'), t => run(['-y', '-i', m.path, '-frames:v', '1', '-vf', `scale='min(8192,iw)':-2`, t]))
/** PCM flottant 48 kHz stéréo entrelacé, sans en-tête. */
export const pcm = (file: string, filter?: string) => once(cached(file, 'pcm' + (filter ?? ''), '.f32'), t => run(['-y', ...(file.endsWith('.f32') ? ['-f', 'f32le', '-ar', '48000', '-ac', '2'] : []), '-i', file, '-vn', '-map', '0:a:0', '-af', [filter, 'aresample=48000:async=1:first_pts=0'].filter(Boolean).join(','), '-ac', '2', '-ar', '48000', '-f', 'f32le', t]))
/** Voix d'un rush : mono à 16 kHz, douze fois plus légère que le son complet. C'est ce qu'écoutent la transcription et la séparation des voix. La moyenne de six valeurs est voulue : le filtre plus raide de FFmpeg, essayé, fait mal entendre quelques mots de plus. */
export const voiceTrack = (file: string, signal?: AbortSignal, nice?: number) => once(cached(file, 'voix1', '.f32'), async t => {
  const fd = fs.openSync(t, 'w'); let rest: Buffer = Buffer.alloc(0)
  try { await run(['-i', file, '-vn', '-map', '0:a:0', '-af', 'aresample=48000:async=1:first_pts=0', '-ac', '2', '-ar', '48000', '-f', 'f32le', 'pipe:1'], { signal, nice, onStdout: c => { const b = rest.length ? Buffer.concat([rest, c]) : c, n = Math.floor(b.length / 24), x = new Float32Array(Uint8Array.from(b.subarray(0, n * 24)).buffer), o = new Float32Array(n); for (let i = 0, q = 0; i < n; i++, q += 6) o[i] = (x[q] + x[q + 1] + x[q + 2] + x[q + 3] + x[q + 4] + x[q + 5]) / 6; rest = Buffer.from(b.subarray(n * 24)); fs.writeSync(fd, Buffer.from(o.buffer)) } }) } finally { fs.closeSync(fd) }
})
/** Mixage d'un sous-montage, gardé sous sa clé, avec ses crêtes à côté. */
export const nestFile = (key: string) => path.join(CACHE, `montage-${key.replace(/\W/g, '')}.f32`)
/** Crêtes par centième de seconde, lues au fil du décodage : le son complet n'est écrit sur le disque que pour les rushes montés. */
export async function peaks(file: string, duration = 0): Promise<string> {
  /** Crêtes d'un passage, à partir de la seconde `from`. Il commence une seconde plus tôt, jetée ensuite : le premier bloc d'un son compressé se décode sans son voisin. */
  const part = async (from = 0, len = 0) => {
    let o = new Uint8Array(len ? len * 100 + 256 : 1 << 16), k = 0, mx = 0, n = 0, rest = Buffer.alloc(0)
    const put = () => { if (k === o.length) { const b = new Uint8Array(k * 2); b.set(o); o = b } o[k++] = Math.min(255, Math.round(Math.sqrt(mx / 32768) * 255)); mx = 0; n = 0 }, lead = from ? 1 : 0
    await run([...(from ? ['-ss', String(from - lead)] : []), ...(len ? ['-t', String(len + lead)] : []), '-i', file, '-vn', '-map', '0:a:0', '-af', 'aresample=48000:async=1:first_pts=0', '-ac', '2', '-ar', '48000', '-f', 's16le', 'pipe:1'], { nice: 5, onStdout: c => {
      const b = rest.length ? Buffer.concat([rest, c]) : c, l = b.length - b.length % 4, a = b.byteOffset % 2 ? new Int16Array(Uint8Array.from(b.subarray(0, l)).buffer) : new Int16Array(b.buffer, b.byteOffset, l / 2)
      for (let i = 0; i < a.length; i += 2) { const x = a[i] < 0 ? -a[i] : a[i], y = a[i + 1] < 0 ? -a[i + 1] : a[i + 1]; if (x > mx) mx = x; if (y > mx) mx = y; if (++n === 480) put() } rest = l < b.length ? Buffer.from(b.subarray(l)) : Buffer.alloc(0)
    } }); return o.subarray(lead * 100, k)
  }
  return once(cached(file, 'ondes', '.pk'), async t => {
    // Un long son se lit en plusieurs passages à la fois, dans les formats où l'on se place à l'échantillon près.
    const n = /\.(mp4|mov|m4v|m4a|wav|mxf)$/i.test(file) ? Math.min(os.cpus().length, 8, Math.floor(duration / 300)) : 1
    if (n > 1) { const step = Math.ceil(duration / n), ps = await Promise.all(Array.from({ length: n }, (_, i) => part(i * step, i < n - 1 ? step : 0))); if (ps.every((p, i) => i === n - 1 ? p.length > 0 : p.length === step * 100)) { fs.writeFileSync(t, Buffer.concat(ps)); return } }
    fs.writeFileSync(t, await part())
  })
}
/** Formats où chaque image se décode seule : on va droit à celles qu'on montre, sans lire les autres. */
const INTRA = /^(prores|dnxhd|mjpeg|ffv1|cfhd|v210|rawvideo|huffyuv|utvideo|qtrle|png|jpeg2000|hap|cinepak|magicyuv)/
/** Bande de vignettes d'un rush. Les images clés suffisent quand elles sont assez serrées, et se lisent dix fois plus vite. Sinon la bande rapide est rendue tout de suite, `rough` le dit, et `strip(…, true)` donnera la bande exacte. */
export async function strip(m: Media, src: string, exact = false): Promise<{ file: string; rough: boolean }> {
  const n = stripCount(m.duration), h = 80, d = Math.max(0.04, m.duration), exactly = cached(m.path, 'strip5', '.jpg'), quick = cached(m.path, 'strip5r', '.jpg')
  if (fs.existsSync(exactly)) return { file: exactly, rough: false }
  const size = m.hasAlpha && src !== m.path ? `split[a][b];[a]crop=iw:ih/2:0:0,scale=-2:${h},format=gbrp[c];[b]crop=iw:ih/2:0:ih/2,scale=-2:${h},format=gbrp[d];[c][d]blend=all_expr='A+(255-B)*0.27',` : `scale=-2:${h},`
  const make = (out: string, how: string[], see = '') => run(['-y', ...how, '-i', src, '-an', '-frames:v', '1', '-vf', `${see}${m.kind === 'image' ? '' : `fps=${n}/${d.toFixed(3)}:round=down,tpad=stop=-1:stop_mode=clone,`}${size}tile=${n}x1`, '-q:v', '4', out], { nice: 5 })
  if (m.kind === 'image') return { file: await once(exactly, t => make(t, [])), rough: false }
  if (INTRA.test(m.codec ?? '') && src === m.path && n > 1 && !m.hasAlpha) try { return { file: await once(exactly, t => run(['-y', ...Array.from({ length: n }, (_, i) => ['-threads', '1', '-ss', Math.max(0, Math.min(d - 1.5 / (m.fps || 25), i * d / n)).toFixed(3), '-an', '-i', src]).flat(), '-filter_complex', `${Array.from({ length: n }, (_, i) => `[${i}:v:0]trim=end_frame=1,scale=-2:${h},setsar=1[v${i}]`).join(';')};${Array.from({ length: n }, (_, i) => `[v${i}]`).join('')}hstack=inputs=${n}[o]`, '-map', '[o]', '-frames:v', '1', '-q:v', '4', t], { nice: 5 })), rough: false } } catch { /* fichier sans index : lecture suivie */ }
  if (exact) return { file: await once(exactly, t => make(t, ['-skip_frame', src === m.path ? 'noref' : 'nokey'])), rough: false }
  if (!fs.existsSync(quick)) {
    const tmp = quick.replace('.jpg', `.${process.pid}.part.jpg`)
    try {
      const e = await make(tmp, ['-skip_frame', 'nokey', '-discard:v', 'nokey'], 'showinfo,'), at = [...e.matchAll(/ pts_time:\s*([\d.]+)/g)].map(x => +x[1]), gap = at.reduce((g, t, i) => Math.max(g, (at[i + 1] ?? d) - t), at[0] ?? Infinity)
      const good = m.duration > 150 || at.length > 1 && gap <= 1.25 * d / n; fs.renameSync(tmp, good ? exactly : quick); if (good) return { file: exactly, rough: false }
    } catch { fs.rmSync(tmp, { force: true }); return { file: await once(exactly, t => make(t, ['-skip_frame', 'noref'])), rough: false } }
  }
  return { file: quick, rough: true }
}
/** Une minute de rush, une vignette par seconde. */
export const stripPage = (m: Media, page: number) => once(cached(m.path, `page${page}`, '.jpg'), t => run(['-y', '-skip_frame', 'noref', '-ss', String(page * 60), '-t', '60', '-i', m.proxy ?? m.path, '-frames:v', '1', '-vf', `fps=1:round=down,tpad=stop=-1:stop_mode=clone,${m.hasAlpha ? 'format=rgb24,' : ''}scale=-2:64,tile=60x1`, '-q:v', '4', t], { nice: 10 }))
/** Place libre sur le disque du cache, en octets. */
export const room = () => { try { const s = fs.statfsSync(CACHE); return s.bavail * s.bsize } catch { return Infinity } }
export const stripCount = (d: number) => Math.max(1, Math.min(120, Math.ceil(d)))

/** Changements de plan lus dans le journal du filtre « scene ». */
export const SCENES = "scale=320:-2,select='gt(scene,0.28)',metadata=print"
export const scenesOf = (log: string) => { const ts = [...log.matchAll(/pts_time:([\d.]+)/g)].map(x => +x[1]); return ts.filter((t, i) => !i || t - ts[i - 1] > 0.15) }
/** Silences et sonie d'un rush. */
export async function levels(m: Media, signal?: AbortSignal, nice?: number): Promise<Pick<MediaAnalysis, 'silences' | 'loudness'>> {
  const e = await run(['-i', m.path, '-vn', '-af', 'silencedetect=noise=-36dB:d=0.3,ebur128=peak=true:framelog=quiet', '-f', 'null', '-'], { signal, nice }), st = [...e.matchAll(/silence_start: (-?[\d.]+)/g)].map(x => Math.max(0, +x[1])), en = [...e.matchAll(/silence_end: ([\d.]+)/g)].map(x => +x[1]), s = e.slice(e.lastIndexOf('Summary'))
  return { silences: st.map((t, i) => ({ t, d: (en[i] ?? m.duration) - t })), loudness: { integrated: +(s.match(/I:\s+(-?[\d.]+)/)?.[1] ?? -70), range: +(s.match(/LRA:\s+([\d.]+)/)?.[1] ?? 0), peak: +(s.match(/Peak:\s+(-?[\d.]+)/)?.[1] ?? -70) } }
}
export async function analyze(m: Media, src: string, onP?: (f: number) => void, signal?: AbortSignal): Promise<MediaAnalysis> {
  const a: MediaAnalysis = {}
  await Promise.all([m.kind === 'video' && run(['-i', src, '-an', '-vf', SCENES, '-f', 'null', '-'], { signal, onProgress: s => onP?.(Math.min(0.99, s / (m.duration || 1))) }).then(e => { a.scenes = scenesOf(e) }), m.hasAudio && levels(m, signal).then(x => { Object.assign(a, x) })]); return a
}
export async function loudnessOf(file: string) { const e = await run(['-i', file, '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-']), s = e.slice(e.lastIndexOf('Summary')); return { integrated: +(s.match(/I:\s+(-?[\d.]+)/)?.[1] ?? -70), range: +(s.match(/LRA:\s+([\d.]+)/)?.[1] ?? 0), peak: +(s.match(/Peak:\s+(-?[\d.]+)/)?.[1] ?? -70) } }

/** Lecture séquentielle d'images brutes, pour l'export et les analyses. */
export class RawReader {
  private c?: ChildProcess; private full: Buffer[] = []; private cur?: Buffer; private at = 0; private idx = -1; private last?: Buffer; private wait?: () => void; private done = false; private err = ''
  readonly size: number
  constructor(private file: string, private fps: number, private w: number, private h: number, private fmt: string, private vf: string, bytes: number, private still = false, private dec: string[] = []) { this.size = Math.round(w * h * bytes) }
  private start(i: number) {
    this.close(); this.idx = i - 1; this.done = false; this.err = ''
    // Recherche rapide puis cadence constante : l'image i est toujours celle affichée à i / fps. Le quart d'image de marge évite un arrondi défavorable. La sortie repart de zéro et rien n’est redoublé : sans cela FFmpeg comble le début par une image figée.
    const k = Math.max(0, i - Math.round(2 * this.fps)), args = this.still ? ['-i', this.file, '-frames:v', '1'] : [...(k > 0 ? ['-ss', ((k - 0.25) / this.fps).toFixed(6)] : []), '-i', this.file]
    const trim = this.still ? '' : `fps=${rat(this.fps)}:start_time=0,trim=start_frame=${i - k},setpts=PTS-STARTPTS,`
    this.c = spawn(FF, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...this.dec, ...args, '-map', '0:v:0', '-an', '-vf', `${trim}${this.vf}format=${this.fmt}`, '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); live.add(this.c); const c = this.c
    // Chaque morceau va droit à sa place dans l'image en cours : une seule copie, même en 4K.
    c.stdout!.on('data', (d: Buffer) => {
      if (c !== this.c) return
      for (let o = 0; o < d.length;) { this.cur ??= Buffer.allocUnsafeSlow(this.size); const n = d.copy(this.cur, this.at, o); o += n; this.at += n; if (this.at === this.size) { this.full.push(this.cur); this.cur = undefined; this.at = 0 } }
      if (this.full.length >= 3) c.stdout!.pause(); if (this.full.length) this.wait?.()
    })
    c.stderr!.on('data', d => this.err += d); c.on('close', () => { live.delete(c); if (c !== this.c) return; if (this.dec.length && this.err && this.idx === i - 1 && !this.full.length) { this.dec = []; this.start(i) } else this.done = true; this.wait?.() }) // la puce a refusé ce fichier : le processeur reprend
  }
  /** Lance le décodage à partir de l'image i sans l'attendre. */
  warm(i: number) { if (this.still) i = 0; if (!this.c || i <= this.idx || i > this.idx + this.fps * 3) this.start(i) }
  async frame(i: number): Promise<Buffer | undefined> {
    if (this.still) i = 0
    if (i === this.idx && this.last) return this.last
    if (!this.c || i <= this.idx || i > this.idx + this.fps * 3) this.start(i)
    while (this.idx < i) {
      while (!this.full.length && !this.done) { this.c!.stdout!.resume(); await new Promise<void>(r => this.wait = r); this.wait = undefined }
      const b = this.full.shift(); if (!b) { if (this.err && !this.last) throw new Error('Décodage : ' + this.err.slice(0, 200)); return this.last } // fin de fichier : dernière image tenue
      this.last = b; this.idx++; if (this.full.length < 2) this.c?.stdout!.resume()
    }
    return this.last
  }
  close() { const c = this.c; this.c = undefined; this.full = []; this.cur = undefined; this.at = 0; if (c) { c.stdout?.destroy(); c.kill('SIGKILL') } }
}
export function mediaReader(m: Pick<Media, 'path' | 'fps' | 'kind' | 'width' | 'height' | 'colorTags' | 'hasAlpha'> & { codec?: string }, pix: string, o: { w?: number; h?: number; fmt?: 'rgba64le' | 'gray' | 'rgb24' | 'rgba' } = {}) {
  const w = o.w ?? m.width, h = o.h ?? m.height, fmt = o.fmt ?? 'rgba64le', yuv = !/^(rgb|bgr|gbr|argb|abgr|pal|gray|ya)/.test(pix)
  return new RawReader(m.path, m.fps || 25, w, h, fmt, `scale=${w}:${h}:flags=bicubic+accurate_rnd+full_chroma_int+full_chroma_inp${yuv ? ':' + scaleArgs(m as Media, pix) : ''}:out_range=pc,`, { rgba64le: 8, gray: 1, rgb24: 3, rgba: 4 }[fmt], m.kind === 'image', decoding((m as Media).codec, pix, m.width, m.height))
}
/** Plans d'origine d'une vidéo, sans conversion : la carte graphique s'en charge. */
export interface Raw { sub: [number, number]; bits: number }
export const rawOf = (pix: string): Raw | undefined => { const m = pix.match(/^yuv(j?)4(20|22|44)p(10le)?$/); return m && !(m[1] && m[3]) ? { sub: m[2] === '20' ? [1, 1] : m[2] === '22' ? [1, 0] : [0, 0], bits: m[3] ? 10 : 8 } : undefined }
export const planeReader = (m: Pick<Media, 'path' | 'fps' | 'width' | 'height' | 'kind'> & { codec?: string }, pix: string, r: Raw) => new RawReader(m.path, m.fps || 25, m.width, m.height, pix, `scale=${m.width}:${m.height}:flags=bicubic+accurate_rnd,`, (1 + 2 / 2 ** (r.sub[0] + r.sub[1])) * (r.bits > 8 ? 2 : 1), m.kind === 'image', decoding(m.codec, pix, m.width, m.height))
