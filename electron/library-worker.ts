// Processus de la recherche : parcourt les dossiers, analyse le contenu quand la machine est libre, répond aux requêtes.
import { modelsFetch } from './fetch-models'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { wish, type Wish } from '../src/core/ask'
import { tuneful } from '../src/core/sounds'
import type { Found, Query, Status } from '../src/core/search'
import * as M from './embed'
import * as F from './ffmpeg'
import { Library, PARTS, type Entry, type PartName } from './library'
import { readCard, type Card } from './meta'
import * as S from './speech'
import { frames, tone, windows } from './sampling'
import { setModelDir } from './vision'

modelsFetch(() => conf ? ['whisper', 'recherche'].map(d => `${conf.models}/${d}`) : [])
const port: any = (process as any).parentPort, send = (m: any) => port.postMessage(m), wait = (ms: number) => new Promise(r => setTimeout(r, ms))
interface Conf { ffmpeg: string; cache: string; models: string; home: string; speech: string; language?: string; roots: { path: string; auto: boolean }[]; content: Record<PartName, boolean>; paused: boolean }
let conf: Conf, L: Library, thumbs = '', busy = false, battery = false, working: string | undefined, download: Status['download'], error: string | undefined, scanning = 0, closed = false; const first = new Set<string>()
const ready = { image: false, sound: false, speech: false, sense: false }, offline = new Map<string, boolean>()

// ——— État, envoyé au plus trois fois par seconde
let due: ReturnType<typeof setTimeout> | null = null; const changed = () => { due ??= setTimeout(() => { due = null; send({ event: 'status', data: status() }) }, L.count > 50000 ? 1000 : 350) }
function status(): Status {
  const t = L.tally(), under = L.countUnder(conf.roots.map(r => r.path)), p = (k: PartName) => ({ on: conf.content[k], done: t.done[k], total: t.total[k], ready: ready[k] })
  return { roots: conf.roots.map((r, i) => ({ ...r, files: under[i], away: offline.get(r.path) || undefined })), files: L.count, counts: t.kinds, bytes: t.bytes, scanning: scanning > 0, content: { image: p('image'), sound: p('sound'), speech: p('speech') }, paused: conf.paused ? 'user' : busy ? 'busy' : battery ? 'battery' : '', working, download, error }
}

// ——— Parcours et surveillance
const nested = (p: string) => conf.roots.filter(r => r.path !== p && r.path.startsWith(p + path.sep)).map(r => r.path)
const mine = () => [conf.home, conf.cache, conf.models], inside = (a: string, b: string) => a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep)
let chain: Promise<any> = Promise.resolve(); const serial = <T>(f: () => Promise<T>): Promise<T> => { const p = chain.then(f, f); chain = p.catch(() => {}); return p }
const scan = (root: string) => { scanning++; changed(); return serial(async () => { try { offline.set(root, !fs.existsSync(root)); await L.scan(root, { stop: () => closed || !conf.roots.some(r => r.path === root), skip: [...nested(root), ...mine()], onDir: d => { if (process.platform === 'linux') watchDir(d); changed() } }); offline.set(root, !fs.existsSync(root)) } finally { scanning--; changed(); kick() } }) }
const watchers = new Map<string, fs.FSWatcher>(), moved = new Set<string>(); let settle: ReturnType<typeof setTimeout> | null = null
const heard = (p: string) => { if (mine().some(m => inside(p, m))) return; moved.add(p); if (moved.size > 5000) { moved.clear(); for (const r of conf.roots) scan(r.path) } if (settle) clearTimeout(settle); settle = setTimeout(() => { settle = null; const b = [...moved]; moved.clear(); serial(async () => { let n = 0; for (const p of b) { const r = conf.roots.find(r => inside(p, r.path)); if (r) n += await L.touch(p, () => closed, [...nested(r.path), ...mine()]) } if (n) changed(); L.tidy(); kick() }) }, 900) }
const watch = (d: string, recursive: boolean) => { if (watchers.has(d)) return; try { const w = fs.watch(d, { recursive, persistent: false }, (_, f) => { if (f) heard(path.join(d, String(f))) }); w.on('error', () => { w.close(); watchers.delete(d) }); watchers.set(d, w) } catch { /* limite du système : le parcours régulier prend le relais */ } }
/** Linux ne surveille qu'un dossier à la fois, et en nombre limité. */
const watchDir = (d: string) => { if (watchers.size < 6000) watch(d, false) }
function roots(next: Conf['roots']) {
  const old = conf.roots; conf.roots = next.map(r => ({ ...r, path: path.resolve(r.path) })); for (const [d, w] of watchers) if (!conf.roots.some(r => inside(d, r.path))) { w.close(); watchers.delete(d) }
  for (const r of old) if (!conf.roots.some(x => x.path === r.path)) serial(async () => { const ids = L.under(r.path).filter(i => !conf.roots.some(x => inside(L.path(i), x.path))); L.tx(() => L.remove(ids)); changed() })
  for (const r of conf.roots) { if (process.platform !== 'linux') watch(r.path, true); if (!old.some(x => x.path === r.path) || old === next) scan(r.path) }
}

