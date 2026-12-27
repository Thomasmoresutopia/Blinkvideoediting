// Oreille de Contrechamp : reconnaissance des ordres parlés, sur la machine (Parakeet TDT 0.6B v3, NVIDIA, CC BY 4.0). Assez rapide pour relire la phrase pendant qu'on la dit.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as ort from 'onnxruntime-node'

/** Langues que ce modèle comprend ; les autres passent par Whisper. */
export const TONGUES = ['bg', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fi', 'fr', 'hr', 'hu', 'it', 'lt', 'lv', 'mt', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'uk']
interface Node { next: Map<number, Node> }
export interface Net { mel: ort.InferenceSession; enc: ort.InferenceSession; dec: ort.InferenceSession; words: string[]; blank: number; latin: Uint8Array; ids: Map<string, number> }
export interface Tok { s: string; t: number }
let net: Promise<Net> | undefined
export function open(dir: string): Promise<Net> {
  net ??= (async () => {
    const o = { logSeverityLevel: 3 as const, executionProviders: ['cpu'], intraOpNumThreads: Math.max(1, Math.ceil(os.cpus().length / 2)) }, s = (f: string, x = {}) => ort.InferenceSession.create(path.join(dir, f), { ...o, ...x })
    const [mel, enc, dec] = await Promise.all([s('nemo128.onnx', { intraOpNumThreads: 1 }), s('encoder-model.int8.onnx'), s('decoder_joint-model.int8.onnx', { intraOpNumThreads: 1 })])
    const words = fs.readFileSync(path.join(dir, 'vocab.txt'), 'utf8').split('\n').filter(Boolean).map(l => l.slice(0, l.lastIndexOf(' ')).replace(/▁/g, ' ')); return { mel, enc, dec, words, blank: words.indexOf('<blk>'), latin: Uint8Array.from(words, w => +!/[\u0370-\u05ff]/.test(w)), ids: new Map(words.map((w, i) => [w, i])) }
  })(); net.catch(() => { net = undefined }); return net
}
/** Vocabulaire attendu : quand deux mots se valent à l'oreille, celui du métier ou du projet l'emporte. Il ne fait jamais apparaître un mot que personne n'a dit. */
export function lexicon(n: Net, phrases: string[]): Node {
  const root: Node = { next: new Map() }
  for (const p of new Set(phrases.flatMap(p => [p, p[0]?.toUpperCase() + p.slice(1)]))) { let s = ' ' + p.normalize('NFC').trim(), at = root; while (s) { let k = Math.min(s.length, 16); while (k && !n.ids.has(s.slice(0, k))) k--; if (!k) break; const i = n.ids.get(s.slice(0, k))!; let q = at.next.get(i); if (!q) at.next.set(i, q = { next: new Map() }); at = q; s = s.slice(k) } } return root
}
const GREC = new Set(['bg', 'el', 'ru', 'uk'])
/** Mots entendus et leur instant, mono 16 kHz. */
export async function listen(n: Net, pcm: Float32Array, o: { lang?: string; lex?: Node; gain?: number[]; /** Silence ajouté avant et après, en échantillons. */ pad?: [number, number] } = {}): Promise<Tok[]> {
  // Du silence de chaque côté : sans lui, « oui » et « non » se perdent, et le modèle change de langue sur les mots d'une syllabe.
  const [lead, tail] = o.pad ?? (pcm.length < 19200 ? [9600, 14400] : [4800, 4800]), x = new Float32Array(pcm.length + lead + tail); x.set(pcm, lead); const len = (v: number) => new ort.Tensor('int64', BigInt64Array.from([BigInt(v)]), [1])
  const m = await n.mel.run({ waveforms: new ort.Tensor('float32', x, [1, x.length]), waveforms_lens: len(x.length) }), e = await n.enc.run({ audio_signal: m.features, length: m.features_lens }), [, D, T] = e.outputs.dims as number[], z = e.outputs.data as Float32Array, end = Math.min(T, Number((e.encoded_lengths.data as BigInt64Array)[0])), out: Tok[] = []
  let a: ort.Tensor = new ort.Tensor('float32', new Float32Array(1280), [2, 1, 640]), b = a, last = n.blank, on: Node[] = []; const V = n.words.length, latin = o.lang && !GREC.has(o.lang) ? n.latin : null, [G0, G1] = o.gain ?? [1.2, 2.6]
  for (let t = 0, stay = 0; t < end;) {
    const f = new Float32Array(D); for (let i = 0; i < D; i++) f[i] = z[i * T + t]
    const r = await n.dec.run({ encoder_outputs: new ort.Tensor('float32', f, [1, D, 1]), targets: new ort.Tensor('int32', [last], [1, 1]), target_length: new ort.Tensor('int32', [1], [1]), input_states_1: a, input_states_2: b }), q = r.outputs.data as Float32Array
    let k = 0, d = 0; for (let i = 1; i < V; i++) if (q[i] > q[k]) k = i; for (let i = 1; i < q.length - V; i++) if (q[V + i] > q[V + d]) d = i
    if (k !== n.blank) {
      if (latin && !latin[k]) { k = 5; for (let i = 5; i < n.blank; i++) if (latin[i] && q[i] > q[k]) k = i }
      if (o.lex) { let s = q[k]; const top = k; for (const [w, g] of [[o.lex, G0], ...on.map(w => [w, G1])] as [Node, number][]) for (const i of w.next.keys()) if (q[i] + g > s && (i !== top)) { s = q[i] + g; k = i } on = [o.lex, ...on].flatMap(w => w.next.get(k) ?? []) }
      a = r.output_states_1; b = r.output_states_2; last = k; if (!n.words[k].startsWith('<')) out.push({ s: n.words[k], t: Math.max(0, t * 0.08 - lead / 16000) })
    }
    if (d) { t += d; stay = 0 } else if (k === n.blank || ++stay >= 10) { t++; stay = 0 }
  }
  return out
}
/** Texte d'une phrase. `good` reconnaît une réponse attendue : un mot d'une syllabe laisse parfois le modèle hésiter, on l'écoute alors autrement avant de se décider. */
export async function hear(n: Net, pcm: Float32Array, o: { lang?: string; lex?: Node; gain?: number[]; good?: (s: string) => boolean } = {}): Promise<string> {
  const say = async (pad?: [number, number]) => (await listen(n, pcm, { ...o, pad })).map(w => w.s).join('').trim(), a = await say(); if (pcm.length >= 24000) return a
  const odd = (s: string) => !s || pcm.length < 14400 && s.split(' ').length > 4; let best = odd(a) ? '' : a; if (o.good ? o.good(a) : best) return a // une phrase entière ne tient pas dans une syllabe
  for (const pad of [[4800, 4800], [16000, 8000], [3200, 16000]] as [number, number][]) { const b = await say(pad); if (o.good?.(b)) return b; if (!odd(b)) best ||= b; if (!o.good && best) break } return best
}
