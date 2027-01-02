// Modèles d'image locaux. Tout tourne sur la machine : aucun plan ne sort de l'ordinateur.
import { PACKS } from './ears'
import { Follower, solveTracks } from './solve'
import * as ort from 'onnxruntime-node'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import type { Media } from '../src/core/types'
import { app3, inv3, mul3 } from '../src/core/util'
import { ffmpegPath, mediaReader, probe, rat } from './ffmpeg'
import SAMC from './sam-constants.json'
import { PatternTracker, RegionTracker, contrast, toImg, type Model } from './track'

const HF = 'https://huggingface.co/'
const TINY = 'TelegramMessenger/TinyASR/resolve/0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239/models'
export const MODELS: Record<string, { label: string; files: Record<string, string>; mb: number; licence: string }> = {
  sam2: { label: 'Segmentation vidéo (SAM 2.1)', mb: 165, licence: 'Apache-2.0', files: Object.fromEntries(['vision_encoder', 'mask_decoder', 'memory_attention', 'memory_encoder'].map(f => [f + '.onnx', `jax-image-tools/sam21-tiny-video-onnx/resolve/3cb090d9d0b4c897281fdcac7765c0f3a888c49f/${f}.onnx`])) },
  depth: { label: 'Profondeur (Depth Anything V2)', mb: 99, licence: 'Apache-2.0', files: { 'model.onnx': 'onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model.onnx' } },
  relief: { label: 'Relief des surfaces (Metric3D v2)', mb: 151, licence: 'BSD-2-Clause', files: { 'model.onnx': 'onnx-community/metric3d-vit-small/resolve/ee63b95d92d2f629b3e019e88f57eea7c1e97d4b/onnx/model.onnx' } },
  vitmatte: { label: 'Bords fins du détourage (ViTMatte)', mb: 104, licence: 'Apache-2.0', files: { 'model.onnx': 'Xenova/vitmatte-small-composition-1k/resolve/6bc1297f6140f055a227b6d2cfe8c093281f35d2/onnx/model.onnx' } },
  lama: { label: 'Reconstruction de décor (LaMa)', mb: 208, licence: 'Apache-2.0', files: { 'model.onnx': 'Carve/LaMa-ONNX/resolve/c3c0c9e468934d62e79c329e35d82dd09ff8c444/lama_fp32.onnx' } },
  rife: { label: 'Images intermédiaires (RIFE 4.25)', mb: 23, licence: 'MIT', files: { 'model.onnx': 't9749/rife-4.25-lite-onnx/resolve/8d1488a82e19fd2f2ca5b3ee1d1bfacd6787b9df/rife_v425lite.onnx' } },
  faces: { label: 'Repérage des visages (YuNet)', mb: 1, licence: 'MIT', files: { 'model.onnx': 'opencv/face_detection_yunet/resolve/3cc26e7f1014a5ee5d74a42acee58bafc9d0a310/face_detection_yunet_2023mar.onnx' } },
  speakers: { label: 'Reconnaissance des voix (WeSpeaker)', mb: 27, licence: 'CC-BY-4.0, WeSpeaker', files: { 'model.onnx': 'onnx-community/wespeaker-voxceleb-resnet34-LM/resolve/6a61a1833ff2583aabeba044f5c8221f00b67ceb/onnx/model.onnx' } },
  vad: { label: 'Détection de la parole (Silero)', mb: 3, licence: 'MIT', files: { 'model.onnx': 'onnx-community/silero-vad/resolve/e71cae966052b992a7eca6b17738916ce0eca4ec/onnx/model.onnx' } },
  ...Object.fromEntries(PACKS.map(p => [`ears-${p}`, { label: 'Écoute de vos ordres (TinyASR)', mb: 40, licence: 'Apache-2.0, Telegram', files: { [`${p}.tzf.gz`]: `${TINY}/${p}.tzf.gz`, 'silero_vad.onnx.gz': `${TINY}/silero_vad.onnx.gz` } }])),
  mouth: { label: 'Voix de Contrechamp (Supertonic)', mb: 400, licence: 'OpenRAIL-M, Supertone', files: Object.fromEntries([...['tts.json', 'unicode_indexer.json', 'duration_predictor.onnx', 'text_encoder.onnx', 'vector_estimator.onnx', 'vocoder.onnx'].map(f => [f, 'onnx/' + f]), ...['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'].map(f => [f + '.json', `voice_styles/${f}.json`])].map(([k, f]) => [k, `Supertone/supertonic-3/resolve/3cadd1ee6394adea1bd021217a0e650ede09a323/${f}`])) },
  esrgan: { label: 'Agrandissement (Real-ESRGAN)', mb: 5, licence: 'BSD-3', files: { 'model.onnx': 'Heliosoph/realesrgan-onnx/resolve/488e5dda07333179f229a6205d92135eea4c25e9/realesr-general-x4v3.onnx' } },
}
let DIR = '.models', provider = ''
export const setModelDir = (d: string) => { DIR = d }
export const hasModel = (id: string) => Object.keys(MODELS[id].files).every(f => fs.existsSync(path.join(DIR, id, f)))
type P = (f: number, msg?: string) => void
export async function ensure(id: string, onP: P = () => {}, signal?: AbortSignal) {
  const m = MODELS[id], dir = path.join(DIR, id); fs.mkdirSync(dir, { recursive: true }); let done = 0
  for (const [f, u] of Object.entries(m.files)) {
    const out = path.join(dir, f); if (fs.existsSync(out)) { done += fs.statSync(out).size; continue }
    // Les gros modèles reprennent où ils s'étaient arrêtés : l'adresse désigne une version figée, le début reste donc valable.
    const tmp = out + '.part'; let n = fs.existsSync(tmp) ? fs.statSync(tmp).size : 0, r = await fetch(HF + u, { signal, headers: n ? { Range: `bytes=${n}-` } : {} }); if (n && r.status !== 206) { n = 0; if (!r.ok) r = await fetch(HF + u, { signal }) }
    if (!r.ok || !r.body) throw new Error(`Téléchargement du modèle impossible (${r.status}). Vérifiez la connexion.`)
    const w = fs.createWriteStream(tmp, { flags: n ? 'a' : 'w' }), total = n + +(r.headers.get('content-length') ?? 0), whole = !!r.headers.get('content-length') && !r.headers.get('content-encoding'); done += n
    try { for await (const c of r.body as any) { n += c.length; done += c.length; if (!w.write(c)) await new Promise(k => w.once('drain', k)); onP(Math.min(0.99, done / (m.mb * 1e6)), `Téléchargement : ${m.label}`) } } finally { await new Promise<void>((k, no) => w.end((e: any) => e ? no(e) : k())) }
    if (whole && n !== total) { if (n > total) fs.rmSync(tmp); throw new Error('Téléchargement interrompu, relancez.') } fs.renameSync(tmp, out)
  }
  return dir
}
const cache = new Map<string, Promise<ort.InferenceSession>>()
/** L'allocateur d'Electron arrête le processus sur un bloc de plus de 2 Go. ONNX Runtime en demande un dès le deuxième passage (plan mémoire), puis quand sa réserve double sans fin : pas de plan, une réserve rendue après chaque passage, et aucune réserve pour les modèles les plus gourmands. */
const SMALL = { logSeverityLevel: 3, enableMemPattern: false } as const
const lean = (s: ort.InferenceSession) => { const run = s.run.bind(s) as any; (s as any).run = (f: any) => run(f, { extra: { memory: { enable_memory_arena_shrinkage: 'cpu:0' } } }); return s }
/** Petit modèle appelé pendant un décodage : un seul fil, qui dort entre deux images. Par défaut ONNX Runtime fait tourner tous les cœurs à vide en attendant la suivante, et les prend au décodeur. */
export function aside(file: string): Promise<ort.InferenceSession> { const k = 'seul:' + file; let s = cache.get(k); if (!s) { s = ort.InferenceSession.create(file, { ...SMALL, executionProviders: ['cpu'], intraOpNumThreads: 1, extra: { session: { intra_op: { allow_spinning: '0' }, inter_op: { allow_spinning: '0' } } } }); cache.set(k, s); s.catch(() => cache.delete(k)) } return s }
export function session(file: string): Promise<ort.InferenceSession> {
  let s = cache.get(file); if (s) return s
  s = (async () => {
    const eps = provider ? [provider] : process.env.CONTRECHAMP_EP ? [process.env.CONTRECHAMP_EP] : process.platform === 'win32' ? ['webgpu', 'dml'] : ['webgpu']
    for (const ep of eps) if (ep !== 'cpu') try { const x = await ort.InferenceSession.create(file, { executionProviders: [ep, 'cpu'], ...SMALL }); provider = ep; return x } catch { /* pas de GPU utilisable : processeur */ }
    provider = 'cpu'; return lean(await ort.InferenceSession.create(file, { ...SMALL, enableCpuMemArena: !/memory_attention|rife|lama/.test(file) }))
  })(); cache.set(file, s); s.catch(() => cache.delete(file)); return s
}
export const backend = () => provider || 'cpu'
export function release() { for (const s of cache.values()) s.then(x => x.release()).catch(() => {}); cache.clear() }
const F = (d: Float32Array, s: number[]) => new ort.Tensor('float32', d, s)
const b64 = (s: string) => { const b = Buffer.from(s, 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) }