// ——— Travail de fond : les fiches d'abord, puis le contenu, un fichier à la fois
let running = false, again = false; const kick = () => { again = true; if (!running) loop() }
const idle = () => !closed && !busy && !battery && !conf.paused
const CARDS = Math.max(2, Math.min(6, os.cpus().length - 1))
async function loop() {
  running = true; try {
    while (again && !closed) {
      again = false
      for (;;) { const b = L.todo('card', L.count > 20000 ? 400 : 60, first); if (!b.length || closed) break; const c: (Card | null)[] = []; let k = 0; await Promise.all(Array.from({ length: CARDS }, async () => { while (k < b.length && !closed) { const i = k++; c[i] = await readCard(b[i].path, b[i].kind === 'image').catch(() => null) } })); if (closed) break; L.tx(() => b.forEach((e, i) => L.describe(e, c[i]))); changed() }
      for (const part of PARTS) { let miss = 0; while (conf.content[part] && idle() && !L.todo('card', 1).length) { const batch = L.todo(part, part === 'image' ? 16 : 1, first), stills = batch.filter(e => e.kind === 'image'), e = batch[0]; if (!e) break; working = e.path; changed(); try { await prepare(part); if (e.kind === 'image' && stills.length > 1) await gallery(stills); else await analyse(part, e); miss = 0; error = undefined } catch (x: any) { if (closed) return; if (!ready[part] || ++miss > 5) { error = x?.message ?? String(x); break } part === 'speech' ? L.speech(e, null) : L.learn(part, e, null) } } }
      if (conf.content.sound) while (idle()) { const [e] = L.untoned(1); if (!e) break; working = e.path; changed(); const t = await tone(e).catch(() => null); if (closed) return; L.pitch(e, t) }
      if (conf.content.speech) try { while (idle()) { const [i] = L.unread(1); if (i === undefined) break; working = L.path(i); changed(); await prepare('sense'); const l = L.passages(i), out: { t: number; to: number; v: Float32Array }[] = []; for (let k = 0; k < l.length; k += 8) { const b = l.slice(k, k + 8), v = await M.meaning(b.map(x => x.s)); b.forEach((x, j) => out.push({ t: x.t, to: x.to, v: v[j] })); await interrupted() } L.mean(i, out) } } catch (x: any) { if (closed) return; error = x?.message ?? String(x) }
      working = undefined; changed(); await M.rest()
    }
  } finally { running = false; working = undefined; changed() }
}
async function prepare(part: PartName | 'sense') {
  if (ready[part]) return; const p = (f: number, label?: string) => { download = { label: label ?? 'Téléchargement', progress: f }; changed() }
  try { if (part === 'speech') { await S.load(conf.speech, p) } else await M.downloading(part === 'image' ? 'Téléchargement : recherche d’images' : part === 'sense' ? 'Téléchargement : sens des paroles' : 'Téléchargement : recherche de sons', M.MB[part], p, M.fetchAll[part]); ready[part] = true; L.setMeta('ready:' + part, '1') } catch (e: any) { console.error(part, e); throw new Error(/fetch|network|huggingface|ENOTFOUND|ECONN|ERR_|locate file|status/i.test(String(e?.message)) ? 'Le modèle de recherche n’a pas pu être téléchargé. Nouvel essai dans une minute.' : `Le modèle de recherche n’a pas démarré : ${String(e?.message).slice(0, 160)}`) } finally { download = undefined; changed() }
}
/** Les photos vont par paquets : ouvertes en parallèle, comprises d'un seul coup. */
async function gallery(list: Entry[]) {
  const got: (Buffer | undefined)[] = []; let k = 0; await Promise.all(Array.from({ length: CARDS }, async () => { while (k < list.length) { const i = k++; await frames(list[i], async b => { got[i] = b }).catch(() => {}) } })); await interrupted()
  const ok = list.filter((_, i) => got[i]), v = ok.length ? await M.images(Buffer.concat(got.filter(b => !!b))) : []; let n = 0; list.forEach((e, i) => L.learn('image', e, got[i] ? [{ t: 0, to: 0, v: v[n++] }] : null)); changed()
}
const interrupted = async () => { while (!idle() && !closed) await wait(400); if (closed) throw new Error('fermé') }
async function analyse(part: PartName, e: Entry) {
  if (part === 'image') {
    const out: { t: number; to: number; v: Float32Array }[] = []; let px: Buffer[] = [], ts: number[] = []
    const flush = async () => { if (!px.length) return; const v = await M.images(Buffer.concat(px)); v.forEach((x, i) => { const p = out[out.length - 1]; if (p && x.reduce((a, y, k) => a + y * p.v[k], 0) > 0.94) p.to = ts[i]; else { if (p) p.to = Math.max(p.to, ts[i]); out.push({ t: ts[i], to: ts[i], v: x }) } }); px = []; ts = []; await interrupted() }
    await frames(e, async (b, t) => { px.push(b); ts.push(t); if (px.length >= 8) await flush() }); await flush(); if (out.length) out[out.length - 1].to = Math.max(out[out.length - 1].to, e.duration); L.learn('image', e, out.length ? out : null)
  } else if (part === 'sound') {
    const out: { t: number; to: number; v: Float32Array }[] = []; await windows(e, async (a, t) => { const v = await M.sound(a), p = out[out.length - 1], to = Math.min(e.duration || t + 10, t + 10); if (p && p.to >= t - 1 && v.reduce((s, y, k) => s + y * p.v[k], 0) > 0.93) p.to = to; else out.push({ t, to, v }); await interrupted() }); L.learn('sound', e, out)
  } else {
    // Par tranches de trois minutes : peu de place sur le disque, et une pause possible entre deux.
    const lines: { t: number; to: number; s: string }[] = [], tmp = path.join(conf.home, `parole-${process.pid}.f32`); let lang = conf.language || undefined
    try { for (let t = 0; t < Math.max(1, e.duration); t += 180) { await F.run(['-y', '-ss', String(t), '-t', '180', '-i', e.path, '-vn', '-map', '0:a:0', '-ac', '2', '-ar', '48000', '-f', 'f32le', tmp]); const r = await S.transcribe(tmp, conf.speech, lang, () => {}); if (!conf.language && r.language !== 'auto') lang = r.language; for (const s of r.segments) lines.push({ t: t + s.t, to: t + s.t + s.d, s: s.text }); await interrupted() } } finally { fs.rmSync(tmp, { force: true }) } L.speech(e, lines)
  }
  changed()
}

