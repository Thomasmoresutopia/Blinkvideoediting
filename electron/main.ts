import { AsyncLocalStorage } from 'node:async_hooks'
import { mediaIn } from '../src/core/nest'
import { claudeAdapter, claudeReady } from './adapter'
import * as Seq from './sequence'
import { processGemini, understand, type Part, type Slice } from './gemini'
import { app, BrowserWindow, dialog, ipcMain, net, powerSaveBlocker, protocol, safeStorage, screen, session, shell, powerMonitor, utilityProcess, type UtilityProcess } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
import type { Media, Project } from '../src/core/types'
import type { ExportOpts } from '../src/core/formats'
import { pcmFilter } from '../src/audio/graph'
import { AgentLink, detect } from './agents'
import { isLocal, LOCALS, LocalAgent, models, reachable, type Server } from './local-agent'
import * as cloud from './cloud'
import { accountOf, findModel, kindOf, PROVIDERS, type Custom, type Kind, type Via } from '../src/core/catalog'
import * as higgs from './higgsfield'
import { makes, readGraph, slotsOf } from '../src/core/comfy'
import { apiRoot, checkProvider, checkUrl, type Provider } from '../src/core/providers'
import { refreshed } from '../src/core/refresh'
import * as Comps from './comp'
import * as Motion from './motion'
import type { CompSpec } from '../src/comp/types'
import * as Relink from './relink'
import * as Accel from './accel'
import * as F from './ffmpeg'
import { fullAnalysis, previewFrames } from './survey'
import { BRIEF_GUIDE, GUIDE } from './guide'
import { Mcp, type ToolResult } from './mcp'
import { readProject, Vault, writeSafe } from './safe'

const DEV = process.env.CONTRECHAMP_DEV, unpack = (p: string) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'), HERE = __dirname
if (process.env.CONTRECHAMP_HOME) app.setPath('userData', process.env.CONTRECHAMP_HOME)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
protocol.registerSchemesAsPrivileged([{ scheme: 'cut', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }, Comps.scheme])
if (!app.requestSingleInstanceLock()) app.quit()

const D = (s: string) => { const p = path.join(app.getPath('userData'), s); fs.mkdirSync(p, { recursive: true }); return p }
let win: BrowserWindow | null = null, openArg: string | undefined = process.argv.slice(1).find(a => /\.contrechamp$/i.test(a))
const send = (ch: string, ...a: any[]) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...a) }

// ——— Réglages. Les clés sont chiffrées par le trousseau du système et ne sont jamais renvoyées à l'interface.
interface Settings { agent: string; /** Ce que l'agent fait sans demander. */ freedom: 'direct' | 'grandes' | 'toujours'; /** Dollars par projet, 0 : sans limite. */ budget: number; /** Rien ne sort de la machine. */ localOnly: boolean; toolbox: 'auto' | 'complete' | 'courte'; /** Lecture des rushes en arrière-plan. */ reading: 'auto' | 'oui' | 'non'; /** Habitudes que l'utilisateur a accepté de garder pour tous ses films. */ preferences?: { id: string; text: string; at: number }[]; /** Serveur compatible OpenAI de l'utilisateur. */ modelServer?: { url: string; label: string }; customAgent?: string; agentOptions: Record<string, Record<string, string>>; speech: string; language: string; speak: boolean; voice?: string; /** Voix de Contrechamp, et son débit. */ mouth: string; pace: number; handsFree: boolean; /** Répond à l'appel de son nom, ou à toute phrase. */ call: 'nom' | 'tout'; heard?: boolean; recent: string[]; /** Modèles en ligne ajoutés par l'utilisateur. */ customModels?: Custom[]; /** Fournisseurs ajoutés par l'utilisateur. */ providers?: Provider[]; keys: Record<string, string>; confirmSpend: boolean; seen?: boolean; library: { on: boolean; roots: { path: string; auto: boolean }[]; content: Record<'image' | 'sound' | 'speech', boolean>; paused: boolean } }
let settings: Settings; const SF = () => path.join(app.getPath('userData'), 'reglages.json')
const loadSettings = () => { let s = {}; try { s = JSON.parse(fs.readFileSync(SF(), 'utf8')) } catch { /* premier lancement */ } settings = { agent: '', freedom: 'grandes', budget: 0, localOnly: false, toolbox: 'auto', reading: 'auto', agentOptions: {}, speech: 'auto', language: 'fr', speak: true, mouth: 'F1', pace: 1.1, handsFree: true, call: 'nom', recent: [], keys: {}, confirmSpend: true, library: { on: false, roots: [], content: { image: false, sound: false, speech: false }, paused: false }, ...s, ...((s as any).call ? {} : { handsFree: true }) }
  // Le serveur de modèles des versions précédentes devient un fournisseur comme les autres.
  const old = settings.modelServer; if (old?.url) { (settings.providers ??= []).push({ id: 'perso', label: old.label || 'Mon serveur', url: old.url.replace(/\/+$/, ''), agent: true, chat: [], models: [] }); if (settings.keys.modele) { settings.keys['fournisseur:perso'] = settings.keys.modele; delete settings.keys.modele } if (settings.agent === 'local:perso') { settings.agent = 'own:perso'; settings.agentOptions['own:perso'] = settings.agentOptions['local:perso'] ?? {} } delete settings.modelServer } }
const saveSettings = () => { fs.writeFileSync(SF() + '.tmp', JSON.stringify(settings, null, 1)); fs.renameSync(SF() + '.tmp', SF()) }
/** Sans trousseau système (certains Linux), une clé vit en mémoire le temps de la session et n'est jamais écrite. */
const kept = new Map<string, string>()
const vault = () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
const publicSettings = () => ({ ...settings, keys: Object.fromEntries([...Object.keys(settings.keys).map(k => [k, 'trousseau']), ...[...kept.keys()].map(k => [k, 'session'])]) })
const key = (k: string) => { const v = settings.keys[k]; if (!v) return kept.get(k) ?? ''; try { return v.startsWith('enc:') ? safeStorage.decryptString(Buffer.from(v.slice(4), 'base64')) : '' } catch { return '' } }

// ——— Tâches longues
export interface Job { id: string; label: string; progress: number; message: string; state: 'run' | 'done' | 'error'; error?: string; at: number }
const jobs = new Map<string, Job & { ctl: AbortController; promise: Promise<any>; tag?: string }>(); let jn = 0
/** Étiquette du calcul demandé par un outil : l'outil peut l'arrêter sans connaître son numéro. */
const tags = new AsyncLocalStorage<string>(), dropped = new Set<string>()
const pub = ({ ctl: _c, promise: _p, tag: _t, ...j }: any): Job => j
function job<T>(label: string, fn: (p: (f: number, m?: string) => void, s: AbortSignal) => Promise<T>): { id: string; promise: Promise<T> } {
  const id = 'j' + ++jn, ctl = new AbortController(), j: any = { id, label, progress: 0, message: '', state: 'run', at: Date.now(), ctl, tag: tags.getStore() }; jobs.set(id, j); if (j.tag && dropped.has(j.tag)) ctl.abort(); send('job', pub(j)); let last = 0
  libBusy(); j.promise = fn((f, m) => { j.progress = f; if (m) j.message = m; if (Date.now() - last > 100) { last = Date.now(); send('job', pub(j)) } }, ctl.signal).then(r => { j.state = 'done'; j.progress = 1; send('job', pub(j)); return r }, e => { j.state = 'error'; j.error = ctl.signal.aborted ? 'Annulé' : e.message; send('job', pub(j)); throw new Error(j.error) }); j.promise.catch(() => {}).then(libBusy); return { id, promise: j.promise }
}

// ——— Processus de calcul
let worker: UtilityProcess | null = null, wn = 0; const waits = new Map<number, { ok: (r: any) => void; no: (e: Error) => void; p?: (f: number, m?: string) => void }>()
const conf = () => ({ ffmpeg: F.ffmpegPath(), cache: F.cacheDir(), models: process.env.CONTRECHAMP_MODELS || D('modeles') })
function compute<T = any>(fn: string, args: any, p?: (f: number, m?: string) => void, signal?: AbortSignal): Promise<T> {
  if (!worker) { worker = utilityProcess.fork(path.join(HERE, 'worker.cjs'), [], { serviceName: 'Contrechamp calcul', stdio: 'pipe', env: { ...process.env, NODE_USE_ENV_PROXY: '1' } }); worker.stderr?.on('data', (d: any) => { if (process.env.CONTRECHAMP_DEBUG) process.stderr.write('Error calcul: ' + d) }); worker.stdout?.on('data', () => {}); worker.on('message', (m: any) => { const w = waits.get(m.id); if (!w) return; if (m.progress !== undefined) { w.p?.(m.progress, m.message); return } waits.delete(m.id); m.ok ? w.ok(m.result) : w.no(new Error(m.error)) }); worker.on('exit', () => { worker = null; for (const w of waits.values()) w.no(new Error('Le calcul a été interrompu, sans doute par manque de mémoire. Essayez un passage plus court.')); waits.clear() }); worker.postMessage({ id: 0, fn: 'init', args: conf() }) }
  const id = ++wn; return new Promise((ok, no) => { waits.set(id, { ok, no, p }); signal?.addEventListener('abort', () => worker?.postMessage({ id, abort: true }), { once: true }); worker!.postMessage({ id, fn, args }) })
}

// ——— La voix : son propre processus, pour écouter et répondre même pendant un long calcul
let vox: UtilityProcess | null = null, vn = 0; const vwaits = new Map<number, { ok: (r: any) => void; no: (e: Error) => void; p?: (f: number, m?: string) => void }>()
async function voice<T = any>(fn: string, args?: any, p?: (f: number, m?: string) => void): Promise<T> {
  if (!vox) {
    vox = utilityProcess.fork(path.join(HERE, 'voice.cjs'), [], { serviceName: 'Contrechamp voix', stdio: 'pipe', env: { ...process.env, NODE_USE_ENV_PROXY: '1' } }); vox.stdout?.on('data', () => {}); vox.stderr?.on('data', (d: any) => { if (process.env.CONTRECHAMP_DEBUG) process.stderr.write('Error voix: ' + d) })
    vox.on('message', (m: any) => { if (m.event) { send('voice', m.event); return } const w = vwaits.get(m.id); if (!w) return; if (m.progress !== undefined) { w.p?.(m.progress, m.message); return } vwaits.delete(m.id); m.ok ? w.ok(m.result) : w.no(new Error(m.error)) })
    vox.on('exit', () => { vox = null; for (const w of vwaits.values()) w.no(new Error('L’écoute s’est arrêtée.')); vwaits.clear(); send('voice', { on: 'gone' }) }); vox.postMessage({ id: 0, fn: 'init', args: { models: conf().models, lang: settings.language, size: await size() } })
  }
  const id = ++vn; return new Promise((ok, no) => { vwaits.set(id, { ok, no, p }); vox!.postMessage({ id, fn, args }) })
}
ipcMain.on('voice:frame', (e, f: Uint8Array) => { if (e.sender === win?.webContents) vox?.postMessage({ frame: f }) })
let warming: Record<string, Promise<any> | undefined> = {}
const warm = (k: 'ears' | 'mouth', label: string) => warming[k] ??= job(label, p => voice(k, {}, p)).promise.finally(() => { warming[k] = undefined })