/** Écrit une suite d'images brutes dans un fichier vidéo. */
export class Writer {
  private c; private err = ''; private done: Promise<void>
  constructor(out: string, w: number, h: number, fps: number, fmt: string, args: string[]) {
    this.c = spawn(ffmpegPath(), ['-hide_banner', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', fmt, '-s', `${w}x${h}`, '-r', rat(fps), '-i', 'pipe:0', ...args, out], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true })
    this.c.stderr!.on('data', d => this.err += d); this.c.stdin!.on('error', () => {}); this.done = new Promise((k, no) => this.c.on('close', x => x ? no(new Error('Encodage : ' + this.err.slice(0, 300))) : k()))
  }
  async write(b: Uint8Array) { if (this.c.exitCode !== null) throw new Error('Encodage : ' + this.err.slice(0, 300)); if (!this.c.stdin!.write(b)) await new Promise<void>(k => { const f = () => { this.c.stdin!.off('drain', f); this.c.off('close', f); k() }; this.c.stdin!.once('drain', f); this.c.once('close', f) }) }
  async end() { this.c.stdin!.end(); await this.done }
  abort() { this.c.kill('SIGKILL'); this.done.catch(() => {}) }
}
export const MATTE = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-g', '12', '-bf', '0', '-vf', 'scale=in_range=pc:out_range=tv,format=yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart']
export const even = (v: number) => Math.max(2, Math.round(v / 2) * 2)
export interface Range { from: number; to: number }
export const frames = (m: Media, r: Range): [number, number] => { const a = Math.max(0, Math.floor(r.from * m.fps + 1e-3)); return [a, Math.max(a + 1, Math.min(Math.ceil(m.duration * m.fps - 1e-3), Math.ceil(r.to * m.fps - 1e-3)))] }

// ——— Segmentation avec mémoire (SAM 2.1)
export interface Click { x: number; y: number; t?: number; add?: boolean }
interface Out { logits: Float32Array; ptr: Float32Array; score: number; mem: Float32Array; pos: Float32Array }
export class Sam {
  private enc!: ort.InferenceSession; private dec!: ort.InferenceSession; private att!: ort.InferenceSession; private me!: ort.InferenceSession
  private tpos = b64(SAMC.tpos); private nomem = b64(SAMC.nomem); private pb = b64(SAMC.pb); private pw = b64(SAMC.pw)
  private cond = new Map<number, Out>(); private rest = new Map<number, Out>()
  async load(dir: string) { [this.enc, this.dec, this.att, this.me] = await Promise.all(['vision_encoder', 'mask_decoder', 'memory_attention', 'memory_encoder'].map(f => session(path.join(dir, f + '.onnx')))); return this }
  reset() { this.cond.clear(); this.rest.clear() }
  /** img : 1024×1024 RGB. dir : +1 vers l'avant, −1 vers l'arrière. */
  async frame(i: number, img: Uint8Array, clicks: Click[] | null, dir: 1 | -1): Promise<Out> {
    const N = 1024 * 1024, px = new Float32Array(N * 3); for (let c = 0; c < 3; c++) { const m = [0.485, 0.456, 0.406][c], s = [0.229, 0.224, 0.225][c]; for (let k = 0; k < N; k++) px[c * N + k] = (img[k * 3 + c] / 255 - m) / s }
    const e = await this.enc.run({ pixel_values: F(px, [1, 3, 1024, 1024]) }), f2 = e.feats2.data as Float32Array, HW = 4096, C = 256; let cond: Float32Array
    if (!this.cond.size) { cond = new Float32Array(f2.length); for (let c = 0; c < C; c++) for (let k = 0; k < HW; k++) cond[c * HW + k] = f2[c * HW + k] + this.nomem[c] }
    else {
      const cur = new Float32Array(HW * C), cp = new Float32Array(HW * C), p2 = e.pos2.data as Float32Array; for (let k = 0; k < HW; k++) for (let c = 0; c < C; c++) { cur[k * C + c] = f2[c * HW + k]; cp[k * C + c] = p2[c * HW + k] }
      const near = [...this.cond.entries()].sort((a, b) => Math.abs(a[0] - i) - Math.abs(b[0] - i)).slice(0, 4), mem: [Out, number][] = near.map(([, o]) => [o, 6]); for (let r = 6; r >= 1; r--) { const o = this.rest.get(i - r * dir); if (o) mem.push([o, r - 1]) }
      const sm = new Float32Array(mem.length * HW * 64), sp = new Float32Array(sm.length); mem.forEach(([o, q], j) => { sm.set(o.mem, j * HW * 64); const b = j * HW * 64; for (let k = 0; k < HW; k++) for (let c = 0; c < 64; c++) sp[b + k * 64 + c] = o.pos[k * 64 + c] + this.tpos[q * 64 + c] })
      const ptr: [Float32Array, number][] = near.map(([t, o]) => [o.ptr, Math.abs(i - t)]); for (let d = 1; d < 16; d++) { const o = this.rest.get(i - d * dir); if (o) ptr.push([o.ptr, d]) }
      const pm = new Float32Array(ptr.length * 4 * 64), pp = new Float32Array(pm.length); ptr.forEach(([v, d], j) => { pm.set(v, j * 256); const pe = new Float32Array(256), x = d / 15; for (let k = 0; k < 128; k++) { const w = x / 10000 ** (2 * Math.floor(k / 2) / 128); pe[k] = Math.sin(w); pe[k + 128] = Math.cos(w) } for (let c = 0; c < 64; c++) { let s = this.pb[c]; for (let k = 0; k < 256; k++) s += this.pw[c * 256 + k] * pe[k]; for (let q = 0; q < 4; q++) pp[j * 256 + q * 64 + c] = s } })
      const o = await this.att.run({ current_vision_features: F(cur, [HW, 1, C]), current_vision_position_embeddings: F(cp, [HW, 1, C]), spatial_memory: F(sm, [mem.length * HW, 1, 64]), spatial_memory_position_embeddings: F(sp, [mem.length * HW, 1, 64]), pointer_memory: F(pm, [ptr.length * 4, 1, 64]), pointer_memory_position_embeddings: F(pp, [ptr.length * 4, 1, 64]) })
      const q = o.conditioned_features.data as Float32Array; cond = new Float32Array(q.length); for (let k = 0; k < HW; k++) for (let c = 0; c < C; c++) cond[c * HW + k] = q[k * C + c]
    }
    const n = clicks?.length ?? 1, pts = new Float32Array(n * 2), lb = new Int32Array(n); if (clicks) clicks.forEach((c, j) => { pts[j * 2] = c.x * 1024; pts[j * 2 + 1] = c.y * 1024; lb[j] = c.add === false ? 0 : 1 }); else lb[0] = -1
    const d = await this.dec.run({ feats0: e.feats0, feats1: e.feats1, feats2: F(cond, [1, C, 64, 64]), input_points: F(pts, [1, 1, n, 2]), input_labels: new ort.Tensor('int32', lb, [1, 1, n]) })
    const iou = d.iou_scores.data as Float32Array; let b = 0; for (let k = 1; k < iou.length; k++) if (iou[k] > iou[b]) b = k
    const hr = d.high_res_masks.data as Float32Array, nm = hr.length / N, logits = hr.slice((nm > b ? b : 0) * N, ((nm > b ? b : 0) + 1) * N), pd = d.object_pointer.data as Float32Array, np = pd.length / 256, ptr = pd.slice((np > b ? b : 0) * 256, ((np > b ? b : 0) + 1) * 256), score = (d.object_score_logits.data as Float32Array)[0]
    if (score <= 0) logits.fill(-1024)
    const m = await this.me.run({ vision_features: e.feats2, pred_masks_high_res: F(logits, [1, 1, 1024, 1024]), object_score_logits: F(new Float32Array([score]), [1, 1]), is_mask_from_pts: new ort.Tensor('bool', [clicks ? 1 : 0] as any, [1]) })
    const out: Out = { logits, ptr, score, mem: m.memory_tokens.data as Float32Array, pos: m.memory_pos_enc.data as Float32Array }
    if (clicks) this.cond.set(i, out); else { this.rest.set(i, out); this.rest.delete(i - 17 * dir) } return out
  }
}
export const boxf = (a: Float32Array, w: number, h: number, r: number) => { const t = new Float32Array(a.length), o = new Float32Array(a.length); for (let y = 0; y < h; y++) { let s = 0, n = 0; const b = y * w; for (let x = 0; x < Math.min(r, w); x++) { s += a[b + x]; n++ } for (let x = 0; x < w; x++) { if (x + r < w) { s += a[b + x + r]; n++ } if (x - r - 1 >= 0) { s -= a[b + x - r - 1]; n-- } t[b + x] = s / n } } for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let y = 0; y < Math.min(r, h); y++) { s += t[y * w + x]; n++ } for (let y = 0; y < h; y++) { if (y + r < h) { s += t[(y + r) * w + x]; n++ } if (y - r - 1 >= 0) { s -= t[(y - r - 1) * w + x]; n-- } o[y * w + x] = s / n } } return o }
/** Filtre guidé : le bord du matte épouse les contours réels de l'image (cheveux, tissus). */
export function guided(m: Float32Array, I: Float32Array, w: number, h: number, r = 5, eps = 4e-4) { const n = m.length, II = new Float32Array(n), Im = new Float32Array(n); for (let i = 0; i < n; i++) { II[i] = I[i] * I[i]; Im[i] = I[i] * m[i] } const mI = boxf(I, w, h, r), mm = boxf(m, w, h, r), cII = boxf(II, w, h, r), cIm = boxf(Im, w, h, r), a = new Float32Array(n), b = new Float32Array(n); for (let i = 0; i < n; i++) { a[i] = (cIm[i] - mI[i] * mm[i]) / (cII[i] - mI[i] * mI[i] + eps); b[i] = mm[i] - a[i] * mI[i] } const A = boxf(a, w, h, r), B = boxf(b, w, h, r); for (let i = 0; i < n; i++) a[i] = Math.min(1, Math.max(0, A[i] * I[i] + B[i])); return a }
const sampleSq = (l: Float32Array, u: number, v: number) => { const x = Math.min(1022.99, Math.max(0, u * 1024 - 0.5)), y = Math.min(1022.99, Math.max(0, v * 1024 - 0.5)), i = x | 0, j = y | 0, f = x - i, g = y - j, k = j * 1024 + i; return (l[k] * (1 - f) + l[k + 1] * f) * (1 - g) + (l[k + 1024] * (1 - f) + l[k + 1025] * f) * g }

