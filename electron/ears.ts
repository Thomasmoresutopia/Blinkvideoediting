// Oreille de Contrechamp : TinyASR (Telegram, Apache-2.0), reconnaissance de la parole sur la machine. Un module WebAssembly d'un mégaoctet et un modèle d'une trentaine de mégaoctets par groupe de langues, les mêmes sous Windows et Linux.
import fs from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { Worker } from 'node:worker_threads'

interface Api { memory: WebAssembly.Memory; [f: string]: any }
export interface Tiny { x: Api; m: number; langs: string[]; team: Worker[] }
/** Groupes de langues : un modèle par groupe. */
export const PACKS = 'fr-de en-es-it-pt en-ru-uk ar be bg-sr-hr-bs-sl-mk bn el fa he hi-mr-ur hu-fi-et id-ms ja ka-hy kk-ky ko lt-lv mn nl-sv-no-da-is-af pl-cs-sk ro-sq ta-te-kn-ml th-lo tr-az uz vi zh yue'.split(' ')
export const packOf = (lang: string) => PACKS.find(p => p.split('-').includes(lang))
const dec = new TextDecoder(), enc = new TextEncoder()
const cstr = (x: Api, p: number) => { if (!p) return ''; const b = new Uint8Array(x.memory.buffer); let e = p; while (b[e]) e++; return dec.decode(b.slice(p, e)) }
/** Copie des octets dans la mémoire du module, le temps d'un appel. */
function lend<T>(x: Api, l: (Uint8Array | string)[], f: (...p: number[]) => T): T { const a = l.map(d => { const b = typeof d === 'string' ? enc.encode(d + '\0') : d, p = x.tinyasr_alloc(b.length); new Uint8Array(x.memory.buffer).set(b, p); return [p, b.length] }); try { return f(...a.map(q => q[0])) } finally { for (const [p, n] of a) x.tinyasr_dealloc(p, n) } }
/** Un aide : le même module sur la même mémoire, avec sa propre pile. Il prend sa part de chaque étape, puis dort. */
const HELPER = `const{workerData:w,parentPort}=require('worker_threads');const e=new WebAssembly.Instance(w.mod,{env:{memory:w.memory,now:()=>performance.now()/1000,parallel_for:()=>{throw Error('imbriqué')}}}).exports;e.__stack_pointer.value=w.top;e.__wasm_init_tls(w.tls);const c=w.ctl;let seen=0;parentPort.postMessage(1);for(;;){for(let k=0;Atomics.load(c,0)===seen;k++)if(k>2000)Atomics.wait(c,0,seen);seen=Atomics.load(c,0);const n=c[1],t=c[4],x=c[5];for(;;){const i=Atomics.add(c,2,1);if(i>=n)break;e.tinyasr_web_task(t,x,i)}Atomics.add(c,3,1);Atomics.notify(c,3)}`
/** Ouvre le moteur. `dir` : dossier des modules ; `threads` : cœurs employés. À un seul cœur, ou si les aides ne démarrent pas, il fait tout lui-même. */
async function engine(dir: string, threads: number): Promise<{ x: Api; team: Worker[] }> {
  const now = () => performance.now() / 1000
  if (threads > 1) { const team: Worker[] = []; try {
    const memory = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true }), ctl = new Int32Array(new SharedArrayBuffer(64)), mod = await WebAssembly.compile(fs.readFileSync(`${dir}/tinyasr-mt-relaxed.wasm`)); let x: Api
    const parallel_for = (n: number, task: number, ctx: number) => { ctl[1] = n; ctl[4] = task; ctl[5] = ctx; Atomics.store(ctl, 2, 0); Atomics.store(ctl, 3, 0); Atomics.add(ctl, 0, 1); Atomics.notify(ctl, 0); for (;;) { const i = Atomics.add(ctl, 2, 1); if (i >= n) break; x.tinyasr_web_task(task, ctx, i) } for (let k = 0, d; (d = Atomics.load(ctl, 3)) < team.length; k++) if (k > 2000) Atomics.wait(ctl, 3, d, 1) }
    x = { ...(new WebAssembly.Instance(mod, { env: { memory, now, parallel_for } }).exports as any), memory }; const S = 1 << 20
    await Promise.all(Array.from({ length: threads - 1 }, () => new Promise<void>((ok, no) => { const w = new Worker(HELPER, { eval: true, workerData: { mod, memory, ctl, top: x.tinyasr_alloc(S) + S, tls: x.tinyasr_alloc(x.__tls_size.value) } }); team.push(w); const t = setTimeout(() => no(new Error('délai')), 5000); w.once('message', () => { clearTimeout(t); ok() }); w.once('error', no) }))); for (const w of team) w.unref(); return { x, team }
  } catch { for (const w of team) void w.terminate() } }
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(`${dir}/tinyasr-relaxed.wasm`), { env: { now } }) as unknown as { instance: WebAssembly.Instance }; return { x: instance.exports as unknown as Api, team: [] }
}
export async function open(dir: string, model: string, vad: string, threads = 1): Promise<Tiny> {
  const { x, team } = await engine(dir, threads), raw = (f: string) => { const b = fs.readFileSync(f); return f.endsWith('.gz') ? gunzipSync(b) : b }, asr = raw(model), v = raw(vad)
  const err = new Uint8Array(512), m = lend(x, [asr, v, err], (a, b, e) => { const m = x.tinyasr_load(a, asr.length, b, v.length, e, 512); if (!m) throw new Error(`Modèle d’écoute illisible : ${cstr(x, e)}`); return m }); if (team.length) x.tinyasr_set_parallel_for(m, x.tinyasr_web_parallel_for(), 0, team.length + 1); return { x, m, team, langs: Array.from({ length: x.tinyasr_lang_count(m) }, (_, i) => cstr(x, x.tinyasr_lang(m, i))) }
}
/** Ferme un modèle dont la langue n'est plus celle qu'on parle. */
export const close = (t: Tiny) => { for (const w of t.team) void w.terminate() }
export interface Word { text: string; start: number; end: number }
/** Mots d'une phrase entière, mono 16 kHz. Un peu de silence est ajouté autour : sans lui, un mot d'une syllabe se perd. `words` : noms et mots du métier attendus. */
export function listen(t: Tiny, raw: Float32Array, o: { lang?: string; words?: string; score?: number; beam?: number; pad?: [number, number] } = {}): Word[] {
  const [lead, tail] = o.pad ?? [1600, 4800], pcm = new Float32Array(raw.length + lead + tail); pcm.set(raw, lead)
  const { x, m } = t, f = lend(x, [o.lang ?? 'fr', new Uint8Array(512)], (l, e) => { const f = x.tinyasr_file_new(m, l, o.beam ?? 4, e, 512); if (!f) throw new Error(cstr(x, e)); return f }), out: Word[] = []
  try { if (o.words) lend(x, [o.words], w => x.tinyasr_file_set_context(f, w, 0, 0, o.score ?? 0)); lend(x, [new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)], p => x.tinyasr_file_push(f, p, pcm.length)); x.tinyasr_file_finish(f); for (let p; p = x.tinyasr_file_next(f);) out.push(...JSON.parse(cstr(x, p))); return out } finally { x.tinyasr_file_free(f) }
}

