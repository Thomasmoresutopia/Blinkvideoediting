// Tout ce qui entoure les compositions animées : modèles fournis, guides de mouvement, import de projets HTML, archives de projet, versions nommées, charte tirée d'un site.
import { doubt, peek } from './guard'
import { BrowserWindow, net, session } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import yauzl from 'yauzl'
import yazl from 'yazl'
import { shapeOf, varsOf, type Brand } from '../src/comp/types'
import type { Media, Project } from '../src/core/types'

const attr = (h: string, n: string) => h.match(new RegExp(`<html[^>]*\\s${n}="([^"]*)"`))?.[1]?.replace(/&amp;/g, '&').replace(/&quot;/g, '"') ?? ''
/** Les modèles fournis avec l'application. */
export function templates(here: string) {
  const d = path.join(here, 'modeles'); return fs.readdirSync(d).filter(f => f.endsWith('.html')).map(f => { const html = fs.readFileSync(path.join(d, f), 'utf8'), files = { 'index.html': html }, pic = path.join(d, f.replace('.html', '.webp')); return { id: f.slice(0, -5), name: attr(html, 'data-nom'), genre: attr(html, 'data-genre'), doc: attr(html, 'data-doc'), overlay: /<html[^>]*data-transparent/.test(html), duration: shapeOf(files).duration ?? 5, vars: varsOf(files), files, picture: fs.existsSync(pic) ? `data:image/webp;base64,${fs.readFileSync(pic, 'base64')}` : undefined } })
}
const json = (here: string, f: string) => JSON.parse(fs.readFileSync(path.join(here, 'modeles/openmotion', f), 'utf8'))
export const styles = (here: string) => json(here, 'styles.json') as { id: string; name: string; doc: string; text: string }[]
export interface Guide { id: string; name: string; brand?: string; summary: string; style: string; use: string; kind: string; seconds?: number; size?: string; source?: string; guide?: boolean; files?: string[] }
export const catalogue = (here: string) => json(here, 'catalogue.json') as { commit: string; guides: Guide[] }
const RAW = 'https://raw.githubusercontent.com/nexu-io/openmotion'
let gate = () => {}
/** Refus à opposer avant tout téléchargement, selon les réglages. */
export const setGate = (f: () => void) => { gate = f }
async function grab(u: string, max = 60e6) { gate(); const r = await net.fetch(u, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error(`Téléchargement refusé (${r.status}) : ${u.slice(0, 120)}`); const b = Buffer.from(await r.arrayBuffer()); if (b.length > max) throw new Error('Fichier trop lourd.'); return { b, type: r.headers.get('content-type') ?? '' } }
/** Guide de mouvement complet, lu dans le dépôt d'OpenMotion. */
export async function guide(here: string, id: string) { const c = catalogue(here), g = c.guides.find(x => x.id === id); if (!g?.guide) throw new Error('Guide inconnu.'); const t = (await grab(`${RAW}/${c.commit}/library/templates/catalog/${id}/source/motion.md`, 2e6)).b.toString('utf8'); return { ...g, files: undefined, editable: !!g.files, motion: t.replace(/```motion-(demo|board)[\s\S]*?```\n*/g, '').slice(0, 14000) } }
/** Projet modifiable du catalogue, téléchargé puis importé comme un dossier. */
export async function fromCatalogue(here: string, id: string, store: string) {
  const c = catalogue(here), g = c.guides.find(x => x.id === id); if (!g?.files) throw new Error('Ce guide n’a pas de projet modifiable : sers-toi de sa description pour en écrire un.'); const tmp = fs.mkdtempSync(path.join(store, 'tel-')); try { for (const f of g.files) { const t = safe(tmp, f); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.writeFileSync(t, (await grab(`${RAW}/${c.commit}/library/templates/catalog/${id}/source/${f.split('/').map(encodeURIComponent).join('/')}`)).b) } return (await fromFolder(tmp, store, g.name))[0] } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}

// ——— Dossiers et archives
const safe = (dir: string, f: string) => { const r = path.resolve(dir, f.replace(/\\/g, '/')); if (!r.startsWith(path.resolve(dir) + path.sep)) throw new Error(`Chemin refusé dans l’archive : ${f}`); return r }
export function unzip(file: string, to: string): Promise<string[]> {
  return new Promise((ok, no) => yauzl.open(file, { lazyEntries: true }, (e, z) => {
    if (e || !z) { no(new Error('Cette archive ZIP est illisible.')); return } const out: string[] = []; let size = 0; const fail = (x: Error) => { z.close(); no(x) }; z.on('error', () => fail(new Error('Cette archive ZIP est abîmée.'))); z.on('end', () => ok(out))
    z.on('entry', (n: yauzl.Entry) => {
      try {
        if (/\/$/.test(n.fileName)) { z.readEntry(); return } if ((n.externalFileAttributes >>> 16 & 0o170000) === 0o120000) throw new Error('L’archive contient un lien, elle est refusée.')
        size += n.uncompressedSize; if (out.length > 40000 || size > 400e9 || n.uncompressedSize > 1e8 && n.compressedSize && n.uncompressedSize / n.compressedSize > 300) throw new Error('Cette archive est démesurée, elle est refusée.')
        const t = safe(to, n.fileName); fs.mkdirSync(path.dirname(t), { recursive: true }); z.openReadStream(n, (er, s) => { if (er || !s) { fail(new Error('Cette archive ZIP est abîmée.')); return } const w = fs.createWriteStream(t); s.on('error', fail); w.on('error', fail); w.on('close', () => { out.push(n.fileName); z.readEntry() }); s.pipe(w) })
      } catch (x: any) { fail(x) }
    }); z.readEntry()
  }))
}
const SKIP = /(^|\/)(node_modules|\.git|\.openmotion|renders?|__MACOSX)(\/|$)|(^|\/)\./, TEXT = /\.(html?|css|js|mjs|json|svg|md|txt)$/i
export interface Imported { name: string; files: Record<string, string>; dir: string; notes: string[] }
/** Un dossier écrit pour OpenMotion ou HyperFrames devient une composition : ses pages entrent dans le projet, le reste est copié à côté. */
export async function fromFolder(src: string, store: string, title?: string): Promise<Imported[]> {
  const all = (fs.readdirSync(src, { recursive: true, withFileTypes: true }) as fs.Dirent[]).filter(e => e.isFile()).map(e => path.relative(src, path.join(e.parentPath, e.name)).replace(/\\/g, '/')), man = all.find(f => f.endsWith('openmotion-projects.json')); let roots: { root: string; title?: string }[] = []
  if (man) try { const m = JSON.parse(fs.readFileSync(path.join(src, man), 'utf8')), at = path.posix.dirname(man); roots = m.projects.map((p: any) => ({ root: path.posix.join(at, String(p.root ?? '.')), title: String(p.title ?? '') || undefined })) } catch { throw new Error('Le sommaire de l’archive OpenMotion est illisible.') }
  if (!roots.length) { const idx = all.filter(f => /(^|\/)index\.html$/.test(f) && !SKIP.test(f) && !/(^|\/)(demos|viewer|vendor|compositions)\//.test(f)).sort((a, b) => a.split('/').length - b.split('/').length); const top = idx.filter(f => f.split('/').length === idx[0].split('/').length); roots = top.map(f => ({ root: path.posix.dirname(f) })) }
  if (!roots.length) throw new Error('Aucune page index.html dans ce dossier.'); const out: Imported[] = []
  for (const r of roots) {
    const base = safe(path.dirname(path.resolve(src)), path.join(path.basename(path.resolve(src)), r.root)), pre = r.root === '.' ? '' : r.root + '/', mine = all.filter(f => f.startsWith(pre)).map(f => f.slice(pre.length)).filter(f => !SKIP.test(f)); if (!mine.includes('index.html')) throw new Error(`Page index.html absente de ${r.title ?? r.root}.`)
    const dir = path.join(store, crypto.randomUUID().slice(0, 8)), files: Record<string, string> = {}, notes: string[] = []; let text = 0
    for (const f of mine) { const a = path.join(base, f), t = safe(dir, f), st = fs.statSync(a); if (TEXT.test(f) && st.size < 3e5 && text + st.size < 2e6 && !/(^|\/)(vendor|lib|libs|dist)\/|\.min\.|(^|\/)(motion|README|TEMPLATE|LICENSE)[^/]*$|(manifest|registry-item)\.json$/i.test(f)) { files[f] = fs.readFileSync(a, 'utf8'); text += st.size } else { fs.mkdirSync(path.dirname(t), { recursive: true }); fs.copyFileSync(a, t) } }
    fs.mkdirSync(dir, { recursive: true }); await local(files, dir, notes); const h = files['index.html'], t = h.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim(); out.push({ name: title ?? r.title ?? t ?? path.basename(base), files, dir, notes })
  }
  return out
}
/** Rapatrie les bibliothèques et polices en ligne : au rendu, la page n'a pas de réseau. */
async function local(files: Record<string, string>, dir: string, notes: string[]) {
  const got = new Map<string, string>(), pull = async (u: string, deep = 0): Promise<string | undefined> => {
    u = u.replace(/&amp;/g, '&'); if (got.has(u)) return got.get(u); try {
      const { b, type } = await grab(u), ext = /css/.test(type) ? '.css' : /javascript/.test(type) ? '.js' : path.extname(new URL(u).pathname).slice(0, 6) || '.bin', f = `distant/${crypto.createHash('sha1').update(u).digest('hex').slice(0, 12)}${ext}`; let body: Buffer | string = b
      if (ext === '.css' && deep < 3) { body = b.toString('utf8'); for (const m of new Set([...body.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)|@import\s+['"]([^'"]+)['"]/g)].map(m => m[1] ?? m[2]).filter(x => !x.startsWith('data:')))) { const l = await pull(new URL(m, u).href, deep + 1); if (l) body = body.split(m).join('/' + l) } }
      const t = safe(dir, f); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.writeFileSync(t, body); got.set(u, f); return f
    } catch (e: any) { notes.push(`${/local strict/.test(e.message) ? 'Laissé en ligne, le mode local strict est actif' : 'Introuvable en ligne'} : ${u.slice(0, 140)}`); return undefined }
  }
  for (const [f, s] of Object.entries(files)) {
    if (!/\.(html?|css|svg)$/i.test(f)) continue; const urls = new Set<string>(); for (const m of s.matchAll(/<(?:script|img|video|audio|source)\b[^>]*?\ssrc\s*=\s*["'](https?:\/\/[^"']+)["']/gi)) urls.add(m[1]); for (const m of s.matchAll(/<link\b[^>]*>/gi)) if (/stylesheet|icon/i.test(m[0])) { const h = m[0].match(/href\s*=\s*["'](https?:\/\/[^"']+)["']/i); if (h) urls.add(h[1]) } for (const m of s.matchAll(/url\(\s*['"]?(https?:\/\/[^'")]+)['"]?\s*\)|@import\s+['"](https?:\/\/[^'"]+)['"]/g)) urls.add(m[1] ?? m[2])
    let t = s; for (const u of [...urls].sort((a, b) => b.length - a.length)) { const l = await pull(u); if (l) t = t.split(u).join('/' + l) } files[f] = t
  }
  if (got.size) notes.push(`${got.size} fichier(s) en ligne copiés dans le projet.`)
}

// ——— Projet complet en un seul fichier
/** Rassemble le projet et tous ses fichiers. Les copies fluides ne suivent pas : elles se refont. */
export const MODEL = /\.(glb|gltf|fbx|obj|stl|ply|usdz|usda|usdc|usd)$/i
/** Fichiers dont un modèle a besoin à côté de lui : tampons, matières, textures. */
export function kin(file: string): string[] {
  const d = path.dirname(file), has = (l: string[]) => [...new Set(l.map(x => { let r = x.trim().replace(/\\/g, '/'); try { r = decodeURIComponent(r) } catch { /* déjà en clair */ } return path.resolve(d, /^([a-z]:|\/)/i.test(r) ? path.posix.basename(r) : r) }))].filter(f => f.startsWith(d + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile())
  if (/\.gltf$/i.test(file)) { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return has([...(j.buffers ?? []), ...(j.images ?? [])].map((x: any) => x.uri).filter((u: any) => typeof u === 'string' && !/^(data|https?):/.test(u))) } catch { return [] } }
  if (/\.obj$/i.test(file)) { const fd = fs.openSync(file, 'r'), b = Buffer.alloc(65536), n = fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd); const m = has([...b.toString('utf8', 0, n).matchAll(/^mtllib\s+(.+)$/gm)].map(x => x[1])); return [...m, ...m.flatMap(f => has([...fs.readFileSync(f, 'utf8').matchAll(/^\s*(?:map_\w+|bump|disp|norm|refl)\s+(?:-\w+\s+[\d. -]+)*(.+)$/gmi)].map(x => x[1])))] }
  if (/\.fbx$/i.test(file)) { const s = fs.readFileSync(file).toString('latin1'); return has([...new Set([...s.matchAll(/([\w .()\-]+\.(?:png|jpe?g|tga|bmp|tiff?|webp))/gi)].map(x => x[1].trim()))].slice(0, 400)) }
  return []
}
export function pack(p: Project, out: string, used: Set<string> | null, onP: (f: number, m?: string) => void, signal: AbortSignal): Promise<{ file: string; size: number; missing: string[] }> {
  const q: Project = structuredClone(p), z = new yazl.ZipFile(), names = new Map<string, string>(), missing: string[] = []; let total = 0
  const add = (file: string | undefined, sub: string): string | undefined => { if (!file) return; if (names.has(file)) return names.get(file); if (!fs.existsSync(file)) { missing.push(path.basename(file)); return } let n = `${sub}/${path.basename(file).normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')}`; const x = path.posix.extname(n); for (let k = 2; [...names.values()].some(v => v.toLowerCase() === n.toLowerCase()); k++) n = `${sub}/${path.basename(file, x).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')}-${k}${x}`; names.set(file, n); total += fs.statSync(file).size; z.addFile(file, n, { compress: TEXT.test(n) }); return n }
  for (const m of Object.values(q.media) as Media[]) {
    if (used && !used.has(m.id)) { delete q.media[m.id]; continue } for (const k of ['proxy', 'pcm', 'peaks', 'strip'] as const) delete m[k]
    if (m.comp) { m.path = ''; m.status = 'pending'; delete m.rendered; if (m.comp.dir && fs.existsSync(m.comp.dir)) { const d = m.comp.dir, n = `compositions/${path.basename(d)}`; for (const e of fs.readdirSync(d, { recursive: true, withFileTypes: true }) as fs.Dirent[]) if (e.isFile()) { const f = path.join(e.parentPath, e.name), t = `${n}/${path.relative(d, f).replace(/\\/g, '/')}`; if (names.has(f)) continue; names.set(f, t); total += fs.statSync(f).size; z.addFile(f, t) } m.comp.dir = n } continue }
    m.path = add(m.path, 'medias') ?? m.path; if (m.kind !== 'audio') m.status = 'pending'
  }
  for (const m of Object.values(q.mattes)) m.path = add(m.path, 'mattes') ?? m.path; if (q.brand) { q.brand.logo = add(q.brand.logo, 'marque'); for (const f of q.brand.faces ?? []) f.path = add(f.path, 'marque') ?? f.path }
  for (const t of Object.values(q.timelines)) for (const g of [t.grade, ...Object.values(t.clips).map(c => c.grade)]) for (const n of g?.nodes ?? []) if (n.lut) n.lut.path = add(n.lut.path, 'lut') ?? n.lut.path
  for (const m of Object.values(q.models ?? {})) { if (!fs.existsSync(m.path)) { missing.push(path.basename(m.path)); continue } const d = path.dirname(m.path), n = `modeles/${m.id.replace(/\W/g, '')}`; for (const f of [m.path, ...kin(m.path)]) { const t = `${n}/${path.relative(d, f).replace(/\\/g, '/')}`; if (t.includes('..') || [...names.values()].includes(t)) continue; names.set(`${m.id}:${f}`, t); total += fs.statSync(f).size; z.addFile(f, t) } m.path = `${n}/${path.basename(m.path)}` }
  z.addBuffer(Buffer.from(JSON.stringify({ format: 'contrechamp.archive', version: 1, name: p.name })), 'archive.json'); z.addBuffer(Buffer.from(JSON.stringify(q)), 'projet.contrechamp'); const tmp = out + '.part', w = fs.createWriteStream(tmp)
  return new Promise((ok, no) => { let n = 0; const stop = (e: Error) => { w.destroy(); fs.rmSync(tmp, { force: true }); no(e) }; signal.addEventListener('abort', () => stop(new Error('Annulé')), { once: true }); z.on('error', (e: any) => stop(e)); w.on('error', stop); z.outputStream.on('data', (b: Buffer) => { n += b.length; onP(total ? Math.min(0.99, n / total) : 0.5, `${Math.round(n / 1e6)} Mo`) }); w.on('close', () => { if (signal.aborted) return; fs.renameSync(tmp, out); ok({ file: out, size: fs.statSync(out).size, missing }) }); z.outputStream.pipe(w); z.end() })
}
/** Déplie une archive de Contrechamp et rend le chemin du projet, prêt à ouvrir. */
export async function unpack(zip: string, into: string): Promise<string> {
  const name = path.basename(zip).replace(/(\.contrechamp)?\.zip$/i, ''); let dir = path.join(into, name); for (let k = 2; fs.existsSync(dir); k++) dir = path.join(into, `${name} ${k}`); fs.mkdirSync(dir, { recursive: true })
  try {
    const l = await unzip(zip, dir); if (!l.includes('projet.contrechamp')) throw new Error('Cette archive ne contient pas de projet Contrechamp.'); const f = path.join(dir, 'projet.contrechamp'), p: Project = JSON.parse(fs.readFileSync(f, 'utf8')), abs = (x?: string) => x && !path.isAbsolute(x) && !/^[a-z]:[\\/]/i.test(x) ? safe(dir, x) : x
    for (const m of Object.values(p.media)) { m.path = abs(m.path) ?? ''; if (m.comp?.dir) m.comp.dir = abs(m.comp.dir) } for (const m of [...Object.values(p.mattes), ...Object.values(p.models ?? {})]) m.path = abs(m.path)!; if (p.brand) { p.brand.logo = abs(p.brand.logo); for (const x of p.brand.faces ?? []) x.path = abs(x.path)! } for (const t of Object.values(p.timelines)) for (const g of [t.grade, ...Object.values(t.clips).map(c => c.grade)]) for (const n of g?.nodes ?? []) if (n.lut) n.lut.path = abs(n.lut.path)!
    const to = path.join(dir, `${name}.contrechamp`); fs.writeFileSync(to, JSON.stringify(p)); fs.rmSync(f); fs.rmSync(path.join(dir, 'archive.json'), { force: true }); return to
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e }
}