export async function segment(m: Media, r: Range, clicks: Click[], out: string, onP: P, signal?: AbortSignal) {
  const dir = await ensure('sam2', (f, s) => onP(f * 0.2, s), signal), sam = await new Sam().load(dir); sam.reset()
  const [a, b] = frames(m, r), k = Math.min(1, 1280 / Math.max(m.width, m.height)), w = even(m.width * k), h = even(m.height * k), pix = (await probe(m.path)).video!.pix
  const at = (t?: number) => Math.min(b - 1, Math.max(a, Math.round((t ?? r.from) * m.fps))), by = new Map<number, Click[]>(); for (const c of clicks) { const f = at(c.t); by.set(f, [...(by.get(f) ?? []), c]) }
  const keys = [...by.keys()].sort((x, y) => x - y), first = keys[0], rd = mediaReader(m, pix, { w: 1024, h: 1024, fmt: 'rgb24' }), masks = new Map<number, Uint8Array>(), tot = b - a; let n = 0, area = 0, seen = 0
  const keep = async (i: number, l: Float32Array) => { const o = new Uint8Array(w * h); let s = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = 255 / (1 + Math.exp(-sampleSq(l, (x + 0.5) / w, (y + 0.5) / h) * 1.2)); o[y * w + x] = v; s += v } masks.set(i, o); area += s / 255 / o.length; if (s) seen++; onP(0.2 + 0.7 * ++n / tot, `Détourage ${n}/${tot} (${backend()})`) }
  try {
    for (const f of keys) await sam.frame(f, (await rd.frame(f))!, by.get(f)!, 1)
    for (let i = first; i < b; i++) { if (signal?.aborted) throw new Error('Annulé'); const o = by.has(i) ? await sam.frame(i, (await rd.frame(i))!, by.get(i)!, 1) : await sam.frame(i, (await rd.frame(i))!, null, 1); await keep(i, o.logits) }
    if (first > a) { // vers l'arrière, par blocs pour éviter une relecture à chaque image
      for (let hi = first; hi > a;) { const lo = Math.max(a, hi - 12), blk: Uint8Array[] = []; for (let i = lo; i < hi; i++) blk.push(Uint8Array.from((await rd.frame(i))!)); for (let i = hi - 1; i >= lo; i--) { if (signal?.aborted) throw new Error('Annulé'); await keep(i, (await sam.frame(i, blk[i - lo], null, -1)).logits) } hi = lo }
    }
  } finally { rd.close() }
  const g = mediaReader(m, pix, { w, h, fmt: 'gray' }), wr = new Writer(out, w, h, m.fps, 'gray', MATTE)
  try { for (let i = a; i < b; i++) { const y = (await g.frame(i))!, M = Float32Array.from(masks.get(i)!, v => v / 255), I = Float32Array.from(y, v => v / 255), q = guided(M, I, w, h, Math.max(2, Math.round(w / 256))); const o = new Uint8Array(w * h); for (let j = 0; j < o.length; j++) { const e = M[j] > 0.03 && M[j] < 0.97 ? q[j] : M[j]; o[j] = Math.min(255, Math.max(0, (e - 0.05) / 0.9 * 255)) } await wr.write(o); onP(0.9 + 0.1 * (i - a) / tot) } await wr.end() } catch (e) { wr.abort(); throw e } finally { g.close() }
  return { from: a / m.fps, to: b / m.fps, fps: m.fps, width: w, height: h, coverage: +(area / tot).toFixed(4), visible: +(seen / tot).toFixed(3) }
}

