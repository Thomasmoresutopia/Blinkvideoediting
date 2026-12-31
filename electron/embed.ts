// Vecteurs d'image, de son et de texte, calculés sur la machine. Une phrase et une image qui se ressemblent ont des vecteurs proches.
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { soundWord, tuneWords } from '../src/core/sounds'
import { normal } from '../src/core/vectors'

type P = (f: number, m?: string) => void
const SIG = { repo: 'onnx-community/siglip2-base-patch32-256-ONNX', rev: '7efccb86b5b6601bfe9e14326e1c11b40b68d44c' }, CLAP = { repo: 'Xenova/larger_clap_general', rev: 'd78c3994912c441f0151a5cc44d86f6b7bf4c861' }, E5 = { repo: 'Xenova/multilingual-e5-small', rev: '761b726dd34fb83930e26aab4e9ac3899aa1fa78' }, MT = { repo: 'Xenova/opus-mt-fr-en', rev: '6b166a182780e118c997879d0ad5be4b53671644' }
export const SIZE = 256, RATE = 48000, MB = { image: 860, sound: 315, sense: 135 }
/** Change quand un modèle change : l'analyse est alors refaite. */
export const VERSION = { image: SIG.rev.slice(0, 8), sound: CLAP.rev.slice(0, 8), speech: '1', sense: E5.rev.slice(0, 8) }
let dir = ''; export const setDir = (d: string) => { dir = d }
let T: Promise<any> | undefined; const lib = () => T ??= import('@huggingface/transformers').then(t => { t.env.cacheDir = dir; t.env.allowLocalModels = false; return t })
const live = new Map<string, Promise<any>>(), used = new Map<string, number>(), got = new Map<string, number>()
let watch: { f: P; mb: number; label: string } | null = null
/** Suit le téléchargement de tous les fichiers chargés pendant `run`. */
export async function downloading<X>(label: string, mb: number, f: P, run: () => Promise<X>) { got.clear(); watch = { f, mb, label }; try { return await run() } finally { watch = null } }
const progress_callback = (e: any) => { if (e.status === 'progress' && watch) { got.set(e.name + e.file, e.loaded); watch.f(Math.min(0.99, [...got.values()].reduce((a, b) => a + b, 0) / (watch.mb * 1e6)), watch.label) } }
function part(k: string, make: (t: any, from: (cls: any, m: { repo: string; rev: string }, dtype: any, gpu?: any) => Promise<any>) => Promise<any>) {
  used.set(k, Date.now()); let p = live.get(k); if (p) return p
  p = lib().then(t => make(t, async (cls, m, dtype, gpu) => {
    const o = { revision: m.rev, progress_callback, session_options: { logSeverityLevel: 3, intraOpNumThreads: Math.max(1, Math.ceil(os.cpus().length / 2)) } }
    if (gpu && process.env.CONTRECHAMP_EP !== 'cpu') try { return await cls.from_pretrained(m.repo, { ...o, device: 'webgpu', dtype: gpu }) } catch { /* pas de carte graphique utilisable */ } return cls.from_pretrained(m.repo, { ...o, device: 'cpu', dtype })
  })); live.set(k, p); p.catch(() => live.delete(k)); return p
}
/** Rend la mémoire des modèles restés sans emploi. */
export async function rest(idle = 300e3) { for (const [k, at] of used) if (Date.now() - at > idle && live.has(k)) { const p = live.get(k)!; live.delete(k); used.delete(k); const m = await p.catch(() => null); await m?.model?.dispose?.().catch(() => {}) } }

const rows = (d: Float32Array, n: number) => { const w = d.length / n; return Array.from({ length: n }, (_, i) => normal(d.subarray(i * w, (i + 1) * w))) }
const vision = () => part('vision', async (t, from) => ({ t, /* Sur le processeur, la version pleine calcule un tiers plus vite que la compacte, pour les mêmes vecteurs. */ model: await from(t.SiglipVisionModel, SIG, 'fp32', 'fp16').catch(() => from(t.SiglipVisionModel, SIG, 'fp16')) }))
const reader = () => part('text', async (t, from) => ({ tok: await t.AutoTokenizer.from_pretrained(SIG.repo, { revision: SIG.rev, progress_callback }), model: await from(t.SiglipTextModel, SIG, 'q4f16') }))
/** Images RVB 256×256 posées bout à bout. */
export async function images(px: Uint8Array): Promise<Float32Array[]> {
  const { t, model } = await vision(), P = SIZE * SIZE, n = px.length / (P * 3), x = new Float32Array(px.length); for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const o = (i * 3 + c) * P, s = i * P * 3 + c; for (let k = 0; k < P; k++) x[o + k] = px[s + k * 3] / 127.5 - 1 }
  return rows((await model({ pixel_values: new t.Tensor('float32', x, [n, 3, SIZE, SIZE]) })).pooler_output.data, n)
}
const memo = new Map<string, Float32Array>(), keep = (k: string, v: Float32Array) => { memo.set(k, v); if (memo.size > 200) memo.delete(memo.keys().next().value!); return v }
/** Une phrase, dans la langue de l'utilisateur, vers l'espace des images. */
export async function sentence(s: string) { s = s.trim().toLowerCase(); const k = 'i:' + s, m = memo.get(k); if (m) return m; const { tok, model } = await reader(), q = tok(s, { padding: 'max_length', max_length: 64, truncation: true }); return keep(k, normal((await model({ input_ids: q.input_ids })).pooler_output.data)) }

