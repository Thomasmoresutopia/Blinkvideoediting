// Compositions animées en HTML : chaque page est ouverte hors écran, sans réseau ni accès à l'ordinateur, puis filmée image par image.
import { BrowserWindow, nativeImage, session, type Session } from 'electron'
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
  if (p === CADRE) return new Response(cadre(h.spec.width, h.spec.height), { headers: { ...head, 'content-type': 'text/html; charset=utf-8' } })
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

/** Image brute telle que la page vient d'être dessinée : BGRA, couleurs déjà multipliées par la transparence. */
export interface Raw { data: Buffer; w: number; h: number }
/** Hauteur de la bande de repères sous la page, et nombre de repères. */
const BAND = 8, BITS = 12, CADRE = '__cadre.html'
/** La page et la bande de repères partent dans la même image du navigateur : lire le numéro de la bande prouve que la page montre bien cet instant. */
const cadre = (w: number, h: number) => `<!doctype html><html style="background:transparent"><style>html,body{margin:0;overflow:hidden;background:transparent}iframe{position:absolute;left:0;top:0;width:${w}px;height:${h}px;border:0;display:block}i{position:absolute;top:${h}px;width:${BAND}px;height:${BAND}px;background:#000}</style><body><iframe id="__cadre" src="/index.html"></iframe>${Array.from({ length: BITS }, (_, i) => `<i style="left:${i * BAND}px"></i>`).join('')}<script>const f=document.getElementById('__cadre'),b=[...document.querySelectorAll('i')];Object.defineProperty(window,'__cut',{get:()=>f.contentWindow.__cut});window.__pas=async(t,n)=>{if(t!==null)await __cut.step(t);b.forEach((e,i)=>{e.style.background=n>>i&1?'#fff':'#000'})};window.__film=()=>!!f.contentDocument.querySelector('video,iframe,object,embed')</script></body></html>`

