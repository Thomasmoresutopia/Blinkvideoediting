// Reconnaissance vocale locale (Whisper), pour les commandes comme pour la transcription des rushes.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as ort from 'onnxruntime-node'
import type { Transcript, Word } from '../src/core/types'
import { ensure } from './vision'

export const SIZES: Record<string, { repo: string; rev: string; mb: number; label: string }> = {
  base: { repo: 'onnx-community/whisper-base_timestamped', rev: '608c49e61301901684bc36cac8f74b95ff6b5a8e', mb: 80, label: 'Rapide' },
  small: { repo: 'onnx-community/whisper-small_timestamped', rev: '65caa70f294b46e1c33ff820aae6b16d048ab818', mb: 250, label: 'Équilibré' },
  turbo: { repo: 'onnx-community/whisper-large-v3-turbo_timestamped', rev: 'b3f77bf9a8c4d5ea3415827033d1ffea7955fd9a', mb: 760, label: 'Le plus précis' },
}
export const autoSize = () => os.cpus().length >= 8 && os.totalmem() > 15e9 ? 'turbo' : os.cpus().length >= 4 ? 'small' : 'base'
const pipes = new Map<string, Promise<any>>()
let dir = ''
export const setSpeechDir = (d: string) => { dir = d }
export function load(size: string, onP: (f: number, m?: string) => void = () => {}) {
  const S = SIZES[size] ?? SIZES.small; let p = pipes.get(size); if (p) return p
  p = (async () => {
    const { pipeline, env } = await import('@huggingface/transformers'); env.cacheDir = dir; env.allowLocalModels = false
    const got = new Map<string, number>(), progress_callback = (e: any) => { if (e.status === 'progress') { got.set(e.file, e.loaded); onP(Math.min(0.98, [...got.values()].reduce((a, b) => a + b, 0) / (S.mb * 1e6)), `Téléchargement : reconnaissance vocale (${S.label.toLowerCase()})`) } }
    const mk = (device: any, dtype: any) => pipeline('automatic-speech-recognition', S.repo, { revision: S.rev, device, dtype, progress_callback, session_options: { enableMemPattern: false } })
    if (process.env.CONTRECHAMP_EP !== 'cpu') try { return await mk('webgpu', size === 'turbo' ? { encoder_model: 'q4', decoder_model_merged: 'q4' } : { encoder_model: 'fp32', decoder_model_merged: 'q4' }) } catch { /* pas de GPU */ }
    return mk('cpu', size === 'turbo' ? 'q4' : 'q8')
  })(); pipes.set(size, p); p.catch(() => pipes.delete(size)); return p
}
const junk = /^[\s.…,!?♪*\-–]*$|sous-titr(es|age).*(amara|radio-canada|st'? ?501|société)|merci d'avoir regardé|amara\.org|thanks? (you )?for watching|untertitel(ung)? (der|des|von)|abonnez-vous|don't forget to subscribe/i
let vad: Promise<ort.InferenceSession> | undefined
/** Probabilité de parole, une valeur toutes les 32 ms. Sur de la musique ou des bruitages, Whisper invente des phrases : on ne garde que les mots posés sur une vraie voix. */
export async function speech(a: Float32Array): Promise<Float32Array> {
  vad ??= ensure('vad').then(d => ort.InferenceSession.create(path.join(d, 'model.onnx'), { logSeverityLevel: 3, executionProviders: ['cpu'], intraOpNumThreads: 1 })); vad.catch(() => { vad = undefined })
  const s = await vad, n = Math.ceil(a.length / 512), out = new Float32Array(n), x = new Float32Array(576), sr = new ort.Tensor('int64', BigInt64Array.from([16000n]), []); let state: ort.Tensor = new ort.Tensor('float32', new Float32Array(256), [2, 1, 128])
  for (let i = 0; i < n; i++) { x.copyWithin(0, 512); x.fill(0, 64); x.set(a.subarray(i * 512, (i + 1) * 512), 64); const r = await s.run({ input: new ort.Tensor('float32', x.slice(), [1, 576]), state, sr }); out[i] = (r.output.data as Float32Array)[0]; state = r.stateN as ort.Tensor }
  return out
}
/** Une phrase est gardée si la moitié de ses mots au moins reposent sur une voix. */
export const voiced = (ws: Word[], voice: Float32Array | null, t0: number) => !voice || ws.filter(w => { let m = 0; for (let i = Math.max(0, Math.floor((w.t - t0 - 0.2) / 0.032)); i <= Math.min(voice.length - 1, Math.ceil((w.t - t0 + w.d + 0.2) / 0.032)); i++) m = Math.max(m, voice[i]); return m > 0.4 }).length * 2 >= ws.length
/** Bégaiement du modèle : le même mot en boucle n'est gardé qu'une fois. */
export function unloop(ws: Word[]): Word[] {
  const key = (w: Word) => w.w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), out: Word[] = []
  for (let i = 0; i < ws.length;) { let j = i + 1; while (j < ws.length && key(ws[j]) === key(ws[i])) j++; out.push(...ws.slice(i, j - i > 8 ? i + 1 : j)); i = j } return out
}
/** Whisper étire parfois les derniers mots au-delà du morceau écouté ; sans cela ils chevauchent la phrase suivante. */
export function fit(ws: Word[], end: number) { for (let i = ws.length - 1, lim = end; i >= 0; i--, lim -= 0.05) { const w = ws[i]; if (w.t + w.d <= lim) continue; const e = Math.min(lim, w.t + w.d); w.t = +Math.min(w.t, lim - 0.05).toFixed(3); w.d = +Math.max(0.04, e - w.t).toFixed(3) } return ws }
export async function dictate(pcm: Float32Array, size: string, language?: string): Promise<string> {
  let e = 0; for (const v of pcm) e += v * v; if (pcm.length < 4000 || Math.sqrt(e / pcm.length) < 0.0015) return ''
  const t = await load(size), l = language || [...await tongue(t, pcm).catch(() => new Map<string, number>())].sort((a, b) => b[1] - a[1])[0]?.[0], r = await t(pcm, { language: l || undefined, task: 'transcribe', chunk_length_s: 30, stride_length_s: 4 }), s = String(r.text ?? '').trim(); return junk.test(s) ? '' : s
}
/** Langue parlée, avec sa probabilité. Sans elle, la bibliothèque suppose l'anglais et *traduit* : un entretien français revenait en partie en anglais. */
export async function tongue(t: any, a: Float32Array): Promise<Map<string, number>> {
  const { Tensor } = await import('@huggingface/transformers'), G = t.model.generation_config; if (!G?.lang_to_id) return new Map()
  const { input_features } = await t.processor(a.subarray(0, 480000)), r = await t.model({ input_features, decoder_input_ids: new Tensor('int64', BigInt64Array.from([BigInt(G.decoder_start_token_id)]), [1, 1]) }), L = r.logits.data as Float32Array, e = Object.entries(G.lang_to_id as Record<string, number>).map(([l, i]) => [l.replace(/[<|>]/g, ''), L[i]] as const), top = Math.max(...e.map(v => v[1])), sum = e.reduce((q, v) => q + Math.exp(v[1] - top), 0)
  return new Map(e.map(([l, v]) => [l, Math.exp(v - top) / sum]))
}
/** Suit la langue d'un rush : décide sur les premiers passages parlés, puis revérifie de temps en temps, car un rush peut en contenir deux. */
export class Tongue {
  now = ''; private sum = new Map<string, number>(); private heard = 0; private since = 0
  /** Faut-il écouter la langue de ce passage ? */ get due() { return !this.now || this.heard < 3 && this.sure() < 0.8 || this.since >= 12 }
  private sure() { return (this.sum.get(this.now) ?? 0) / Math.max(1, this.heard) }
  hear(p: Map<string, number>) { if (!p.size) return; const [l, v] = [...p].sort((a, b) => b[1] - a[1])[0]; if (this.now && this.since >= 12 && l !== this.now) { if (v < 0.9) { this.since = 0; return } this.sum.clear(); this.heard = 0 } this.since = 0; this.heard++; for (const [k, x] of p) this.sum.set(k, (this.sum.get(k) ?? 0) + x); this.now = [...this.sum].sort((a, b) => b[1] - a[1])[0][0] }
  tick() { this.since++ }
}
/** Transcription longue, découpée sur les silences pour garder des temps de mots fiables. */
export async function transcribe(f32: string, size: string, language: string | undefined, onP: (f: number, m?: string) => void, signal?: AbortSignal): Promise<Transcript> {
  const t = await load(size, (f, m) => onP(f * 0.3, m)), fd = fs.openSync(f32, 'r'), N = fs.fstatSync(fd).size / 8, SR = 48000, segs: Transcript['segments'] = []; let pos = 0; const spoken = new Map<string, number>(), ear = new Tongue()
  const read = (a: number, n: number) => { const b = Buffer.alloc(n * 8); fs.readSync(fd, b, 0, b.length, a * 8); return new Float32Array(b.buffer, b.byteOffset, n * 2) }
  try {
    while (pos < N) {
      if (signal?.aborted) throw new Error('Annulé'); let n = Math.min(28 * SR, N - pos); const x = read(pos, n)
      if (n === 28 * SR) { let best = n, be = Infinity; for (let i = 20 * SR; i < n - 2400; i += 960) { let e = 0; for (let k = 0; k < 4800; k += 4) e += Math.abs(x[(i + k) * 2]) + Math.abs(x[(i + k) * 2 + 1]); if (e < be) { be = e; best = i + 2400 } } n = best }
      const m = Math.floor(n / 3), a = new Float32Array(m); let e = 0; for (let i = 0; i < m; i++) { const k = i * 6; a[i] = (x[k] + x[k + 1] + x[k + 2] + x[k + 3] + x[k + 4] + x[k + 5]) / 6; e += a[i] * a[i] }
      const voice = Math.sqrt(e / m) > 0.0012 ? await speech(a).catch(() => null) : null // modèle injoignable : on transcrit sans ce filtre
      if (Math.sqrt(e / m) > 0.0012 && (!voice || voice.reduce((q, v) => q + (v > 0.5 ? 1 : 0), 0) >= 6)) {
        if (!language && ear.due) ear.hear(await tongue(t, a).catch(() => new Map())); ear.tick(); const lang = language ?? ear.now; spoken.set(lang, (spoken.get(lang) ?? 0) + n); const r = await t(a, { language: lang || undefined, task: 'transcribe', return_timestamps: 'word' }), ws: Word[] = (r.chunks ?? []).filter((c: any) => c.text.trim() && c.timestamp[0] != null).map((c: any) => ({ w: c.text as string, t: +(pos / SR + c.timestamp[0]).toFixed(3), d: +Math.max(0.04, (c.timestamp[1] ?? c.timestamp[0] + 0.2) - c.timestamp[0]).toFixed(3) }))
        fit(ws, (pos + n) / SR)
        for (let i = 1; i < ws.length; i++) if (!/^\s/.test(ws[i].w)) { const a = ws[i - 1], b = ws.splice(i--, 1)[0]; a.w += b.w; a.d = +(b.t + b.d - a.t).toFixed(3) } // « j » + « 'aime » : un seul mot
        if (!junk.test(String(r.text ?? ''))) { let cur: Word[] = []; const flush = () => { if (cur.length && !junk.test(cur.map(w => w.w).join('')) && voiced(cur, voice, pos / SR)) segs.push({ t: cur[0].t, d: +(cur[cur.length - 1].t + cur[cur.length - 1].d - cur[0].t).toFixed(3), text: cur.map(w => w.w).join('').trim(), words: cur }); cur = [] }; for (const w of unloop(ws)) { if (cur.length && w.t - (cur[cur.length - 1].t + cur[cur.length - 1].d) > 1) flush(); cur.push(w); if (/[.!?…]$/.test(w.w.trim())) flush() } flush() }
      }
      pos += n; onP(0.3 + 0.7 * pos / N, `Transcription ${Math.round(pos / N * 100)} %`)
    }
  } finally { fs.closeSync(fd) }
  return { language: [...spoken].sort((x, y) => y[1] - x[1])[0]?.[0] || language || 'auto', model: size, segments: segs }
}