// ——— Bords fins : ce que le détourage laisse dans le doute est relu, pixel par pixel (ViTMatte)
/** `reach` : largeur du bord relu, 1 pour des contours nets, 2 et plus pour des cheveux libres. */
export async function refine(m: Media, r: Range, matte: { path: string; from: number; to: number; fps: number }, reach: number, out: string, onP: P, signal?: AbortSignal) {
  const dir = await ensure('vitmatte', (f, s) => onP(f * 0.2, s), signal), net = await session(path.join(dir, 'model.onnx')), k = Math.min(1, 1920 / Math.max(m.width, m.height)), w = even(m.width * k), h = even(m.height * k), N = w * h
  const [a, b] = frames(m, { from: Math.max(r.from, matte.from), to: Math.min(r.to, matte.to) }), pix = (await probe(m.path)).video!.pix, rd = mediaReader(m, pix, { w, h, fmt: 'rgb24' }), mr = mediaReader({ path: matte.path, fps: matte.fps, kind: 'video', width: w, height: h, colorTags: { matrix: 'bt709', range: 'tv' } }, 'yuv420p', { w, h, fmt: 'gray' }), wr = new Writer(out, w, h, m.fps, 'gray', MATTE)
  const L = Math.max(w, h), inner = Math.max(2, Math.round(L * 0.005 * reach)), outer = Math.max(3, Math.round(L * 0.008 * reach)); let old: Uint8Array | undefined, was: Float32Array | undefined, doubt = 0, sum = 0, vague = 0, held = 0
  try {
    for (let i = a; i < b; i++) {
      if (signal?.aborted) throw new Error('Annulé'); const img = Uint8Array.from((await rd.frame(i))!), M = (await mr.frame(Math.max(0, Math.round((i / m.fps - matte.from) * matte.fps))))!, hard = Float32Array.from(M, v => v > 127 ? 1 : 0); for (let p = 0; p < N; p++) { if (M[p] > 50 && M[p] < 205) vague++; if (hard[p]) held++ }
      const near = boxf(hard, w, h, outer), deep = boxf(hard, w, h, inner), al = new Float32Array(N), unsure = new Uint8Array(N); let x0 = w, y0 = h, x1 = -1, y1 = -1
      for (let p = 0; p < N; p++) { if (deep[p] > 0.9999) al[p] = 1; else if (near[p] > 1e-4) { unsure[p] = 1; doubt++; const x = p % w, y = (p - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y } }
      if (x1 >= 0) {
        // Seule la fenêtre utile passe dans le modèle ; au-delà de 1 536 pixels elle est réduite, pour tenir en mémoire.
        const pad = 48; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad); const cw = x1 - x0 + 1, ch = y1 - y0 + 1, q = Math.max(1, Math.max(cw, ch) / 1536), iw = Math.ceil(cw / q / 32) * 32, ih = Math.ceil(ch / q / 32) * 32, n = iw * ih, d = new Float32Array(n * 4)
        for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) { const u = Math.min(w - 1.001, x0 + Math.min(cw - 1, (x + 0.5) * q - 0.5)), v = Math.min(h - 1.001, y0 + Math.min(ch - 1, (y + 0.5) * q - 0.5)), X = Math.max(0, u) | 0, Y = Math.max(0, v) | 0, f = Math.max(0, u) - X, g = Math.max(0, v) - Y, p = Y * w + X, o = y * iw + x; for (let c = 0; c < 3; c++) d[c * n + o] = (((img[p * 3 + c] * (1 - f) + img[p * 3 + 3 + c] * f) * (1 - g) + (img[(p + w) * 3 + c] * (1 - f) + img[(p + w) * 3 + 3 + c] * f) * g) / 255 - 0.5) / 0.5; d[3 * n + o] = unsure[p] ? 0.5 : al[p] }
        const A = Object.values(await net.run({ pixel_values: F(d, [1, 4, ih, iw]) }))[0].data as Float32Array
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const p = y * w + x; if (!unsure[p]) continue; const u = Math.min(iw - 1.001, Math.max(0, (x - x0 + 0.5) / q - 0.5)), v = Math.min(ih - 1.001, Math.max(0, (y - y0 + 0.5) / q - 0.5)), X = u | 0, Y = v | 0, f = u - X, g = v - Y, o = Y * iw + X; al[p] = Math.min(1, Math.max(0, (A[o] * (1 - f) + A[o + 1] * f) * (1 - g) + (A[o + iw] * (1 - f) + A[o + iw + 1] * f) * g)) }
      }
      // Là où l'image n'a pas bougé, le bord ne doit pas frémir.
      if (old && was) { const mv = new Float32Array(N); for (let p = 0; p < N; p++) mv[p] = (Math.abs(img[p * 3] - old[p * 3]) + Math.abs(img[p * 3 + 1] - old[p * 3 + 1]) + Math.abs(img[p * 3 + 2] - old[p * 3 + 2])) / 765; const calm = boxf(mv, w, h, 3); for (let p = 0; p < N; p++) if (unsure[p]) al[p] += (was[p] - al[p]) * 0.55 * Math.exp(-((calm[p] / 0.02) ** 2)) }
      old = img; was = al; const o = new Uint8Array(N); for (let p = 0; p < N; p++) { const v = Math.min(1, Math.max(0, (al[p] - 0.02) / 0.96)); o[p] = Math.round(v * 255); sum += v } await wr.write(o); onP(0.2 + 0.8 * (i - a + 1) / (b - a), `Bords fins ${i - a + 1}/${b - a} (${backend()})`)
    }
    await wr.end()
  } catch (e) { wr.abort(); throw e } finally { rd.close(); mr.close() }
  return { from: a / m.fps, to: b / m.fps, fps: m.fps, width: w, height: h, coverage: +(sum / N / (b - a)).toFixed(4), edge: +(doubt / N / (b - a)).toFixed(4), /** Part du sujet que le détourage de départ n'a pas su trancher. */ unsure: +(vague / Math.max(1, held)).toFixed(3) }
}