let kept: { key: string; v: Promise<Float32Array[]> } | undefined
/** Une liste fixe de phrases, calculée une fois puis gardée à côté du modèle : la relire est immédiat. */
export function phrases(list: string[]): Promise<Float32Array[]> {
  const key = crypto.createHash('sha1').update(SIG.rev + list.join('|')).digest('hex').slice(0, 12); if (kept?.key === key) return kept.v
  const v = (async () => { const f = path.join(dir, `phrases-${key}.bin`), b = await fs.readFile(f).catch(() => null), cut = (b: Buffer) => { const a = new Float32Array(Uint8Array.from(b).buffer), d = a.length / list.length; return list.map((_, i) => a.subarray(i * d, (i + 1) * d)) }; if (b && b.length && b.length % (list.length * 4) === 0) return cut(b); const out: Float32Array[] = []; for (const s of list) out.push(await sentence(s)); const o = Buffer.concat(out.map(x => Buffer.from(x.buffer, x.byteOffset, x.byteLength))), t = `${f}.${process.pid}.part`; await fs.writeFile(t, o).then(() => fs.rename(t, f)).catch(() => {}); return out })()
  kept = { key, v }; v.catch(() => { kept = undefined }); return v
}

const reading = () => part('sense', async (t, from) => ({ t, tok: await t.AutoTokenizer.from_pretrained(E5.repo, { revision: E5.rev, progress_callback }), model: await from(t.AutoModel, E5, 'int8') }))
/** Le sens de phrases, dans n'importe quelle langue : « il parle d'argent » et « le loyer tombe lundi » se retrouvent proches. */
export async function meaning(list: string[], ask = false): Promise<Float32Array[]> {
  const { tok, model } = await reading(), q = tok(list.map(s => (ask ? 'query: ' : 'passage: ') + s), { padding: true, truncation: true, max_length: 128 }), h = (await model(q)).last_hidden_state, m = q.attention_mask.data as BigInt64Array, [n, w, d] = h.dims as number[]
  return list.map((_, i) => { const v = new Float32Array(d); for (let k = 0; k < w; k++) if (m[i * w + k]) { const o = (i * w + k) * d; for (let j = 0; j < d; j++) v[j] += h.data[o + j] } return normal(v) }).slice(0, n)
}
export async function asked(s: string) { const k = 'p:' + s, m = memo.get(k); return m ?? keep(k, (await meaning([s], true))[0]) }

const ears = () => part('ears', async (t, from) => ({ fx: await t.AutoProcessor.from_pretrained(CLAP.repo, { revision: CLAP.rev, progress_callback }), model: await from(t.ClapAudioModelWithProjection, CLAP, 'q8', 'fp16') }))
const words = () => part('words', async (t, from) => ({ tok: await t.AutoTokenizer.from_pretrained(CLAP.repo, { revision: CLAP.rev, progress_callback }), model: await from(t.ClapTextModelWithProjection, CLAP, 'q8') }))
const mt = () => part('mt', async t => ({ model: await t.pipeline('translation', MT.repo, { revision: MT.rev, dtype: 'q8', device: 'cpu', progress_callback, session_options: { logSeverityLevel: 3 } }) }))
/** Dix secondes de son mono à 48 kHz. */
export async function sound(a: Float32Array) { const { fx, model } = await ears(); return normal((await model(await fx(a))).audio_embeds.data) }
/** Le modèle de son ne lit que l'anglais : la demande est d'abord traduite, sur la machine. */
export async function noise(s: string, english = false, music = false) {
  s = s.trim().toLowerCase(); const k = `s:${english}:${music}:${s}`, m = memo.get(k); if (m) return m; const en = english ? s : (music ? tuneWords(s) : soundWord(s)) ?? String((await (await mt()).model(s, { max_new_tokens: 60 }))[0]?.translation_text ?? s).toLowerCase().replace(/[.\s]+$/, '')
  const { tok, model } = await words(), v = async (x: string) => normal((await model(tok(x, { padding: true, truncation: true }))).text_embeds.data); if (music) { const m = en.replace(/\b(?:music|song|track|a|an|the)\b/g, ' ').replace(/\s+/g, ' ').trim() || 'instrumental', l = [await v(`${m} music`), await v(`a ${m} track`), await v(`this is a song that is ${m}`)]; return keep(k, normal(l[0].map((x, i) => x + l[1][i] + l[2][i]))) }
  const a = await v(`the sound of ${en}`), b = await v(en); return keep(k, normal(a.map((x, i) => x + b[i])))
}
export const warm = { image: async () => { await sentence('mer') }, sound: async () => { await noise('pluie') } }
export const fetchAll = { image: async () => { await vision(); await reader() }, sound: async () => { await ears(); await words(); await mt() }, speech: async () => {}, sense: async () => { await reading() } }
