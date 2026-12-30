// Suites d'images numérotées : EXR, DPX, TIFF, PNG. À l'entrée, une suite devient un rush sans perte (FFV1 16 bits) ; l'EXR linéaire y est rangé en ACEScct, qui garde les hautes lumières.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import type { InputSpace } from '../src/core/types'
import { fromPrimaries } from '../src/engine/color'
import * as F from './ffmpeg'

export interface Seq { dir: string; pre: string; pad: number; ext: string; from: number; to: number; missing: number[] }
const NUM = /^(.*?)(\d{2,10})\.(exr|dpx|cin|tiff?|tga|png|jpe?g)$/i, SPAN = /\[(\d+)-(\d+)\](\.\w+)$/
export const isSeq = (f: string) => SPAN.test(f)
/** « plan.[1001-1096].exr » : le nom d'une suite entière, tel qu'il circule dans l'application. */
export const nameOf = (s: Seq) => path.join(s.dir, `${s.pre}[${String(s.from).padStart(s.pad, '0')}-${String(s.to).padStart(s.pad, '0')}].${s.ext}`)
export const fileAt = (s: Seq, n: number) => path.join(s.dir, `${s.pre}${String(n).padStart(s.pad, '0')}.${s.ext}`)
/** Range des fichiers : suites d'un côté, le reste de l'autre. Des photos numérotées par l'appareil (JPEG) restent des photos. */
export function gather(files: string[], min = (ext: string) => /^(exr|dpx|cin)$/i.test(ext) ? 5 : /^jpe?g$/i.test(ext) ? Infinity : 12): { seqs: Seq[]; rest: string[] } {
  const g = new Map<string, { n: number; f: string; pad: number }[]>(), rest: string[] = [], seqs: Seq[] = []
  for (const f of files) { const m = path.basename(f).match(NUM); if (!m) { rest.push(f); continue } const k = [path.dirname(f), m[1], m[3]].join('\0'), l = g.get(k); if (l) l.push({ n: +m[2], f, pad: m[2].length }); else g.set(k, [{ n: +m[2], f, pad: m[2].length }]) }
  for (const [k, l] of g) {
    const [dir, pre, ext] = k.split('\0'); l.sort((a, b) => a.n - b.n); let i = 0
    // Quelques images perdues font une suite trouée ; un grand saut en commence une autre.
    while (i < l.length) { let j = i; const miss: number[] = []; while (j + 1 < l.length && l[j + 1].n - l[j].n <= 12 && (l[j + 1].pad === l[j].pad || String(l[j].n).length <= l[j].pad)) { for (let n = l[j].n + 1; n < l[j + 1].n; n++) miss.push(n); j++ } const run = l.slice(i, j + 1); i = j + 1; if (run.length < min(ext) || miss.length > run.length / 4) rest.push(...run.map(x => x.f)); else seqs.push({ dir, pre, pad: run[0].pad, ext, from: run[0].n, to: run[run.length - 1].n, missing: miss }) }
  } return { seqs, rest }
}
/** Suite désignée par un dossier, une de ses images, « nom.[1-96].exr », « nom.%04d.exr » ou « nom.####.exr ». */
export function find(p: string): Seq {
  const at = path.dirname(p), base = path.basename(p); let l: string[]
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) { const s = gather(fs.readdirSync(p).map(f => path.join(p, f)), () => 1).seqs.sort((a, b) => b.to - b.from - (a.to - a.from)); if (!s.length) throw new Error(`Aucune suite d’images dans ${p}.`); return s[0] }
  try { l = fs.readdirSync(at).map(f => path.join(at, f)) } catch { throw new Error(`Dossier introuvable : ${at}`) }
  const s = gather(l, () => 1).seqs, m = base.match(SPAN), h = base.match(/^(.*?)(%0?\d*d|#+)\.(\w+)$/), one = base.match(NUM)
  const hit = m ? s.find(x => base === path.basename(nameOf(x))) ?? s.find(x => base.startsWith(x.pre + '[') && base.toLowerCase().endsWith('.' + x.ext.toLowerCase()) && x.from <= +m[1] && x.to >= +m[2]) : h ? s.find(x => x.pre === h[1] && x.ext.toLowerCase() === h[3].toLowerCase()) : one ? s.find(x => x.pre === one[1] && x.ext === one[3] && +one[2] >= x.from && +one[2] <= x.to) : undefined
  if (!hit) throw new Error(`Suite introuvable : ${base}`); return m && (+m[1] !== hit.from || +m[2] !== hit.to) ? { ...hit, from: +m[1], to: +m[2], missing: hit.missing.filter(n => n >= +m[1] && n <= +m[2]) } : hit
}

export interface ExrInfo { layers: { name: string; part: number; channels: string[] }[]; chroma?: number[]; fps?: number; width: number; height: number }
/** En-tête d'un OpenEXR : couches, primaires, cadence. */
export function exrInfo(file: string): ExrInfo {
  const fd = fs.openSync(file, 'r'), b = Buffer.alloc(Math.min(fs.fstatSync(fd).size, 1 << 20)); fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd); if (b.length < 8 || b.readUInt32LE(0) !== 20000630) throw new Error(`${path.basename(file)} n’est pas un OpenEXR.`)
  const multi = !!(b.readUInt32LE(4) & 0x1000), o: ExrInfo = { layers: [], width: 0, height: 0 }; let i = 8, part = 0; const str = () => { let e = i; while (e < b.length && b[e]) e++; const s = b.toString('utf8', i, e); i = e + 1; return s }
  for (;;) {
    let ch: string[] = [], pn = ''
    for (;;) { const name = str(); if (!name) break; str(); const n = b.readInt32LE(i); i += 4; const a = i; i += n; if (i > b.length || n < 0) throw new Error('En-tête OpenEXR illisible.')
      if (name === 'channels') { const e = a + n; let k = a; ch = []; while (k < e && b[k]) { let z = k; while (b[z]) z++; ch.push(b.toString('utf8', k, z)); k = z + 17 } } else if (name === 'chromaticities' && n === 32) o.chroma = Array.from({ length: 8 }, (_, q) => b.readFloatLE(a + q * 4)); else if (name === 'framesPerSecond' && n === 8) o.fps = b.readInt32LE(a) / (b.readUInt32LE(a + 4) || 1); else if (name === 'displayWindow') { o.width = b.readInt32LE(a + 8) - b.readInt32LE(a) + 1; o.height = b.readInt32LE(a + 12) - b.readInt32LE(a + 4) + 1 } else if (name === 'name') pn = b.toString('utf8', a, a + n) }
    const g = new Map<string, string[]>(); for (const c of ch) { const d = c.lastIndexOf('.'), k = d < 0 ? '' : c.slice(0, d); g.set(k, [...(g.get(k) ?? []), c.slice(d + 1)]) }
    for (const [k, c] of g) if (c.length >= 3 || c.includes('R') || c.includes('Y')) o.layers.push({ name: multi && pn && !k ? pn : k, part, channels: c })
    part++; if (!multi || !b[i]) break
  } return o
}
const LOGC = (v: number) => v <= 0.0078125 ? 10.5402377416545 * v + 0.0729055341958355 : (Math.log2(v) + 9.72) / 17.52
let table: Uint16Array | undefined
/** Lumière linéaire → code ACEScct 16 bits, par les 22 premiers bits du flottant : l'écart reste sous un code. */
function acescct() { if (table) return table; const t = new Uint16Array(1 << 22), f = new Float32Array(1), u = new Uint32Array(f.buffer); for (let i = 0; i < t.length; i++) { u[0] = (i << 10 | 512) >>> 0; const v = f[0]; t[i] = Number.isFinite(v) ? Math.max(0, Math.min(65535, Math.round(LOGC(v) * 65535))) : v > 0 ? 65535 : 0 } return table = t }

