import { boundaries, prepareParts } from './gemini'
// Processus de calcul : modèles locaux et suivi, hors du processus principal pour garder l'interface fluide.
import * as F from './ffmpeg'
import * as Shots from './shots'
import * as S from './speech'
import * as Beats from './beats'
import * as Sync from './sync'
import * as E from './embed'
import { keep } from './keep'
import { surface } from './relief'
import * as V from './vision'
import { prepared } from './warp'
import { modelsFetch } from './fetch-models'

let models = ''; modelsFetch(() => ['whisper', 'recherche'].map(d => `${models}/${d}`))

const port: any = (process as any).parentPort ?? { on: (_: string, f: any) => process.on('message', (d: any) => f({ data: d })), postMessage: (d: any) => process.send!(d) }
const live = new Map<number, AbortController>()
const fns: Record<string, (a: any, p: (f: number, m?: string) => void, s: AbortSignal) => Promise<any>> = {
  init: async a => { models = a.models; F.configure(a.ffmpeg, a.cache); V.setModelDir(a.models); S.setSpeechDir(a.models + '/whisper') },
  geminiCuts: (a, p, s) => boundaries(a.media,s),
  geminiParts: (a, p, s) => prepareParts(a.items,a.size,s),
  see: (a, p, s) => { F.setChip(a.chip); return Shots.see(a.media, a.cuts, { vectors: a.vectors, models: a.models, quiet: a.quiet }, p, s) },
  voices: (a, p, s) => Shots.voices(a.media, a.speech, p, s),
  rank: a => Shots.rank(a),
  segment: (a, p, s) => V.segment(a.media, a.range, a.clicks, a.out, p, s),
  refine: (a, p, s) => V.refine(a.media, a.range, a.matte, a.reach, a.out, p, s),
  depth: (a, p, s) => V.depth(a.media, a.range, a.out, p, s),
  keep: (a, p, s) => keep(a.media, a.range, a.made, a.matte, a.o, a.out, p, s),
  surface: (a, p, s) => surface(a.media, a.range, a.out, a.fine, p, s),
  track: (a, p, s) => V.track(a.media, a.range, a.ref, a.model, a.region, p, s),
  solve: (a, p, s) => V.solve(a.media, a.range, a.o, p, s),
  remove: (a, p, s) => V.removeObject(a.media, a.matte, a.range, a.grow, a.out, p, s),
  interpolate: (a, p, s) => V.interpolate(a.media, a.range, a.factor, a.out, p, s),
  upscale: (a, p, s) => V.upscale(a.media, a.range, a.factor, a.out, p, s),
  transcribe: (a, p, s) => S.transcribe(a.pcm, a.size, a.language, p, s, { quiet: a.quiet, mono: a.mono }),
  dictate: a => S.dictate(new Float32Array(a.pcm.buffer ?? a.pcm, a.pcm.byteOffset ?? 0, (a.pcm.byteLength ?? 0) / 4), a.size, a.language),
  warm: async (a, p) => { await S.load(a.size, p) },
  /** Compare des sons deux à deux ; chacun n'est lu qu'une fois. */
  align: async (a: { files: { id: string; path: string }[]; pairs: [string, string][] }, p, s) => {
    const heard = new Map<string, Sync.Sound | null>(); let n = 0; for (const f of a.files) { p(0.8 * n++ / a.files.length, 'Écoute des prises'); heard.set(f.id, await Sync.load(f.path, s).catch(e => { if (s.aborted) throw e; return null })) }
    const out: any[] = []; n = 0; for (const [x, y] of a.pairs) { if (s.aborted) throw new Error('Annulé'); p(0.8 + 0.2 * n++ / a.pairs.length, 'Comparaison'); const A = heard.get(x), B = heard.get(y), m = A && B ? Sync.align(A, B) : null; if (m) out.push({ a: x, b: y, ...m, sure: m.score >= Sync.SURE }); await new Promise(k => setImmediate(k)) } return out
  },
  /** Temps d'une musique. */
  beats: async (a: { path: string }, p, s) => { p(0.05, 'Écoute'); const x = await Sync.decode(a.path, Beats.RATE, s); p(0.4, 'Recherche des temps'); if (s.aborted) throw new Error('Annulé'); return Beats.beats(x) },
  /** Rend la mémoire des gros modèles après une lecture de fond, si personne d'autre ne s'en sert. */
  rest: async () => { if (live.size > 1) return; await E.rest(0); await S.free() },
  warp: a => prepared(a.path, a.filter, a.warp),
  backend: async () => V.backend(),
}
port.on('message', async (e: any) => {
  if (e.data.geminiHold !== undefined) { F.hold(e.data.geminiHold); return }
  const { id, fn, args, abort } = e.data; if (abort) { live.get(id)?.abort(); return }
  const c = new AbortController(); live.set(id, c); let last = 0
  try { const r = await fns[fn](args, (f, m) => { const n = Date.now(); if (n - last > 120 || f >= 1) { last = n; port.postMessage({ id, progress: f, message: m }) } }, c.signal); port.postMessage({ id, ok: true, result: r }) } catch (x: any) { port.postMessage({ id, ok: false, error: x?.message ?? String(x) }) } finally { live.delete(id) }
})
process.on('unhandledRejection', () => {})
process.on('exit', () => F.killAll())