// ——— Profondeur
export async function depth(m: Media, r: Range, out: string, onP: P, signal?: AbortSignal) {
  const dir = await ensure('depth', (f, s) => onP(f * 0.2, s), signal), s = await session(path.join(dir, 'model.onnx')), pix = (await probe(m.path)).video!.pix, [a, b] = m.kind === 'image' ? [0, 1] : frames(m, r)
  const as = m.width / m.height, ih = 14 * Math.round((as >= 1 ? 392 : 392 / as) / 14), iw = 14 * Math.round((as >= 1 ? 392 * as : 392) / 14), k = Math.min(1, 960 / Math.max(m.width, m.height)), w = even(m.width * k), h = even(m.height * k), rd = mediaReader(m, pix, { w: iw, h: ih, fmt: 'rgb24' }), gr = mediaReader(m, pix, { w, h, fmt: 'gray' }), wr = new Writer(out, w, h, m.fps || 25, 'gray', MATTE); let prev: Float32Array | undefined, lo = 0, hi = 1
  try {
    for (let i = a; i < b; i++) {
      if (signal?.aborted) throw new Error('Annulé'); const img = (await rd.frame(i))!, N = iw * ih, px = new Float32Array(N * 3); for (let c = 0; c < 3; c++) { const mm = [0.485, 0.456, 0.406][c], sd = [0.229, 0.224, 0.225][c]; for (let q = 0; q < N; q++) px[c * N + q] = (img[q * 3 + c] / 255 - mm) / sd }
      const d = Float32Array.from((await s.run({ pixel_values: F(px, [1, 3, ih, iw]) })).predicted_depth.data as Float32Array)
      if (prev) { let sx = 0, sy = 0, xx = 0, xy = 0; for (let q = 0; q < N; q++) { sx += d[q]; sy += prev[q]; xx += d[q] * d[q]; xy += d[q] * prev[q] } const A = (N * xy - sx * sy) / (N * xx - sx * sx || 1), B = (sy - A * sx) / N; let e = 0; for (let q = 0; q < N; q++) { d[q] = A * d[q] + B; e += Math.abs(d[q] - prev[q]) } const cut = e / N / (hi - lo) > 0.18; if (!cut) for (let q = 0; q < N; q++) { const z = Math.abs(d[q] - prev[q]) / (hi - lo); d[q] += (prev[q] - d[q]) * 0.6 * Math.exp(-z * 40) } }
      if (!prev) { const z = Float32Array.from(d).sort(); lo = z[Math.floor(N * 0.005)]; hi = z[Math.floor(N * 0.995)]; if (hi - lo < 1e-4) hi = lo + 1 }
      prev = d; const M = new Float32Array(w * h), I = Float32Array.from((await gr.frame(i))!, v => v / 255)
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const u = Math.min(iw - 1.001, Math.max(0, (x + 0.5) / w * iw - 0.5)), v = Math.min(ih - 1.001, Math.max(0, (y + 0.5) / h * ih - 0.5)), X = u | 0, Y = v | 0, f = u - X, g = v - Y, j = Y * iw + X; M[y * w + x] = Math.min(1, Math.max(0, ((d[j] * (1 - f) + d[j + 1] * f) * (1 - g) + (d[j + iw] * (1 - f) + d[j + iw + 1] * f) * g - lo) / (hi - lo))) }
      await wr.write(Uint8Array.from(guided(M, I, w, h, 4, 2e-3), v => v * 255)); onP(0.2 + 0.8 * (i - a + 1) / (b - a), `Profondeur ${i - a + 1}/${b - a} (${backend()})`)
    }
    await wr.end()
  } catch (e) { wr.abort(); throw e } finally { rd.close(); gr.close() }
  return { from: m.kind === 'image' ? 0 : a / m.fps, to: m.kind === 'image' ? 36000 : b / m.fps, fps: m.kind === 'image' ? 1 / 36000 : m.fps, width: w, height: h }
}

// ——— Suivi
export interface RegionSpec { type: 'ellipse' | 'rect' | 'poly'; x?: number; y?: number; w?: number; h?: number; pts?: number[][] }
export function inside(s?: RegionSpec) {
  if (!s) return undefined
  if (s.type === 'poly') { const p = s.pts!; return (x: number, y: number) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c } }
  const { x: X = 0.5, y: Y = 0.5, w: W = 0.1, h: H = 0.1 } = s; return s.type === 'rect' ? (x: number, y: number) => Math.abs(x - X) <= W && Math.abs(y - Y) <= H : (x: number, y: number) => ((x - X) / W) ** 2 + ((y - Y) / H) ** 2 <= 1
}
/** Rectangle qui contient la zone à suivre. */
const box = (s: RegionSpec) => s.type === 'poly' ? [Math.min(...s.pts!.map(p => p[0])), Math.min(...s.pts!.map(p => p[1])), Math.max(...s.pts!.map(p => p[0])), Math.max(...s.pts!.map(p => p[1]))] : [(s.x ?? 0.5) - (s.w ?? 0.1), (s.y ?? 0.5) - (s.h ?? 0.1), (s.x ?? 0.5) + (s.w ?? 0.1), (s.y ?? 0.5) + (s.h ?? 0.1)]
export async function track(m: Media, r: Range, ref: number, model: Model, region: RegionSpec | undefined, onP: P, signal?: AbortSignal) {
  // Une petite zone se suit dans une image plus grande, pour garder assez de pixels sur le motif.
  const [a, b] = frames(m, r), B = region && box(region), L = Math.max(m.width, m.height), side = B ? Math.max((B[2] - B[0]) * m.width, (B[3] - B[1]) * m.height) / L : 1, k = Math.min(1, Math.min(1920, Math.max(800, 48 / side)) / L), w = even(m.width * k), h = even(m.height * k), rd = mediaReader(m, (await probe(m.path)).video!.pix, { w, h, fmt: 'rgb24' }), R = Math.min(b - 1, Math.max(a, Math.round(ref * m.fps))), H: number[][] = new Array(b - a); let q = 0, lost = -1, n = 0
  const go = async (dir: 1 | -1) => {
    const first = Uint8Array.from((await rd.frame(R))!), gray = contrast(first, w, h, inside(region)), im = gray(first); let t: RegionTracker | PatternTracker = new RegionTracker(model, inside(region))
    if (t.start(im) < (model === 'translation' ? 12 : 4)) {
      const p = B && side < 0.35 ? new PatternTracker([(B[0] + B[2]) / 2 * w - 0.5, (B[1] + B[3]) / 2 * h - 0.5], (B[2] - B[0]) / 2 * w, (B[3] - B[1]) / 2 * h) : undefined
      if (p?.start(im)) t = p; else throw new Error('Trop peu de détails à suivre ici : choisissez une zone plus contrastée ou plus large, ou un seul repère serré avec model position.')
    }
    H[R - a] = [1, 0, 0, 0, 1, 0, 0, 0, 1]
    const one = (i: number, d: Uint8Array) => { if (signal?.aborted) throw new Error('Annulé'); H[i - a] = t.step(gray(d)); q += t.quality; n++; if (t.lost === 3 && lost < 0) lost = i - 3; onP(n / (b - a), `Suivi ${n}/${b - a}`) }
    if (dir > 0) for (let i = R + 1; i < b; i++) one(i, (await rd.frame(i))!)
    else for (let hi = R; hi > a;) { const lo = Math.max(a, hi - 24), blk: Uint8Array[] = []; for (let i = lo; i < hi; i++) blk.push(Uint8Array.from((await rd.frame(i))!)); for (let i = hi - 1; i >= lo; i--) one(i, blk[i - lo]); hi = lo }
  }
  try { await go(1); if (R > a) await go(-1) } finally { rd.close() }
  return { from: a / m.fps, fps: m.fps, m: H, ref: R - a, quality: +(n ? q / n : 1).toFixed(3), lostAt: lost < 0 ? undefined : lost / m.fps }
}