/** Copie sans perte d'une suite. Rend le fichier, l'espace de couleur et ce qu'il faut signaler. */
export async function load(s: Seq, o: { fps: number; layer?: string; space?: InputSpace; out: string }, prog?: (f: number, m?: string) => void, signal?: AbortSignal): Promise<{ path: string; space: InputSpace; frames: number; layers?: string[]; notes: string[] }> {
  const first = fileAt(s, s.missing.includes(s.from) ? s.from + 1 : s.from), pr = await F.probe(first), v = pr.video!, n = s.to - s.from + 1, notes: string[] = [], exr = /^exr$/i.test(s.ext); if (s.missing.length) notes.push(`${s.missing.length} image${s.missing.length > 1 ? 's manquantes, remplacées' : ' manquante, remplacée'} par la précédente : ${s.missing.slice(0, 8).join(', ')}${s.missing.length > 8 ? '…' : ''}.`)
  let space: InputSpace = o.space ?? 'rec709', info: ExrInfo | undefined, dec: string[] = []
  if (exr) { info = exrInfo(first); const l = o.layer !== undefined ? info.layers.find(x => x.name.toLowerCase() === o.layer!.toLowerCase()) : undefined; if (o.layer && !l) throw new Error(`Couche introuvable : ${o.layer}. Couches : ${info.layers.map(x => x.name || 'principale').join(', ')}.`); const k = l ?? info.layers.find(x => !x.name) ?? info.layers[0]; if (k) dec = [...(k.part ? ['-part', String(k.part)] : []), ...(k.name && k.channels.length && !k.part ? ['-layer', k.name] : [])]; space = o.space && /^acescct/.test(o.space) ? o.space : 'acescct2' }
  else if (/^(dpx|cin)$/i.test(s.ext) && !o.space) { const b = Buffer.alloc(802), fd = fs.openSync(first, 'r'); fs.readSync(fd, b, 0, 802, 0); fs.closeSync(fd); if (/^cin$/i.test(s.ext) || b[801] === 1 || b[801] === 3) space = 'cineon' }
  // Une suite trouée passe par une liste, qui répète l'image d'avant.
  const list = s.missing.length ? o.out + '.txt' : undefined; if (list) { const gone = new Set(s.missing); let last = first; fs.writeFileSync(list, 'ffconcat version 1.0\n' + Array.from({ length: n }, (_, i) => { if (!gone.has(s.from + i)) last = fileAt(s, s.from + i); return `file '${last.replace(/'/g, "'\\''")}'\nduration ${1 / o.fps}` }).join('\n')) }
  const rate = String(Math.abs(o.fps * 1001 / 1000 - Math.round(o.fps)) < 0.01 && Math.abs(o.fps - Math.round(o.fps)) > 0.005 ? `${Math.round(o.fps) * 1000}/1001` : o.fps), src = [...dec, ...(list ? ['-f', 'concat', '-safe', '0', '-i', list] : ['-f', 'image2', '-framerate', rate, '-start_number', String(s.from), '-i', path.join(s.dir.replace(/%/g, '%%'), `${s.pre.replace(/%/g, '%%')}%0${s.pad}d.${s.ext}`)])], part = o.out.replace(/(\.\w+)$/, '.part$1'), ffv1 = (alpha: boolean) => ['-c:v', 'ffv1', '-level', '3', '-g', '1', '-slices', '12', '-slicecrc', '1', '-pix_fmt', alpha ? 'gbrap16le' : 'gbrp16le', part], lum = /^(yuv|gray|ya)/.test(v.pix)
  try {
    if (!exr) await F.run(['-y', ...src, '-frames:v', String(n), '-r', rate, ...(lum ? ['-vf', 'scale=in_range=pc:out_range=pc'] : []), ...ffv1(v.alpha)], { signal, onProgress: t => prog?.(Math.min(0.98, t * o.fps / n), `${Math.round(t * o.fps)} images sur ${n}`) })
    else {
      const alpha = v.alpha, W = v.width, H = v.height, px = W * H, C = alpha ? 4 : 3, size = px * C * 4, M = info!.chroma ? fromPrimaries(info!.chroma) : fromPrimaries([0.64, 0.33, 0.3, 0.6, 0.15, 0.06, 0.3127, 0.329]), same = Math.abs(M[0] - 1) + Math.abs(M[4] - 1) + Math.abs(M[8] - 1) < 1e-3, T = acescct(); if (!info!.chroma) notes.push('Le fichier ne dit pas ses primaires : lu en Rec.709 linéaire.')
      const a = spawn(F.ffmpegPath(), ['-hide_banner', '-nostdin', '-loglevel', 'error', ...src, '-frames:v', String(n), '-fps_mode', 'passthrough', '-pix_fmt', alpha ? 'gbrapf32le' : 'gbrpf32le', '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }), z = spawn(F.ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', alpha ? 'gbrap16le' : 'gbrp16le', '-s', `${W}x${H}`, '-r', rate, '-i', 'pipe:0', ...ffv1(alpha)], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true })
      let ea = '', ez = '', k = 0; a.stderr.on('data', d => ea = (ea + d).slice(-2000)); z.stderr.on('data', d => ez = (ez + d).slice(-2000)); z.stdin.on('error', () => {}); const kill = () => { a.kill('SIGKILL'); z.kill('SIGKILL') }; signal?.addEventListener('abort', kill, { once: true }); const ended = new Promise<number | null>(r => z.on('close', r)), read = new Promise<number | null>(r => a.on('close', r))
      const buf = Buffer.alloc(size), fl = new Float32Array(buf.buffer, buf.byteOffset, size / 4), bits = new Uint32Array(buf.buffer, buf.byteOffset, size / 4), f = new Float32Array(1), u = new Uint32Array(f.buffer); let at = 0
      const turn = () => { const out = new Uint16Array(px * C); for (let i = 0; i < px; i++) { let g = fl[i], b = fl[i + px], r = fl[i + 2 * px]; if (alpha) { const q = fl[i + 3 * px]; out[i + 3 * px] = q >= 1 ? 65535 : q > 0 ? Math.round(q * 65535) : 0; if (q > 1e-5 && q < 1) { r /= q; g /= q; b /= q } else if (!(q > 0)) { r = g = b = 0 } } if (same && (!alpha || fl[i + 3 * px] >= 1)) { out[i] = T[bits[i] >>> 10]; out[i + px] = T[bits[i + px] >>> 10]; out[i + 2 * px] = T[bits[i + 2 * px] >>> 10]; continue } f[0] = M[3] * r + M[4] * g + M[5] * b; out[i] = T[u[0] >>> 10]; f[0] = M[6] * r + M[7] * g + M[8] * b; out[i + px] = T[u[0] >>> 10]; f[0] = M[0] * r + M[1] * g + M[2] * b; out[i + 2 * px] = T[u[0] >>> 10] } return Buffer.from(out.buffer) }
      for await (const d of a.stdout as AsyncIterable<Buffer>) for (let p = 0; p < d.length;) { const c = d.copy(buf, at, p); p += c; at += c; if (at === size) { at = 0; k++; if (!z.stdin.write(turn())) await Promise.race([new Promise(r => z.stdin.once('drain', r)), ended]); prog?.(Math.min(0.98, k / n), `${k} images sur ${n}`) } }
      await read; z.stdin.end(); const code = await ended; signal?.removeEventListener('abort', kill); if (signal?.aborted) throw new Error('Annulé'); if (!k || code) throw new Error(`Suite illisible : ${(ea || ez).trim().slice(-300)}`); if (k < n) notes.push(`${n - k} images illisibles à la fin.`); if (/error|invalid/i.test(ea)) notes.push('Certaines images étaient abîmées.')
    }
    fs.renameSync(part, o.out)
  } catch (e) { fs.rmSync(part, { force: true }); throw e } finally { if (list) fs.rmSync(list, { force: true }) }
  return { path: o.out, space, frames: n, ...(info && info.layers.length > 1 ? { layers: info.layers.map(l => l.name || 'principale') } : {}), notes }
}