/** Dossiers et disques que l'agent peut parcourir quand on lui dit où sont les fichiers. */
const places = () => { const l = (['desktop', 'documents', 'downloads', 'videos', 'music', 'pictures'] as const).map(k => { try { return app.getPath(k) } catch { return '' } }), d = process.platform === 'win32' ? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map(c => c + ':\\') : process.platform === 'darwin' ? ['/Volumes'] : ['/media', '/mnt', path.join('/media', os.userInfo().username)]; return [...new Set([os.homedir(), ...l, ...d])].filter(x => x && fs.existsSync(x)) }
function browse(dir?: string) {
  if (!dir) return { places: places() }; const d = path.resolve(dir.replace(/^~(?=$|[\\/])/, os.homedir())), all = fs.readdirSync(d, { withFileTypes: true }).filter(e => !e.name.startsWith('.') && !e.name.startsWith('$')).sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true })), size = (n: string) => { try { return fs.statSync(path.join(d, n)).size } catch { return 0 } }
  return { folder: d, parent: path.dirname(d), folders: all.filter(e => e.isDirectory()).map(e => e.name).slice(0, 300), files: all.filter(e => e.isFile() && (EXT.test(e.name) || /\.(contrechamp|zip|cube|srt|edl|xml|fcpxml|otio|aaf|glb|gltf|fbx|obj|stl|ply|usdz)$/i.test(e.name))).slice(0, 500).map(e => ({ name: e.name, mb: +(size(e.name) / 1e6).toFixed(1) })), other: all.filter(e => e.isFile()).length }
}
/** Emplacement d'un projet nommé à la voix, sans fenêtre à remplir : Documents/Contrechamp. */
function place(name: string, dir?: string) { const d = dir ? path.resolve(dir.replace(/^~(?=$|[\\/])/, os.homedir())) : path.join(app.getPath('documents'), 'Contrechamp'), n = name.replace(/\.contrechamp$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 80) || 'Mon film'; fs.mkdirSync(d, { recursive: true }); for (let i = 1; ; i++) { const f = path.join(d, `${n}${i > 1 ? ' ' + i : ''}.contrechamp`); if (!fs.existsSync(f)) return f } }

// ——— Recherche de fichiers : son propre processus, pour que ni l'interface ni les calculs n'attendent
let lib: UtilityProcess | null = null, ln = 0, playing = false, wasBusy = false, libStart: Promise<any> | null = null; const lwaits = new Map<number, { ok: (r: any) => void; no: (e: Error) => void }>()
const post = <T = any>(fn: string, ...args: any[]): Promise<T> => new Promise((ok, no) => { if (!lib) { no(new Error('La recherche s’est arrêtée. Réessayez.')); return } const id = ++ln; lwaits.set(id, { ok, no }); lib.postMessage({ id, fn, args }) })
function library(): Promise<any> {
  if (libStart) return libStart; const c = settings.library; lib = utilityProcess.fork(path.join(HERE, 'library.cjs'), [], { serviceName: 'Contrechamp recherche', stdio: 'pipe', env: { ...process.env, NODE_USE_ENV_PROXY: '1' } }); lib.stdout?.on('data', () => {}); lib.stderr?.on('data', (d: any) => { if (process.env.CONTRECHAMP_DEBUG) process.stderr.write('Error recherche: ' + d) })
  lib.on('message', (m: any) => { if (m.event) { send('library', m.data); return } const w = lwaits.get(m.id); if (!w) return; lwaits.delete(m.id); m.ok ? w.ok(m.result) : w.no(new Error(m.error)) }); lib.on('exit', () => { lib = null; libStart = null; for (const w of lwaits.values()) w.no(new Error('La recherche s’est arrêtée. Réessayez.')); lwaits.clear() })
  return libStart = (async () => { const st = await post('init', { ffmpeg: F.ffmpegPath(), cache: F.cacheDir(), models: conf().models, home: D('recherche'), speech: await size(), language: settings.language || undefined, roots: c.roots, content: c.content, paused: c.paused }); wasBusy = false; libBusy(); post('battery', powerMonitor.isOnBatteryPower()).catch(() => {}); return st })()
}
/** L'analyse de fond s'efface devant la lecture, l'export et les autres calculs. */
function libBusy() { const b = playing || [...jobs.values()].some(j => j.state === 'run'); if (b === wasBusy) return; wasBusy = b; if (lib) post('busy', b).catch(() => {}) }
const ask = async <T = any>(fn: string, ...a: any[]): Promise<T> => { if (!settings.library.on) throw new Error('La recherche de fichiers n’est pas encore activée. Elle s’active dans l’onglet Recherche.'); await library(); return post<T>(fn, ...a) }
/** Dossiers proposés au départ : ceux du système, sans doublon ni dossier personnel entier. */
const usual = () => { const home = os.homedir(), l = (['videos', 'pictures', 'music', 'desktop', 'downloads', 'documents'] as const).map(k => { try { return path.resolve(app.getPath(k)) } catch { return home } }).filter(p => p !== home && fs.existsSync(p)); return [...new Set(l)].filter(p => !l.some(q => q !== p && p.startsWith(q + path.sep))) }
const setLibrary = async (x: Partial<Settings['library']>) => { const c = settings.library = { ...settings.library, ...x }; saveSettings(); if (!c.on) { if (lib) { await post('close').catch(() => {}); lib?.kill() } return publicSettings() } if (!libStart) await library(); else { if (x.roots) await post('roots', c.roots); if (x.content || x.paused !== undefined) await post('set', { content: c.content, paused: c.paused }) } return publicSettings() }