/** Mots du métier que l'oreille prend pour d'autres : corrigés seulement là où le contexte ne laisse pas de doute. */
const HEARD: [RegExp, string][] = [
  [/\bcontre[- ]?champ(?=[ ,.!?:]|$)/gi, 'Contrechamp'], [/\b(?:emp[eé]reurs?|en pro ?r[eéè]s|en pro reste|empro ?res)\b(?=.*4|[.!?]?$)/gi, 'en ProRes'], [/\ben ProRes (?:[a-z]*[a-z ]?)?(?:4{3,4}|k ?4{2,3} ?k? ?4{0,3}|\d*4{3,})\b/gi, 'en ProRes 4444'], [/\bteam ?(?:line|lane|laine)s?\b|\btime ?line\b|\btaille ?me ?laine\b/gi, 'timeline'],
  [/\b(les|des|mes|ces|nos) (?:ruches?|russes|ruchs?|rush)\b(?! (?:vivent|parlent|et les abeilles))/gi, '$1 rushes'], [/\bla seine (?=\d|un\b|deux\b|trois\b|quatre\b|cinq\b|six\b|sept\b|huit\b|neuf\b|dix\b|de nuit\b|de jour\b)/gi, 'la scène '], [/\bfonds? ver[ts]?\b/gi, 'fond vert'], [/\bd[ée]cis belles?\b|\bdes si belles?\b(?=[.!?]?$)/gi, 'décibels'],
]
export const mend = (s: string, lang = 'fr') => { if (lang === 'fr') for (const [r, t] of HEARD) s = s.replace(r, t); return s }
/** Texte d'une phrase. `good` reconnaît une réponse attendue : un mot d'une syllabe laisse parfois le modèle hésiter, on l'écoute alors autrement avant de se décider. */
export function hear(t: Tiny, pcm: Float32Array, o: { lang?: string; words?: string; good?: (s: string) => boolean } = {}): string {
  const say = (pad?: [number, number]) => mend(listen(t, pcm, { ...o, score: 2, pad }).map(w => w.text).join(' ').trim(), o.lang ?? 'fr'), a = say(); if (a && (pcm.length >= 24000 || !o.good || o.good(a))) return a
  let best = a; for (const pad of [[9600, 14400], [4800, 8000]] as [number, number][]) { const b = say(pad); if (b && (!o.good || o.good(b))) return b; best ||= b } return best
}