// ——— Écriture
let half: Uint16Array | undefined
/** Flottant 32 bits → demi-flottant arrondi, par table. */
function halves() { if (half) return half; const t = new Uint16Array(1 << 20), f = new Float32Array(1), u = new Uint32Array(f.buffer); for (let i = 0; i < t.length; i++) { u[0] = (i << 12) >>> 0; const s = i >>> 19 << 15, e = i >>> 11 & 255; let v = Math.abs(f[0]); if (e === 255) { t[i] = s | (i & 2047 ? 0 : 31743); continue } if (v >= 65504) { t[i] = s | 31743; continue } if (v < 6.103515625e-5) { t[i] = s | Math.round(v / 5.960464477539063e-8); continue } const x = Math.floor(Math.log2(v)), m = Math.round((v / 2 ** x - 1) * 1024); t[i] = s | (m === 1024 ? (x + 16) << 10 : (x + 15) << 10 | m) } return half = t }
/** Image linéaire RVBA → OpenEXR demi-flottant, compression ZIP sans perte. `chroma` : primaires écrites dans l'en-tête. */
export async function exr(px: Float32Array, w: number, h: number, o: { alpha?: boolean; chroma: number[]; fps: [number, number]; tc?: number[]; note?: string; /** Lignes de bas en haut. */ flip?: boolean }): Promise<Buffer> {
  const head: Buffer[] = [], i32 = (...v: number[]) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeInt32LE(x | 0, i * 4)); return b }, f32 = (...v: number[]) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeFloatLE(x, i * 4)); return b }, attr = (n: string, t: string, d: Buffer) => head.push(Buffer.from(`${n}\0${t}\0`), i32(d.length), d)
  const chs = o.alpha ? ['A', 'B', 'G', 'R'] : ['B', 'G', 'R'], box = i32(0, 0, w - 1, h - 1); head.push(i32(20000630, 2))
  attr('channels', 'chlist', Buffer.concat([...chs.map(c => Buffer.concat([Buffer.from(c + '\0'), i32(1), Buffer.alloc(4), i32(1, 1)])), Buffer.alloc(1)])); attr('chromaticities', 'chromaticities', f32(...o.chroma)); attr('compression', 'compression', Buffer.from([3])); attr('dataWindow', 'box2i', box); attr('displayWindow', 'box2i', box); attr('lineOrder', 'lineOrder', Buffer.from([0])); attr('pixelAspectRatio', 'float', f32(1)); attr('screenWindowCenter', 'v2f', f32(0, 0)); attr('screenWindowWidth', 'float', f32(1)); attr('framesPerSecond', 'rational', i32(...o.fps)); if (o.note) attr('comments', 'string', Buffer.from(o.note)); if (o.tc) { const b = (v: number) => Math.floor(v / 10) << 4 | v % 10; attr('timeCode', 'timecode', i32(b(o.tc[3]) | b(o.tc[2]) << 8 | b(o.tc[1]) << 16 | b(o.tc[0]) << 24, 0)) } head.push(Buffer.alloc(1))
  const T = halves(), bits = new Uint32Array(px.buffer, px.byteOffset, w * h * 4), src = chs.map(c => 'RGBA'.indexOf(c)), n = Math.ceil(h / 16), line = w * 2 * chs.length
  const blocks = await Promise.all(Array.from({ length: n }, (_, k) => { const rows = Math.min(16, h - k * 16), raw = Buffer.allocUnsafe(rows * line), size = raw.length, mid = (size + 1) >> 1; let j = 0
    for (let y = 0; y < rows; y++) { const r = (o.flip ? h - 1 - (k * 16 + y) : k * 16 + y) * w * 4; for (const c of src) for (let x = 0; x < w; x++, j++) { const q = T[bits[r + x * 4 + c] >>> 12]; raw[j] = q & 255; raw[mid + j] = q >> 8 } }
    let p = raw[0]; for (let i = 1; i < size; i++) { const v = raw[i]; raw[i] = v - p + 384 & 255; p = v }
    return new Promise<Buffer>((ok, no) => zlib.deflate(raw, { level: 4 }, (e, z) => { if (e) return no(e); if (z.length < size) return ok(Buffer.concat([i32(k * 16, z.length), z])); // incompressible : la norme veut les octets d'origine
      let a = raw[0]; for (let i = 1; i < size; i++) { a = a + raw[i] - 384 & 255; raw[i] = a } const plain = Buffer.allocUnsafe(size); for (let i = 0; i < size; i++) plain[i] = i % 2 ? raw[mid + (i >> 1)] : raw[i >> 1]; ok(Buffer.concat([i32(k * 16, size), plain])) })) }))
  const H = Buffer.concat(head), off = Buffer.alloc(n * 8); let at = H.length + off.length; blocks.forEach((b, i) => { off.writeBigUInt64LE(BigInt(at), i * 8); at += b.length }); return Buffer.concat([H, off, ...blocks])
}