// ——— Accès aux fichiers : l'interface ne peut lire que les médias du projet et le cache
const allowed = new Set<string>(); const allow = (p?: string) => { if (p) allowed.add(path.resolve(p)); return p }
/** Dossiers des modèles 3D du projet : leurs textures et leurs tampons se lisent à côté d'eux, et rien d'autre. */
const besides = new Set<string>(), KIN = /\.(bin|mtl|png|jpe?g|webp|tga|bmp|gif|tiff?)$/i
const mayRead = (p: string) => { const r = path.resolve(p); return allowed.has(r) || KIN.test(r) && [...besides].some(d => r.startsWith(d + path.sep)) || r.startsWith(path.resolve(F.cacheDir()) + path.sep) || r.startsWith(path.join(app.getPath('userData'), 'recherche', 'vignettes') + path.sep) }
const TYPES: Record<string, string> = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.bmp': 'image/bmp', '.mp3': 'audio/mpeg' }
function serve(q: Request): Response { const f = decodeURIComponent(new URL(q.url).pathname.slice(1)); return mayRead(f) ? pieces(f, q, TYPES[path.extname(f).toLowerCase()] ?? 'application/octet-stream') : new Response('Accès refusé', { status: 403 }) }
/** Un fichier du disque, en entier ou par morceaux. */
function pieces(f: string, q: Request, type: string): Response {
  let st; try { st = fs.statSync(f) } catch { return new Response('Absent', { status: 404 }) }
  const r = q.headers.get('range')?.match(/bytes=(\d*)-(\d*)/), a = r ? (r[1] ? +r[1] : Math.max(0, st.size - +r[2])) : 0, b = r && r[1] && r[2] ? Math.min(+r[2], st.size - 1) : st.size - 1, h: Record<string, string> = { 'content-type': type, 'accept-ranges': 'bytes', 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range,content-length', 'content-length': String(Math.max(0, b - a + 1)) }
  if (r) h['content-range'] = `bytes ${a}-${b}/${st.size}`; if (a > b) return new Response(null, { status: r ? 416 : 200, headers: { 'content-range': `bytes */${st.size}` } })
  if (b - a < 1 << 22) { const fd = fs.openSync(f, 'r'), d = Buffer.alloc(b - a + 1); fs.readSync(fd, d, 0, d.length, a); fs.closeSync(fd); return new Response(d as any, { status: r ? 206 : 200, headers: h }) }
  const s = fs.createReadStream(f, { start: a, end: b, highWaterMark: 1 << 18 }), body = new ReadableStream({ start(c) { s.on('data', d => { try { c.enqueue(d); if ((c.desiredSize ?? 1) <= 0) s.pause() } catch { s.destroy() } }); s.on('end', () => { try { c.close() } catch { /* déjà fermé */ } }); s.on('error', e => c.error(e)) }, pull() { s.resume() }, cancel() { s.destroy() } }); return new Response(body, { status: r ? 206 : 200, headers: h })
}

// ——— Médias
const known = new Map<string, Media>(); const upd = (m: Media, x: Partial<Media>) => { Object.assign(m, x); known.set(m.id, m); for (const f of [m.path, m.proxy, m.pcm, m.peaks, m.strip]) allow(f); send('media', m.id, x) }
// ——— Préparation des rushes. D'abord ce qui sert à choisir (vignettes, ondes), pour tous ; puis, pour les seuls plans montés, le son complet et la copie fluide. Un long métrage a des dizaines d'heures de rushes : tout convertir prendrait des jours et des centaines de gigaoctets.
type Need = 'apercu' | 'son' | 'copie' | 'fin'
const todo: Record<Need, Set<string>> = { apercu: new Set(), son: new Set(), copie: new Set(), fin: new Set() }, live: Record<Need, number> = { apercu: 0, son: 0, copie: 0, fin: 0 }, WIDTH: Record<Need, number> = { apercu: Math.max(2, Math.ceil(os.cpus().length / 2)), son: 2, copie: 1, fin: 1 }, tried = new Map<string, number>()
let used: string[] = [], batch: { n: number; of: number; p?: (f: number, m?: string) => void; end: () => void } | null = null
const flowing = (m: Media) => m.kind !== 'video' || !!m.proxy && m.proxy !== m.path
/** Ce qui manque encore à un média. */
function plan(m: Media) {
  if (m.status === 'error' && !fs.existsSync(m.path)) return; if (m.kind !== 'audio' && !m.strip || m.hasAudio && !m.peaks) todo.apercu.add(m.id)
  if (m.kind === 'video' && !m.proxy) todo.copie.add(m.id); if (used.includes(m.id)) { if (m.hasAudio && !m.pcm) todo.son.add(m.id); if (!flowing(m)) todo.copie.add(m.id) }
}
function next(k: Need): Media | undefined {
  const on = new Set(used), cs = [...todo[k]].map(i => known.get(i)).filter((m): m is Media => !!m); if (!cs.length) { todo[k].clear(); return undefined }
  // Illisibles sans copie d'abord, puis montés, puis les plus courts : le plus de plans utiles le plus tôt.
  const cost = (m: Media) => (k === 'copie' && !m.proxy ? 0 : 2) + (on.has(m.id) ? 0 : 1); cs.sort((a, b) => cost(a) - cost(b) || a.duration - b.duration); todo[k].delete(cs[0].id); return cs[0]
}
async function make(k: Need, m: Media) {
  // Vignettes et ondes ensemble : elles lisent le même fichier, déjà en mémoire.
  if (k === 'apercu') { const r = await Promise.allSettled([m.kind !== 'audio' && !m.strip ? F.strip(m, m.kind === 'image' ? m.proxy ?? m.path : m.path).then(x => { upd(m, { strip: x.file }); if (x.rough) todo.fin.add(m.id) }) : null, m.hasAudio && !m.peaks ? F.peaks(m.path, m.duration).then(peaks => upd(m, { peaks })) : null]); for (const x of r) if (x.status === 'rejected') throw x.reason; return }
  if (k === 'fin') { upd(m, { strip: (await F.strip(m, flowing(m) && !m.hasAlpha ? m.proxy! : m.path, true)).file }); return }
  const size = k === 'son' ? m.duration * 384e3 : m.duration * 1.6e6; if (F.room() - size < 2e9) throw new Error(`Plus assez de place sur le disque pour préparer ${m.name}. Libérez de l’espace, ou videz le cache dans les Réglages.`)
  await job(`Préparation de ${m.name}`, async (pr, s) => k === 'son' ? upd(m, { pcm: await F.pcm(m.path) }) : upd(m, { proxy: await F.proxy(m, f => pr(f, 'Copie fluide'), s), status: 'ready' })).promise
}
let exporting = 0, touched = 0, still: NodeJS.Timeout | undefined
/** Sur une petite machine, les copies de fond s'arrêtent net pendant une lecture ou un geste, et reprennent dès que la main se pose. Avec une puce vidéo elles ne gênent pas. */
const SMALL = os.cpus().length <= 6
function giveWay() { void F.chip().then(c => F.hold(exporting > 0 || SMALL && !c.enc?.h264 && (playing || Date.now() - touched < 1200))); prioritizePlayback() }
function gesture() { touched = Date.now(); if (!SMALL) return; clearTimeout(still); still = setTimeout(giveWay, 1250); giveWay() }
function prioritizePlayback() {
  worker?.postMessage({geminiHold: playing || exporting > 0 || SMALL && Date.now() - touched < 1200})
}

function geminiBackground(signal: AbortSignal) {
  function prepare<T>(fn: string, args: object) {
    signal.throwIfAborted()
    const result = compute<T>(fn,args,undefined,signal)
    prioritizePlayback()
    return result
  }
  return {
    cuts: (media:Media) => prepare<number[]>('geminiCuts',{media}),
    prepare: (items:Slice[],size:number) => prepare<Part[]>('geminiParts',{items,size})
  }
}
function pump() {
  for (const k of ['apercu', 'son', 'copie', 'fin'] as const) while (!(exporting && (k === 'copie' || k === 'fin')) && live[k] < WIDTH[k] && (k !== 'fin' || !live.apercu && !todo.apercu.size && !live.copie && !todo.copie.size) && (k !== 'copie' || !live.apercu && !todo.apercu.size || [...todo.copie].some(i => !known.get(i)?.proxy))) {
    const m = next(k); if (!m) break; live[k]++
    if (k === 'apercu') { if (!batch) { batch = { n: 0, of: 0, end: () => {} }; const b = batch; job('Lecture des rushes', p => new Promise<void>(ok => { b.p = p; b.end = ok })) } batch.of = Math.max(batch.of, batch.n + todo.apercu.size + live.apercu) }
    make(k, m).catch(e => { const n = (tried.get(m.id + k) ?? 0) + 1; tried.set(m.id + k, n); if (e.message !== 'Annulé' && k !== 'fin') upd(m, m.proxy || m.kind === 'audio' ? { error: e.message } : { status: 'error', error: e.message }); if (k !== 'apercu' && /place sur le disque/.test(e.message)) { todo[k].clear(); send('notice', e.message) } }).finally(() => {
      live[k]--; if (k === 'apercu' && batch) { batch.n++; batch.p?.(batch.n / batch.of, `${batch.n} sur ${batch.of}`); if (!live.apercu && !todo.apercu.size) { batch.end(); batch = null } } pump()
    })
  }
}
const newId = () => 'm' + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 5)
async function importFile(file: string, origin?: Media['origin']): Promise<Media> {
  const f = path.resolve(file), p = await F.probe(f), m = await F.describe(f, newId(), p); if (origin) m.origin = origin; known.set(m.id, m); allow(m.path)
  if (m.kind === 'video' && F.direct(m, p)) { m.proxy = m.path; m.status = 'ready' } if (m.kind === 'audio') m.status = 'ready'
  if (m.kind === 'image') { m.proxy = await F.still(m); allow(m.proxy); m.status = 'ready' }
  plan(m); setTimeout(() => { pump(); if (lib) post('first', [...known.values()].map(x => x.path)).catch(() => {}) }, 30); return m
}
/** Les médias posés dans le montage, dans l'ordre : eux seuls reçoivent le son complet et une copie fluide. */
function use(ids: string[]) { used = ids; for (const i of ids) { const m = known.get(i); if (m && !['son', 'copie'].some(k => (tried.get(i + k) ?? 0) > 1)) plan(m) } const on = new Set(ids); for (const i of todo.copie) if (!on.has(i) && known.get(i)?.proxy) todo.copie.delete(i); for (const i of todo.son) if (!on.has(i)) todo.son.delete(i); pump() }
// ——— Compositions animées
const filming = new Map<string, AbortController>()
/** Refait le rendu d'une composition puis l'échange d'un coup contre l'ancien, avec sa copie fluide et son son : le montage ne montre jamais un état intermédiaire. */
function film(id: string, name: string, spec: CompSpec, key: string) {
  filming.get(id)?.abort(); return job(`Composition ${name}`, async (p, s) => {
    const ctl = new AbortController(), stop = () => ctl.abort(); s.addEventListener('abort', stop); filming.set(id, ctl)
    try {
      const r = await Comps.render(spec, key, (f, m) => p(f * 0.85, m), ctl.signal), m = await F.describe(r.path, id); m.hasAlpha = r.alpha; m.space = 'rec709'
      m.proxy = await F.proxy(m, f => p(0.85 + f * 0.12, 'Copie fluide'), ctl.signal); m.strip = (await F.strip(m, m.proxy, true)).file; if (m.hasAudio) { m.peaks = await F.peaks(m.path); m.pcm = await F.pcm(m.path) } if (ctl.signal.aborted) throw new Error('Annulé')
      upd(known.get(id) ?? m, { path: m.path, duration: m.duration, hasAudio: m.hasAudio, hasAlpha: m.hasAlpha, audioCodec: m.audioCodec, bitDepth: m.bitDepth, colorTags: m.colorTags, size: m.size, proxy: m.proxy, strip: m.strip, peaks: m.peaks, pcm: m.pcm, status: 'ready', error: undefined, rendered: key, remarks: [...r.report.errors, ...r.report.blocked.map(u => `Adresse en ligne refusée : ${u}`)] }); return r.report
    } finally { s.removeEventListener('abort', stop); if (filming.get(id) === ctl) filming.delete(id) }
  }).promise
}
const inProject = (id: string) => { const m = known.get(id) ?? [...known.values()].find(x => x.name === id); return m && (m.kind === 'video' && !m.hasAlpha ? m.proxy ?? m.path : m.path) }
async function pool<T, R>(l: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> { const out: R[] = new Array(l.length); let i = 0; await Promise.all(Array.from({ length: Math.min(n, l.length) }, async () => { while (i < l.length) { const k = i++; out[k] = await f(l[k]) } })); return out }
const EXT = /\.(mp4|mov|m4v|mkv|avi|webm|mxf|mts|m2ts|ts|wmv|flv|mpe?g|3gp|gif|r3d|braw|wav|mp3|m4a|aac|flac|ogg|opus|aiff?|wma|png|jpe?g|webp|bmp|tiff?|heic|heif|avif|exr|dpx|tga|psd|jxl|hdr)$/i
/** Fichiers à importer : les dossiers sont ouverts, et chaque suite d'images numérotées ne compte que pour un rush. */
const expand = (ps: string[]) => {
  const l = [...new Set(ps.flatMap(p => { if (Seq.isSeq(p)) return [p]; try { return fs.statSync(p).isDirectory() ? (fs.readdirSync(p, { recursive: true }) as string[]).filter(f => EXT.test(f) && !path.basename(f).startsWith('.')).sort().map(f => path.join(p, f)).slice(0, 200000) : [p] } catch { throw new Error(`Introuvable : ${p}`) } }))], g = Seq.gather(l), out: string[] = [...g.rest, ...g.seqs.map(Seq.nameOf)]
  // Une seule image EXR ou DPX choisie dans une suite désigne toute la suite.
  return [...new Set(out.map(f => { if (Seq.isSeq(f) || !/\.(exr|dpx|cin)$/i.test(f)) return f; try { const s = Seq.find(f); return s.to - s.from >= 4 ? Seq.nameOf(s) : f } catch { return f } }))].sort()
}
/** Suite d'images → rush sans perte, avec son nom et sa provenance. */
const importSeq = (file: string, o: { fps?: number; layer?: string; space?: Media['space']; origin?: Media['origin'] } = {}) => { if (/\.(mov|mp4|m4v|mxf|mkv|avi)$/i.test(file)) return importFile(file, o.origin); const s = Seq.find(file), label = path.basename(Seq.nameOf(s)); return job(`Suite ${label}`, async (p, sig) => { const fps = o.fps || 24, r = await Seq.load(s, { fps, layer: o.layer, space: o.space, out: outFile('suite', '.mkv') }, p, sig), m = await importFile(r.path, o.origin); m.name = label; m.space = r.space; m.fps = fps; m.tc = s.from / fps; m.seq = { files: Seq.nameOf(s), from: s.from, to: s.to, ...(o.layer ? { layer: o.layer } : {}), ...(r.layers ? { layers: r.layers } : {}), ...(r.notes.length ? { notes: r.notes } : {}) }; return m }).promise }
const outFile = (tag: string, ext: string) => path.join(D('creations'), `${tag}-${Date.now().toString(36)}${ext}`)

// ——— Projets
let vaultOf: Vault | undefined; const copies = () => vaultOf ??= new Vault(D('sauvegardes'))
const recent = (f: string) => { settings.recent = [f, ...settings.recent.filter(x => x !== f)].slice(0, 12); saveSettings(); app.addRecentDocument(f) }
async function openProject(f: string) {
  const { project: p, notes, rescued } = await readProject(f, copies())
  for (const m of Object.values(p.media)) if (m.comp && !fs.existsSync(m.path)) { m.path = ''; m.status = 'pending'; delete m.rendered; delete m.error; for (const k of ['proxy', 'pcm', 'peaks', 'strip'] as const) delete m[k] }
  const dir = path.dirname(f), lost = Object.values(p.media).filter(m => m.path && !fs.existsSync(m.path)), back = Relink.near(lost, [dir, path.dirname(dir)]), missing: string[] = []
  for (const m of lost) { const x = back.get(m.id); if (x) moved(m, x); else { missing.push(m.path); m.error = Relink.GONE } }
  used = []; await revive(Object.values(p.media).filter(m => m.path))
  for (const x of Object.values(p.mattes)) allow(x.path); allow(p.brand?.logo)
  for (const m of Object.values(p.models ?? {})) if (!fs.existsSync(m.path)) { const n = path.basename(m.path.replace(/\\/g, '/')), g = [path.join(dir, n), path.join(dir, 'modeles', n)].find(x => fs.existsSync(x)); if (g) m.path = g; else missing.push(m.path) }
  // Un fichier abîmé n'est pas remplacé d'office : la copie retrouvée demande un nouvel enregistrement.
  return { project: p, file: rescued ? null : f, missing, notes, rescued }
}
const moved = (m: Media, to: string) => { if (m.proxy === m.path) m.proxy = to; m.path = to; delete m.error }
/** Remet des médias en service. Un rush absent dont la copie fluide existe encore reste montable ; seul l'export le réclame. */
async function revive(ms: Media[]) {
  for (const m of ms) { const gone = m.error === Relink.GONE; if (gone && m.proxy === m.path) delete m.proxy; for (const k of ['proxy', 'pcm', 'peaks', 'strip'] as const) if (m[k] && !fs.existsSync(m[k]!)) delete m[k]; for (const x of [gone ? undefined : m.path, m.proxy, m.pcm, m.peaks, m.strip]) allow(x); if (gone) { m.status = m.proxy || m.kind === 'audio' && m.pcm ? 'ready' : 'error'; continue } if (m.status === 'error') { m.status = 'pending'; delete m.error } known.set(m.id, m) }
  const list = ms.filter(m => m.error !== Relink.GONE && m.status !== 'error'); await pool(list.filter(m => m.kind !== 'audio' && !m.proxy), 4, async m => { try { if (m.kind === 'image') m.proxy = allow(await F.still(m)); else if (F.direct(m, await F.probe(m.path))) m.proxy = m.path; if (m.proxy) m.status = 'ready' } catch (e: any) { m.status = 'error'; m.error = e.message } }); for (const m of list) { if (m.kind === 'audio') m.status = 'ready'; if (m.status !== 'error') plan(m) } setTimeout(pump, 400)
}
/** Cherche les rushes absents dans un dossier choisi, et rend ceux qu'il a retrouvés. */
async function relink(root: string, lost: Media[]) { const r = await Relink.search(lost, path.resolve(root)), ms = lost.filter(m => r.found.has(m.id)); for (const m of ms) { moved(m, r.found.get(m.id)!); if (!m.codec) { const was = m.tc, name = m.name; Object.assign(m, await F.describe(m.path, m.id)); m.name = name.includes('.') ? name : m.name; if (was !== undefined && m.tc === undefined) m.tc = undefined } } await revive(ms); return { media: ms, other: r.other } }

// ——— Export
function runExport(project: Project, opts: ExportOpts, luts: Record<string, string>) {
  opts.out = path.resolve(opts.out.replace(/^~(?=$|[\\/])/, os.homedir()))
  return job(`Export ${path.basename(opts.out)}`, (p, s) => new Promise<any>((ok, no) => {
    const w = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, backgroundThrottling: false } }), block = powerSaveBlocker.start('prevent-app-suspension'); let over = false
    const fin = (f: () => void) => { if (over) return; over = true; powerSaveBlocker.stop(block); if (!w.isDestroyed()) w.destroy(); f() }
    w.webContents.on('ipc-message', (_, ch, ...a) => { if (ch === 'export:ready') void F.chip().then(chip => { if (!w.isDestroyed()) w.webContents.send('export:start', { project, opts, luts, ffmpeg: F.ffmpegPath(), cache: F.cacheDir(), chip }) }); if (ch === 'export:progress') p(a[0], a[1]); if (ch === 'export:done') fin(() => a[0].ok ? ok(a[0].result) : no(new Error(a[0].error))) })
    w.webContents.on('render-process-gone', (_, d) => fin(() => no(new Error(`Le rendu s'est arrêté (${d.reason}).`)))); s.addEventListener('abort', () => { if (!w.isDestroyed()) w.webContents.send('export:stop'); setTimeout(() => fin(() => no(new Error('Annulé'))), 4000) }); w.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); w.loadFile(path.join(HERE, '../dist/export.html'))
  }))
}