export interface Page { report: CompReport; clear: boolean; /** Toute image peut être atteinte directement. */ jump: boolean; step: (t: number) => Promise<void>; /** Avance la page puis rend l'image brute ; absent si la page montre une vidéo, dont les images arrivent à part. */ grab?: (t: number | null) => Promise<Raw>; shot: (fmt?: 'png' | 'jpeg', scale?: number) => Promise<Buffer>; close: () => void }
const late = <T>(p: Promise<T>, ms: number, what: string) => { let t: NodeJS.Timeout; return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error(what)), ms) })]).finally(() => clearTimeout(t)) }
export async function open(spec: CompSpec): Promise<Page> {
  if (!spec.files['index.html']) throw new Error('La composition n’a pas de fichier index.html.')
  const id = 'c' + ++n, k = spec.scale ?? 1, h: Host = { spec, blocked: new Set() }; hosts.set(id, h)
  const w = new BrowserWindow({ show: false, width: spec.width, height: spec.height + BAND, minWidth: spec.width, minHeight: spec.height + BAND, useContentSize: true, enableLargerThanScreen: true, frame: false, transparent: true, webPreferences: { offscreen: { deviceScaleFactor: k }, sandbox: true, contextIsolation: true, nodeIntegration: false, session: ses!, backgroundThrottling: false, enableBlinkFeatures: 'CanvasDrawElement', spellcheck: false } }), wc = w.webContents, wid = wc.id; w.setContentSize(spec.width, spec.height + BAND) // plus grande que l'écran s'il le faut
  owners.set(wid, id); const close = () => { hosts.delete(id); owners.delete(wid); if (!w.isDestroyed()) w.destroy() }; let gone = ''
  try {
    wc.setAudioMuted(true); wc.setFrameRate(240); wc.setWindowOpenHandler(() => ({ action: 'deny' })); wc.on('will-navigate', e => e.preventDefault()); wc.on('render-process-gone', (_, d) => { gone = `La page s’est arrêtée (${d.reason}).` })
    await w.loadURL('about:blank'); const d = wc.debugger; d.attach('1.3'); const send = (m: string, a: any = {}, ms = 90000) => { if (gone || w.isDestroyed()) throw new Error(gone || 'Annulé'); return late(d.sendCommand(m, a), ms, `La page de la composition ne répond plus${m.includes('Screenshot') ? ' pendant la prise d’image' : ''}. Cherchez une boucle sans fin dans ses scripts.`) }
    const run = async (x: string, ms?: number) => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }, ms); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] ?? r.exceptionDetails.text); return r.result.value }
    await send('Page.enable'); await send('Emulation.setDeviceMetricsOverride', { width: spec.width, height: spec.height + BAND, deviceScaleFactor: k, mobile: false }); await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
    const conf = { vars: spec.vars ?? {}, brand: spec.brand && { ...spec.brand, logo: spec.brand.logo ? `/marque/logo${path.extname(spec.brand.logo)}` : undefined, faces: undefined }, duration: spec.duration || 0, overlay: !!spec.overlay }
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__cutConf=${JSON.stringify(conf)};${fs.readFileSync(path.join(HERE, 'comp-page.js'), 'utf8')}` })
    await late(w.loadURL(`comp://${id}/${CADRE}`), 40000, 'La page de la composition ne finit pas de se charger.'); const report: CompReport = await run('window.__cut.ready()', 90000); report.blocked = [...h.blocked]
    let seq = 0, seen: ((im: Electron.NativeImage) => void) | undefined; const film = await run('window.__film()'); wc.on('paint', (_e, _r, im) => seen?.(im))
    const W = Math.round(spec.width * k), H = Math.round(spec.height * k), grab = async (t: number | null): Promise<Raw> => {
      const n = seq = seq % (2 ** BITS - 1) + 1; let nudge: NodeJS.Timeout | undefined, over = false
      try { return await late(new Promise<Raw>((ok, no) => {
        seen = im => { const z = im.getSize(); if (z.width < W || z.height < H + BAND * k / 2) return no(new Error('taille')); const d = im.toBitmap(), row = Math.floor(H + BAND * k / 2) * z.width; let v = 0; for (let i = 0; i < BITS; i++) if (d[(row + Math.floor((i + 0.5) * BAND * k)) * 4] > 127) v |= 1 << i; if (v === n) ok({ data: z.width === W ? d.subarray(0, W * H * 4) : Buffer.concat(Array.from({ length: H }, (_, y) => d.subarray(y * z.width * 4, (y * z.width + W) * 4))), w: W, h: H }) }
        run(`window.__pas(${t},${n})`).then(() => { if (!over) nudge = setInterval(() => w.isDestroyed() ? no(new Error('Annulé')) : wc.invalidate(), 60) }, no)
      }), 90000, 'La page de la composition ne répond plus. Cherchez une boucle sans fin dans ses scripts.') } finally { over = true; seen = undefined; clearInterval(nudge) }
    }
    return { report, ...(!film && { grab }), clear: await run('window.__cut.clear()'), jump: await run('window.__cut.jump()'), close, step: async t => { await run(`window.__cut.step(${t})`) }, shot: async (fmt = 'png', scale) => Buffer.from((await send('Page.captureScreenshot', { format: fmt, ...(fmt === 'jpeg' && { quality: 88 }), optimizeForSpeed: true, clip: { x: 0, y: 0, width: spec.width, height: spec.height, scale: scale ?? 1 } })).data, 'base64') }
  } catch (e) { close(); throw e }
}
/** Une page tout juste contrôlée sert encore : l'aperçu ou le film qui suit la reprend à son début au lieu d'en ouvrir une autre. */
let parked: { key: string; page: Page; off: NodeJS.Timeout } | undefined; const keyOf = (s: CompSpec) => JSON.stringify([s.files, s.dir, s.vars, s.width, s.height, s.fps, s.scale, s.overlay, s.brand, s.duration])
const leave = () => { if (parked) { clearTimeout(parked.off); parked.page.close(); parked = undefined } }
const take = (s: CompSpec) => { if (parked?.key !== keyOf(s)) return open(s); const p = parked.page; clearTimeout(parked.off); parked = undefined; return Promise.resolve(p) }
/** Durée, erreurs et plans d'une page, sans la filmer. */
export async function inspect(spec: CompSpec) { const p = await open(spec); leave(); parked = { key: keyOf({ ...spec, duration: spec.duration || p.report.duration }), page: p, off: setTimeout(leave, 4000) }; return { ...p.report, clear: p.clear } }
/** Images choisies, en secondes. La page passe par toutes les images intermédiaires, comme au rendu. */
export async function frames(spec: CompSpec, times: number[], width = 640) {
  const p = await take(spec), out: { t: number; jpeg: Buffer }[] = []; try { const want = times.map((t, i) => ({ f: Math.max(0, Math.min(Math.round(t * spec.fps), Math.max(0, Math.round((spec.duration || p.report.duration) * spec.fps) - 1))), i })).sort((a, b) => a.f - b.f); let f = 0; const r: Buffer[] = []
    const shot = async () => { if (p.grab) try { const g = await p.grab(null), im = nativeImage.createFromBitmap(g.data, { width: g.w, height: g.h }); return (width < g.w ? im.resize({ width, quality: 'best' }) : im).toJPEG(88) } catch { /* prise classique */ } return p.shot('jpeg', Math.min(1, width / spec.width)) }
    for (const x of want) { if (p.jump && x.f > f) f = x.f - 1; for (; f < x.f;) await p.step(++f / spec.fps); r[x.i] = await shot() } times.forEach((t, i) => out.push({ t, jpeg: r[i] })); return { frames: out, report: p.report } } finally { p.close() }
}

