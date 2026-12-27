// Voix de Contrechamp : synthèse sur la machine (Supertonic 3, Supertone, OpenRAIL-M), sans dépendre des voix installées dans le système.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as ort from 'onnxruntime-node'

export const SPEAKS = ['en', 'ko', 'ja', 'ar', 'bg', 'cs', 'da', 'de', 'el', 'es', 'et', 'fi', 'fr', 'hi', 'hr', 'hu', 'id', 'it', 'lt', 'lv', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'tr', 'uk', 'vi']
interface Net { dp: ort.InferenceSession; te: ort.InferenceSession; ve: ort.InferenceSession; vo: ort.InferenceSession; index: number[]; rate: number; chunk: number; dim: number; dir: string; voices: Map<string, { ttl: ort.Tensor; dp: ort.Tensor }> }
let net: Promise<Net> | undefined
export function open(dir: string): Promise<Net> {
  net ??= (async () => {
    const o = { logSeverityLevel: 3 as const, executionProviders: ['cpu'], intraOpNumThreads: Math.max(1, Math.ceil(os.cpus().length / 2)) }, s = (f: string) => ort.InferenceSession.create(path.join(dir, f), o), j = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
    const [dp, te, ve, vo] = await Promise.all(['duration_predictor.onnx', 'text_encoder.onnx', 'vector_estimator.onnx', 'vocoder.onnx'].map(s)), c = j('tts.json')
    return { dp, te, ve, vo, index: j('unicode_indexer.json'), rate: c.ae.sample_rate, chunk: c.ae.base_chunk_size * c.ttl.chunk_compress_factor, dim: c.ttl.latent_dim * c.ttl.chunk_compress_factor, dir, voices: new Map() }
  })(); net.catch(() => { net = undefined }); return net
}
function voice(n: Net, id: string) {
  let v = n.voices.get(id); if (!v) { const j = JSON.parse(fs.readFileSync(path.join(n.dir, `${id}.json`), 'utf8')), t = (x: any) => new ort.Tensor('float32', Float32Array.from(x.data.flat(Infinity)), x.dims); n.voices.set(id, v = { ttl: t(j.style_ttl), dp: t(j.style_dp) }) } return v
}
/** Une phrase vers du son mono. Le bruit de départ est fixe : la même phrase sonne toujours pareil. */
export async function speak(n: Net, text: string, lang: string, id: string, speed = 1.1, steps = 6): Promise<{ wav: Float32Array; rate: number }> {
  let s = text.normalize('NFKD').replace(/\p{Extended_Pictographic}/gu, '').replace(/[–‑—]/g, '-').replace(/[“”«»]/g, '"').replace(/[‘’´`]/g, "'").replace(/[_[\]|/#→←]/g, ' ').replace(/[♥☆♡©\\]/g, '').replace(/"\s*([^"]*?)\s*"/g, '"$1"').replace(/ ([,.!?;:])/g, '$1').replace(/\s+/g, ' ').trim(); if (!/[\p{L}\p{N}]/u.test(s)) return { wav: new Float32Array(0), rate: n.rate }
  if (!/[.!?;:,'")\]}…]$/.test(s)) s += '.'; s = `<${lang}>${s}</${lang}>`
  const v = voice(n, id), ids = new ort.Tensor('int64', BigInt64Array.from([...s].map(c => BigInt(n.index[c.charCodeAt(0)] ?? 0))), [1, [...s].length]), one = (k: number) => new ort.Tensor('float32', new Float32Array(k).fill(1), [1, 1, k]), mask = one(ids.dims[1])
  const dur = (await n.dp.run({ text_ids: ids, style_dp: v.dp, text_mask: mask })).duration.data[0] as number / speed, emb = (await n.te.run({ text_ids: ids, style_ttl: v.ttl, text_mask: mask })).text_emb, T = Math.max(1, Math.ceil(dur * n.rate / n.chunk)), lm = one(T), x = new Float32Array(n.dim * T); let r = 12345
  const rnd = () => { r = (r + 0x6d2b79f5) | 0; let t = Math.imul(r ^ (r >>> 15), 1 | r); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }; for (let i = 0; i < x.length; i++) x[i] = Math.sqrt(-2 * Math.log(Math.max(1e-10, rnd()))) * Math.cos(2 * Math.PI * rnd())
  let z: ort.Tensor = new ort.Tensor('float32', x, [1, n.dim, T]); const f = (k: number) => new ort.Tensor('float32', [k], [1]); for (let i = 0; i < steps; i++) z = (await n.ve.run({ noisy_latent: z, text_emb: emb, style_ttl: v.ttl, text_mask: mask, latent_mask: lm, total_step: f(steps), current_step: f(i) })).denoised_latent as ort.Tensor
  return { wav: (await n.vo.run({ latent: z })).wav_tts.data as Float32Array, rate: n.rate }
}