// ——— Agent
let mcp: Mcp, agent: AgentLink | LocalAgent | null = null; const calls = new Map<number, (r: ToolResult) => void>(), asks = new Map<number, (r: string | null) => void>(); let cn = 0
const callTool = (name: string, args: any, source: string, signal: AbortSignal) => new Promise<ToolResult>(ok => { const id = ++cn; if (!win) { ok({ isError: true, content: [{ type: 'text', text: 'Contrechamp est fermé.' }] }); return } calls.set(id, ok); signal.addEventListener('abort', () => { if (calls.delete(id)) { send('tool:abort', id); ok({ isError: true, content: [{ type: 'text', text: 'Annulé.' }] }) } }); send('tool', id, name, args, source) })

const higgsVault: higgs.Vault = { read: () => key('higgsfield'), write: v => { api['settings.key']('higgsfield', v) } }
/** Rien ne sort en mode local strict : la règle vaut ici, là où partent les données, et pas seulement dans l'interface. */
const online = (what: string) => { if (settings.localOnly) throw new Error(`${what} envoie des données en ligne, et le mode local strict est actif. Vous pouvez le lever dans les réglages.`) }
/** Une adresse peut emporter des données dans ses paramètres : le mode local strict les refuse toutes. Seuls les modèles d'IA, demandés par leur nom, se téléchargent encore. */
const reach = (what: string) => { if (settings.localOnly) throw new Error(`${what} contacte un site, et le mode local strict est actif. Vous pouvez le lever dans les réglages.`) }; Motion.setGate(() => reach('Ce téléchargement'))
const servers = (): Server[] => [...LOCALS, ...(settings.modelServer?.url ? [{ id: 'local:perso', label: settings.modelServer.label || 'Mon serveur', url: settings.modelServer.url, kind: 'openai' as const, key: key('modele') || undefined }] : []), ...(settings.providers ?? []).filter(p => p.agent).map(p => ({ id: `own:${p.id}`, label: p.label, url: p.url, kind: 'openai' as const, key: key(`fournisseur:${p.id}`) || undefined, header: p.header, chat: p.chat }))]
const api: Record<string, (...a: any[]) => any> = {
  boot: async () => ({ settings: publicSettings(), platform: process.platform, version: app.getVersion(), open: openArg, mcp: { url: mcp.url(), port: mcp.port }, home: os.homedir(), videos: app.getPath('videos'), ram: os.totalmem(), /** Essais automatiques : ni micro, ni téléchargement au lancement. */ mute: !!process.env.CONTRECHAMP_MUET }),
  'settings.set': (x: Partial<Settings>) => { const { keys: _k, customModels: _c, providers: _p, ...r } = x; delete (r as any).library; Object.assign(settings, r); saveSettings(); return publicSettings() },
  'settings.key': (k: string, v: string) => { kept.delete(k); if (v && !vault()) { delete settings.keys[k]; kept.set(k, v.trim()) } else if (v) settings.keys[k] = 'enc:' + safeStorage.encryptString(v.trim()).toString('base64'); else delete settings.keys[k]; saveSettings(); return publicSettings() },
  'dialog.import': async () => { const r = await dialog.showOpenDialog(win!, { title: 'Importer des médias ou des modèles 3D', properties: ['openFile', 'multiSelections', ...(process.platform === 'darwin' ? ['openDirectory' as const] : [])] }); return r.filePaths },
  'dialog.open': async () => (await dialog.showOpenDialog(win!, { filters: [{ name: 'Projet Contrechamp', extensions: ['contrechamp'] }], properties: ['openFile'] })).filePaths[0],
  'dialog.save': async (name: string, ext: string, label: string) => (await dialog.showSaveDialog(win!, { defaultPath: path.isAbsolute(name) ? name : path.join(app.getPath('videos'), name), filters: [{ name: label, extensions: [ext] }] })).filePath,
  'dialog.lut': async () => (await dialog.showOpenDialog(win!, { filters: [{ name: 'LUT', extensions: ['cube'] }], properties: ['openFile'] })).filePaths[0],
  'media.expand': (paths: string[]) => expand(paths), 'media.sequence': importSeq, 'media.import': (paths: string[], fps?: number) => pool(paths, 4, async f => { try { return Seq.isSeq(f) ? await importSeq(f, { fps }) : await importFile(f) } catch (e: any) { return { error: e.message, path: f } } }), 'media.use': use, 'media.strip': async (m: Media, page: number) => allow(await F.stripPage(m, page)),
  'media.url': async (url: string) => { reach('Un import par adresse'); const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw new Error('Adresse http(s) attendue.'); const r = await net.fetch(url); if (!r.ok) throw new Error(`Téléchargement refusé (${r.status}).`); const ct = r.headers.get('content-type') ?? '', ext = path.extname(u.pathname) || (ct.includes('png') ? '.png' : ct.includes('jpeg') ? '.jpg' : ct.includes('webp') ? '.webp' : ct.includes('mpeg') && ct.includes('audio') ? '.mp3' : ct.includes('wav') ? '.wav' : ct.includes('quicktime') ? '.mov' : '.mp4'), f = path.join(D('telechargements'), (path.basename(u.pathname, ext).replace(/[^\w.-]/g, '_').slice(0, 60) || 'media') + '-' + Date.now().toString(36) + ext); fs.writeFileSync(f, Buffer.from(await r.arrayBuffer())); return importFile(f) },
  /** Médias d'une version gardée qui ne sont plus dans le projet : remis en service. */
  'media.adopt': async (ms: Media[]) => { for (const m of ms) { if (m.comp && !fs.existsSync(m.path)) { m.path = ''; m.status = 'pending'; delete m.rendered; for (const k of ['proxy', 'pcm', 'peaks', 'strip'] as const) delete m[k] } else if (!fs.existsSync(m.path)) m.error = Relink.GONE } await revive(ms.filter(m => m.path)); return ms },
  'gemini.saved': async (refs:{id:string;path:string}[]) => {
    const files = (await fs.promises.readdir(F.cacheDir())).filter(f=>(f.includes('-gem-flash38-v1-') || f.includes('-gem-lite1-')) && f.endsWith('.txt'))
    const notes = []
    for (const ref of refs) {
      const m = known.get(ref.id)
      if (!m || m.path!==ref.path || !fs.existsSync(m.path)) continue
      for (const file of files) {
        const match = file.match(/^[a-f0-9]+-((?:gem-flash38-v1|gem-lite1)-([0-9.]+)-([0-9.]+)-([01]))\.txt$/)
        if (!match) continue
        const location = F.cached(m.path,match[1],'.txt')
        if (path.basename(location)!==file) continue
        const description = await fs.promises.readFile(location,'utf8').catch(()=>'')
        if (description) notes.push({media:m.id,from:Number(match[2]),to:Number(match[3]),audio:match[4]==='1',description})
      }
    }
    return notes
  },
  'gemini.stopAuto': () => {
    for(const j of jobs.values()) if(j.state==='run' && j.label==='Analyse automatique Gemini') j.ctl.abort()
  },
  'gemini.understand': (id: string, file: string, from: number, to: number, audio: boolean, background=false) => {
    online('Gemini')
    const m = known.get(id)
    if (!m || m.path !== file) throw Error('Source indisponible.')
    if ([...jobs.values()].some(j => j.label === 'Gemini · Compréhension' && j.state === 'run')) throw Error('Gemini est déjà en cours.')
    return job(background?'Analyse automatique Gemini':'Gemini · Compréhension', (_p, signal) => understand(m, from, to, audio, key('gemini'), signal, background)).promise
  },
  'gemini.run': (refs:{id:string;path:string}[],step:number,sound:boolean,query:string,preview=false,detached=false) => {
    online('Gemini')
    const k=key('gemini')
    if (!k || !refs.length) throw Error('Clé ou sélection absente.')
    const ms=refs.map(r=>{
      const m=known.get(r.id)
      if (!m || m.path!==r.path) throw Error('Source indisponible.')
      return m
    })
    const label = preview ? 'Gemini · Repérage' : query ? 'Gemini · Recherche' : 'Gemini · Indexation'
    if ([...jobs.values()].some(j => j.label === label && j.state === 'run')) throw Error(label+' déjà en cours.')
    const task = job(label,(p,s)=>processGemini(ms,step,sound,k,query,p,s,preview,geminiBackground(s)))
    if (detached && !preview && !query) {
      task.promise.catch(() => {})
      return {job:task.id,background:true}
    }
    return task.promise
  },
  'media.survey': (id: string, file: string, count: number) => {
    const m = known.get(id)
    if (!m || m.path !== file) throw new Error('Rush indisponible.')
    return previewFrames(m, count)
  },
  'media.analyze': (m: Media) => job(`Analyse de ${m.name}`, (p, s) => fullAnalysis(m, p, s)).promise,
  'media.reveal': (p: string) => { if (fs.existsSync(p)) shell.showItemInFolder(p) },
  'audio.prepare': async (m: Media, speed: number, denoise: number, warp?: any) => { const f = pcmFilter(speed, denoise); return allow(warp ? await compute<string>('warp', { path: m.path, filter: f, warp }) : m.path.endsWith('.f32') && !f ? m.path : await F.pcm(m.path, f)) },
  /** Mixage d'un sous-montage : déjà fait, ou écrit minute par minute. */
  'audio.nest': (key: string) => { const f = F.nestFile(key), pk = f + '.pk'; return fs.existsSync(f) && fs.existsSync(pk) ? { path: allow(f), peaks: new Uint8Array(fs.readFileSync(pk)) } : null },
  'audio.nest.write': (key: string, at: number, b?: Uint8Array, peaks?: Uint8Array) => { const f = F.nestFile(key), t = f + '.part'; if (b) { const h = fs.openSync(t, at ? 'r+' : 'w'); try { fs.writeSync(h, b, 0, b.length, at * 8) } finally { fs.closeSync(h) } } if (!peaks) return null; fs.writeFileSync(f + '.pk', peaks); fs.renameSync(t, f); return allow(f) },
  'audio.beats': (m: Media) => job(`Temps de ${m.name}`, (p, s) => compute('beats', { path: m.path }, p, s)).promise,
  'audio.align': (files: { id: string; path: string }[], pairs: [string, string][]) => job('Synchronisation du son', (p, s) => compute('align', { files, pairs }, p, s)).promise,
  /** Copie d'un son ramenée à l'horloge de la caméra : deux appareils dérivent de quelques images par heure. */
  'audio.conform': (m: Media, drift: number) => job(`Mise à l’heure de ${m.name}`, async (_, s) => { const out = outFile('son-cale', '.wav'); let best = [48000, 48000], e = Infinity; for (let r = 96000; r < 192000; r++) { const q = Math.round(r * (1 + drift)), d = Math.abs(q / r - 1 - drift); if (d < e) { e = d; best = [r, q] } } await F.run(['-y', '-i', m.path, '-vn', '-map', '0:a:0', '-af', `aresample=${best[0]}:async=1:first_pts=0,asetrate=${best[1]},aresample=48000`, '-c:a', 'pcm_s24le', out], { signal: s }); const n = await importFile(out, { by: 'derived', from: m.id }); n.name = m.name.replace(/(\.\w+)?$/, ' (calé).wav'); return n }).promise,
  /** Prise de voix : WAV 24 bits, sans perte. */
  'take.save': async (x: Float32Array, rate: number, name: string) => {
    const n = x.length, b = Buffer.alloc(44 + n * 3); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 3, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 3, 28); b.writeUInt16LE(3, 32); b.writeUInt16LE(24, 34); b.write('data', 36); b.writeUInt32LE(n * 3, 40)
    for (let i = 0; i < n; i++) b.writeIntLE(Math.max(-8388608, Math.min(8388607, Math.round(x[i] * 8388607))), 44 + i * 3, 3); const out = outFile('prise', '.wav'); fs.writeFileSync(out, b); const m = await importFile(out, { by: 'derived' }); m.name = name + '.wav'; return m
  },
  'lut.read': (p: string) => { if (!/\.cube$/i.test(p) || fs.statSync(p).size > 6e7) throw new Error('Fichier .cube attendu.'); return fs.readFileSync(p, 'utf8') },
  'comp.inspect': (spec: CompSpec) => Comps.inspect(spec), 'comp.render': film, 'comp.frames': async (spec: CompSpec, times: number[], width?: number) => { const r = await Comps.frames(spec, times, width); return { report: r.report, frames: r.frames.map(f => ({ t: f.t, jpeg: new Uint8Array(f.jpeg) })) } },
  'comp.templates': () => Motion.templates(HERE), 'comp.styles': () => Motion.styles(HERE), 'comp.catalogue': () => Motion.catalogue(HERE).guides, 'comp.guide': (id: string) => Motion.guide(HERE, id), 'comp.fromCatalogue': (id: string) => Motion.fromCatalogue(HERE, id, D('compositions')),
  /** Dossier, page HTML ou archive ZIP d'OpenMotion ou de HyperFrames. */
  'comp.import': async (f: string) => { const x = path.resolve(f); if (/\.zip$/i.test(x)) { const t = fs.mkdtempSync(path.join(D('compositions'), 'zip-')); try { await Motion.unzip(x, t); return await Motion.fromFolder(t, D('compositions')) } finally { fs.rmSync(t, { recursive: true, force: true }) } } return Motion.fromFolder(fs.statSync(x).isDirectory() ? x : path.dirname(x), D('compositions')) },
  'model.open': (f: string) => { const p = path.resolve(f); if (!Motion.MODEL.test(p)) throw new Error('Ce n’est pas un modèle 3D.'); if (!fs.existsSync(p)) throw new Error(`Introuvable : ${p}`); if (fs.statSync(p).size > 1.5e9) throw new Error('Ce modèle dépasse 1,5 Go.'); allow(p); besides.add(path.dirname(p)); return true },
  'dialog.workflow': async () => (await dialog.showOpenDialog(win!, { title: 'Workflow ComfyUI, format API', filters: [{ name: 'Workflow', extensions: ['json'] }], properties: ['openFile'] })).filePaths[0],
  'dialog.comp': async () => (await dialog.showOpenDialog(win!, { title: 'Projet OpenMotion, HyperFrames ou page HTML', filters: [{ name: 'Archive ou page', extensions: ['zip', 'html'] }], properties: ['openFile'] })).filePaths[0],
  'dialog.zip': async () => (await dialog.showOpenDialog(win!, { title: 'Projet complet', filters: [{ name: 'Projet complet', extensions: ['zip'] }], properties: ['openFile'] })).filePaths[0], 'dialog.image': async () => { const f = (await dialog.showOpenDialog(win!, { filters: [{ name: 'Image', extensions: ['svg', 'png', 'webp', 'jpg', 'jpeg'] }], properties: ['openFile'] })).filePaths[0]; return allow(f) },
  'project.pack': (p: Project, out: string, used: string[] | null) => job('Projet complet', (pr, s) => Motion.pack(p, path.resolve(out.replace(/^~(?=$|[\\/])/, os.homedir())), used && new Set(used), pr, s)).promise,
  'project.unpack': (zip: string, into?: string) => job('Ouverture du projet complet', () => Motion.unpack(zip, into ?? path.dirname(zip))).promise,
  'versions.list': (id: string) => Motion.versions(D('versions'), id), 'versions.keep': (p: Project, v: any) => Motion.keep(D('versions'), p, v), 'versions.get': (pid: string, id: string) => Motion.version(D('versions'), pid, id), 'versions.forget': (pid: string, id: string) => Motion.forget(D('versions'), pid, id),
  'brand.site': (u: string) => (reach('La lecture d’une charte'), job)(`Charte de ${u.replace(/^https?:\/\//, '').slice(0, 40)}`, async () => { const r = await Motion.brandOf(u, D('marques')); allow(r.brand.logo); return r }).promise, 'brand.list': () => { try { return JSON.parse(fs.readFileSync(path.join(D('marques'), 'chartes.json'), 'utf8')) } catch { return [] } }, 'brand.keep': (l: any[]) => { fs.writeFileSync(path.join(D('marques'), 'chartes.json'), JSON.stringify(l)); for (const b of l) allow(b.logo); return l },
  'project.save': async (p: Project, f: string) => { const x = /\.contrechamp$/i.test(f) ? f : f + '.contrechamp'; await writeSafe(x, JSON.stringify(p)); recent(x); copies().keep(p, x).catch(e => send('notice', e.message)); return x },
  'project.autosave': (p: Project, f?: string) => copies().keep(p, f ?? null), 'project.copies': (id: string) => copies().list(id), 'project.kept': () => copies().projects(),
  'project.copy': async (id: string) => { const f = copies().where(id), r = await openProject(f); return { ...r, file: null, rescued: undefined } },
  'dialog.unsaved': async (why: string) => (await dialog.showMessageBox(win!, { type: 'warning', title: 'Contrechamp', message: 'Le projet n’a pas pu être enregistré.', detail: why, buttons: ['Réessayer', 'Rester dans Contrechamp', 'Fermer sans enregistrer'], defaultId: 0, cancelId: 1, noLink: true })).response,
  'conform.read': (f: string) => { const p = path.resolve(f.replace(/^~(?=$|[\\/])/, os.homedir())), x = fs.statSync(p).isDirectory() ? path.join(p, 'Info.fcpxml') : p; if (!/\.(edl|fcpxml|xml|otio)$/i.test(x) || fs.statSync(x).size > 3e8) throw new Error('Fichier EDL, FCPXML, XML ou OTIO attendu.'); const b = fs.readFileSync(x); return b[0] === 0xff && b[1] === 0xfe ? b.toString('utf16le') : b.toString('utf8') },
  /** Rushes cités par un montage : à leur place, à côté du fichier, puis dans le dossier indiqué. */
  'conform.find': async (l: { id: string; path: string }[], folder: string | undefined, file: string) => {
    const out: Record<string, string> = {}, rest: { id: string; path: string; size: number }[] = []; for (const x of l) if (path.isAbsolute(x.path) && fs.existsSync(x.path) && fs.statSync(x.path).isFile()) out[x.id] = x.path; else rest.push({ ...x, size: 0 }); if (!rest.length) return out
    for (const root of [folder && path.resolve(folder.replace(/^~(?=$|[\\/])/, os.homedir())), path.dirname(path.resolve(file))]) { if (!root) continue; const r = await Relink.search(rest.filter(x => !out[x.id]), root); for (const [k, v] of r.found) out[k] = v } return out
  },
  'dialog.conform': async () => (await dialog.showOpenDialog(win!, { title: 'Montage à reprendre', filters: [{ name: 'Montage', extensions: ['edl', 'fcpxml', 'xml', 'otio'] }], properties: ['openFile'] })).filePaths[0],
  'project.open': openProject, 'project.relink': relink, 'dialog.folder': async (title: string) => (await dialog.showOpenDialog(win!, { title, properties: ['openDirectory'] })).filePaths[0],
  'project.recover': async () => { const l = await copies().last_(); if (!l) return null; try { const r = await openProject(copies().where(l.id)); return { ...r, file: l.file, at: l.at } } catch { return null } },
  'text.read': (f: string) => { const p = path.resolve(f.replace(/^~(?=$|[\\/])/, os.homedir())); if (!/\.(srt|vtt|ass|ssa|txt|fountain|md)$/i.test(p)) throw new Error('Fichier texte attendu : .srt, .vtt, .ass, .fountain, .txt ou .md.'); if (!fs.existsSync(p)) throw new Error(`Fichier introuvable : ${p}`); if (fs.statSync(p).size > 2e7) throw new Error('Fichier trop gros pour du texte.'); const b = fs.readFileSync(p); if (b[0] === 0xff && b[1] === 0xfe) return b.toString('utf16le'); const t = b.toString('utf8'); return t.includes('\ufffd') ? new TextDecoder('windows-1252').decode(b) : t },
  /** Versions revenues des trucages : suites d'images et films dont le nom commence par celui d'un plan. */
  'vfx.scan': (roots: string[], names: string[]) => { const files: string[] = []; for (const r of roots) { const dir = path.resolve(r.replace(/^~(?=$|[\\/])/, os.homedir())); if (!fs.existsSync(dir)) continue; files.push(...(fs.readdirSync(dir, { recursive: true }) as string[]).filter(f => EXT.test(f)).slice(0, 200000).map(f => path.join(dir, f))) } const g = Seq.gather([...new Set(files)], () => 1), all = [...g.seqs.map(s => ({ path: Seq.nameOf(s), one: Seq.fileAt(s, s.to) })), ...g.rest.filter(f => /\.(mov|mp4|mxf|mkv)$/i.test(f)).map(f => ({ path: f, one: f }))], out: any[] = []; for (const x of all) { const b = path.basename(x.path).toLowerCase(); if (/[_.-]plaque[_.-]/.test(b) || path.basename(path.dirname(x.path)).toLowerCase() === 'plaque') continue; const n = names.filter(k => b.startsWith(k.toLowerCase()) && !/[a-z0-9]/.test(b[k.length] ?? '')).sort((p, q) => q.length - p.length)[0]; if (n) out.push({ name: n, path: x.path, version: +(b.match(/v(\d{1,4})(?!.*v\d)/)?.[1] ?? 0), at: fs.statSync(x.one).mtimeMs }) } return out },
  'dialog.subtitles': async () => (await dialog.showOpenDialog(win!, { title: 'Sous-titres', filters: [{ name: 'Sous-titres', extensions: ['srt', 'vtt', 'ass', 'ssa'] }], properties: ['openFile'] })).filePaths[0],
  'file.write': (name: string, text: string) => { fs.mkdirSync(path.dirname(name), { recursive: true }); fs.writeFileSync(name, text); return name },
  'jobs.list': () => [...jobs.values()].map(pub), 'jobs.cancel': (id: string) => { const l = [...jobs.values()].filter(j => j.id === id || j.tag === id); if (id.startsWith('outil-')) dropped.add(id); l.forEach(j => j.ctl.abort()) },
  'job.tagged': async (tag: string, name: string, ...a: any[]) => { const f = api[name]; if (!f || name === 'job.tagged') throw new Error(`Appel inconnu : ${name}`); try { return await tags.run(tag, () => f(...a)) } finally { dropped.delete(tag) } },
  'shots.ready': () => fs.existsSync(path.join(conf().models, 'recherche/onnx-community/siglip2-base-patch32-256-ONNX')),
  /** Sans `cuts`, la lecture trouve aussi les changements de plan. `quiet` : lecture de fond. */ 'shots.see': (m: Media, cuts: number[] | undefined, vectors: boolean, quiet?: boolean) => job(`Lecture de ${m.name}`, async (p, s) => { const chip = await F.chip(), r = compute('see', { media: m, cuts, vectors, quiet, chip, models: conf().models }, p, s); if (quiet) prioritizePlayback(); return r }).promise,
  /** Ce que la lecture de fond peut faire sans rien télécharger de lourd. */
  'reading.can': async () => { const has = (d: string) => { try { return fs.readdirSync(d, { recursive: true }).some(f => /decoder_model_merged\w*\.onnx$/.test(String(f))) } catch { return false } }; return { speech: has(path.join(conf().models, 'whisper/onnx-community', `whisper-${{ turbo: 'large-v3-turbo' }[await size()] ?? await size()}_timestamped`)), voices: fs.existsSync(path.join(conf().models, 'speakers/model.onnx')), content: api['shots.ready'](), battery: powerMonitor.isOnBatteryPower(), room: F.room() > 3e9 } },
  'reading.rest': () => worker ? compute('rest', {}).catch(() => {}) : undefined,
  'shots.voices': (m: Media, speech: any[]) => job(`Voix de ${m.name}`, (p, s) => compute('voices', { media: m, speech }, p, s)).promise,
  'shots.rank': (files: any[], text?: string, like?: any, pairs?: any[]) => compute('rank', { files, text, like, pairs, models: conf().models }),
  'ai.segment': (m: Media, range: any, clicks: any, label: string) => job(`Détourage : ${label}`, async (p, s) => { const out = outFile('matte', '.mp4'), r = await compute('segment', { media: m, range, clicks, out }, p, s); allow(out); return { path: out, ...r } }).promise,
  'ai.refine': (m: Media, range: any, matte: any, reach: number, label: string) => job(`Bords fins : ${label}`, async (p, s) => { const out = outFile('matte', '.mp4'), r = await compute('refine', { media: m, range, matte, reach, out }, p, s); allow(out); return { path: out, ...r } }).promise,
  'ai.depth': (m: Media, range: any) => job(`Profondeur de ${m.name}`, async (p, s) => { const out = outFile('profondeur', '.mp4'), r = await compute('depth', { media: m, range, out }, p, s); allow(out); return { path: out, ...r } }).promise,
  'ai.surface': (m: Media, range: any, fine: string) => job(`Relief de ${m.name}`, async (p, s) => { const out = outFile('relief', '.mp4'), r = await compute('surface', { media: m, range, out, fine }, p, s); allow(out); return { path: out, ...r } }).promise,
  /** Recale une vidéo d'IA sur le vrai plan. Sans `make`, mesure seulement. */
  'ai.keep': (m: Media, made: Media, range: any, matte: any, o: any, make: boolean) => job(make ? 'Raccord au vrai plan' : 'Comparaison au vrai plan', async (p, s) => { const out = make ? outFile(o.mode === 'zone' ? 'rustine' : 'lumiere', '.mov') : undefined, r: any = await compute('keep', { media: m, made, range, matte, o, out }, p, s); if (!r.made) return r; const n = await importFile(out!, { by: 'ai', from: m.id, at: r.from, prompt: made.origin?.prompt, model: made.origin?.model }); n.space = m.space; return { ...r, media: n } }).promise,
  'ai.track': (m: Media, range: any, ref: number, model: string, region: any, label: string) => job(`Suivi : ${label}`, (p, s) => compute('track', { media: m, range, ref, model, region }, p, s)).promise,
  'ai.solve': (m: Media, range: any, o: any, label: string) => job(label, (p, s) => compute('solve', { media: m, range, o }, p, s)).promise,
  'ai.remove': (m: Media, matte: any, range: any, grow: number) => job('Effacement d’objet', async (p, s) => { const out = outFile('nettoye', '.mov'), r: any = await compute('remove', { media: m, matte, range, grow, out }, p, s), n = await importFile(out, { by: 'ai', from: m.id, at: r.from, model: 'LaMa + décor recomposé' }); n.space = m.space; return { ...r, media: n } }).promise,
  'ai.interpolate': (m: Media, range: any, factor: number) => job('Images intermédiaires', async (p, s) => { const out = outFile('ralenti', '.mov'), r: any = await compute('interpolate', { media: m, range, factor, out }, p, s), n = await importFile(out, { by: 'ai', from: m.id, at: r.from, model: 'RIFE' }); n.space = m.space; return { ...r, media: n } }).promise,
  'ai.upscale': (m: Media, range: any, factor: number) => job('Agrandissement', async (p, s) => { const out = outFile('agrandi', m.kind === 'image' ? '.png' : '.mov'), r: any = await compute('upscale', { media: m, range, factor, out }, p, s), n = await importFile(out, { by: 'ai', from: m.id, at: r.from, model: 'Real-ESRGAN' }); n.space = m.space; return { ...r, media: n } }).promise,
  /** Une transcription faite se garde à côté des copies de travail : rouvrir ou réimporter un rush ne la refait pas. */
  'ai.transcribe': (m: Media, language?: string, force = false, quiet = false) => job(`Transcription de ${m.name}`, async (p, s) => {
    const z = await size(), file = F.cached(m.path, `texte1-${z}-${language || 'auto'}`, '.json'); if (force) fs.rmSync(file, { force: true })
    await F.once(file, async t => { const mono = !m.pcm, r = compute('transcribe', { pcm: m.pcm ?? await F.voiceTrack(m.path, s, quiet ? 12 : 5), mono, size: z, language, quiet }, p, s); if (quiet) prioritizePlayback(); fs.writeFileSync(t, JSON.stringify(await r)) })
    const r = JSON.parse(fs.readFileSync(file, 'utf8')); if (settings.library.on) ask('spoken', m.path, r.segments.map((x: any) => ({ t: x.t, to: x.t + x.d, s: x.text }))).catch(() => {}); return r
  }).promise,
  'library.usual': usual, 'library.set': setLibrary, 'library.status': () => settings.library.on ? ask('status') : null, 'library.query': (q: any, where: string) => ask('query', q, where), 'library.warm': () => ask('warm'), 'library.rescan': () => ask('rescan'), 'library.thumb': (p: string, t: number) => ask('thumb', p, t),
  'library.pick': async () => (await dialog.showOpenDialog(win!, { title: 'Dossier à inclure dans la recherche', properties: ['openDirectory', 'multiSelections'] })).filePaths,
  /** Écoute ou lecture d'un résultat : seulement un fichier de l'index. */
  'library.preview': async (p: string) => { const e = await ask('entry', p); if (!e) throw new Error('Fichier hors de la recherche.'); return allow(e.path) },
  playing: (on: boolean) => { playing = on; prioritizePlayback(); giveWay(); libBusy() }, gesture: () => gesture(),
  /** Fournisseurs ajoutés à la main : ni l'agent ni la voix ne passent par ici. Une clé suit son adresse : en changer l'efface. */
  'providers.save': (p: Provider, secret?: string) => { const l = settings.providers ?? [], old = l.find(x => x.id === p.id), q = checkProvider({ ...p, id: old?.id ?? newId() }), k = `fournisseur:${q.id}`; if (old && new URL(old.url).origin !== new URL(q.url).origin) { delete settings.keys[k]; kept.delete(k) } settings.providers = [...l.filter(x => x.id !== q.id), q]; saveSettings(); if (secret?.trim()) api['settings.key'](k, secret); return { id: q.id, settings: publicSettings() } },
  'providers.remove': (id: string) => { settings.providers = (settings.providers ?? []).filter(x => x.id !== id); delete settings.keys[`fournisseur:${id}`]; kept.delete(`fournisseur:${id}`); if (settings.agent === `own:${id}`) { settings.agent = ''; agent?.stop(); agent = null } saveSettings(); return publicSettings() },
  /** Relit ce que propose un fournisseur et reporte les changements sur ses modèles. Rien n'est généré. */
  'providers.refresh': async (id: string) => { const p = settings.providers?.find(x => x.id === id); if (!p) throw new Error('Fournisseur inconnu.'); if (!cloud.isLocal(p.url)) online(p.label); const list = await cloud.listModels(p, key(`fournisseur:${id}`), settings.localOnly), now = refreshed((settings.providers ?? []).find(x => x.id === id) ?? p, list); if (settings.providers?.some(x => x.id === id)) { settings.providers = settings.providers.map(x => x.id === id ? checkProvider(now.provider) : x); saveSettings() } return { list, gone: now.gone, settings: publicSettings() } },
  /** Essaie une clé déjà enregistrée, sans rien dépenser. */
  /** Ouvre la page de Higgsfield dans le navigateur, puis attend la réponse. Réservé à l'interface. */
  'higgsfield.connect': async () => { online('Higgsfield'); await higgs.connect(higgsVault, u => void shell.openExternal(u)); return publicSettings() }, 'higgsfield.stop': () => higgs.cancel(), 'higgsfield.leave': () => { higgs.cancel(); higgs.drop(); return api['settings.key']('higgsfield', '') },
  'higgsfield.credits': () => { online('Higgsfield'); return higgs.credits(higgsVault) },
  'cloud.check': async (via: Exclude<Via, 'higgsfield'>) => { online(PROVIDERS[via].label); await cloud.check(via, key(PROVIDERS[via].key)); return true }, 'cloud.voices': () => { online('ElevenLabs'); return cloud.voices(key('elevenlabs')) },
  'cloud.add': async (via: 'fal' | 'replicate', name: string, kind: Kind) => { online(PROVIDERS[via].label); const c = await cloud.describe(via, name, kind, key(PROVIDERS[via].key)); settings.customModels = [...(settings.customModels ?? []).filter(x => x.id !== c.id), c]; saveSettings(); return { added: c, settings: publicSettings() } },
  /** Ajoute un workflow ComfyUI. `to` : serveur déjà enregistré ; sinon celui de `url`, créé au besoin. */
  'comfy.add': async (file: string, o: { name?: string; url?: string; to?: string; usd?: number } = {}) => {
    if (!fs.existsSync(file)) throw new Error(`Fichier introuvable : ${file}`); if (fs.statSync(file).size > 8e6) throw new Error('Ce fichier est trop gros pour un workflow.')
    let raw: any; try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { throw new Error('Ce fichier n’est pas un JSON lisible.') }
    const graph = readGraph(raw), slots = slotsOf(graph), kind = makes(graph) ?? (slots.video ? 'video' : 'image'), name = (o.name?.trim() || path.basename(file).replace(/\.json$/i, '').replace(/[_-]?api$/i, '').replace(/[_-]+/g, ' ')).slice(0, 60), l = settings.providers ?? [], url = o.url ? checkUrl(o.url) : undefined
    const at = o.to ? l.find(p => p.id === o.to && p.comfy) : l.find(p => p.comfy && (!url || p.url === url)); if (o.to && !at) throw new Error('Serveur ComfyUI inconnu.')
    const p = checkProvider({ ...(at ?? { id: newId(), label: 'ComfyUI', url: url ?? 'http://127.0.0.1:8188', comfy: true, agent: false, chat: [], models: [] }), models: [...(at?.models ?? []).filter(m => m.name !== name), { name, kind, ...(o.usd !== undefined ? { usd: o.usd } : {}), comfy: { graph, slots } }] })
    settings.providers = [...l.filter(x => x.id !== p.id), p]; saveSettings(); const state = settings.localOnly && !cloud.isLocal(p.url) ? { online: false, missing: [] as string[] } : await cloud.comfyCheck(p, key(`fournisseur:${p.id}`), settings.localOnly, Object.values(graph).map(n => n.class_type)); return { id: `own:${p.id}:${kind}:${name}`, server: p.url, kind, slots, ...state, settings: publicSettings() }
  },
  'comfy.check': (id: string) => { const p = settings.providers?.find(x => x.id === id && x.comfy); if (!p) throw new Error('Serveur ComfyUI inconnu.'); if (!cloud.isLocal(p.url)) online(p.label); return cloud.comfyCheck(p, key(`fournisseur:${id}`), settings.localOnly, p.models.flatMap(m => Object.values(m.comfy?.graph ?? {}).map(n => n.class_type))) },
  'cloud.forget': (id: string) => { settings.customModels = (settings.customModels ?? []).filter(x => x.id !== id); saveSettings(); return publicSettings() },
  'cloud.generate': (model: string, a: any, src: any, label: string) => { const m = findModel(model, settings.customModels, settings.providers); if (!m) throw new Error(`Modèle inconnu : ${model}`); if (!m.own?.local) online('Ce modèle'); return job(label, async (p, s) => { const f: any = { images: src.images }; if (src.video) f.video = await extract(src.video, src.range, src.min, m); if (src.mask) f.mask = await extract(src.mask, src.maskRange, src.min, m); if (src.audio) f.audio = await wav(src.audio, src.audioRange); const files = await cloud.generate(key(accountOf(m).key), m, a, f, D('creations'), p, s, settings.localOnly, higgsVault); return Promise.all(files.map(async (x, i) => { const n = await importFile(x, { by: 'ai', from: src.from, at: src.range?.from, prompt: a.prompt, model: m.id }); if (kindOf(m)) n.name = `${String(a.prompt).replace(/\s+/g, ' ').trim().slice(0, 48)}${files.length > 1 ? ` ${i + 1}` : ''}${path.extname(x)}`; return n })) }).promise },
  'frame.save': (png: Uint8Array) => { const f = outFile('image', '.png'); fs.writeFileSync(f, png); return f },
  'voice.state': async () => voice('has', {}), 'voice.ears': () => warm('ears', 'Écoute de vos ordres'), 'voice.mouth': () => warm('mouth', 'Voix de Contrechamp'), 'voice.do': (fn: string, a: any) => { if (!['open', 'hold', 'loud', 'drop', 'words', 'say'].includes(fn)) throw new Error('refusé'); return voice(fn, a) }, 'voice.lang': async () => { if (vox) await voice('lang', { lang: settings.language, size: await size() }) },
  'files.browse': browse, 'project.place': place,
  dictate: async (pcm: Float32Array) => compute('dictate', { pcm: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength), size: await size(), language: settings.language || undefined }), 'speech.warm': async () => { const s = await size(); return job('Reconnaissance vocale', p => compute('warm', { size: s }, p)).promise },
  'export.start': (p: Project, o: ExportOpts, l: Record<string, string>) => { const tl = p.timelines[o.timeline], gone = new Set([...new Set(Object.values(tl.clips).filter(c => c.on !== false && c.start < (o.to ?? Infinity) && c.start + c.dur > (o.from ?? 0)).flatMap(c => c.media ? [c.media] : c.nest && p.timelines[c.nest] ? mediaIn(p, p.timelines[c.nest]) : []))].map(i => p.media[i]).filter(m => m && !fs.existsSync(m.path)).map(m => m.name)); if (gone.size) throw new Error(`${gone.size > 1 ? `${gone.size} rushes du film sont introuvables` : 'Un rush du film est introuvable'} : ${[...gone].slice(0, 4).join(', ')}${gone.size > 4 ? ` et ${gone.size - 4} autre${gone.size > 5 ? 's' : ''}` : ''}. Reliez-les depuis l’onglet Médias avant d’exporter.`); const j = runExport(p, o, l); exporting++; prioritizePlayback(); giveWay(); return j.promise.finally(() => { if (!--exporting) { prioritizePlayback(); giveWay(); pump() } }) },
  /** Une seule image, calculée comme à l'export depuis les rushes d'origine. */
  /** Relecture d'un fichier livré : tout est mesuré sur le fichier lui-même. */
  'render.read': (file: string, times: number[]) => job('Relecture du fichier', async (p, signal) => {
    const f = path.resolve(file); if (!fs.existsSync(f) || !fs.statSync(f).isFile()) throw new Error(`Fichier introuvable : ${f}`); const q = await F.probe(f), log = await F.run(['-hide_banner', '-nostats', '-i', f, ...(q.video ? ['-vf', 'blackdetect=d=0.12:pix_th=0.03,freezedetect=n=0.0003:d=1.5'] : ['-vn']), ...(q.audio ? ['-af', 'silencedetect=n=-55dB:d=1.5,ebur128=peak=true:framelog=quiet'] : ['-an']), '-f', 'null', '-'], { signal }); p(0.7)
    const N = (r: RegExp) => [...log.matchAll(r)].map(m => m.slice(1).map(Number)), pair = (a: RegExp, b: RegExp) => { const x = N(a), y = N(b); return x.map((s, i) => [s[0], y[i]?.[0] ?? q.duration]) }, sum = log.slice(log.lastIndexOf('Summary')), num = (r: RegExp) => { const m = sum.match(r); return m ? +m[1] : undefined }, frames: (Uint8Array | null)[] = [], d = fs.mkdtempSync(path.join(F.cacheDir(), 'relecture-'))
    try { if (q.video) for (const [i, t] of times.slice(0, 16).entries()) { const o = path.join(d, `${i}.png`); await F.run(['-y', '-ss', String(Math.max(0, t)), '-i', f, '-frames:v', '1', '-vf', 'scale=320:-2:flags=area', o], { signal }).catch(() => ''); frames.push(fs.existsSync(o) ? new Uint8Array(fs.readFileSync(o)) : null); p(0.7 + 0.3 * (i + 1) / times.length) } } finally { fs.rmSync(d, { recursive: true, force: true }) }
    return { file: f, size: fs.statSync(f).size, duration: q.duration, video: q.video && { codec: q.video.codec, width: q.video.width, height: q.video.height, fps: q.video.fps, bits: q.video.bits }, audio: q.audio, black: N(/black_start:([\d.]+) black_end:([\d.]+)/g), frozen: pair(/freeze_start: ([\d.]+)/g, /freeze_end: ([\d.]+)/g), silent: pair(/silence_start: (-?[\d.]+)/g, /silence_end: ([\d.]+)/g), loudness: q.audio ? { integrated: num(/I:\s+(-?[\d.]+) LUFS/), peak: num(/Peak:\s+(-?[\d.]+) dBFS/) } : undefined, frames }
  }).promise,
  'export.frame': async (p: Project, timeline: string, f: number, l: Record<string, string>) => { const d = fs.mkdtempSync(path.join(F.cacheDir(), 'image-')); try { await runExport(p, { timeline, format: 'png', out: path.join(d, 'i.png'), from: f, to: f + 1, loudness: null } as ExportOpts, l).promise; return new Uint8Array(fs.readFileSync(path.join(d, 'i', `${String(f).padStart(6, '0')}.png`))) } finally { fs.rmSync(d, { recursive: true, force: true }) } },
  'loudness.file': (f: string) => F.loudnessOf(f),
  'agent.list': async () => { const [l, s] = await Promise.all([detect(settings.customAgent), Promise.all(servers().map(async s => ({ id: s.id, label: s.label, install: '', url: ({ 'local:ollama': 'https://ollama.com', 'local:lmstudio': 'https://lmstudio.ai', 'local:llamacpp': 'https://github.com/ggml-org/llama.cpp' } as any)[s.id] ?? s.url, path: (!settings.localOnly || isLocal(s.url)) && await reachable(s) ? s.url : undefined, local: isLocal(s.url), server: true })))]); return [...l.map(a => ({ ...a, local: false })), ...s] },
  'agent.models': (id: string) => { const s = servers().find(s => s.id === id); if (!s) throw new Error('Serveur inconnu.'); return models(s) },
  'agent.start': async (id: string, pid: string) => { agent?.stop(); agent = null; const srv = servers().find(s => s.id === id); if (!srv || !isLocal(srv.url)) online(srv ? srv.label : 'Cet agent'); mcp.short = settings.toolbox === 'courte' || settings.toolbox !== 'complete' && !!srv
    if (srv) { const a: LocalAgent = new LocalAgent({ server: srv, model: settings.agentOptions[id]?.model, guide: BRIEF_GUIDE, tools: () => mcp.listed('agent'), call: (n, x, sig) => callTool(n, x, 'agent', sig), onEvent: e => { if (agent === a || e.type === 'mode') send('agent', e) } }); agent = a; try { const r = await a.start(); settings.agent = id; (settings.agentOptions[id] ??= {}).model = r.options[0].value; saveSettings(); return r } catch (e) { if (agent === a) agent = null; throw e } }
    const cwd = D('agent/' + pid.replace(/\W/g, '')); fs.writeFileSync(path.join(cwd, 'AGENTS.md'), GUIDE); fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), GUIDE); fs.writeFileSync(path.join(cwd, 'GEMINI.md'), GUIDE); const a = new AgentLink({ id, custom: settings.customAgent, cwd, adapters: unpack(path.join(HERE, 'adapters')), claude: () => { const from = unpack(path.join(HERE, 'adapters/claude')), home = D('adaptateurs'); return claudeReady(from, home) ? claudeAdapter(from, home) : job('Adaptateur de Claude Code (Anthropic)', p => claudeAdapter(from, home, p)).promise }, node: process.execPath, mcp: { url: mcp.url('agent'), token: mcp.token, bridge: unpack(path.join(HERE, 'bridge.cjs')) }, onEvent: e => { if (agent === a || e.type === 'mode') send('agent', e) }, onAsk: x => new Promise(ok => { const n = ++cn; asks.set(n, ok); send('agent:ask', n, x) }), log: s => { if (DEV) console.error('[agent]', s) } }); agent = a; try { const r = await a.start(); for (const [k, v] of Object.entries(settings.agentOptions[id] ?? {})) if (r.options.some((o: any) => o.id === k && o.value !== v && o.options.some((q: any) => q.value === v))) await a.setOption(k, v).catch(() => {}); settings.agent = id; saveSettings(); return { ...r, options: a.options } } catch (e) { a.stop(); if (agent === a) agent = null; throw e } },
  'agent.prompt': (b: any[]) => { if (!agent) throw new Error('Aucun agent connecté.'); return agent.prompt(b).finally(() => send('agent', { type: 'end' })) }, 'agent.cancel': () => agent?.cancel(), 'agent.stop': () => { agent?.stop(); agent = null },
  'agent.option': async (id: string, v: string) => { (settings.agentOptions[settings.agent] ??= {})[id] = v; saveSettings(); await agent?.setOption(id, v) },
  'agent.answer': (n: number, v: string | null) => { asks.get(n)?.(v); asks.delete(n) },
  'mcp.command': () => ({ claude: `claude mcp add --transport http contrechamp ${mcp.url()} --header "Authorization: Bearer ${mcp.token}"`, json: JSON.stringify({ mcpServers: { contrechamp: { type: 'http', url: mcp.url(), headers: { Authorization: `Bearer ${mcp.token}` } } } }, null, 2) }),
  'tools.register': (t: any[]) => { mcp.tools = t }, 'tool.done': (id: number, r: ToolResult) => { calls.get(id)?.(r); calls.delete(id) },
  /** Licence du logiciel ou de ses composants, dans l'éditeur de texte du système. */
  'open.licence': (which: 'gpl' | 'tiers') => { const f = app.isPackaged ? path.join(process.resourcesPath, which === 'gpl' ? 'LICENSE.txt' : 'LICENCES-TIERCES.txt') : path.join(HERE, which === 'gpl' ? '../LICENSE' : 'LICENCES-TIERCES.txt'); return shell.openPath(f) },
  'open.url': (u: string) => { if (/^https:\/\//.test(u)) shell.openExternal(u) }, 'window.full': (on: boolean) => win?.setFullScreen(on), /** Le plein écran demande un geste ; un ordre dit à voix haute en est un. */ 'viewer.full': () => win?.webContents.executeJavaScript("document.querySelector('.viewer')?.requestFullscreen()", true).then(() => true), 'cache.clear': () => { for (const f of fs.readdirSync(F.cacheDir())) if (!allowed.has(path.join(F.cacheDir(), f))) fs.rmSync(path.join(F.cacheDir(), f), { force: true, recursive: true }) },
}
const size = async () => settings.speech === 'auto' ? (os.cpus().length >= 8 && os.totalmem() > 15e9 ? 'turbo' : os.cpus().length >= 4 ? 'small' : 'base') : settings.speech
/** Extrait envoyé en ligne : 1080p, haute qualité, allongé à la durée minimale du modèle s'il le faut. */
async function extract(file: string, r?: { from: number; to: number }, min = 0, m: { px?: number; frames?: number } = {}) { const out = outFile('extrait', '.mp4'), d = r ? r.to - r.from : 0, pad = r && min > d ? min - d : 0; await F.run(['-y', ...(r ? ['-ss', String(r.from)] : []), '-i', file, ...(r ? ['-t', String(d)] : []), '-vf', `scale='${m.px ? `trunc(min(min(1920,iw),sqrt(${m.px}*iw/ih))/2)*2` : 'min(1920,iw)'}':-2${pad ? `,tpad=stop_mode=clone:stop_duration=${pad.toFixed(3)}` : ''},format=yuv420p`, '-c:v', 'libx264', '-crf', '14', '-preset', 'fast', ...(m.frames ? ['-frames:v', String(m.frames)] : []), '-c:a', 'aac', '-movflags', '+faststart', out]); return out }
async function wav(file: string, r?: { from: number; to: number }) { const out = outFile('son', '.wav'); await F.run(['-y', ...(r ? ['-ss', String(r.from), '-t', String(r.to - r.from)] : []), '-i', file, '-vn', '-ar', '48000', out]); return out }

ipcMain.handle('api', async (e, name: string, ...a: any[]) => { if (e.sender !== win?.webContents) throw new Error('refusé'); const f = api[name]; if (!f) throw new Error(`Appel inconnu : ${name}`); try { return { ok: await f(...a) } } catch (x: any) { return { error: x?.message ?? String(x) } } })

async function createWindow() {
  win = new BrowserWindow({ width: 1600, height: 980, minWidth: 1100, minHeight: 700, show: false, backgroundColor: '#161616', title: 'Contrechamp', titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden', trafficLightPosition: { x: 14, y: 14 }, titleBarOverlay: process.platform === 'darwin' ? false : { color: '#161616', symbolColor: '#a8a8a8', height: 40 }, icon: path.join(HERE, '../dist/icon.png'), webPreferences: { preload: path.join(HERE, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } })
  win.once('ready-to-show', () => { if (!process.env.CONTRECHAMP_HEADLESS) { win?.maximize(); win?.show() } }); win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' } }); win.webContents.on('will-navigate', (e, u) => { if (!u.startsWith(DEV ?? 'file:')) e.preventDefault() })
  let closing = false, asked: ReturnType<typeof setTimeout> | undefined; win.on('close', e => { if (closing || !win) return; e.preventDefault(); if (asked) return; send('closing'); asked = setTimeout(() => { closing = true; win?.close() }, 20000); ipcMain.removeAllListeners('closed'); ipcMain.removeAllListeners('closing:hold'); ipcMain.once('closed', () => { clearTimeout(asked); closing = true; win?.close() })
    // L'enregistrement a échoué : l'application attend la décision de l'utilisateur au lieu de se fermer au bout de vingt secondes.
    ipcMain.once('closing:hold', () => { clearTimeout(asked); asked = undefined }) }); win.on('closed', () => { win = null })
  DEV ? await win.loadURL(DEV) : await win.loadFile(path.join(HERE, '../dist/index.html'))
}
app.on('second-instance', (_, argv) => { win?.show(); win?.focus(); const f = argv.find(a => /\.contrechamp$/i.test(a)); if (f) send('open', f) }); app.on('open-file', (e, f) => { e.preventDefault(); win ? send('open', f) : openArg = f })
app.whenReady().then(async () => {
  loadSettings(); F.setLight(process.env.CONTRECHAMP_LEGER ? process.env.CONTRECHAMP_LEGER === '1' : os.cpus().length <= 4 && screen.getAllDisplays().every(d => d.size.width * d.scaleFactor <= 1600)); let ff = process.env.CONTRECHAMP_FFMPEG; if (!ff) { const n = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'; ff = [path.join(process.resourcesPath, n), path.join(HERE, `../build/ffmpeg/${process.platform}-${process.arch}`, n), unpack(path.join(HERE, '../node_modules/ffmpeg-static', n))].find(f => fs.existsSync(f)) ?? 'ffmpeg' } F.configure(ff, D('cache')); F.setChip(() => Accel.find(app.getPath('userData'))); setTimeout(() => void F.chip(), 6000)
  protocol.handle('cut', serve); Comps.setup(HERE, inProject, pieces); const okPerm = (p: string) => ['media', 'clipboard-sanitized-write', 'fullscreen'].includes(p); session.defaultSession.setPermissionRequestHandler((w, p, cb) => cb(w === win?.webContents && okPerm(p))); session.defaultSession.setPermissionCheckHandler((_, p) => okPerm(p))
  mcp = new Mcp(callTool, () => GUIDE); await mcp.start(process.env.CONTRECHAMP_PORT ? +process.env.CONTRECHAMP_PORT : undefined); if (process.env.CONTRECHAMP_TOKEN_FILE) fs.writeFileSync(process.env.CONTRECHAMP_TOKEN_FILE, JSON.stringify({ url: mcp.url(), token: mcp.token }), { mode: 0o600 }); await createWindow(); if (settings.library.on) library().catch(() => {}); for (const [e, b] of [['on-battery', true], ['on-ac', false]] as const) powerMonitor.on(e as any, () => { if (lib) post('battery', b).catch(() => {}) }); app.on('activate', () => { if (!win) createWindow() })
})
app.on('window-all-closed', () => app.quit()); app.on('will-quit', () => { agent?.stop(); mcp?.stop(); worker?.kill(); vox?.kill(); lib?.kill(); F.killAll() }); void pathToFileURL
