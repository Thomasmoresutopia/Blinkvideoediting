// Compositions animées en HTML : chaque page est ouverte hors écran, sans réseau ni accès à l'ordinateur, puis filmée image par image.
import { BrowserWindow, session, type Session } from 'electron'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CompReport, CompSpec, CompSound } from '../src/comp/types'
import * as F from './ffmpeg'

interface Host { spec: CompSpec; blocked: Set<string> }
const hosts = new Map<string, Host>(); let n = 0, ses: Session | null = null, media: (id: string) => string | undefined = () => undefined, HERE = ''
export const scheme = { scheme: 'comp', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
export const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.txt': 'text/plain; charset=utf-8', '.vtt': 'text/vtt', '.srt': 'text/plain; charset=utf-8' }
const inside = (dir: string, f: string) => { const r = path.resolve(dir, f), d = path.resolve(dir) + path.sep; if (!r.startsWith(d)) return; try { const x = fs.realpathSync(r); return x.startsWith(fs.realpathSync(dir) + path.sep) && fs.statSync(x).isFile() ? x : undefined } catch { return undefined } }

/** Fichier du disque derrière une adresse de la composition : dossier importé, bibliothèque fournie, média du projet, marque. */
function locate(h: Host, p: string): string | undefined {
  if (p.startsWith('media/')) return media(p.slice(6)); const b = h.spec.brand
  if (p.startsWith('marque/')) { const k = p.slice(7); return k.startsWith('logo') ? b?.logo : b?.faces?.[+k.split('.')[0]]?.path }
  return (h.spec.dir && inside(h.spec.dir, p)) || (p.startsWith('lib/') ? inside(path.join(HERE, 'lib'), p.slice(4)) : undefined)
}
const fonts = (h: Host) => (h.spec.brand?.faces ?? []).map((f, i) => `@font-face{font-family:"${f.family.replace(/["\\]/g, '')}";src:url(/marque/${i}${path.extname(f.path)});font-weight:${f.weight ?? '100 900'};font-style:${f.style ?? 'normal'};font-display:block}`).join('')
function answer(q: Request, file: (f: string, q: Request, type: string) => Response): Response {
  const u = new URL(q.url), h = hosts.get(u.hostname); if (!h) return new Response('Fermé', { status: 404 }); const p = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html', type = TYPES[path.extname(p).toLowerCase()] ?? 'application/octet-stream', head = { 'content-type': type, 'cache-control': 'no-store' }
  if (p === 'marque/polices.css') return new Response(fonts(h), { headers: { ...head, 'content-type': 'text/css' } })
  if (Object.hasOwn(h.spec.files, p)) { let s = h.spec.files[p]; if (p === 'index.html' && h.spec.brand?.faces?.length) s = /<head[^>]*>/i.test(s) ? s.replace(/<head[^>]*>/i, m => `${m}<style>${fonts(h)}</style>`) : `<style>${fonts(h)}</style>${s}`; return new Response(s, { headers: head }) }
  const f = locate(h, p); return f ? file(f, q, TYPES[path.extname(f).toLowerCase()] ?? type) : new Response('Absent', { status: 404 })
}
/** `resolve` donne le fichier d'un média du projet ; `file` sert un fichier du disque par morceaux. */
export function setup(here: string, resolve: (id: string) => string | undefined, file: (f: string, q: Request, type: string) => Response) {
  HERE = here; media = resolve; ses = session.fromPartition('compositions'); ses.protocol.handle('comp', q => answer(q, file)); ses.setPermissionRequestHandler((_w, _p, ok) => ok(false)); ses.setPermissionCheckHandler(() => false); ses.on('will-download', e => e.preventDefault())
  ses.webRequest.onBeforeRequest((d, ok) => { const free = /^(comp|data|blob|about):/.test(d.url); if (!free) hosts.get(host(d.webContentsId))?.blocked.add(d.url.slice(0, 200)); ok({ cancel: !free }) })
}
const owners = new Map<number, string>(), host = (wc?: number) => owners.get(wc ?? -1) ?? ''

export interface Page { report: CompReport; clear: boolean; /** Toute image peut être atteinte directement. */ jump: boolean; step: (t: number) => Promise<void>; shot: (fmt?: 'png' | 'jpeg', scale?: number) => Promise<Buffer>; close: () => void }
const late = <T>(p: Promise<T>, ms: number, what: string) => { let t: NodeJS.Timeout; return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error(what)), ms) })]).finally(() => clearTimeout(t)) }
export async function open(spec: CompSpec): Promise<Page> {
  if (!spec.files['index.html']) throw new Error('La composition n’a pas de fichier index.html.')
  const id = 'c' + ++n, k = spec.scale ?? 1, h: Host = { spec, blocked: new Set() }; hosts.set(id, h)
  const w = new BrowserWindow({ show: false, width: spec.width, height: spec.height, useContentSize: true, frame: false, transparent: true, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, session: ses!, backgroundThrottling: false, enableBlinkFeatures: 'CanvasDrawElement', spellcheck: false } }), wc = w.webContents, wid = wc.id
  owners.set(wid, id); const close = () => { hosts.delete(id); owners.delete(wid); if (!w.isDestroyed()) w.destroy() }; let gone = ''
  try {
    wc.setAudioMuted(true); wc.setFrameRate(60); wc.setWindowOpenHandler(() => ({ action: 'deny' })); wc.on('will-navigate', e => e.preventDefault()); wc.on('render-process-gone', (_, d) => { gone = `La page s’est arrêtée (${d.reason}).` })
    await w.loadURL('about:blank'); const d = wc.debugger; d.attach('1.3'); const send = (m: string, a: any = {}, ms = 90000) => { if (gone || w.isDestroyed()) throw new Error(gone || 'Annulé'); return late(d.sendCommand(m, a), ms, `La page de la composition ne répond plus${m.includes('Screenshot') ? ' pendant la prise d’image' : ''}. Cherchez une boucle sans fin dans ses scripts.`) }
    const run = async (x: string, ms?: number) => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }, ms); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] ?? r.exceptionDetails.text); return r.result.value }
    await send('Page.enable'); await send('Emulation.setDeviceMetricsOverride', { width: spec.width, height: spec.height, deviceScaleFactor: k, mobile: false }); await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
    const conf = { vars: spec.vars ?? {}, brand: spec.brand && { ...spec.brand, logo: spec.brand.logo ? `/marque/logo${path.extname(spec.brand.logo)}` : undefined, faces: undefined }, duration: spec.duration || 0, overlay: !!spec.overlay }
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__cutConf=${JSON.stringify(conf)};${fs.readFileSync(path.join(HERE, 'comp-page.js'), 'utf8')}` })
    await late(w.loadURL(`comp://${id}/index.html`), 40000, 'La page de la composition ne finit pas de se charger.'); const report: CompReport = await run('window.__cut.ready()', 90000); report.blocked = [...h.blocked]
    return { report, clear: await run('window.__cut.clear()'), jump: await run('window.__cut.jump()'), close, step: async t => { await run(`window.__cut.step(${t})`) }, shot: async (fmt = 'png', scale) => Buffer.from((await send('Page.captureScreenshot', { format: fmt, ...(fmt === 'jpeg' && { quality: 88 }), optimizeForSpeed: true, ...(scale && { clip: { x: 0, y: 0, width: spec.width, height: spec.height, scale } }) })).data, 'base64') }
  } catch (e) { close(); throw e }
}
/** Durée, erreurs et plans d'une page, sans la filmer. */
export async function inspect(spec: CompSpec) { const p = await open(spec); try { return { ...p.report, clear: p.clear } } finally { p.close() } }
/** Images choisies, en secondes. La page passe par toutes les images intermédiaires, comme au rendu. */
export async function frames(spec: CompSpec, times: number[], width = 640) {
  const p = await open(spec), out: { t: number; jpeg: Buffer }[] = []; try { const want = times.map((t, i) => ({ f: Math.max(0, Math.min(Math.round(t * spec.fps), Math.max(0, Math.round((spec.duration || p.report.duration) * spec.fps) - 1))), i })).sort((a, b) => a.f - b.f); let f = 0; const r: Buffer[] = []
    for (const x of want) { if (p.jump && x.f > f) f = x.f - 1; for (; f < x.f;) await p.step(++f / spec.fps); r[x.i] = await p.shot('jpeg', Math.min(1, width / spec.width)) } times.forEach((t, i) => out.push({ t, jpeg: r[i] })); return { frames: out, report: p.report } } finally { p.close() }
}