// ——— Vignettes
let slots = 4; const queue: (() => void)[] = [], making = new Map<string, Promise<string>>()
async function thumb(p: string, t: number): Promise<string> {
  const i = L.find(p); if (i === undefined) throw new Error('Fichier hors de la recherche.'); const e = L.entry(i); const snd = e.kind === 'audio'; t = e.kind !== 'video' ? 0 : Math.max(0, Math.min(t, e.duration - 0.1)); const out = path.join(thumbs, crypto.createHash('sha1').update(`${p}|${e.mtime}|${t.toFixed(1)}`).digest('hex').slice(0, 24) + '.jpg'); if (fs.existsSync(out)) return out
  let m = making.get(out); if (m) return m; m = (async () => { if (slots > 0) slots--; else await new Promise<void>(k => queue.push(k)); try { const tmp = out + '.part.jpg'; await F.run(snd ? ['-y', '-t', '900', '-i', p, '-filter_complex', '[0:a:0]aformat=channel_layouts=mono,showwavespic=s=360x202:colors=0x9a9a9a:scale=sqrt', '-frames:v', '1', '-q:v', '4', tmp] : ['-y', ...(t > 0 ? ['-ss', t.toFixed(3)] : []), '-i', p, '-an', '-sn', '-frames:v', '1', '-vf', "scale='min(360,iw)':-2:flags=area,format=yuvj420p", '-q:v', '5', tmp]); fs.renameSync(tmp, out); return out } finally { const n = queue.pop(); n ? n() : slots++; making.delete(out) } })(); making.set(out, m); return m
}
const purge = () => { try { const l = fs.readdirSync(thumbs); if (l.length < 60000) return; for (const f of l.map(f => ({ f, t: fs.statSync(path.join(thumbs, f)).atimeMs })).sort((a, b) => a.t - b.t).slice(0, l.length - 40000)) fs.rmSync(path.join(thumbs, f.f), { force: true }) } catch { /* sans gravité */ } }

