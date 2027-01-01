// Fiches de plans, calculées sur la machine : une lecture rapide du rush, un détecteur de visages, et au besoin des vecteurs d'image et des voix.
import fs from 'node:fs/promises'
import * as ort from 'onnxruntime-node'
import path from 'node:path'
import type { Card } from '../src/core/cards'
import { cardsOf, motion, type Face, type Tick } from '../src/core/shots'
import type { Media, MediaAnalysis } from '../src/core/types'
import { normal } from '../src/core/vectors'
import * as E from './embed'
import type { Readable } from 'node:stream'
import { labelsOf, LABELS, together } from '../src/core/labels'
import { cached, calm, decoding, levels, once, probe, run, SCENES, scenesOf, voiceTrack } from './ffmpeg'
import { aside, ensure, session } from './vision'

type P = (f: number, m?: string) => void
const FPS = 5, W = 160, H = 90, FACE = 640
/** Lit des images brutes d'une taille connue, une par une, sans garder le film en mémoire. */
async function frames(args: string[], size: number, each: (b: Buffer, i: number) => void | Promise<void>, signal?: AbortSignal) {
  let buf: Buffer = Buffer.alloc(0), n = 0, chain: Promise<void> = Promise.resolve(), err: any; await run([...args, '-f', 'rawvideo', '-'], { signal, nice: 10, onStdout: b => { buf = buf.length ? Buffer.concat([buf, b]) : b; while (buf.length >= size) { const f = Buffer.from(buf.subarray(0, size)), i = n++; buf = buf.subarray(size); chain = chain.then(() => { if (!err) return each(f, i) }).catch(e => { err = e }) } } }); await chain; if (err) throw err; return n
}
const src = (m: Media) => m.proxy && !m.hasAlpha ? m.proxy : m.path
/** Images brutes d'une sortie de FFmpeg, une par une. Quand le calcul prend du retard la lecture attend : une heure de rush ne s'entasse pas en mémoire. */
function feed(st: Readable, size: number, each: (b: Buffer, i: number) => void | Promise<void>, ahead = 8): Promise<number> {
  return new Promise((ok, no) => {
    let cur = Buffer.allocUnsafe(size), at = 0, n = 0, busy = false, over = false; const q: Buffer[] = []
    const turn = async () => { if (busy) return; busy = true; try { while (q.length) { const b = q.shift()!; await each(b, n++); if (q.length < ahead / 2 && st.isPaused()) st.resume() } if (over) ok(n) } catch (e) { q.length = 0; st.resume(); st.removeAllListeners('data'); st.on('data', () => {}); no(e) } finally { busy = false } }
    st.on('data', (d: Buffer) => { for (let o = 0; o < d.length;) { const k = d.copy(cur, at, o); o += k; at += k; if (at === size) { q.push(cur); cur = Buffer.allocUnsafe(size); at = 0 } } if (q.length >= ahead) st.pause(); void turn() })
    st.on('end', () => { over = true; void turn() }); st.on('error', no)
  })
}
/** Une chose à tirer des images d'un rush. `start` repart de zéro, pour qu'une seconde tentative ne garde rien de la première. */
interface Out { vf: string; size?: number; start?: () => (b: Buffer, i: number) => void | Promise<void>; /** Fichier écrit par FFmpeg. */ file?: string[]; /** Lit le journal. */ log?: (e: string) => void }
/** Décode le rush une seule fois pour toutes ces sorties : le décodage coûte bien plus que les mesures. */
async function sweep(file: string, outs: Out[], pre: string[], signal?: AbortSignal, nice = 10) {
  const n = outs.length, waits: Promise<number>[] = [], pipes = outs.filter(o => o.size), args = [...pre, '-i', file, '-an', '-sn', '-filter_complex', `[0:v:0]${n > 1 ? `split=${n}${outs.map((_, i) => `[i${i}]`).join('')};` : ''}${outs.map((o, i) => `${n > 1 ? `[i${i}]` : ''}${o.vf}[o${i}]`).join(';')}`]
  outs.forEach((o, i) => args.push('-map', `[o${i}]`, ...(o.size ? ['-f', 'rawvideo', `pipe:${3 + pipes.indexOf(o)}`] : o.file ?? ['-f', 'null', '-'])))
  const stop = new AbortController(), off = () => stop.abort(); signal?.addEventListener('abort', off, { once: true }); if (signal?.aborted) off()
  try { const go = run(['-y', ...args], { signal: stop.signal, nice, pipes: pipes.map(o => st => { const w = feed(st, o.size!, o.start!()); w.catch(off); waits.push(w) }) }), done = Promise.all([go, ...waits]); const [log] = await done.catch(async e => { off(); await go.catch(() => {}); throw e }); for (const o of outs) o.log?.(log as string) } finally { signal?.removeEventListener('abort', off) }
}
/** Une seule lecture, sur la puce vidéo si elle sait faire ; sinon sur le processeur ; sinon une lecture par sortie, pour un FFmpeg ou un système qui refuserait les sorties multiples. */
async function sweepAll(m: Media, outs: Out[], signal?: AbortSignal, nice?: number) {
  const f = src(m), v = (await probe(f)).video, dec = v ? decoding(v.codec, v.pix, v.width, v.height) : []
  for (const pre of dec.length ? [dec, []] : [[]]) try { return await sweep(f, outs, pre, signal, nice) } catch (e) { if (signal?.aborted) throw new Error('Annulé'); if (!pre.length && outs.length < 2) throw e }
  for (const o of outs) await sweep(f, [o], [], signal, nice)
}
/** Mesures de mouvement, de lumière et de netteté, cinq fois par seconde. */
const tickOut = (m: Media, out: Tick[], p: P): Out => ({ vf: `fps=${FPS},scale=${W}:${H}:flags=area,format=rgb24`, size: W * H * 3, start: () => {
  out.length = 0; let last: Float32Array | undefined; const total = Math.max(1, m.duration * FPS)
  return (b, i) => {
    const g = new Float32Array(W * H); let l = 0, clip = 0, r = 0, bl = 0; for (let k = 0, q = 0; k < g.length; k++, q += 3) { const y = 0.2126 * b[q] + 0.7152 * b[q + 1] + 0.0722 * b[q + 2]; g[k] = y; l += y; r += b[q]; bl += b[q + 2]; if (y > 250 || y < 4) clip++ }
    // Netteté : force des détails fins, rapportée au contraste, pour ne pas prendre un ciel pour un flou.
    let lap = 0, vr = 0; const mean = l / g.length; for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const o = y * W + x; lap += Math.abs(4 * g[o] - g[o - 1] - g[o + 1] - g[o - W] - g[o + W]); vr += (g[o] - mean) ** 2 }
    let diff = 0; if (last) for (let k = 0; k < g.length; k++) diff += Math.abs(g[k] - last[k]); const d = last ? motion(last, g, W, H) : { dx: 0, dy: 0, zoom: 0, roll: 0, fit: 1 }
    out.push({ t: i / FPS, luma: mean / 255, clip: clip / g.length, warm: (r - bl) / g.length / 255, sharp: Math.min(1, lap / g.length / (4 + Math.sqrt(vr / g.length))), diff: diff / g.length / 255, dx: d.dx * FPS, dy: d.dy * FPS, zoom: d.zoom * FPS, roll: d.roll * FPS, fit: d.fit }); last = g; p(Math.min(0.99, i / total), 'Lecture des plans')
  } } })