// ——— Effacement d'objet : le décor est repris dans les autres images du plan, le reste est reconstruit
async function lamaFill(img: Uint8Array, hole: Uint8Array, w: number, h: number, s: ort.InferenceSession) {
  // Fenêtre carrée autour du trou, avec contexte.
  let x0 = w, y0 = h, x1 = -1, y1 = -1; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (hole[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y } if (x1 < 0) return
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, sd = Math.min(Math.max(w, h), Math.max(256, Math.max(x1 - x0, y1 - y0) * 2)), X = cx - sd / 2, Y = cy - sd / 2, N = 512, a = new Float32Array(N * N * 3), mk = new Float32Array(N * N), mir = (v: number, n: number) => { v = Math.abs(v); const p = 2 * (n - 1); v %= p; return v >= n ? p - v : v }, st = sd / N, ss = Math.max(1, Math.round(st))
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let c0 = 0, c1 = 0, c2 = 0, mm = 0; for (let v = 0; v < ss; v++) for (let u = 0; u < ss; u++) { const px = mir(Math.round(X + (i + (u + 0.5) / ss) * st - 0.5), w), py = mir(Math.round(Y + (j + (v + 0.5) / ss) * st - 0.5), h), k = py * w + px; c0 += img[k * 3]; c1 += img[k * 3 + 1]; c2 += img[k * 3 + 2]; if (hole[k]) mm = 1 } const k = j * N + i, z = 255 * ss * ss; a[k] = c0 / z; a[N * N + k] = c1 / z; a[2 * N * N + k] = c2 / z; mk[k] = mm }
  const o = (await s.run({ image: F(a, [1, 3, N, N]), mask: F(mk, [1, 1, N, N]) })).output.data as Float32Array, mul = Math.max(...o.slice(0, 5000)) > 2 ? 1 : 255
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const k = y * w + x; if (!hole[k]) continue; const u = Math.min(510.99, Math.max(0, (x + 0.5 - X) / st - 0.5)), v = Math.min(510.99, Math.max(0, (y + 0.5 - Y) / st - 0.5)), i = u | 0, j = v | 0, f = u - i, g = v - j; for (let c = 0; c < 3; c++) { const q = c * N * N + j * N + i; img[k * 3 + c] = Math.min(255, Math.max(0, ((o[q] * (1 - f) + o[q + 1] * f) * (1 - g) + (o[q + N] * (1 - f) + o[q + N + 1] * f) * g) * mul)) } }
}
const dilate = (m: Uint8Array, w: number, h: number, r: number) => { const f = Float32Array.from(m, v => v > 40 ? 1 : 0), b = boxf(f, w, h, r), o = new Uint8Array(m.length); for (let i = 0; i < o.length; i++) o[i] = b[i] > 0.004 ? 1 : 0; return o }
export async function removeObject(m: Media, matte: { path: string; from: number; to: number; fps: number; width: number; height: number }, r: Range, grow: number, out: string, onP: P, signal?: AbortSignal) {
  const dir = await ensure('lama', (f, s) => onP(f * 0.15, s), signal), lama = await session(path.join(dir, 'model.onnx')), pv = (await probe(m.path)).video!, W = even(m.width), H = even(m.height), [a, b] = frames(m, { from: Math.max(r.from, matte.from), to: Math.min(r.to, matte.to) }), n = b - a, m0 = Math.round(matte.from * m.fps)
  const mr = (): ReturnType<typeof mediaReader> => mediaReader({ path: matte.path, fps: matte.fps, kind: 'video', width: W, height: H, colorTags: { matrix: 'bt709', range: 'tv' } }, 'yuv420p', { w: W, h: H, fmt: 'gray' })
  // 1. Mouvement de caméra, mesuré hors de l'objet
  const tw = even(Math.min(720, W)), th = even(tw * H / W), tg = mediaReader(m, pv.pix, { w: tw, h: th, fmt: 'gray' }), tm = mediaReader({ path: matte.path, fps: matte.fps, kind: 'video', width: tw, height: th, colorTags: { matrix: 'bt709', range: 'tv' } }, 'yuv420p', { w: tw, h: th, fmt: 'gray' }), mid = a + (n >> 1), M: number[][] = new Array(n); let hole: Uint8Array | undefined, moving = 0
  const T = (dirn: 1 | -1) => { void dirn; return new RegionTracker('homography', undefined, (x, y) => !!hole && hole[Math.min(th - 1, (y * th) | 0) * tw + Math.min(tw - 1, (x * tw) | 0)] > 0) }
  try {
    const grays: Uint8Array[] = [], holes: Uint8Array[] = []; for (let i = a; i < b; i++) { grays.push(Uint8Array.from((await tg.frame(i))!)); holes.push(dilate((await tm.frame(i - m0))!, tw, th, 6)); onP(0.15 + 0.1 * (i - a) / n, 'Lecture du plan') }
    M[mid - a] = [1, 0, 0, 0, 1, 0, 0, 0, 1]; for (const d of [1, -1] as const) { hole = holes[mid - a]; const t = T(d); const ok = t.start(toImg(grays[mid - a], tw, th)) >= 12; for (let i = mid + d; i >= a && i < b; i += d) { if (signal?.aborted) throw new Error('Annulé'); hole = holes[i - a]; M[i - a] = ok ? t.step(toImg(grays[i - a], tw, th)) : [1, 0, 0, 0, 1, 0, 0, 0, 1]; const z = app3(M[i - a], 0.5, 0.5); moving = Math.max(moving, Math.hypot(z[0] - 0.5, z[1] - 0.5)) } onP(0.35, 'Mouvement de caméra') }
  } finally { tg.close(); tm.close() }
  // 2. Plaque de décor : médiane temporelle des pixels découverts, recalés sur l'image centrale
  const S = [...new Set(Array.from({ length: Math.min(21, n) }, (_, i) => a + Math.round(i * (n - 1) / Math.max(1, Math.min(21, n) - 1))))], still = moving < 0.0015, pad = still ? 0 : 0.35, PW = even(W * (1 + 2 * pad)), PH = even(H * (1 + 2 * pad)), stack: Uint8Array[] = [], sm: Uint8Array[] = [], fr = mediaReader(m, pv.pix, { w: W, h: H, fmt: 'rgb24' }), fm = mr()
  const toPlate = (x: number, y: number): [number, number] => [(x + pad) / (1 + 2 * pad), (y + pad) / (1 + 2 * pad)]
  for (const i of S) { if (signal?.aborted) throw new Error('Annulé'); const f = (await fr.frame(i))!, hm = dilate((await fm.frame(i - m0))!, W, H, Math.max(3, Math.round((grow + 6) * H / 1080))), P = new Uint8Array(PW * PH * 3), V = new Uint8Array(PW * PH), Q = M[i - a]; for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) { const z = app3(Q, (x + 0.5) / PW * (1 + 2 * pad) - pad, (y + 0.5) / PH * (1 + 2 * pad) - pad), u = z[0] * W - 0.5, v = z[1] * H - 0.5; if (u < 0 || v < 0 || u > W - 1.001 || v > H - 1.001) continue; const X = u | 0, Y = v | 0, k = Y * W + X; if (hm[k] || hm[k + 1] || hm[k + W]) continue; const fx = u - X, fy = v - Y, o = y * PW + x; V[o] = 1; for (let c = 0; c < 3; c++) P[o * 3 + c] = (f[k * 3 + c] * (1 - fx) + f[k * 3 + 3 + c] * fx) * (1 - fy) + (f[(k + W) * 3 + c] * (1 - fx) + f[(k + W) * 3 + 3 + c] * fx) * fy } stack.push(P); sm.push(V); onP(0.35 + 0.2 * stack.length / S.length, 'Décor') }
  const plate = new Uint8Array(PW * PH * 3), miss = new Uint8Array(PW * PH), tmp: number[] = []; let need = 0, seen = 0
  const used = new Uint8Array(PW * PH); { const st = Math.max(1, Math.floor(n / 40)); for (let i = a; i < b; i += st) { const hm = dilate((await fm.frame(i - m0))!, W, H, Math.max(3, Math.round((grow + 4) * H / 1080))), I = inv3(M[i - a]); for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (hm[y * W + x]) { const p = app3(I, (x + 0.5) / W, (y + 0.5) / H), q = toPlate(p[0], p[1]), X = Math.round(q[0] * PW), Y = Math.round(q[1] * PH); for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) if (X + u >= 0 && Y + v >= 0 && X + u < PW && Y + v < PH) used[(Y + v) * PW + X + u] = 1 } } }
  for (let o = 0; o < PW * PH; o++) { let cnt = 0; for (const v of sm) cnt += v[o]; if (cnt) for (let c = 0; c < 3; c++) { tmp.length = 0; for (let j = 0; j < stack.length; j++) if (sm[j][o]) tmp.push(stack[j][o * 3 + c]); tmp.sort((x, y) => x - y); plate[o * 3 + c] = tmp[tmp.length >> 1] } if (used[o]) { if (cnt) seen++; else { miss[o] = 1; need++ } } }
  if (need) { onP(0.6, 'Reconstruction du décor'); await lamaFill(plate, miss, PW, PH, lama) }
  // 3. Recomposition 16 bits : seule la zone de l'objet change
  const hr = mediaReader(m, pv.pix, { w: W, h: H, fmt: 'rgba64le' }), HM = mr(), tagm = pv.tags, col = ['-color_primaries', tagm.primaries && tagm.primaries !== 'unknown' ? tagm.primaries : 'bt709', '-color_trc', tagm.transfer && tagm.transfer !== 'unknown' ? tagm.transfer : 'bt709', '-colorspace', 'bt709'], wr = new Writer(out, W, H, m.fps, 'rgba64le', ['-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv422p10le', '-c:v', 'prores_aw', '-profile:v', '3', '-vendor', 'apl0', ...col])
  try {
    for (let i = a; i < b; i++) {
      if (signal?.aborted) throw new Error('Annulé'); const src = Uint8Array.from((await hr.frame(i))!), d = new Uint16Array(src.buffer), mt = (await HM.frame(i - m0))!, core = dilate(mt, W, H, Math.max(2, Math.round((grow + 2) * H / 1080))), sr = Math.max(2, Math.round(4 * H / 1080)), al = boxf(boxf(Float32Array.from(core), W, H, sr), W, H, sr), I = inv3(M[i - a])
      // Raccord de lumière mesuré sur une couronne autour de l'objet
      const ring = dilate(mt, W, H, Math.max(8, Math.round((grow + 22) * H / 1080))), g = [0, 0, 0], q = [0, 0, 0], pix = (x: number, y: number, c: number) => { const p = app3(I, (x + 0.5) / W, (y + 0.5) / H), z = toPlate(p[0], p[1]), u = Math.min(PW - 1.001, Math.max(0, z[0] * PW - 0.5)), v = Math.min(PH - 1.001, Math.max(0, z[1] * PH - 0.5)), X = u | 0, Y = v | 0, f = u - X, e = v - Y, k = (Y * PW + X) * 3 + c; return (plate[k] * (1 - f) + plate[k + 3] * f) * (1 - e) + (plate[k + PW * 3] * (1 - f) + plate[k + PW * 3 + 3] * f) * e }
      let nr = 0; for (let y = 1; y < H; y += 3) for (let x = 1; x < W; x += 3) { const k = y * W + x; if (ring[k] && al[k] < 0.02) { nr++; for (let c = 0; c < 3; c++) { g[c] += d[k * 4 + c] / 257; q[c] += pix(x, y, c) } } }
      const off = nr > 30 ? g.map((v, c) => Math.max(-20, Math.min(20, (v - q[c]) / nr))) : [0, 0, 0]
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x, t = Math.min(1, al[k] * 1.15); if (t < 0.004) continue; for (let c = 0; c < 3; c++) d[k * 4 + c] = Math.min(65535, Math.max(0, d[k * 4 + c] * (1 - t) + (pix(x, y, c) + off[c]) * 257 * t)) }
      await wr.write(src); onP(0.65 + 0.35 * (i - a + 1) / n, `Effacement ${i - a + 1}/${n}`)
    }
    await wr.end()
  } catch (e) { wr.abort(); throw e } finally { hr.close(); HM.close(); fr.close(); fm.close() }
  return { from: a / m.fps, to: b / m.fps, camera: still ? 'fixe' : 'mobile', recovered: +(seen / Math.max(1, seen + need)).toFixed(3) }
}