// ——— Versions nommées
export interface Version { id: string; name: string; at: number; by: string; clips: number; duration: number }
const vdir = (store: string, pid: string) => path.join(store, pid.replace(/\W/g, '')), vfile = (store: string, pid: string, id: string) => path.join(vdir(store, pid), `${id.replace(/\W/g, '')}.json`)
export function versions(store: string, pid: string): Version[] { const d = vdir(store, pid); if (!fs.existsSync(d)) return []; return fs.readdirSync(d).filter(f => f.endsWith('.json')).flatMap(f => { try { const h = fs.readFileSync(path.join(d, f), 'utf8'), i = h.indexOf('\n'); return [JSON.parse(h.slice(0, i))] } catch { return [] } }).sort((a, b) => b.at - a.at) }
export function keep(store: string, p: Project, v: Omit<Version, 'id' | 'at'>): Version { const x: Version = { id: Date.now().toString(36), at: Date.now(), ...v }, f = vfile(store, p.id, x.id); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(x) + '\n' + JSON.stringify(p)); fs.renameSync(f + '.tmp', f); return x }
export function version(store: string, pid: string, id: string): Project { const h = fs.readFileSync(vfile(store, pid, id), 'utf8'); return JSON.parse(h.slice(h.indexOf('\n') + 1)) }
export const forget = (store: string, pid: string, id: string) => fs.rmSync(vfile(store, pid, id), { force: true })