/** YuNet : visages et cinq points chacun, sur une image carrée de 640 pixels. */
export async function detect(s: ort.InferenceSession, rgb: Buffer | Uint8Array, w: number, h: number): Promise<Omit<Face, 't'>[]> {
  const x = new Float32Array(3 * FACE * FACE), N = FACE * FACE; for (let y = 0; y < h; y++) for (let k = 0; k < w; k++) { const o = (y * w + k) * 3, d = y * FACE + k; x[d] = rgb[o + 2]; x[N + d] = rgb[o + 1]; x[2 * N + d] = rgb[o] }
  const r = await s.run({ input: new ort.Tensor('float32', x, [1, 3, FACE, FACE]) }), l: Omit<Face, 't'>[] = []
  for (const st of [8, 16, 32]) { const n = FACE / st, c = r[`cls_${st}`].data as Float32Array, o = r[`obj_${st}`].data as Float32Array, b = r[`bbox_${st}`].data as Float32Array, k = r[`kps_${st}`].data as Float32Array
    for (let i = 0; i < n * n; i++) { const score = Math.sqrt(Math.max(0, Math.min(1, c[i])) * Math.max(0, Math.min(1, o[i]))); if (score < 0.7) continue; const X = i % n, Y = Math.floor(i / n), fw = Math.exp(b[i * 4 + 2]) * st, fh = Math.exp(b[i * 4 + 3]) * st, cx = (X + b[i * 4]) * st, cy = (Y + b[i * 4 + 1]) * st, q = (j: number) => [(k[i * 10 + j * 2] + X) * st, (k[i * 10 + j * 2 + 1] + Y) * st], [e1, e2, no] = [q(0), q(1), q(2)]
      // De face, le nez tombe entre les yeux ; de profil, il passe du côté où la personne regarde.
      l.push({ x: (cx - fw / 2) / w, y: (cy - fh / 2) / h, w: fw / w, h: fh / h, score, yaw: Math.max(-1.5, Math.min(1.5, (no[0] - (e1[0] + e2[0]) / 2) / Math.max(fw * 0.22, Math.abs(e2[0] - e1[0])))) }) } }
  l.sort((a, b) => b.score - a.score); const keep: typeof l = []; for (const f of l) if (!keep.some(k => { const ix = Math.max(0, Math.min(f.x + f.w, k.x + k.w) - Math.max(f.x, k.x)), iy = Math.max(0, Math.min(f.y + f.h, k.y + k.h) - Math.max(f.y, k.y)), i = ix * iy; return i / (f.w * f.h + k.w * k.h - i) > 0.3 })) keep.push(f); return keep
}
const pace = (m: Media) => m.duration > 1800 ? 2 : 1
const faceOut = (m: Media, s: ort.InferenceSession, out: Face[]): Out => {
  const a = m.width / m.height, w = a >= 1 ? FACE : Math.round(FACE * a / 2) * 2, h = a >= 1 ? Math.round(FACE / a / 2) * 2 : FACE, every = pace(m)
  return { vf: `fps=1/${every}:start_time=0:round=down,scale=${w}:${h},format=rgb24`, size: w * h * 3, start: () => { out.length = 0; return async (b, i) => { for (const f of await detect(s, b, w, h)) out.push({ t: i * every + every / 2, ...f }) } } }
}
/** Petites images gardées en cache, une par seconde : le contenu se lira sans rouvrir le rush. */
const smallOut = (m: Media, file: string): Out => ({ vf: `select='isnan(prev_selected_t)+gte(t-prev_selected_t\\,${pace(m) - 0.02})',scale=${E.SIZE}:${E.SIZE}:flags=bicubic,format=yuvj444p`, file: ['-fps_mode', 'passthrough', '-c:v', 'mjpeg', '-q:v', '2', '-f', 'matroska', file] })
const small = (m: Media) => cached(m.path, 'images1', '.mkv')
export interface Seen { cards: Card[]; vectors?: string; analysis?: MediaAnalysis }
/** Vecteurs d'image : un par fiche courte, un toutes les cinq secondes dans une longue. Gardés dans un fichier à côté des copies de travail. */
async function vectors(m: Media, cards: Card[], p: P, signal?: AbortSignal, nice = 10): Promise<string> {
  return once(cached(m.path, 'vecteurs2-' + E.VERSION.image, '.bin'), async tmp => {
    const S = E.SIZE, N = S * S * 3, spans = cards.flatMap(c => { const n = m.kind === 'image' ? 1 : Math.max(1, Math.round((c.to - c.from) / 5)); return Array.from({ length: n }, (_, i) => ({ c, t: m.kind === 'image' ? 0 : c.from + (c.to - c.from) * (i + 0.5) / n })) }), at = spans.map(x => x.t), px: (Uint8Array | undefined)[] = at.map(() => undefined)
    // Les petites images de la première lecture suffisent presque toujours ; un plan plus court que leur écart se cherche dans le rush.
    if (m.kind !== 'image' && await fs.stat(small(m)).catch(() => null)) try {
      const times = [...(await run(['-i', small(m), '-an', '-vf', 'showinfo=checksum=0', '-c', 'rawvideo', '-f', 'null', '-'], { signal, nice })).matchAll(/ pts_time:\s*([\d.]+)/g)].map(x => +x[1]), want = new Map<number, number[]>()
      spans.forEach(({ c, t }, i) => { let b = -1; times.forEach((x, k) => { if (x >= c.from + 0.04 && x <= c.to - 0.04 && Math.abs(x - t) <= pace(m) && (b < 0 || Math.abs(x - t) < Math.abs(times[b] - t))) b = k }); if (b >= 0) { at[i] = times[b]; want.set(b, [...(want.get(b) ?? []), i]) } })
      if (want.size) await frames(['-i', small(m), '-an', '-vf', 'format=rgb24', '-fps_mode', 'passthrough'], N, (b, k) => { for (const i of want.get(k) ?? []) px[i] = b }, signal)
    } catch (e) { if (signal?.aborted) throw e }
    const vs: Float32Array[] = []
    for (let i = 0; i < at.length; i += 8) {
      if (nice >= 12) await calm(signal); if (signal?.aborted) throw new Error('Annulé'); const part = at.slice(i, i + 8), all = new Uint8Array(part.length * N)
      await Promise.all(part.map(async (t, k) => { const got = px[i + k]; if (got) { all.set(got, k * N); px[i + k] = undefined } else await frames([...(m.kind === 'image' ? [] : ['-ss', t.toFixed(3)]), '-i', src(m), '-an', '-frames:v', '1', '-vf', `scale=${S}:${S}:flags=bicubic,format=rgb24`], N, b => { all.set(b, k * N) }, signal) })); vs.push(...await E.images(all)); p(i / at.length, 'Lecture du contenu des images')
    }
    const d = vs[0]?.length ?? 0, head = new Uint32Array([at.length, d]), o = Buffer.concat([Buffer.from(head.buffer), Buffer.from(new Float32Array(at).buffer), ...vs.map(v => Buffer.from(v.buffer, v.byteOffset, v.byteLength))]); await fs.writeFile(tmp, o)
  })
}
export async function readVectors(file: string) { const b = await fs.readFile(file), a = b.buffer.slice(b.byteOffset, b.byteOffset + b.length), [n, d] = new Uint32Array(a, 0, 2); return { at: new Float32Array(a, 8, n), v: Array.from({ length: n }, (_, i) => new Float32Array(a, 8 + n * 4 + i * d * 4, d)) } }
/** Ce que montrent les images, parmi les mots de tournage connus. */
async function labelled(cards: Card[], file: string): Promise<Card[]> {
  const T = await E.phrases(LABELS.map(l => l.say)), { at, v } = await readVectors(file), found = v.map(x => labelsOf(T.map(t => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * t[i]; return s })))
  return cards.map(c => { const l = together(found.filter((_, i) => c.from === c.to || at[i] >= c.from - 0.05 && at[i] <= c.to + 0.05)); return { ...c, seen: l } })
}
/** Lit un rush : une seule lecture donne les changements de plan, les mouvements, la lumière, les visages et les petites images ; le son se mesure en même temps. Sans `cuts`, les coupes trouvées sont rendues dans `analysis`. */
export async function see(m: Media, cuts: number[] | undefined, o: { vectors?: boolean; models: string; /** Lecture de fond : elle s'efface devant la lecture du film et l'export. */ quiet?: boolean }, p: P, signal?: AbortSignal): Promise<Seen> {
  E.setDir(o.models + '/recherche'); if (m.kind === 'image') { const cards: Card[] = [{ from: 0, to: 0, v: 1 }]; if (!o.vectors) return { cards }; const f = await vectors(m, cards, p, signal, o.quiet ? 12 : 10); return { cards: await labelled(cards, f), vectors: f } }
  const nice = o.quiet ? 12 : 10, sound = cached(m.path, 'analysis2', '.json'), json = async (f: string) => JSON.parse(await fs.readFile(f, 'utf8'))
  const file = await once(cached(m.path, 'fiches1', '.json'), async tmp => {
    const known: MediaAnalysis | undefined = cuts ? { scenes: cuts } : await json(sound).catch(() => undefined), dir = await ensure('faces', p, signal), s = await aside(path.join(dir, 'model.onnx')), ticks: Tick[] = [], found: Face[] = [], a: MediaAnalysis = {}, pics = small(m), part = pics.replace('.mkv', `.${process.pid}.part.mkv`), keep = !await fs.stat(pics).catch(() => null)
    try {
      await Promise.all([sweepAll(m, [tickOut(m, ticks, (x, l) => p(x * 0.98, l)), faceOut(m, s, found), ...(known?.scenes ? [] : [{ vf: SCENES, log: (e: string) => { a.scenes = scenesOf(e) } }]), ...(keep ? [smallOut(m, part)] : [])], signal, nice), !known && m.hasAudio && levels(m, signal, nice).then(x => { Object.assign(a, x) })])
      if (keep) await fs.rename(part, pics).catch(() => {}); if (!known) await once(sound, t => fs.writeFile(t, JSON.stringify(a))); await fs.writeFile(tmp, JSON.stringify(cardsOf(ticks, found, known?.scenes ?? a.scenes ?? [], m.duration, FPS)))
    } finally { await fs.rm(part, { force: true }) }
  })
  const cards: Card[] = await json(file), analysis = await json(sound).catch(() => undefined); if (!o.vectors) return { cards, analysis }; const f = await vectors(m, cards, p, signal, nice); return { cards: await labelled(cards, f), analysis, vectors: f }
}
/** Cherche dans les vecteurs de plusieurs rushes : par une phrase, ou par ressemblance avec une image. */
export async function rank(a: { files: { media: string; file: string }[]; text?: string; like?: { file: string; t: number }; pairs?: [string, string][]; models: string }) {
  E.setDir(a.models + '/recherche'); const dot = (x: Float32Array, y: Float32Array) => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * y[i]; return s }; let q: Float32Array | undefined
  if (a.text) q = await E.sentence(a.text); else if (a.like) { const l = await readVectors(a.like.file); let b = 0; l.at.forEach((t, i) => { if (Math.abs(t - a.like!.t) < Math.abs(l.at[b] - a.like!.t)) b = i }); q = l.v[b] }
  const pq = await Promise.all((a.pairs ?? []).map(async ([x, y]) => [await E.sentence(x), await E.sentence(y)] as const)), out: { media: string; t: number; score: number; pairs?: number[] }[] = []
  for (const f of a.files) { const l = await readVectors(f.file).catch(() => null); l?.v.forEach((v, i) => out.push({ media: f.media, t: l.at[i], score: q ? dot(q, v) : 0, ...(pq.length ? { pairs: pq.map(([x, y]) => dot(x, v) - dot(y, v)) } : {}) })) } return out
}

