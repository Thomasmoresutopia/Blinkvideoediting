// Processus de la voix : il ne fait qu'écouter et parler, pour répondre tout de suite même pendant un long calcul.
import os from 'node:os'
import path from 'node:path'
import * as ort from 'onnxruntime-node'
import { net } from 'electron'
import { answer, called, match } from '../src/voice/grammar'
import * as E from './ears'
import { Listener } from './listener'
import * as M from './mouth'
import * as S from './speech'
import * as V from './vision'

const direct = globalThis.fetch
globalThis.fetch = async (u: any, o?: any) => { try { return await net.fetch(u instanceof URL ? u.href : u, o) } catch (e) { if (o?.signal?.aborted) throw e; return direct(u, o) } }
const port: any = (process as any).parentPort ?? { on: (_: string, f: any) => process.on('message', (d: any) => f({ data: d })), postMessage: (d: any) => process.send!(d) }
let lang = 'fr', size = 'small', ear: Awaited<ReturnType<typeof E.open>> | null = null, pack = '', names = 'Contrechamp', words: string[] = [], vad: ort.InferenceSession | null = null, state = new ort.Tensor('float32', new Float32Array(256), [2, 1, 128])
const sr = new ort.Tensor('int64', BigInt64Array.from([16000n]), []), x = new Float32Array(576), mine = () => E.packOf(lang || 'fr'), native = () => !!mine()
const listener = new Listener({
  vad: async f => { x.copyWithin(0, 512); x.set(f, 64); const r = await vad!.run({ input: new ort.Tensor('float32', x.slice(), [1, 576]), state, sr }); state = r.stateN as any; return (r.output.data as Float32Array)[0] },
  hear: async pcm => ear && pack === mine() ? E.hear(ear, pcm, { lang: lang || 'fr', words: names, good: s => { const r = called(s).rest; return !r || !!match(r) || answer(r) !== null } }) : S.dictate(pcm, size, lang || undefined),
}, e => port.postMessage({ event: e }))
const learn = () => { names = ['Contrechamp', ...words].join(', ') }
const PART = { vad: 0.06 }
const fns: Record<string, (a: any, p: (f: number, m?: string) => void) => Promise<any>> = {
  init: async a => { V.setModelDir(a.models); S.setSpeechDir(a.models + '/whisper'); lang = a.lang ?? 'fr'; size = a.size },
  has: async () => ({ ears: V.hasModel('vad') && (!native() || V.hasModel('ears-' + mine())), open: !!vad && (!native() || !!ear && pack === mine()), mouth: V.hasModel('mouth'), speaks: M.SPEAKS.includes(lang || 'fr') }),
  /** Télécharge et ouvre ce qu'il faut pour écouter. */
  ears: async (_a, p) => { const d = await V.ensure('vad', f => p(f * PART.vad)); vad ??= await ort.InferenceSession.create(path.join(d, 'model.onnx'), { logSeverityLevel: 3, executionProviders: ['cpu'], intraOpNumThreads: 1 }); const k = mine(); if (k) { if (!ear || pack !== k) { const d = await V.ensure('ears-' + k, p), old = ear; ear = await E.open(path.join(__dirname, 'tinyasr'), path.join(d, k + '.tzf.gz'), path.join(d, 'silero_vad.onnx.gz'), Math.max(1, Math.min(4, os.cpus().length >> 1))); pack = k; if (old) E.close(old) } learn() } else await S.load(size, p) },
  mouth: async (_a, p) => { const m = await M.open(await V.ensure('mouth', p)); await M.speak(m, 'Oui.', M.SPEAKS.includes(lang) ? lang : 'fr', 'F1') },
  lang: async a => { lang = a.lang ?? 'fr'; size = a.size; learn() },
  words: async a => { words = a.words; learn() },
  open: async a => { listener.open(a.on) }, hold: async a => { listener.hold(a.on) }, loud: async a => { listener.loud = a.on }, drop: async () => { listener.drop() },
  say: async a => { if (!V.hasModel('mouth') || !M.SPEAKS.includes(lang || 'fr')) return null; return M.speak(await M.open(await V.ensure('mouth')), a.text, lang || 'fr', a.voice, a.speed) },
}
port.on('message', async (e: any) => {
  if (e.data.frame) { if (vad) listener.push(new Float32Array(e.data.frame.buffer, e.data.frame.byteOffset, e.data.frame.byteLength / 4).slice()).catch(() => {}); return }
  const { id, fn, args } = e.data; let last = 0
  try { const r = await fns[fn](args ?? {}, (f, m) => { const n = Date.now(); if (n - last > 150 || f >= 1) { last = n; port.postMessage({ id, progress: f, message: m }) } }); port.postMessage({ id, ok: true, result: r }) } catch (q: any) { port.postMessage({ id, ok: false, error: q?.message ?? String(q) }) }
})
process.on('unhandledRejection', () => {})