// ——— Charte tirée d'un site public
/** Ouvre la page dans une fenêtre isolée, sans compte ni mémoire, et en relève l'allure. */
export async function brandOf(url: string, store: string): Promise<{ brand: Brand; words: string[]; shot: Uint8Array; notes: string[] }> {
  const u = new URL(/^https?:\/\//i.test(url) ? url : 'https://' + url), s = session.fromPartition('marque-' + Date.now()); s.setPermissionRequestHandler((_w, _p, ok) => ok(false)); s.on('will-download', e => e.preventDefault()); const got = { status: 0, headers: {} as Record<string, string> }; s.webRequest.onCompleted({ urls: ['http://*/*', 'https://*/*'] }, d => { if (d.resourceType === 'mainFrame') { got.status = d.statusCode; got.headers = Object.fromEntries(Object.entries(d.responseHeaders ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)])) } })
  const w = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, session: s, backgroundThrottling: false } }), wc = w.webContents; wc.setAudioMuted(true); wc.setWindowOpenHandler(() => ({ action: 'deny' })); const notes: string[] = []
  try {
    let t: any; const slow = new Promise<void>(r => { t = setTimeout(r, 25000) }); await Promise.race([w.loadURL(u.href).catch(e => { if (!/ERR_ABORTED/.test(e.message)) throw new Error(`Site injoignable : ${u.hostname}. ${e.message.replace(/ loading .*/, '')}`) }), slow]); clearTimeout(t); const nap = (ms: number) => new Promise(r => setTimeout(r, ms)); await nap(1800)
    // Certains contrôles laissent passer un navigateur ordinaire après quelques secondes, et certaines pages tardent à s'écrire : on leur laisse ce temps, sans rien forcer.
    const check = async () => { try { return doubt({ ...got, ...await wc.executeJavaScript(`(${peek.toString()})()`, true) }) } catch { return { kind: 'vide', why: 'n’a montré qu’une page vide' } as const } }; let no = await check()
    if (no?.kind === 'robot' || no?.kind === 'vide') { const end = Date.now() + 15000; while (no && Date.now() < end) { await nap(700); no = await check() } if (!no) await nap(1800) }
    if (no) throw new Error(`Charte non relevée : ${u.hostname} ${no.why}. Rien n’a changé dans le projet.${no.kind === 'robot' ? ' Saisissez la charte à la main.' : no.kind === 'absente' ? ' Vérifiez l’adresse.' : ' Réessayez plus tard, ou saisissez la charte à la main.'}`)
    const r = await wc.executeJavaScript(`(${look.toString()})()`, true), shot = await wc.capturePage()
    let logo: string | undefined; if (r.logo) try { const f = path.join(store, `logo-${u.hostname.replace(/[^\w.-]/g, '')}-${Date.now().toString(36)}`); if (r.logo.svg) fs.writeFileSync(logo = f + '.svg', r.logo.svg); else if (r.logo.src.startsWith('data:')) { const m = r.logo.src.match(/^data:image\/([\w+]+)(;base64)?,(.*)$/s); if (m) fs.writeFileSync(logo = f + (m[1].startsWith('svg') ? '.svg' : '.' + m[1]), m[2] ? Buffer.from(m[3], 'base64') : decodeURIComponent(m[3])) } else { const x = await s.fetch(r.logo.src), ty = x.headers.get('content-type') ?? '', ext = /svg/.test(ty) ? '.svg' : /png/.test(ty) ? '.png' : /webp/.test(ty) ? '.webp' : /jpe?g/.test(ty) ? '.jpg' : /avif/.test(ty) ? '.avif' : /icon/.test(ty) ? '.ico' : ''; if (x.ok && ext) fs.writeFileSync(logo = f + ext, Buffer.from(await x.arrayBuffer())) } } catch { logo = undefined }
    if (!logo) notes.push('Aucun logo reconnu : indique le fichier.'); return { brand: { name: r.name || u.hostname.replace(/^www\./, ''), colors: r.colors, fonts: r.fonts, ...(logo && { logo }), ...(r.radius !== null && { radius: r.radius }), source: u.href }, words: r.words, shot: new Uint8Array(shot.resize({ width: 1024 }).toJPEG(82)), notes }
  } finally { if (!w.isDestroyed()) w.destroy(); s.clearStorageData().catch(() => {}) }
}
/** S'exécute dans la page visitée. */
function look() {
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!, rgb = (c: string) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = '#000'; cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; return d[3] < 200 ? null : [d[0], d[1], d[2]] }, hex = (c: number[]) => '#' + c.map(x => x.toString(16).padStart(2, '0')).join(''), sat = (c: number[]) => { const a = Math.max(...c), b = Math.min(...c); return a ? (a - b) / a * (a / 255) ** 0.4 : 0 }, lum = (c: number[]) => (c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722) / 255, far = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
  const seen = [...document.querySelectorAll<HTMLElement>('body *')].slice(0, 6000).map(e => ({ e, r: e.getBoundingClientRect(), s: getComputedStyle(e) })).filter(x => x.r.width > 2 && x.r.height > 2 && x.r.top < 3000 && x.s.visibility !== 'hidden' && +x.s.opacity > 0.3)
  const pts = new Map<string, { c: number[]; n: number }>(), vote = (c: number[] | null, n: number) => { if (!c) return; for (const p of pts.values()) if (far(p.c, c) < 22) { p.n += n; return } pts.set(hex(c), { c, n }) }
  const act = (e: Element) => e.matches('button,[role=button],a[class*=btn],a[class*=button],a[class*=Button],a[class*=cta],input[type=submit]'); let bg = rgb(getComputedStyle(document.body).backgroundColor) ?? rgb(getComputedStyle(document.documentElement).backgroundColor) ?? [255, 255, 255]; const big = seen.find(x => x.r.width > innerWidth * 0.9 && x.r.height > 600 && rgb(x.s.backgroundColor)); if (big && !rgb(getComputedStyle(document.body).backgroundColor)) bg = rgb(big.s.backgroundColor)!
  const surf = new Map<string, number>(), txt = new Map<string, number>(), radii: number[] = []
  for (const { e, r, s } of seen) { const b = rgb(s.backgroundColor), f = rgb(s.color), a = Math.min(r.width, 1440) * Math.min(r.height, 900) / 1e4; if (b) { if (act(e)) { vote(b, 40 + a); radii.push(Math.min(parseFloat(s.borderTopLeftRadius) || 0, r.height / 2)) } else vote(b, Math.min(a, 60) * 0.5); if (far(b, bg) > 8 && !act(e) && a > 1) surf.set(hex(b), (surf.get(hex(b)) ?? 0) + a) } const own = [...e.childNodes].filter(n => n.nodeType === 3).reduce((n, x) => n + x.nodeValue!.trim().length, 0); if (own && f) { txt.set(hex(f), (txt.get(hex(f)) ?? 0) + own); vote(f, e.tagName === 'A' ? own * 0.4 : own * 0.12) } if (s.fill && e instanceof SVGElement) vote(rgb(s.fill), 1) }
  const th = document.querySelector('meta[name=theme-color]')?.getAttribute('content'); if (th) vote(rgb(th), 25); const live = [...pts.values()].filter(p => sat(p.c) > 0.28 && far(p.c, bg) > 60).sort((a, b) => b.n * (0.4 + sat(b.c)) - a.n * (0.4 + sat(a.c))), texte = [...txt].sort((a, b) => b[1] - a[1]).find(([c]) => far(rgb(c)!, bg) > 90)?.[0] ?? (lum(bg) > 0.5 ? '#111111' : '#ffffff'), btn = [...pts.values()].filter(p => p.n > 40 && far(p.c, bg) > 60).sort((a, b) => b.n - a.n)[0], p = live[0]?.c ?? btn?.c ?? rgb(texte)!, a2 = live.find(x => far(x.c, p) > 80)?.c, s2 = [...surf].sort((x, y) => y[1] - x[1])[0]?.[0]
  const colors: Record<string, string> = { fond: hex(bg), texte, primaire: hex(p), accent: hex(a2 ?? p) }; if (s2) colors.surface = s2; const a3 = live.find(x => far(x.c, p) > 80 && (!a2 || far(x.c, a2) > 80))?.c; if (a3) colors.secondaire = hex(a3)
  const fam = (e: Element | null | undefined) => e ? getComputedStyle(e).fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '').replace(/^__(.+?)_[0-9a-f]{6}$/i, '$1').replace(/_/g, ' ') : undefined, gen = (f?: string) => f && !/^(system-ui|-apple-system|sans-serif|serif|monospace|ui-|BlinkMac)/i.test(f) ? f : undefined, h = document.querySelector('h1') ?? document.querySelector('h2'), body = seen.filter(x => /^(P|LI)$/.test(x.e.tagName)).sort((x, y) => (y.e.textContent?.length ?? 0) - (x.e.textContent?.length ?? 0))[0]?.e ?? document.body
  const cand = seen.filter(x => x.r.top < 220 && x.r.height > 10 && x.r.height < 160 && x.r.width < 500 && (x.e.matches('img,svg') || x.e instanceof SVGElement && x.e.tagName === 'svg') && !x.e.parentElement?.closest('svg')).map(x => { const l = x.e.closest('a'), q = [x.e.id, x.e.getAttribute('class'), x.e.getAttribute('alt'), x.e.getAttribute('aria-label'), x.e.getAttribute('src'), l?.getAttribute('class'), l?.getAttribute('aria-label'), x.e.parentElement?.getAttribute('class')].join(' '); return { x, n: (/logo|brand|wordmark/i.test(q) ? 5 : 0) + (l && new URL(l.href, location.href).pathname.replace(/\/\w\w(-\w\w)?\/?$/, '/') === '/' ? 4 : 0) + (x.e.closest('header,nav') ? 2 : 0) + (x.r.left < 400 ? 1 : 0) - (/menu|search|cart|arrow|icon-/i.test(q) ? 4 : 0) } }).sort((a, b) => b.n - a.n)[0]
  let logo: any = null; if (cand && cand.n >= 4) { const e = cand.x.e as any; if (e.tagName === 'IMG') logo = { src: e.currentSrc || e.src }; else { const k = e.cloneNode(true) as SVGElement, c = getComputedStyle(e).color; k.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); k.setAttribute('color', c); if (!k.getAttribute('viewBox')) k.setAttribute('viewBox', `0 0 ${cand.x.r.width} ${cand.x.r.height}`); k.setAttribute('width', String(cand.x.r.width * 4)); k.setAttribute('height', String(cand.x.r.height * 4)); const from = [e, ...e.querySelectorAll('*')], to = [k, ...k.querySelectorAll('*')]; from.forEach((n: Element, i: number) => { if (n.tagName === 'use') { const t = document.querySelector(n.getAttribute('href') ?? n.getAttribute('xlink:href') ?? 'x-x'); if (t) { const g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.innerHTML = t.innerHTML; to[i].replaceWith(g) } } else { const f = getComputedStyle(n).fill; if (f && !/url/.test(f)) to[i].setAttribute('fill', f) } to[i].removeAttribute?.('class') }); logo = { svg: k.outerHTML } } }
  if (!logo) { const i = document.querySelector<HTMLLinkElement>('link[rel=apple-touch-icon],link[rel=icon][type="image/svg+xml"]'); if (i) logo = { src: i.href } }
  const meta = (n: string) => document.querySelector(`meta[property="${n}"],meta[name="${n}"]`)?.getAttribute('content')?.trim(); radii.sort((a, b) => a - b)
  return { name: meta('og:site_name') || meta('application-name') || document.title.split(/\s[|·:–—-]\s/)[0].trim().slice(0, 60), colors, fonts: { ...(gen(fam(h)) && { titre: gen(fam(h)) }), ...(gen(fam(body)) && { texte: gen(fam(body)) }) }, radius: radii.length ? Math.round(radii[radii.length >> 1]) : null, logo, words: [meta('description') ?? meta('og:description'), ...[...document.querySelectorAll('h1,h2')].slice(0, 6).map(e => e.textContent?.replace(/\s+/g, ' ').trim())].filter((x): x is string => !!x).map(x => x.slice(0, 220)) }
}