// ——— Requêtes
// Réglés sur 1 000 photos légendées et 300 bruitages classés : au-delà, le bruit l'emporte sur ce qu'on retrouve en plus.
const IMAGE = { floor: 0.07, slack: 0.055 }, SOUND = { floor: 0.24, slack: 0.16 }, LIKE = { floor: 0.68, slack: 0.3 }
/** « IMG_2041 » ou « clip03.mov » désignent un fichier, pas une scène. */
export const describes = (s: string) => s.split(/\s+/).some(w => !/[_\d]|\.\w+$/.test(w) && /[aeiouyàâäéèêëîïôöùûü\u0370-\uffff]/i.test(w))
const english = (q: Query) => !!(q as any).english
async function find(q0: Query, where: 'name' | 'image' | 'sound' | 'speech'): Promise<Found> {
  // Ce que la demande dit en toutes lettres devient un filtre. Les filtres posés à la main l'emportent, et un nom de fichier exact passe avant toute interprétation.
  const w = q0.like || !describes(q0.q) ? null : wish(q0.q); if (!w?.said.length) return look(q0, where, w?.music ? w : undefined)
  if (where === 'name') { const r = L.byName(q0); if (r.total && !r.corrected) return r }
  const { text, said, bpm, pace, force, music, ...f } = w, set = Object.fromEntries(Object.entries(q0).filter(([, v]) => v !== undefined)) as Query; if (where === 'sound' && (bpm || pace || force) && !text.replace(/\b(?:musiques?|morceaux?|chansons?|instrumentale?s?|calmes?|douce?s?|lente?s?|rapides?|[ée]nergiques?|rythm[ée]e?s?|entra[iî]nante?s?|dansante?s?|et|une?)\b/gi, '').trim()) return { ...L.byTone({ ...f, ...set }, { bpm, pace, force }), said }; if (where !== 'name' && !text.trim()) return { where, hits: [], total: 0, ms: 0 }
  if (where === 'image' && f.kind?.length === 1 && f.kind[0] === 'audio' || where === 'sound' && f.kind?.length === 1 && f.kind[0] === 'image') return { where, hits: [], total: 0, ms: 0 }
  return { ...await look({ ...f, ...set, q: text }, where, music || f.kind?.join() === 'audio' ? { bpm, pace, force } : undefined), said }
}
async function look(q: Query, where: 'name' | 'image' | 'sound' | 'speech', music?: Partial<Wish>): Promise<Found> {
  const none = (missing: 'model' | 'empty'): Found => ({ where, hits: [], total: 0, ms: 0, missing }); if (q.like && where !== 'image') return none('empty')
  if (where === 'name') return L.byName(q); if (where === 'speech') { const t0 = performance.now(), text = q.q.replace(/(^|\s)-\S+/g, ' ').trim(), v = q.sense && L.sense.n && text.length > 3 && !/"/.test(text) && describes(text) ? await M.asked(text).catch(() => undefined) : undefined; return { ...L.bySpeech(q, v), ms: performance.now() - t0 } } if (!q.like && !q.q.trim()) return none('empty')
  const V = where === 'image' ? L.seen : L.heard; if (!V.n) return none(ready[where] ? 'empty' : 'model'); const t0 = performance.now()
  if (q.like) { const k = L.vectorAt(path.resolve(q.like.path), q.like.t); let v = k?.v; if (!v) { let b: Buffer | undefined; await frames({ id: 0, path: q.like.path, kind: 'image', duration: 0, size: 0, mtime: 0, codec: '', audio: false }, async x => { b ??= x }, q.like.t); if (!b) return none('empty'); v = (await M.images(b))[0] } return { ...L.byVector('image', v, q, LIKE.floor, LIKE.slack, k?.id), ms: performance.now() - t0 } }
  const text = q.q.replace(/(^|\s)-\S+/g, ' ').replace(/"/g, '').trim(); if (text.length < 2 || !describes(text)) return { ...none('empty'), missing: undefined }; if (where === 'sound' && !music && !english(q) && tuneful(text)) music = {}; const r = where === 'image' ? L.byVector('image', await M.sentence(text), q, IMAGE.floor, IMAGE.slack) : L.byVector('sound', await M.noise(text, english(q), !!music), q, music ? 0.14 : SOUND.floor, SOUND.slack, undefined, music); return { ...r, ms: performance.now() - t0 }
}
const fns: Record<string, (...a: any[]) => any> = {
  init: async (c: Conf) => {
    conf = c; F.configure(c.ffmpeg, c.cache); setModelDir(c.models); S.setSpeechDir(c.models + '/whisper'); M.setDir(c.models + '/recherche'); thumbs = path.join(c.home, 'vignettes'); fs.mkdirSync(thumbs, { recursive: true }); const f = path.join(c.home, 'index.db')
    try { L = new Library(f) } catch { for (const x of ['', '-wal', '-shm']) fs.rmSync(f + x, { force: true }); L = new Library(f) } // index abîmé : il se refait seul
    for (const k of [...PARTS, 'sense'] as const) { ready[k] = L.getMeta('ready:' + k) === '1'; const v = M.VERSION[k]; if (L.getMeta('model:' + k) !== v) { if (L.getMeta('model:' + k)) L.forgetPart(k); L.setMeta('model:' + k, v) } }
    purge(); roots(conf.roots); setInterval(() => { if (!scanning) for (const r of conf.roots) scan(r.path) }, 1800e3); setInterval(() => { M.rest(); kick() }, 60e3); return status()
  },
  query: find, status: () => status(), thumb, roots, entry: (p: string) => { const i = L.find(path.resolve(p)); return i === undefined ? null : L.entry(i) },
  set: (x: Partial<Conf>) => { Object.assign(conf, x); error = undefined; changed(); kick() }, busy: (b: boolean) => { busy = b; if (!b) kick(); changed() }, battery: (b: boolean) => { battery = b; if (!b) kick(); changed() },
  first: (ps: string[]) => { first.clear(); for (const p of ps) first.add(p); kick() },
  /** Une transcription faite dans un projet enrichit la recherche sans rien recalculer. */
  spoken: (p: string, lines: { t: number; to: number; s: string }[]) => { const i = L.find(path.resolve(p)); if (i !== undefined) L.speech(L.entry(i), lines); changed() },
  warm: async () => { for (const k of ['image', 'sound'] as const) if (ready[k] && (k === 'image' ? L.seen : L.heard).n) await M.warm[k]().catch(() => {}); if (ready.sense && L.sense.n) await M.asked('bonjour').catch(() => {}) },
  rescan: async () => { await Promise.all(conf.roots.map(r => scan(r.path))); return status() },
  close: async () => { closed = true; F.killAll(); await Promise.race([chain, wait(1500)]); L.close() },
}
port.on('message', async (e: any) => { const { id, fn, args } = e.data; try { send({ id, ok: true, result: await fns[fn](...args) }) } catch (x: any) { send({ id, ok: false, error: x?.message ?? String(x) }) } })
process.on('unhandledRejection', () => {}); process.on('exit', () => F.killAll())