// ——— Images intermédiaires et agrandissement
const toPlanar = (b: Uint8Array, w: number, h: number, W: number, H: number) => { const o = new Float32Array(W * H * 3), v = new Uint16Array(b.buffer, b.byteOffset, w * h * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = (Math.min(h - 1, y) * w + Math.min(w - 1, x)) * 4, i = y * W + x; o[i] = v[k] / 65535; o[W * H + i] = v[k + 1] / 65535; o[2 * W * H + i] = v[k + 2] / 65535 } return o }
const fromPlanar = (p: Float32Array, w: number, h: number, W: number, H: number) => { const o = new Uint16Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * W + x, k = (y * w + x) * 4; for (let c = 0; c < 3; c++) o[k + c] = Math.min(1, Math.max(0, p[c * W * H + i])) * 65535; o[k + 3] = 65535 } return new Uint8Array(o.buffer) }
export const PRORES = (pv: any) => ['-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv422p10le', '-c:v', 'prores_aw', '-profile:v', '3', '-vendor', 'apl0', '-color_primaries', pv.tags.primaries && pv.tags.primaries !== 'unknown' ? pv.tags.primaries : 'bt709', '-color_trc', pv.tags.transfer && pv.tags.transfer !== 'unknown' ? pv.tags.transfer : 'bt709', '-colorspace', 'bt709']
export async function interpolate(m: Media, r: Range, factor: number, out: string, onP: P, signal?: AbortSignal) {
  const dir = await ensure('rife', (f, s) => onP(f * 0.1, s), signal), s = await session(path.join(dir, 'model.onnx')), pv = (await probe(m.path)).video!, w = even(m.width), h = even(m.height), W = Math.ceil(w / 64) * 64, H = Math.ceil(h / 64) * 64, [a, b] = frames(m, r), rd = mediaReader(m, pv.pix, { w, h }), wr = new Writer(out, w, h, m.fps, 'rgba64le', PRORES(pv))
  try {
    let cur = Uint8Array.from((await rd.frame(a))!), pc = toPlanar(cur, w, h, W, H)
    for (let i = a; i < b; i++) {
      if (signal?.aborted) throw new Error('Annulé'); await wr.write(cur); const last = i + 1 >= b, nx = last ? cur : Uint8Array.from((await rd.frame(i + 1))!), pn = last ? pc : toPlanar(nx, w, h, W, H); let diff = 0; for (let k = 0; k < pc.length; k += 997) diff += Math.abs(pc[k] - pn[k]); const cut = diff / (pc.length / 997) > 0.22
      for (let k = 1; k < factor; k++) await wr.write(last || cut ? (k / factor < 0.5 ? cur : nx) : fromPlanar((await s.run({ img0: F(pc, [1, 3, H, W]), img1: F(pn, [1, 3, H, W]), timestep: F(new Float32Array([k / factor]), [1, 1, 1, 1]) })).frame.data as Float32Array, w, h, W, H)); cur = nx; pc = pn; onP(0.1 + 0.9 * (i - a + 1) / (b - a), `Images intermédiaires ${i - a + 1}/${b - a} (${backend()})`)
    } await wr.end()
  } catch (e) { wr.abort(); throw e } finally { rd.close() }
  return { from: a / m.fps, factor }
}
export async function upscale(m: Media, r: Range, factor: number, out: string, onP: P, signal?: AbortSignal) {
  const dir = await ensure('esrgan', (f, s) => onP(f * 0.1, s), signal), s = await session(path.join(dir, 'model.onnx')), pv = (await probe(m.path)).video!, w = even(m.width), h = even(m.height), img = m.kind === 'image', [a, b] = img ? [0, 1] : frames(m, r), rd = mediaReader(m, pv.pix, { w, h }), ow = even(w * factor), oh = even(h * factor), P0 = PRORES(pv), vf = `scale=${ow}:${oh}:flags=lanczos+accurate_rnd+full_chroma_int`
  const wr = new Writer(out, w * 4, h * 4, m.fps || 25, 'rgba64le', img ? ['-vf', vf + ',format=rgb48be', '-frames:v', '1'] : [...['-vf', vf + ':out_color_matrix=bt709:out_range=tv,format=yuv422p10le'], ...P0.slice(2)]), TS = 256, PAD = 12, inN = s.inputNames[0], outN = s.outputNames[0]
  try {
    for (let i = a; i < b; i++) {
      const f = Uint8Array.from((await rd.frame(i))!), src = toPlanar(f, w, h, w, h), O = new Uint16Array(w * 4 * h * 4 * 4)
      for (let ty = 0; ty < h; ty += TS) for (let tx = 0; tx < w; tx += TS) { if (signal?.aborted) throw new Error('Annulé'); const x0 = Math.max(0, tx - PAD), y0 = Math.max(0, ty - PAD), x1 = Math.min(w, tx + TS + PAD), y1 = Math.min(h, ty + TS + PAD), tw = x1 - x0, th = y1 - y0, t = new Float32Array(tw * th * 3); for (let c = 0; c < 3; c++) for (let y = 0; y < th; y++) t.set(src.subarray(c * w * h + (y0 + y) * w + x0, c * w * h + (y0 + y) * w + x1), c * tw * th + y * tw); const o = (await s.run({ [inN]: F(t, [1, 3, th, tw]) }))[outN].data as Float32Array; for (let y = ty * 4; y < Math.min(h, ty + TS) * 4; y++) for (let x = tx * 4; x < Math.min(w, tx + TS) * 4; x++) { const q = (y - y0 * 4) * tw * 4 + x - x0 * 4, k = (y * w * 4 + x) * 4; for (let c = 0; c < 3; c++) O[k + c] = Math.min(1, Math.max(0, o[c * tw * th * 16 + q])) * 65535; O[k + 3] = 65535 } }
      await wr.write(new Uint8Array(O.buffer)); onP(0.1 + 0.9 * (i - a + 1) / (b - a), `Agrandissement ${i - a + 1}/${b - a} (${backend()})`)
    } await wr.end()
  } catch (e) { wr.abort(); throw e } finally { rd.close() }
  return { from: img ? 0 : a / m.fps, width: ow, height: oh }
}