const listing = (d?: string) => { if (!d) return ''; try { return (fs.readdirSync(d, { recursive: true, withFileTypes: true }) as fs.Dirent[]).filter(e => e.isFile()).map(e => { const f = path.join(e.parentPath, e.name), s = fs.statSync(f); return `${path.relative(d, f)}|${s.size}` }).sort().join('\n') } catch { return '' } }
/** Filme la composition. Le résultat est sans perte, avec sa transparence, et gardé en cache. */
export async function render(spec: CompSpec, key: string, p: (f: number, m?: string) => void, signal: AbortSignal): Promise<{ path: string; report: CompReport; alpha: boolean }> {
  const total = Math.max(1, Math.round(spec.duration * spec.fps)), h = crypto.createHash('sha1').update(`r2|${key}|${listing(spec.dir)}`).digest('hex').slice(0, 16), out = path.join(F.cacheDir(), `composition-${h}.mov`), side = out.replace('.mov', '.json')
  if (fs.existsSync(out) && fs.existsSync(side)) { const now = new Date(); fs.utimesSync(side, now, now); return { path: out, ...JSON.parse(fs.readFileSync(side, 'utf8')) } }
  const tmp = fs.mkdtempSync(path.join(F.cacheDir(), 'comp-')), stop = () => { if (signal.aborted) throw new Error('Annulé') }
  try {
    const parts = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2), Math.floor(total / 30))); let made = 0, report: CompReport | undefined; const kinds = new Set<number>(), files = Array.from({ length: parts }, (_, i) => path.join(tmp, `${i}.mov`))
    await Promise.all(files.map(async (file, i) => {
      const a = Math.floor(total * i / parts), b = Math.floor(total * (i + 1) / parts), pg = await open(spec); if (!i) report = pg.report
      const ff = spawn(F.ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', F.rat(spec.fps), '-c:v', 'png', '-i', 'pipe:0', '-an', '-c:v', 'copy', '-video_track_timescale', '90000', file], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true }); let err = ''; ff.stderr.on('data', d => { err += d }); ff.stdin.on('error', () => {}); const end = new Promise<void>((ok, no) => { ff.on('error', no); ff.on('close', c => c ? no(new Error('FFmpeg : ' + err.slice(-300))) : ok()) }); end.catch(() => {})
      try { for (let f = pg.jump ? a : 0; f < b; f++) { stop(); if (f) await pg.step(f / spec.fps); if (f < a) continue; const s = await pg.shot(); kinds.add(s[25]); if (!ff.stdin.write(s)) await Promise.race([new Promise(r => ff.stdin.once('drain', r)), end]); p(++made / total * 0.95, `${made} images sur ${total}`) } ff.stdin.end(); await end } catch (e) { ff.kill('SIGKILL'); throw e } finally { pg.close() }
    }))
    // Les images de Chromium sont gardées telles quelles ; elles ne sont réécrites que si certaines ont de la transparence et d'autres non.
    stop(); fs.writeFileSync(path.join(tmp, 'l.txt'), files.map(f => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n')); const snd = sounds(spec, report!.audio), part = path.join(tmp, 'film.mov'), alpha = [...kinds].some(k => k !== 2)
    await F.run(['-y', '-f', 'concat', '-safe', '0', '-i', path.join(tmp, 'l.txt'), ...snd.inputs, ...(snd.filter ? ['-filter_complex', snd.filter, '-map', '0:v', '-map', '[mix]', '-c:a', 'pcm_s16le', '-t', String(total / spec.fps)] : ['-map', '0:v']), ...(kinds.size > 1 ? ['-c:v', 'png', '-pix_fmt', 'rgba', '-compression_level', '1', '-pred', 'sub', '-video_track_timescale', '90000'] : ['-c:v', 'copy']), part], { signal })
    fs.writeFileSync(side, JSON.stringify({ report, alpha })); fs.renameSync(part, out); return { path: out, report: report!, alpha }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
function sounds(spec: CompSpec, l: CompSound[]) {
  const h: Host = { spec, blocked: new Set() }, ok = l.map(a => ({ a, f: (() => { try { return locate(h, decodeURIComponent(new URL(a.src).pathname).replace(/^\/+/, '')) } catch { return undefined } })() })).filter((x): x is { a: CompSound; f: string } => !!x.f)
  if (!ok.length) return { inputs: [], filter: '' }; const s = (v: number) => v.toFixed(4)
  const tempo = (r: number) => { const o: string[] = []; r = Math.max(0.1, Math.min(10, r)); while (r > 2) { o.push('atempo=2'); r /= 2 } while (r < 0.5) { o.push('atempo=0.5'); r *= 2 } if (Math.abs(r - 1) > 1e-3) o.push(`atempo=${s(r)}`); return o }
  return { inputs: ok.flatMap(x => ['-i', x.f]), filter: ok.map(({ a }, i) => `[${i + 1}:a:0]${[`atrim=${s(a.from)}:${s(a.from + a.duration * a.rate)}`, 'asetpts=PTS-STARTPTS', 'aresample=48000', 'aformat=channel_layouts=stereo', ...tempo(a.rate), `volume=${s(a.volume)}`, ...(a.fadeIn ? [`afade=t=in:d=${s(a.fadeIn)}`] : []), ...(a.fadeOut ? [`afade=t=out:st=${s(Math.max(0, a.duration - a.fadeOut))}:d=${s(a.fadeOut)}`] : []), `adelay=${Math.round(a.start * 1000)}:all=1`].join(',')}[a${i}]`).join(';') + `;${ok.map((_, i) => `[a${i}]`).join('')}amix=inputs=${ok.length}:normalize=0:duration=longest,apad[mix]` }
}