// ——— Voix : qui parle, dans un rush et d'un rush à l'autre
/** Énergies en 80 bandes, comme à l'entraînement du modèle : trames de 25 ms toutes les 10 ms, fenêtre de Hamming, moyenne retirée. */
export function fbank(x: Float32Array): { d: Float32Array; n: number } {
  const L = 400, S = 160, N = 512, B = 80, n = Math.max(0, Math.floor((x.length - L) / S) + 1), out = new Float32Array(n * B), win = Float32Array.from({ length: L }, (_, i) => 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (L - 1))), mel = (f: number) => 1127 * Math.log(1 + f / 700), lo = mel(20), hi = mel(8000), step = (hi - lo) / (B + 1), bank: [number, number[]][] = []
  for (let b = 0; b < B; b++) { const l = lo + b * step, c = l + step, r = c + step, w: number[] = []; let first = -1; for (let i = 0; i < N / 2; i++) { const m = mel(i * 16000 / N); if (m > l && m < r) { if (first < 0) first = i; w.push(m <= c ? (m - l) / step : (r - m) / step) } } bank.push([Math.max(0, first), w]) }
  const cos = new Float32Array(N), sin = new Float32Array(N); for (let i = 0; i < N; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = Math.sin(2 * Math.PI * i / N) }
  const re = new Float32Array(N), im = new Float32Array(N); for (let f = 0; f < n; f++) {
    re.fill(0); im.fill(0); let m = 0; for (let i = 0; i < L; i++) m += x[f * S + i]; m /= L; for (let i = L - 1; i >= 0; i--) { const v = (x[f * S + i] - m) * 32768, p = (x[f * S + Math.max(0, i - 1)] - m) * 32768; re[i] = (v - 0.97 * p) * win[i] }
    for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t } } for (let s = 2; s <= N; s <<= 1) { const h = s >> 1, k = N / s; for (let i = 0; i < N; i += s) for (let j = 0; j < h; j++) { const a = i + j, b = a + h, wr = cos[j * k], wi = -sin[j * k], tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr; re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti } }
    for (let b = 0; b < B; b++) { const [o, w] = bank[b]; let e = 0; for (let i = 0; i < w.length; i++) { const k = o + i; e += w[i] * (re[k] * re[k] + im[k] * im[k]) } out[f * B + b] = Math.log(Math.max(1.1920929e-7, e)) }
  }
  for (let b = 0; b < B; b++) { let m = 0; for (let f = 0; f < n; f++) m += out[f * B + b]; m /= n; for (let f = 0; f < n; f++) out[f * B + b] -= m } return { d: out, n }
}
export interface Voice { id: string; seconds: number; /** Empreinte, pour reconnaître la même personne dans un autre rush. */ print: number[]; turns: { t: number; d: number }[] }
/** Regroupe les passages parlés par voix. `speech` : passages de parole en secondes. */
export async function voices(m: Media, speech: { t: number; d: number }[], p: P, signal?: AbortSignal): Promise<Voice[]> {
  const dir = await ensure('speakers', p, signal), s = await session(path.join(dir, 'model.onnx')), raw = await fs.readFile(m.pcm ?? await voiceTrack(m.path, signal)), st = new Float32Array(raw.buffer, raw.byteOffset, raw.length >> 2), n = st.length >> 1, mono = m.pcm ? new Float32Array(Math.floor(n / 3)) : st; if (m.pcm) for (let i = 1; i < mono.length - 1; i++) { let v = 0; for (let k = -2; k <= 2; k++) { const o = i * 3 + k; v += (st[o * 2] + st[o * 2 + 1]) * (3 - Math.abs(k)) } mono[i] = v / 18 }
  // Fenêtres de deux secondes ; les passages voisins de moins d'une demi-seconde se rejoignent.
  const spans: { t: number; d: number }[] = []; for (const x of [...speech].sort((a, b) => a.t - b.t)) { const l = spans[spans.length - 1]; if (l && x.t - l.t - l.d < 0.35) l.d = Math.max(l.d, x.t + x.d - l.t); else spans.push({ ...x }) }
  const win: { t: number; d: number; v: Float32Array }[] = [], jobs = spans.flatMap(x => x.d < 0.7 ? [] : x.d <= 2.4 ? [x] : Array.from({ length: Math.ceil((x.d - 2) / 1) + 1 }, (_, i) => ({ t: Math.min(x.t + i, x.t + x.d - 2), d: 2 }))); if (!jobs.length) return []
  for (const [i, j] of jobs.entries()) { if (signal?.aborted) throw new Error('Annulé'); const a = Math.floor(j.t * 16000), { d, n } = fbank(mono.subarray(a, a + Math.floor(j.d * 16000))); if (n < 20) continue; const r = await s.run({ input_features: new ort.Tensor('float32', d, [1, n, 80]) }); win.push({ ...j, v: normal(r.last_hidden_state.data as Float32Array) }); p(i / jobs.length, 'Reconnaissance des voix') }
  const g = cluster(win.map(w => w.v), 0.45), out: Voice[] = g.map((ids, k) => { const v = mean(ids.map(i => win[i].v)); return { id: String.fromCharCode(65 + k), print: [...v].map(x => +x.toFixed(4)), seconds: 0, turns: [] } }), who = new Map<number, number>(); g.forEach((ids, k) => ids.forEach(i => who.set(i, k)))
  // Chaque dixième de seconde va à la voix de la fenêtre dont le centre est le plus proche.
  for (const x of spans) { let cur = -1, t0 = x.t; const end = x.t + x.d, close = (t: number) => { if (cur >= 0 && t - t0 > 0.05) out[cur].turns.push({ t: +t0.toFixed(2), d: +(t - t0).toFixed(2) }) }; for (let t = x.t; t < end; t += 0.1) { let b = -1, bd = 1e9; win.forEach((w, i) => { const d = Math.abs(w.t + w.d / 2 - t); if (t >= w.t - 1 && t <= w.t + w.d + 1 && d < bd) { bd = d; b = i } }); const k = b < 0 ? cur : who.get(b)!; if (k !== cur) { close(t); cur = k; t0 = t } } close(end) }
  for (const v of out) v.seconds = +v.turns.reduce((s, t) => s + t.d, 0).toFixed(1); return out.filter(v => v.seconds > 0.6).sort((a, b) => b.seconds - a.seconds).map((v, i) => ({ ...v, id: String.fromCharCode(65 + i) }))
}
const mean = (l: Float32Array[]) => { const o = new Float32Array(l[0].length); for (const v of l) for (let i = 0; i < o.length; i++) o[i] += v[i]; return normal(o) }
/** Regroupement ascendant, lien moyen : deux groupes se rejoignent tant que leurs voix se ressemblent plus que le seuil. */
export function cluster(v: Float32Array[], min: number): number[][] {
  // Au-delà de 400 fenêtres, un premier passage réunit les voisines les plus proches : le coût reste borné sur un long entretien.
  let g: { ids: number[]; c: Float32Array }[] = []; const dot = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }
  for (let i = 0; i < v.length; i++) { if (v.length > 400) { let b = -1, bs = 0.72; g.forEach((x, k) => { const s = dot(x.c, v[i]); if (s > bs) { bs = s; b = k } }); if (b >= 0) { g[b].ids.push(i); g[b].c = mean(g[b].ids.slice(-60).map(k => v[k])); continue } } g.push({ ids: [i], c: v[i] }) }
  const S = g.map(a => g.map(b => dot(a.c, b.c))); let on = g.map((_, i) => i); while (on.length > 1) { let b = min, x = -1, y = -1; for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) if (S[on[i]][on[j]] > b) { b = S[on[i]][on[j]]; x = on[i]; y = on[j] } if (x < 0) break; const nx = g[x].ids.length, ny = g[y].ids.length; for (const k of on) S[x][k] = S[k][x] = (S[x][k] * nx + S[y][k] * ny) / (nx + ny); g[x].ids.push(...g[y].ids); on = on.filter(k => k !== y) }
  return on.map(i => g[i].ids).sort((a, b) => b.length - a.length)
}
