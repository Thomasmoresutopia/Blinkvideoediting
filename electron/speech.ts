// Reconnaissance vocale locale (Whisper), pour les commandes comme pour la transcription des rushes.
import fs from 'node:fs'
import os from 'node:os'
import type { Transcript, Word } from '../src/core/types'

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
    const mk = (device: any, dtype: any) => pipeline('automatic-speech-recognition', S.repo, { revision: S.rev, device, dtype, progress_callback, session_options: { enableMemPattern: false, enableCpuMemArena: false } })
    if (process.env.CONTRECHAMP_EP !== 'cpu') try { return await mk('webgpu', size === 'turbo' ? { encoder_model: 'q4', decoder_model_merged: 'q4' } : { encoder_model: 'fp32', decoder_model_merged: 'q4' }) } catch { /* pas de GPU */ }
    return mk('cpu', size === 'turbo' ? 'q4' : 'q8')
  })(); pipes.set(size, p); p.catch(() => pipes.delete(size)); return p
}
const junk = /^[\s.…,!?♪*\-–]*$|sous-titr(es|age).*(amara|radio-canada|st'? ?501|société)|merci d'avoir regardé|amara\.org/i
export async function dictate(pcm: Float32Array, size: string, language?: string): Promise<string> {
  let e = 0; for (const v of pcm) e += v * v; if (pcm.length < 4000 || Math.sqrt(e / pcm.length) < 0.0015) return ''
  const t = await load(size), r = await t(pcm, { language: language || undefined, task: 'transcribe', chunk_length_s: 30, stride_length_s: 4 }), s = String(r.text ?? '').trim(); return junk.test(s) ? '' : s
}
/** Transcription longue, découpée sur les silences pour garder des temps de mots fiables. */
export async function transcribe(f32: string, size: string, language: string | undefined, onP: (f: number, m?: string) => void, signal?: AbortSignal): Promise<Transcript> {
  const t = await load(size, (f, m) => onP(f * 0.3, m)), fd = fs.openSync(f32, 'r'), N = fs.fstatSync(fd).size / 8, SR = 48000, segs: Transcript['segments'] = []; let pos = 0, lang = language ?? ''
  const read = (a: number, n: number) => { const b = Buffer.alloc(n * 8); fs.readSync(fd, b, 0, b.length, a * 8); return new Float32Array(b.buffer, b.byteOffset, n * 2) }
  try {
    while (pos < N) {
      if (signal?.aborted) throw new Error('Annulé'); let n = Math.min(28 * SR, N - pos); const x = read(pos, n)
      if (n === 28 * SR) { let best = n, be = Infinity; for (let i = 20 * SR; i < n - 2400; i += 960) { let e = 0; for (let k = 0; k < 4800; k += 4) e += Math.abs(x[(i + k) * 2]) + Math.abs(x[(i + k) * 2 + 1]); if (e < be) { be = e; best = i + 2400 } } n = best }
      const m = Math.floor(n / 3), a = new Float32Array(m); let e = 0; for (let i = 0; i < m; i++) { const k = i * 6; a[i] = (x[k] + x[k + 1] + x[k + 2] + x[k + 3] + x[k + 4] + x[k + 5]) / 6; e += a[i] * a[i] }
      if (Math.sqrt(e / m) > 0.0012) {
        const r = await t(a, { language: lang || undefined, task: 'transcribe', return_timestamps: 'word' }), ws: Word[] = (r.chunks ?? []).filter((c: any) => c.text.trim() && c.timestamp[0] != null).map((c: any) => ({ w: c.text as string, t: +(pos / SR + c.timestamp[0]).toFixed(3), d: +Math.max(0.04, (c.timestamp[1] ?? c.timestamp[0] + 0.2) - c.timestamp[0]).toFixed(3) }))
        for (let i = 1; i < ws.length; i++) if (!/^\s/.test(ws[i].w)) { const a = ws[i - 1], b = ws.splice(i--, 1)[0]; a.w += b.w; a.d = +(b.t + b.d - a.t).toFixed(3) } // « j » + « 'aime » : un seul mot
        if (!junk.test(String(r.text ?? ''))) { let cur: Word[] = []; const flush = () => { if (cur.length) segs.push({ t: cur[0].t, d: +(cur[cur.length - 1].t + cur[cur.length - 1].d - cur[0].t).toFixed(3), text: cur.map(w => w.w).join('').trim(), words: cur }); cur = [] }; for (const w of ws) { if (cur.length && w.t - (cur[cur.length - 1].t + cur[cur.length - 1].d) > 1) flush(); cur.push(w); if (/[.!?…]$/.test(w.w.trim())) flush() } flush() }
      }
      pos += n; onP(0.3 + 0.7 * pos / N, `Transcription ${Math.round(pos / N * 100)} %`)
    }
  } finally { fs.closeSync(fd) }
  return { language: lang || 'auto', model: size, segments: segs }
}