/** Retrouve la caméra d'un plan filmé : suit des centaines de points du décor, puis calcule la place de la caméra à chaque image. `matte` : sujets mobiles à ne pas suivre. */
export async function solve(m: Media, r: Range, o: { focal?: number; sensor: number; /** Zones à ne pas suivre : gauche, haut, droite, bas, de 0 à 1. */ zones?: number[][]; matte?: { path: string; from: number; to: number; fps: number; width: number; height: number } }, onP: P, signal?: AbortSignal) {
  const [a, b] = frames(m, r), n = b - a, k = Math.min(1, 1280 / Math.max(m.width, m.height)), w = even(m.width * k), h = even(m.height * k); if (n < 8) throw new Error('Il faut au moins huit images pour retrouver la caméra.'); if (n > 3000) throw new Error('Plan trop long : retrouvez la caméra sur deux minutes au plus, en coupant le plan ou en donnant from et to.')
  const abort = () => { if (signal?.aborted) throw new Error('Annulé') }, rd = mediaReader(m, (await probe(m.path)).video!.pix, { w, h, fmt: 'rgb24' }), mw = 160, mh = Math.max(2, Math.round(160 * h / w)), mm = o.matte, mr = mm && mediaReader({ path: mm.path, fps: mm.fps, kind: mm.fps < 0.01 ? 'image' : 'video', width: mm.width, height: mm.height, colorTags: { matrix: 'bt709', range: 'tv' } } as any, 'yuv420p', { w: mw, h: mh, fmt: 'rgb24' }), masks: (Uint8Array | null)[] = []
  const Z = o.zones ?? [], T = new Follower(480, mm || Z.length ? (x, y, f) => { if (Z.some(z => x >= z[0] && x <= z[2] && y >= z[1] && y <= z[3])) return true; const d = masks[f]; if (!d) return false; const X = Math.floor(x * mw), Y = Math.floor(y * mh); for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const p = X + i, q = Y + j; if (p >= 0 && q >= 0 && p < mw && q < mh && d[(q * mw + p) * 3] > 40) return true } return false } : undefined); let gray: ReturnType<typeof contrast> | undefined
  try { for (let i = 0; i < n; i++) { abort(); const d = await rd.frame(a + i); if (!d) throw new Error('Une image du plan est illisible.'); if (mr) { const t = Math.round(((a + i) / m.fps - mm!.from) * mm!.fps), q = t >= 0 && (mm!.fps < 0.01 || t < Math.round((mm!.to - mm!.from) * mm!.fps)) ? await mr.frame(mm!.fps < 0.01 ? 0 : t) : null; masks[i] = q ? Uint8Array.from(q) : null } gray ??= contrast(d, w, h); T.push(gray(d)); onP(0.5 * (i + 1) / n, `Points du décor ${i + 1}/${n}`) } } finally { rd.close(); mr?.close() }
  const s = solveTracks(T.tracks, n, m.width / m.height, { focal: o.focal ? o.focal / o.sensor : undefined, onP: (f, t) => onP(0.5 + 0.5 * f, t), abort }); onP(1); return { ...s, from: a / m.fps, fps: m.fps, focal: s.F * o.sensor / 2, sensor: o.sensor, frames: n }
}