const listing = (d?: string) => { if (!d) return ''; try { return (fs.readdirSync(d, { recursive: true, withFileTypes: true }) as fs.Dirent[]).filter(e => e.isFile()).map(e => { const f = path.join(e.parentPath, e.name), s = fs.statSync(f); return `${path.relative(d, f)}|${s.size}` }).sort().join('\n') } catch { return '' } }
/** Reprendre le passage autrement : la page est transparente alors qu'on la croyait opaque, ou l'image brute n'arrive pas sur cette machine. */
class Retry extends Error { constructor(readonly veil: boolean) { super('reprise') } }
const holed = (d: Buffer) => { const a = new Uint32Array(d.buffer, d.byteOffset, d.length >> 2); for (let i = 0; i < a.length; i++) if (a[i] < 0xff000000) return true; return false }
/** Filme la composition. Le résultat est sans perte, avec sa transparence, et gardé en cache. */
export async function render(spec: CompSpec, key: string, p: (f: number, m?: string) => void, signal: AbortSignal): Promise<{ path: string; report: CompReport; alpha: boolean }> {
  const total = Math.max(1, Math.round(spec.duration * spec.fps)), h = crypto.createHash('sha1').update(`r3|${key}|${listing(spec.dir)}`).digest('hex').slice(0, 16), out = path.join(F.cacheDir(), `composition-${h}.mov`), side = out.replace('.mov', '.json')
  if (fs.existsSync(out) && fs.existsSync(side)) { const now = new Date(); fs.utimesSync(side, now, now); return { path: out, ...JSON.parse(fs.readFileSync(side, 'utf8')) } }
  const tmp = fs.mkdtempSync(path.join(F.cacheDir(), 'comp-')), stop = () => { if (signal.aborted) throw new Error('Annulé') }
  try {
    const parts = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2), Math.floor(total / 30))); let made = 0, report: CompReport | undefined; const kinds = new Set<number>(), shapes = new Set<number>(), files = Array.from({ length: parts }, (_, i) => path.join(tmp, `${i}.mov`))
    await Promise.all(files.map(async (file, i) => {
      const a = Math.floor(total * i / parts), b = Math.floor(total * (i + 1) / parts); let veil = !!spec.overlay, plain = !!process.env.CONTRECHAMP_PNG, mine = 0
      for (;;) {
        const pg = await (i ? open(spec) : take(spec)); if (!i) report = pg.report; veil ||= pg.clear; const raw = !plain && !!pg.grab, w = Math.round(spec.width * (spec.scale ?? 1)), h = Math.round(spec.height * (spec.scale ?? 1)); made -= mine; mine = 0
        // Une page opaque se range sans transparence ; les couleurs d'une page transparente arrivent déjà multipliées, on les ramène à leur vraie valeur.
        const ff = spawn(F.ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', ...(raw ? ['-f', 'rawvideo', '-pix_fmt', veil ? 'bgra' : 'bgr0', '-s', `${w}x${h}`, '-framerate', F.rat(spec.fps), '-i', 'pipe:0', '-an', '-vf', veil ? 'format=gbrap,unpremultiply=inplace=1,format=rgba' : 'format=rgb24', '-c:v', 'png', '-compression_level', '1', '-pred', 'sub'] : ['-f', 'image2pipe', '-framerate', F.rat(spec.fps), '-c:v', 'png', '-i', 'pipe:0', '-an', '-c:v', 'copy']), '-video_track_timescale', '90000', file], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true }); let err = ''; ff.stderr.on('data', d => { err += d }); ff.stdin.on('error', () => {}); const end = new Promise<void>((ok, no) => { ff.on('error', no); ff.on('close', c => c ? no(new Error('FFmpeg : ' + err.slice(-300))) : ok()) }); end.catch(() => {})
        const put = async (d: Buffer) => { if (!ff.stdin.write(d)) await Promise.race([new Promise(r => ff.stdin.once('drain', r)), end]) }, my = new Set<number>()
        try {
          for (let f = pg.jump ? a : 0; f < b; f++) {
            stop(); const t = f ? f / spec.fps : null
            if (f < a) { if (t !== null) await pg.step(t); continue }
            if (raw) { let r: Raw; try { r = await pg.grab!(t) } catch (e) { if (signal.aborted || f > a) throw e; throw new Retry(false) } if (my.size < 2 && holed(r.data)) { if (!veil) throw new Retry(true); my.add(6) } else my.add(2); await put(r.data) }
            else { if (t !== null) await pg.step(t); const s = await pg.shot(); my.add(s[25]); await put(s) }
            mine++; p(++made / total * 0.95, `${made} images sur ${total}`)
          }
          ff.stdin.end(); await end; my.forEach(k => kinds.add(k)); if (raw) shapes.add(veil ? 6 : 2); else my.forEach(k => shapes.add(k)); return
        } catch (e) { ff.kill('SIGKILL'); if (!(e instanceof Retry)) throw e; if (e.veil) veil = true; else plain = true } finally { pg.close() }
      }
    }))
    // Les images de Chromium sont gardées telles quelles ; elles ne sont réécrites que si certaines ont de la transparence et d'autres non.
    stop(); fs.writeFileSync(path.join(tmp, 'l.txt'), files.map(f => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n')); const snd = sounds(spec, report!.audio), part = path.join(tmp, 'film.mov'), alpha = [...kinds].some(k => k !== 2)
    if (parts === 1 && !snd.filter) fs.renameSync(files[0], part); else await F.run(['-y', '-f', 'concat', '-safe', '0', '-i', path.join(tmp, 'l.txt'), ...snd.inputs, ...(snd.filter ? ['-filter_complex', snd.filter, '-map', '0:v', '-map', '[mix]', '-c:a', 'pcm_s16le', '-t', String(total / spec.fps)] : ['-map', '0:v']), ...(shapes.size > 1 ? ['-c:v', 'png', '-pix_fmt', 'rgba', '-compression_level', '1', '-pred', 'sub', '-video_track_timescale', '90000'] : ['-c:v', 'copy']), part], { signal })
    fs.writeFileSync(side, JSON.stringify({ report, alpha })); fs.renameSync(part, out); return { path: out, report: report!, alpha }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
function sounds(spec: CompSpec, l: CompSound[]) {
  const h: Host = { spec, blocked: new Set() }, ok = l.map(a => ({ a, f: (() => { try { return locate(h, decodeURIComponent(new URL(a.src).pathname).replace(/^\/+/, '')) } catch { return undefined } })() })).filter((x): x is { a: CompSound; f: string } => !!x.f)
  if (!ok.length) return { inputs: [], filter: '' }; const s = (v: number) => v.toFixed(4)
  const tempo = (r: number) => { const o: string[] = []; r = Math.max(0.1, Math.min(10, r)); while (r > 2) { o.push('atempo=2'); r /= 2 } while (r < 0.5) { o.push('atempo=0.5'); r *= 2 } if (Math.abs(r - 1) > 1e-3) o.push(`atempo=${s(r)}`); return o }
  return { inputs: ok.flatMap(x => ['-i', x.f]), filter: ok.map(({ a }, i) => `[${i + 1}:a:0]${[`atrim=${s(a.from)}:${s(a.from + a.duration * a.rate)}`, 'asetpts=PTS-STARTPTS', 'aresample=48000', 'aformat=channel_layouts=stereo', ...tempo(a.rate), `volume=${s(a.volume)}`, ...(a.fadeIn ? [`afade=t=in:d=${s(a.fadeIn)}`] : []), ...(a.fadeOut ? [`afade=t=out:st=${s(Math.max(0, a.duration - a.fadeOut))}:d=${s(a.fadeOut)}`] : []), `adelay=${Math.round(a.start * 1000)}:all=1`].join(',')}[a${i}]`).join(';') + `;${ok.map((_, i) => `[a${i}]`).join('')}amix=inputs=${ok.length}:normalize=0:duration=longest,apad[mix]` }
}
