// Fenêtre d'export : décodage 16 bits par FFmpeg, rendu flottant, encodage. Même moteur que la visionneuse, sources originales.
import { ipcRenderer } from 'electron'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { audible, mixdown, nestKey, nestMix, pcmFilter, pcmSpec } from '../src/audio/graph'
import { mediaIn } from '../src/core/nest'
import { roleOf } from '../src/core/post'
import { SEQS, type ExportOpts } from '../src/core/formats'
import { primariesOf } from '../src/engine/color'
import type { Clip, Media, Project, Role, Timeline } from '../src/core/types'
import { duration, fpsOf, toSec } from '../src/core/util'
import { parseCube } from '../src/engine/curves'
import type { Tex } from '../src/engine/gl'
import { planar, Renderer, type Frame, type Need, type Planes, type Sized } from '../src/engine/renderer'
import type { Model } from '../src/engine/scene3d'
import * as D from './dcp'
import { lift, settings } from './accel'
import * as F from './ffmpeg'
import { exr } from './sequence'
import { prepared } from './warp'

/** Comment les images d'un rush voyagent jusqu'à la carte graphique : 16 bits, 8 bits quand le fichier n'en a pas plus, ou plans vidéo d'origine. */
type Form = { as: 'rgba16' | 'rgba8' } | { as: 'planes'; p: Planes; full: boolean }
const K = { bt709: [0.2126, 0.0722], bt2020: [0.2627, 0.0593], bt601: [0.299, 0.114] } as Record<string, [number, number]>
const RGB8 = /^(rgb24|bgr24|rgba|bgra|argb|abgr|rgb0|bgr0|0rgb|0bgr|gbrp|gbrap)$/
class Source {
  private readers: { r: F.RawReader; last: number; used: number; till: number }[] = []; slots = new Set<string>(); till = 0; /** Images du rush lues pour une seule image du montage : débruitage, mélange d'images. */ taps = 1; private recent = new Map<number, Buffer>(); private cache = new Map<number, Buffer>(); private tick = 0
  constructor(private make: () => F.RawReader, private fps: number, readonly w: number, readonly h: number, readonly form: Form = { as: 'rgba16' }) {}
  private near = (i: number) => this.readers.filter(q => q.last <= i && i - q.last < this.fps * 3).sort((a, b) => b.last - a.last)[0]
  /** Ouvre le lecteur d'une image à venir, sans l'attendre : au changement de plan, elle est déjà décodée. f : image du montage où elle servira. */
  warm(i: number, f: number, now: number) {
    this.till = Math.max(this.till, f); if (this.cache.has(i) || this.near(i) || this.readers.some(q => q.last > i && q.last - i < 40)) return
    let x = this.readers.length < 3 ? undefined : this.readers.filter(q => q.till < now - 1).sort((a, b) => a.till - b.till)[0]; if (!x && this.readers.length >= 3) return
    if (!x) this.readers.push(x = { r: this.make(), last: -1, used: 0, till: 0 }); x.r.warm(i); x.last = i; x.used = ++this.tick; x.till = f
  }
  async get(i: number, f = 0): Promise<Buffer | undefined> {
    if (this.taps < 2) return this.read(i, f)
    // Plusieurs instants par image : un lecteur par instant, et les dernières images gardées, pour ne jamais revenir en arrière.
    let b = this.recent.get(i); if (!b) b = await this.read(i, f); this.recent.delete(i); if (b) this.recent.set(i, b); for (const k of this.recent.keys()) { if (this.recent.size <= this.taps + 1) break; this.recent.delete(k) } return b
  }
  private async read(i: number, f: number): Promise<Buffer | undefined> {
    this.till = Math.max(this.till, f); const hit = this.cache.get(i); if (hit) return hit
    let x = this.near(i); const max = Math.max(3, Math.min(10, this.taps + 1))
    if (!x) {
      const back = this.readers.find(q => q.last > i && q.last - i < 40)
      if (this.readers.length < max) this.readers.push(x = { r: this.make(), last: -1, used: 0, till: 0 }); else x = this.readers.sort((a, b) => a.used - b.used)[0]
      if (back && this.taps < 2) { this.cache.clear(); const lo = Math.max(0, i - 11); for (let k = lo; k <= i; k++) { const b = await x.r.frame(k); if (b) this.cache.set(k, Buffer.from(b)) } x.last = i; x.used = ++this.tick; return this.cache.get(i) } // lecture à l'envers : par blocs
    }
    x.used = ++this.tick; x.last = i; x.till = Math.max(x.till, f); return x.r.frame(i)
  }
  close() { this.readers.forEach(q => q.r.close()) }
}
/** Réglages mesurés sur des images nettes, des images avec grain et de la 3D : à qualité égale ou meilleure (PSNR, SSIM) que l'ancien « medium » 15 / 19 / 24, deux à trois fois et demie plus vite, pour un fichier à peine plus gros en haute qualité. */
const X264 = [['veryfast', '-crf', '12'], ['faster', '-crf', '18'], ['faster', '-crf', '24']], X265 = [['veryfast', '-crf', '14'], ['medium', '-crf', '20'], ['medium', '-crf', '25']]
const ROLES: Role[] = ['dialogue', 'musique', 'effets', 'ambiance'], NAMES: Record<Role, string> = { dialogue: 'dialogues', musique: 'musique', effets: 'effets', ambiance: 'ambiances' }
/** Plafond des crêtes, en dB : garde la marge que réclame la compression AAC. */
const CEILING = -1.7
async function run(p: Project, o: ExportOpts, luts: Record<string, string>, prog: (f: number, m: string) => void, stopped: () => boolean) {
  const tl = p.timelines[o.timeline], fps = fpsOf(tl), from = Math.max(0, o.from ?? 0), to = Math.min(o.to ?? duration(tl), Math.max(duration(tl), 1)), n = to - from; if (n < 1) throw new Error('La timeline est vide.')
  // Copie cinéma : cadence de salle, une image sur deux au-delà de 30, et le cadre normalisé le plus proche.
  const dcp = o.format === 'dcp', step = dcp && fps > 40 ? 2 : 1, rate = dcp ? o.fps24 && Math.round(fps / step) === 25 ? 24 : Math.round(fps / step) : fps, nOut = Math.ceil(n / step); if (dcp && ![24, 25, 30].includes(rate)) throw new Error(`Les salles lisent 24, 25 ou 30 images par seconde ; cette timeline en a ${+fps.toFixed(2)}.`)
  const box: [number, number] = tl.width / tl.height > 2.1 ? [2048, 858] : [1998, 1080], title = o.title || path.basename(o.out).replace(/\.\w+$/, '')
  const only = o.format === 'wav' || o.format === 'stems', seq = SEQS.includes(o.format), exrs = o.format === 'exr', silent = seq || o.format === 'gif', tmp = path.join(F.cacheDir(), `mix-${Date.now()}.f32`), partial = seq ? o.out : dcp ? o.out.replace(/\.dcp$/i, '') + ' (en cours)' : o.out.replace(/(\.\w+)$/, '.en-cours$1'); let hasAudio = false, vol = 0, loud: any, mixed: { role: Role; file: string; peak: number }[] = []
  fs.mkdirSync(path.dirname(o.out), { recursive: true })
  // Mieux vaut le dire tout de suite qu'au bout de deux heures : mixage temporaire plus une estimation large du fichier.
  { const need = (silent ? 0 : n / fps * 384e3) + n / fps * ({ h264: 2.5e6, h265: 2e6, prores422hq: 48e6, prores4444: 72e6, dnxhr: 28e6, dcp: 25e6, exr: 2.07e6 * 4 * fps, dpx: 2.07e6 * 4 * fps, tiff: 2.07e6 * 5 * fps, png: 2.07e6 * 4 * fps } as Record<string, number>)[o.format]! * (o.scale ?? 1) ** 2 * tl.width * tl.height / 2.07e6 || 0; let free = Infinity; try { const d = fs.statfsSync(path.dirname(o.out)); free = d.bavail * d.bsize } catch { /* système sans mesure */ } if (free < need) throw new Error(`Il faut environ ${Math.ceil(need / 1e9)} Go libres pour cet export, il en reste ${(free / 1e9).toFixed(1)}. Choisissez un autre disque ou une qualité plus légère.`) }
  const six = (dcp ? o.layout !== 'stereo' : o.layout === '5.1') && !silent && o.format !== 'stems', ain = ['-f', 'f32le', '-ar', '48000', ...(six ? ['-ch_layout', '5.1'] : ['-ac', '2']), '-i', tmp], limit = `alimiter=limit=${10 ** (CEILING / 20)}:level=false:latency=true`
  if (!silent) {
    prog(0.01, 'Mixage'); const peaks = new Map<string, Uint8Array>(); mixed = []; for (const m of mediaIn(p, tl).map(i => p.media[i])) if (m?.peaks && fs.existsSync(m.peaks)) peaks.set(m.id, fs.readFileSync(m.peaks)); const pcms = new Map<string, Promise<string>>(), A = from / fps, B = to / fps
    const file = (c: Clip, t: Timeline) => { const s = pcmSpec(p, c, t); let f = pcms.get(s.key); if (!f) pcms.set(s.key, f = (async () => prepared(c.nest ? await nest(c.nest) : s.media.path, pcmFilter(s.speed, s.denoise), s.warp))()); return f }
    const load = (t: Timeline) => async (c: Clip, _: Media, at: number, len: number) => { const h = fs.openSync(await file(c, t), 'r'), size = fs.fstatSync(h).size, k = Math.max(0, Math.min(len * 8, size - at * 8)), b = Buffer.alloc(len * 8); if (k) fs.readSync(h, b, 0, k, at * 8); fs.closeSync(h); return new Float32Array(b.buffer, b.byteOffset, len * 2) }
    // Un sous-montage se mixe d'abord à part, ses propres sous-montages en premier : ses crêtes servent aux baisses automatiques.
    const mixes = new Map<string, Promise<string>>(), nest = (id: string) => { let q = mixes.get(id); if (!q) mixes.set(id, q = (async () => { const t = p.timelines[id], out = F.nestFile(nestKey(p, id)), tmp = `${out}.${process.pid}`; await nests(t); if (fs.existsSync(out) && fs.existsSync(out + '.pk')) { peaks.set('nest:' + id, fs.readFileSync(out + '.pk')); return out } const fd = fs.openSync(tmp, 'w'); try { const pk = await nestMix(p, id, load(t), peaks, b => { if (stopped()) throw new Error('Annulé'); fs.writeSync(fd, Buffer.from(b.buffer, b.byteOffset, b.byteLength)) }); peaks.set('nest:' + id, pk); fs.writeFileSync(out + '.pk', pk) } finally { fs.closeSync(fd) } fs.renameSync(tmp, out); return out })()); return q }
    const nests = async (t: Timeline) => { for (const c of audible(t)) if (c.nest) await nest(c.nest) }; await nests(tl)
    const roles = new Map(tl.tracks.filter(t => t.kind === 'audio').map(t => [t.id, roleOf(p, tl, t)])), parts = o.format === 'stems' || six ? ROLES.filter(r => audible(tl).some(c => roles.get(c.track) === r)) : [], steps = 1 + parts.length
    const pass = async (out: string, step: number, keep?: Set<string>) => { const fd = fs.openSync(out, 'w'); let pk = 0; for (let t = A; t < B - 1e-6; t += 60) { if (stopped()) throw new Error('Annulé'); const [L, R] = await mixdown(p, tl, t, Math.min(B, t + 60), load(tl), peaks, 1, keep, { master: !keep }), b = new Float32Array(L.length * 2); for (let i = 0; i < L.length; i++) { b[i * 2] = L[i]; b[i * 2 + 1] = R[i]; const a = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (a > pk) pk = a } fs.writeSync(fd, Buffer.from(b.buffer)); prog(only ? 0.01 + 0.9 * (step + (t - A) / (B - A)) / steps : 0.01 + 0.04 * (step + (t - A) / (B - A)) / steps, 'Mixage') } fs.closeSync(fd); return pk }
    hasAudio = await pass(tmp, 0) > 1e-5
    if (hasAudio) for (const [i, r] of parts.entries()) { const f = tmp.replace('.f32', `-${r}.f32`); mixed.push({ role: r, file: f, peak: 0 }); mixed[i].peak = await pass(f, i + 1, new Set([...roles].filter(([, x]) => x === r).map(([k]) => k))) }
    if (hasAudio && six) {
      // Le centre reprend ce que les dialogues ont de commun aux deux côtés : ramené en stéréo, le mixage retrouve ses niveaux.
      const front = 'c0=c0|c1=c1', pan: Record<Role, string> = { dialogue: 'c0=0.5*c0-0.5*c1|c1=0.5*c1-0.5*c0|c2=0.7071*c0+0.7071*c1', musique: `${front}|c4=0.25*c0|c5=0.25*c1`, effets: front, ambiance: 'c0=0.8*c0|c1=0.8*c1|c4=0.6*c0|c5=0.6*c1' }, out = tmp.replace('.f32', '-51.f32')
      await F.run(['-y', ...mixed.flatMap(m => ['-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', m.file]), '-filter_complex', `${mixed.map((m, i) => `[${i}:a]pan=5.1|${pan[m.role]}[p${i}]`).join(';')};${mixed.map((_, i) => `[p${i}]`).join('')}amix=inputs=${mixed.length}:normalize=0[o]`, '-map', '[o]', '-f', 'f32le', out]); fs.renameSync(out, tmp)
    }
    if (hasAudio) {
      const meter = async (af: string) => { const e = await F.run([...ain, '-af', af + 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-']), s = e.slice(e.lastIndexOf('Summary')), get = (r: RegExp) => +(s.match(r)?.[1] ?? -70); return { integrated: get(/I:\s+(-?[\d.]+)/), peak: get(/Peak:\s+(-?[\d.]+)/) } }
      loud = await meter('')
      if (o.loudness != null && loud.integrated > -60) {
        vol = Math.max(-30, Math.min(24, o.loudness - loud.integrated))
        // Le limiteur retient les crêtes et donc un peu de sonie : on remesure derrière lui, jusqu'à tomber sur la cible.
        for (let i = 0; i < 4 && loud.peak + vol > CEILING && !stopped(); i++) { prog(0.05, 'Sonie'); const miss = o.loudness - (await meter(`volume=${vol.toFixed(2)}dB,${limit},`)).integrated; if (Math.abs(miss) < 0.15) break; vol = Math.min(24, vol + miss) }
      }
    }
  }
  // Limiteur en suréchantillonnage : les crêtes entre deux échantillons comptent aussi, sinon le fichier compressé dépasse 0 dB à la lecture.
  const af = ['-af', `volume=${vol.toFixed(2)}dB,aresample=192000,${limit},aresample=48000`]
  if (o.format === 'stems') {
    if (!hasAudio) throw new Error('Aucun son dans la timeline.'); const base = o.out.replace(/\.wav$/i, ''), files: Record<string, string> = {}, g = (d: number) => `volume=${d.toFixed(2)}dB`, raw = (f: string) => ['-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', f]
    // Même gain partout, sans limiteur : additionnées, les pistes redonnent le mixage. Si l'une dépasse, toutes baissent ensemble.
    const top = Math.max(...mixed.map(m => 20 * Math.log10(m.peak + 1e-9))) + vol, cut = Math.max(0, top + 0.3), v = vol - cut, wav = async (name: string, args: string[]) => { files[name] = `${base} - ${name}.wav`; await F.run(['-y', ...args, '-c:a', 'pcm_s24le', files[name]]) }
    await wav('mixage', [...ain, ...af]); for (const m of mixed) await wav(NAMES[m.role], [...raw(m.file), '-af', g(v)])
    const me = mixed.filter(m => m.role !== 'dialogue'); if (me.length) await wav('version internationale', [...me.flatMap(m => raw(m.file)), '-filter_complex', `${me.map((_, i) => `[${i}:a]`).join('')}amix=inputs=${me.length}:normalize=0,${g(v)}[o]`, '-map', '[o]'])
    for (const f of [tmp, ...mixed.map(m => m.file)]) fs.rmSync(f, { force: true })
    return { file: files.mixage, files, duration: n / fps, loudness: loud && { before: loud.integrated, target: o.loudness }, ...(cut > 0.05 || tl.master?.fx?.some(x => x.on) ? { note: [cut > 0.05 ? `Pistes séparées baissées de ${cut.toFixed(2)} dB pour ne pas saturer.` : '', tl.master?.fx?.some(x => x.on) ? 'Les traitements de la sortie générale sont dans le mixage, pas dans les pistes séparées.' : ''].filter(Boolean).join(' ') } : {}) }
  }
  for (const m of mixed) fs.rmSync(m.file, { force: true })
  if (only) { if (!hasAudio) throw new Error('Aucun son dans la timeline.'); await F.run(['-y', ...ain, ...af, '-c:a', 'pcm_s24le', partial]); fs.renameSync(partial, o.out); fs.rmSync(tmp, { force: true }); return { file: o.out, duration: n / fps, loudness: loud && { before: loud.integrated, target: o.loudness } } }

  const cv = new OffscreenCanvas(16, 16), R = new Renderer(cv), g = R.gl, gl = g.gl; if (gl.getExtension('OES_texture_float_linear') && gl.getExtension('EXT_color_buffer_float')) g.depth = 'f32'
  if (process.env.CONTRECHAMP_PROF) { g.time(true); if (process.env.CONTRECHAMP_PROF === '16') g.depth = 'f16' }
  const n16 = g.n16, zoom = dcp ? Math.min(box[0] / tl.width, box[1] / tl.height) : o.scale ?? 1, even = (v: number, max: number) => dcp && max - v < 8 ? max : Math.round(v / 2) * 2, W = even(tl.width * zoom, box[0]), H = even(tl.height * zoom, box[1]), view: Sized = { ...tl, width: W, height: H, px: W / tl.width, ...(dcp && (tl.output === 'pq' || tl.output === 'hlg') ? { output: 'p3d65' as const } : {}) }
  R.loadLut = q => { const t = luts[q] ?? (fs.existsSync(q) ? fs.readFileSync(q, 'utf8') : ''); if (!t) throw new Error(`LUT introuvable : ${q}`); return parseCube(t) }
  // Modèles 3D : relus depuis les fichiers d'origine, avec leurs textures voisines.
  { const used = new Set(Object.values(p.timelines).flatMap(t => Object.values(t.clips)).filter(c => c.on !== false).flatMap(c => c.graph?.nodes ?? []).filter(n => n.on !== false && n.params.model).map(n => String(n.params.model))), ready = new Map<string, Model>()
    if (used.size) { const { DRACO, readModel } = await import('../src/engine/models'); DRACO.text = async () => fs.readFileSync(path.join(__dirname, 'lib/draco.js'), 'utf8'); const blob = (f: string) => { try { return URL.createObjectURL(new Blob([new Uint8Array(fs.readFileSync(f))])) } catch { return 'data:,' } }
      for (const id of used) { const m = p.models?.[id]; if (!m || !fs.existsSync(m.path)) throw new Error(`Modèle 3D introuvable : ${m?.path ?? id}`); const b = fs.readFileSync(m.path); ready.set(id, await readModel(id, m.path, new Uint8Array(b).buffer, rel => blob(path.resolve(path.dirname(m.path), rel)))) } } R.loadModel = id => ready.get(id) }
  const P: Project = { ...p, timelines: { ...p.timelines, [tl.id]: view } }, srcs = new Map<string, Source>(), up = new Map<string, { t: WebGLTexture; col?: WebGLTexture; w: number; h: number; key: string; from?: Buffer; rgb?: Tex }>()
  const pixs = new Map<string, Promise<string>>()
  /** Un rush montré à moins de la moitié de sa taille est réduit dès le décodage, jamais sous le double de la taille affichée : la réduction finale reste celle du moteur. */
  const seen = (m: Media, t: Timeline, k = 1, deep = 0): number => { let z = 0; if (deep < 8) for (const c of Object.values(t.clips)) if (c.media === m.id) z = Math.max(z, k * R.shown(P, t, c)); else if (c.nest && p.timelines[c.nest]) z = Math.max(z, seen(m, p.timelines[c.nest], k * R.shown(P, t, c), deep + 1)); return z }
  const useful = (m: Media) => { const z = seen(m, view); return m.rotation || !z ? 1 : Math.min(1, z * 2) }
  const source = async (d: Need) => {
    const k = d.kind + d.id; let s = srcs.get(k); if (s) return s
    if (d.kind === 'matte') { const x = p.mattes[d.id]; s = new Source(() => F.mediaReader({ path: x.path, fps: x.fps, kind: x.fps < 0.01 ? 'image' : 'video', width: x.width, height: x.height, colorTags: { matrix: 'bt709', range: 'tv' } }, 'yuv420p', { fmt: 'rgba' }), x.fps, x.width, x.height, { as: 'rgba8' }) }
    else { const m = p.media[d.id]; if (!fs.existsSync(m.path)) throw new Error(`Fichier source manquant : ${m.path}`); let q = pixs.get(m.path); if (!q) pixs.set(m.path, q = F.probe(m.path).then(x => x.video!.pix)); const pix = await q; s = srcs.get(k); if (s) return s; const z = Math.min(1, g.maxTex / Math.max(m.width, m.height), useful(m)), w = Math.round(m.width * z), h = Math.round(m.height * z); const whole = w === m.width && h === m.height, raw = F.rawOf(pix), full = F.inRange(m.colorTags, pix) === 'pc', rgb8 = whole && RGB8.test(pix)
      if (whole && raw && n16 && !m.rotation && !m.hasAlpha && planar(w, h, raw.sub) && h * 3 <= g.maxTex && !(full && raw.bits > 8)) s = new Source(() => F.planeReader(m, pix, raw), m.fps || 25, w, h, { as: 'planes', p: { ...raw, k: K[F.matrixOf(m.colorTags, m.height)] }, full })
      else s = new Source(() => F.mediaReader(m, pix, { w, h, fmt: rgb8 ? 'rgba' : 'rgba64le' }), m.fps || 25, w, h, { as: rgb8 ? 'rgba8' : 'rgba16' }) } srcs.set(k, s); return s
  }
  const release = (x: { t: WebGLTexture; col?: WebGLTexture; rgb?: Tex }) => { gl.deleteTexture(x.t); if (x.col) gl.deleteTexture(x.col); if (x.rgb) g.drop(x.rgb) }, stat = { lecture: 0, rendu: 0, encodage: 0, octets: 0 }
  const upload = (b: Buffer, s: Source, slot: string): Frame => {
    const y = s.form.as === 'planes' ? s.form : undefined, m8 = s.form.as === 'rgba8', key = `${s.w}x${s.h}${s.form.as}${y ? y.p.sub.join('') + y.p.bits : ''}`, sent = b.length; let x = up.get(slot)
    const cw = y ? s.w >> y.p.sub[0] : 0, ch = y ? 2 * (s.h >> y.p.sub[1]) : 0, deep = !!y && y.p.bits > 8
    if (!x || x.key !== key) { if (x) release(x); const form = y ? deep ? n16!.R16_EXT : gl.R8 : m8 ? gl.RGBA8 : n16 ? n16.RGBA16_EXT : gl.RGBA32F, mk = (w: number, h: number) => { const t = g.scratch(); gl.texStorage2D(gl.TEXTURE_2D, 1, form, w, h); g.params(y ? gl.NEAREST : gl.LINEAR); return t }, t = mk(s.w, s.h); up.set(slot, x = { t, col: y && mk(cw, ch), w: s.w, h: s.h, key, rgb: y ? g.keep(g.tex(s.w, s.h, 'u16')) : undefined }) }
    if (x.from === b) return { tex: x.rgb?.t ?? x.t, w: s.w, h: s.h } // image fixe : elle y est déjà
    x.from = b; gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D, x.t); stat.octets += sent
    const u16 = () => b.byteOffset % 2 ? new Uint16Array(Uint8Array.from(b).buffer) : new Uint16Array(b.buffer, b.byteOffset, b.length / 2)
    if (y) { const d = deep ? u16() : b, kind = deep ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE; gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, s.w, s.h, gl.RED, kind, d, 0); gl.bindTexture(gl.TEXTURE_2D, x.col!); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cw, ch, gl.RED, kind, d, s.w * s.h); R.unpack(x.t, x.col!, x.rgb!, y.p, y.full, deep ? 65535 / 4 : 255); return { tex: x.rgb!.t, w: s.w, h: s.h } }
    if (m8) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, s.w, s.h, gl.RGBA, gl.UNSIGNED_BYTE, b)
    else { const u = u16(); if (n16) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, s.w, s.h, gl.RGBA, gl.UNSIGNED_SHORT, u); else { const f = new Float32Array(u.length); for (let i = 0; i < f.length; i++) f[i] = u[i] / 65535; gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, s.w, s.h, gl.RGBA, gl.FLOAT, f) } }
    return { tex: x.t, w: s.w, h: s.h }
  }
  const O = view.output, alpha = !!o.alpha && ['prores4444', 'png', 'exr', 'tiff'].includes(o.format), mx = O === 'pq' || O === 'hlg' ? 'bt2020' : 'bt709', tags = O === 'rec709' ? ['bt709', 'bt709', 'bt709'] : O === 'p3d65' ? ['smpte432', 'bt709', 'bt709'] : ['bt2020', O === 'pq' ? 'smpte2084' : 'arib-std-b67', 'bt2020nc'], q = { haute: 0, moyenne: 1, légère: 2 }[o.quality ?? 'haute']
  const vf = (f: string) => flat ? [] : ['-vf', `scale=out_color_matrix=${mx}:out_range=tv:flags=accurate_rnd+full_chroma_int+bicubic,format=${f}`], tag = ['-color_primaries', tags[0], '-color_trc', tags[1], '-colorspace', tags[2], '-color_range', 'tv'], pk = tl.peak ?? 1000
  const kind = o.format === 'h264' || o.format === 'h265' ? o.format : undefined, ship = (await F.chip()).enc, hard = kind && ship?.[kind] && o.encoder !== 'processeur' && !(O === 'pq' || O === 'hlg') && W >= 256 && H >= 144 ? ship : undefined
  // Conversion vidéo sur la carte graphique quand le format s'y prête ; sinon FFmpeg reçoit l'image entière en 16 bits.
  const shape = alpha ? undefined : ({ h264: ['yuv420p', [1, 1], 8], h265: hard?.eight ? ['yuv420p', [1, 1], 8] : ['yuv420p10le', [1, 1], 10], prores422hq: ['yuv422p10le', [1, 0], 10], prores4444: ['yuv444p10le', [0, 0], 10], dnxhr: ['yuv422p10le', [1, 0], 10] } as Record<string, [string, [number, number], number]>)[o.format]
  const flat: Planes | undefined = shape && n16 && planar(W, H, shape[1]) && H * 3 <= g.maxTex ? { sub: shape[1], bits: shape[2], k: K[mx] } : undefined, bytes = dcp ? box[0] * box[1] * 6 : exrs ? W * H * 16 : flat ? W * H * (1 + 2 / 2 ** (flat.sub[0] + flat.sub[1])) * (flat.bits > 8 ? 2 : 1) : W * H * 8
  // ProRes : l'encodeur « aw » est plus fidèle que « ks » (57 dB contre 50 sur un rush) et une fois et demie à trois fois plus rapide ; « ks » reste pour la transparence sur 16 bits.
  const enc: Record<string, string[]> = {
    h264: [...vf('yuv420p'), '-c:v', 'libx264', '-preset', ...X264[q], '-profile:v', 'high', ...tag, ...(flat ? ['-chroma_sample_location', 'left'] : []), '-movflags', '+faststart'],
    h265: [...vf('yuv420p10le'), '-c:v', 'libx265', '-preset', ...X265[q], '-tag:v', 'hvc1', '-x265-params', `log-level=error${O === 'pq' ? `:hdr10=1:repeat-headers=1:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(${pk * 10000},50):max-cll=${pk},${Math.round(pk * 0.4)}` : ''}`, ...tag, ...(flat ? ['-chroma_sample_location', 'left'] : []), '-movflags', '+faststart'],
    prores422hq: [...vf('yuv422p10le'), '-c:v', 'prores_aw', '-profile:v', '3', '-vendor', 'apl0', ...tag], prores4444: [...vf(alpha ? 'yuva444p10le' : 'yuv444p10le'), ...(alpha ? ['-c:v', 'prores_ks', '-alpha_bits', '16'] : ['-c:v', 'prores_aw']), '-profile:v', '4', '-vendor', 'apl0', ...tag],
    dnxhr: [...vf('yuv422p10le'), '-c:v', 'dnxhd', '-profile:v', 'dnxhr_hqx', ...tag], png: ['-c:v', 'png', '-pix_fmt', alpha ? 'rgba64be' : 'rgb48be', '-start_number', String(o.first ?? from)], dpx: ['-c:v', 'dpx', '-pix_fmt', 'gbrp10be', '-start_number', String(o.first ?? from)], tiff: ['-c:v', 'tiff', '-compression_algo', 'deflate', '-pix_fmt', alpha ? 'rgba64le' : 'rgb48le', '-start_number', String(o.first ?? from)], gif: ['-vf', `fps=${Math.min(15, fps)},scale=${Math.min(W, 720)}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a`],
  }
  // La puce vidéo libère le processeur pour le décodage et l'image. Le HDR reste au processeur, seul à écrire toutes ses métadonnées.
  if (hard && kind) { chipped = true; const [f] = shape!; enc[kind] = ['-vf', `${flat ? '' : `scale=out_color_matrix=${mx}:out_range=tv:flags=accurate_rnd+full_chroma_int+bicubic,format=${f},`}${lift(hard, kind)}`, ...settings(hard, kind, q), ...(kind === 'h265' ? ['-tag:v', 'hvc1'] : ['-profile:v', 'high']), ...tag, ...(flat ? ['-chroma_sample_location', 'left'] : []), '-movflags', '+faststart'] }
  const audio = hasAudio ? [...ain] : [], amap = hasAudio ? ['-map', '0:v', '-map', '1:a', ...af, ...(['h264', 'h265'].includes(o.format) ? ['-c:a', 'aac', '-b:a', six ? '512k' : '320k'] : ['-c:a', 'pcm_s24le'])] : ['-map', '0:v'], ext = path.extname(o.out), dirS = o.out.slice(0, o.out.length - ext.length), base = o.name ?? (o.format === 'png' ? '' : path.basename(dirS)), target = seq ? path.join(dirS.replace(/%/g, '%%'), `${base.replace(/%/g, '%%')}${base ? '.' : ''}%0${o.name ? 4 : 6}d${ext}`) : partial; if (seq) fs.mkdirSync(dirS, { recursive: true })
  // La norme plafonne la copie à 250 Mbit/s : à 24 i/s, l'encodeur s'y tient de lui-même ; au-delà il lui faut le plafond réduit, 130 à 156 Mbit/s.
  if (dcp) { fs.rmSync(partial, { recursive: true, force: true }); fs.mkdirSync(partial, { recursive: true }) } const film = dcp ? new D.Track(path.join(partial, 'image.mxf'), { kind: 'image', fps: rate, frames: nOut }) : undefined, cut = film && new D.Frames(b => film.frame(b)); let bad: any
  const c = exrs ? undefined : spawn(F.ffmpegPath(), dcp ? ['-hide_banner', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'xyz12le', '-s', box.join('x'), '-r', String(rate), '-i', 'pipe:0', '-c:v', 'libopenjpeg', '-format', 'j2k', '-profile:v', 'cinema2k', '-cinema_mode', rate === 24 ? '2k_24' : '2k_48', '-f', 'image2pipe', 'pipe:1'] : ['-hide_banner', '-y', '-loglevel', 'error', ...(hard?.pre ?? []), '-f', 'rawvideo', '-pix_fmt', flat ? shape![0] : 'rgba64le', ...(flat ? ['-color_range', 'tv', '-colorspace', tags[2]] : []), '-s', `${W}x${H}`, '-r', `${tl.fps[0]}/${tl.fps[1]}`, '-i', 'pipe:0', ...audio, ...amap, ...enc[o.format], '-frames:v', String(o.format === 'gif' ? 1e6 : n), target], { stdio: ['pipe', dcp ? 'pipe' : 'ignore', 'pipe'], windowsHide: true }); let err = ''; c?.stderr!.on('data', d => err += d); c?.stdin!.on('error', () => {})
  if (cut) c!.stdout!.on('data', d => { try { if (!bad) cut.push(d) } catch (x) { bad = x; c!.kill('SIGKILL') } })
  // OpenEXR : trois images à la fois, compressées par les fils de Node.
  const writing = new Set<Promise<void>>(); let shot = 0; const put = async (d: Buffer) => { const k = shot++, F0 = Math.round(fps), t = from + k * step, w = (async () => { const b = await exr(new Float32Array(d.buffer, d.byteOffset, d.length / 4), W, H, { alpha, chroma: primariesOf('ap1'), fps: tl.fps, tc: [Math.floor(t / F0 / 3600) % 24, Math.floor(t / F0 / 60) % 60, Math.floor(t / F0) % 60, t % F0], note: 'Contrechamp, ACEScg lineaire' }); await fs.promises.writeFile(path.join(dirS, `${base}.${String((o.first ?? from) + k).padStart(o.name ? 4 : 6, '0')}${ext}`), b) })().catch(e => { bad = e }); writing.add(w); w.finally(() => writing.delete(w)); if (writing.size >= 3) await Promise.race(writing); if (bad) throw bad }
  const done = c ? new Promise<void>((k, no) => c.on('close', x => x ? no(bad ?? new Error('Encodage : ' + err.trim().slice(-300))) : k())) : Promise.resolve(); done.catch(() => {}); let warn = 0, took = 0
  // Lecture asynchrone par tampon de pixels : la carte graphique et l'encodeur travaillent en parallèle.
  const ring = [0, 1, 2].map(() => { const b = gl.createBuffer()!; gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ); return b }), pend: { b: WebGLBuffer; s: WebGLSync }[] = []; gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
  const drain = async () => { const x = pend.shift()!, t0 = performance.now(); for (;;) { const s = gl.clientWaitSync(x.s, gl.SYNC_FLUSH_COMMANDS_BIT, 0); if (s !== gl.TIMEOUT_EXPIRED) break; await new Promise(k => setTimeout(k, 1)) } gl.deleteSync(x.s); const d = Buffer.allocUnsafe(bytes); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, x.b); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, d); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); ring.push(x.b); const t1 = performance.now(); stat.rendu += t1 - t0; if (!c) { await put(d); stat.encodage += performance.now() - t1; return } if (c.exitCode !== null) { await done; throw new Error('L’encodeur s’est arrêté.') } if (!c.stdin!.write(d)) await new Promise<void>(k => { const f = () => { c.stdin!.off('drain', f); c.off('close', f); k() }; c.stdin!.once('drain', f); c.once('close', f) }); stat.encodage += performance.now() - t1 }
  try {
    const t0 = Date.now(), lead = Math.round(fps)
    for (let f = from; f < to; f += step) {
      if (stopped()) throw new Error('Annulé'); const fr = new Map<string, Frame>(), got = new Map<string, { s: Source; bs: { key: string; b: Buffer }[] }>(), ns = R.needs(P, view, f), taps = new Map<string, number>()
      for (const d of ns) taps.set(d.kind + d.id, (taps.get(d.kind + d.id) ?? 0) + 1); ns.sort((x, y) => x.id === y.id ? x.t - y.t : 0)
      for (const d of ns) { const s = await source(d); s.taps = Math.max(s.taps, taps.get(d.kind + d.id)!); const fpsS = d.kind === 'media' ? p.media[d.id].fps || 25 : p.mattes[d.id].fps, a = performance.now(), b = await s.get(Math.floor(d.t * fpsS + 1e-3), f); stat.lecture += performance.now() - a; if (!b) { warn++; continue } const k = d.kind + d.id; if (!got.has(k)) got.set(k, { s, bs: [] }); got.get(k)!.bs.push({ key: d.key, b }) }
      // Une image déjà sur la carte y reste, même si elle ne sert plus au même instant.
      for (const [k, { s, bs }] of got) { const held = bs.map(x => [...s.slots].find(z => up.get(z)?.from === x.b)), busy = new Set(held); bs.forEach((x, i) => { let z = held[i]; if (!z) { let n = 0; while (busy.has(k + n)) n++; z = k + n; busy.add(z) } s.slots.add(z); fr.set(x.key, upload(x.b, s, z)) }) }
      if (f + lead < to) for (const d of R.needs(P, view, f + lead)) source(d).then(s => s.warm(Math.floor(d.t * (d.kind === 'media' ? p.media[d.id].fps || 25 : p.mattes[d.id].fps) + 1e-3), f + lead, f)).catch(() => {})
      // Un long métrage passe par des centaines de rushes : décodeurs et textures sont rendus dès qu'un rush quitte l'image.
      if (f % 24 === 0) for (const [k, s] of srcs) if (s.till < f - 2) { s.close(); for (const z of s.slots) { const x = up.get(z); if (x) release(x); up.delete(z) } srcs.delete(k) }
      const lit = R.render(P, view, f, fr, { raw: o.raw }), full = exrs ? lit : R.output(view, lit, dcp && !n16 ? 'f32' : 'u16', { alpha, frame: f })!, out = dcp ? R.xyz(full, O, ...box) : flat ? R.planes(full, flat) : full, b = ring.shift()!; gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo!); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.readPixels(0, 0, out.w, out.h, gl.RGBA, exrs ? gl.FLOAT : out.fmt === 'u16' ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE, 0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); pend.push({ b, s: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)! }); gl.flush(); g.endFrame(); if (process.env.CONTRECHAMP_PROF) g.times(); if (pend.length >= 3) await drain()
      const k = (f - from) / step + 1, sp = k / ((Date.now() - t0) / 1000); if (k % 5 === 0 || k === nOut) prog(0.05 + (dcp ? 0.85 : 0.93) * k / nOut, `Image ${k}/${nOut} · ${sp.toFixed(1)} i/s · reste ${Math.ceil((nOut - k) / sp)} s`)
    }
    while (pend.length) await drain(); if (gl.isContextLost()) throw new Error('La carte graphique a interrompu le rendu.'); const ge = gl.getError(); if (ge) console.warn('GL', ge)
    c?.stdin!.end(); prog(0.99, 'Finalisation'); await Promise.all(writing); if (bad) throw bad; await done; took = Date.now() - t0
    if (film) {
      // Le son suit exactement la durée des images : 23,976 passe à 24 avec un millième de vitesse en plus, inaudible ; 25 ramené à 24 garde sa hauteur.
      cut!.end(); const pic = film.close(), sound = new D.Track(path.join(partial, 'son.mxf'), { kind: 'son', fps: rate, frames: nOut, lang: o.lang }), per = 48000 / rate * 18, k = rate * step / fps, conf = Math.abs(k - 1) < 1e-6 ? '' : Math.abs(k - 1) < 0.005 ? `asetrate=${Math.round(48000 * k)},aresample=48000,` : `atempo=${k},`; let held = Buffer.alloc(0) as Buffer
      const src = hasAudio ? ['-y', ...ain, '-af', `${af[1]},${six ? '' : 'pan=5.1|c0=c0|c1=c1,'}${conf}apad,atrim=end_sample=${nOut * 48000 / rate}`] : ['-f', 'lavfi', '-i', `anullsrc=r=48000:cl=5.1,atrim=end_sample=${nOut * 48000 / rate}`]
      await F.run([...src, '-c:a', 'pcm_s24le', '-f', 's24le', 'pipe:1'], { onStdout: b => { held = Buffer.concat([held, b]); let p = 0; for (; p + per <= held.length; p += per) sound.frame(held.subarray(p, p + per)); held = Buffer.from(held.subarray(p)) } })
      const snd = sound.close(), sum = pic.size + snd.size, copy: D.Copy = { title, frames: nOut, fps: rate, width: box[0], height: box[1], active: [W, H], lang: o.lang ?? 'fr' }, name = D.copyName(copy); let seen = 0
      const tag = async (x: typeof pic, kind: string) => { const f = path.join(partial, `${kind}_${x.id}.mxf`), hash = await D.sha1(x.file, b => { if (stopped()) throw new Error('Annulé'); seen += b; prog(0.9 + 0.09 * seen / sum, 'Empreintes des fichiers') }); fs.renameSync(x.file, f); return { ...x, file: f, hash } }
      D.lists(partial, copy, await tag(pic, 'j2c'), await tag(snd, 'pcm')); let dir = path.join(path.dirname(o.out), name); for (let i = 2; fs.existsSync(dir); i++) dir = path.join(path.dirname(o.out), `${name} (${i})`); fs.renameSync(partial, dir)
      const mxf = path.join(dir, `j2c_${pic.id}.mxf`), pr = await F.probe(mxf), notes = [...(step > 1 ? [`Une image sur deux : ${+fps.toFixed(2)} vers ${rate} i/s.`] : []), ...(conf ? [`Film conformé de ${+fps.toFixed(3)} à ${rate} i/s, son compris.`] : []), ...(tl.output === 'pq' || tl.output === 'hlg' ? ['HDR ramené au blanc de la salle.'] : [])]
      return { file: dir, name, duration: nOut / rate, measured: pr.duration, frames: nOut, fps: rate, width: box[0], height: box[1], active: [W, H], size: sum, mbps: +(pic.size * 8 * rate / nOut / 1e6).toFixed(1), loudness: hasAudio ? { measured: loud?.integrated, target: o.loudness ?? null, applied_gain: +vol.toFixed(1) } : 'aucun son', notes, warnings: warn ? [`${warn} image(s) source illisible(s)`] : [], speed: { seconds: +(took / 1000).toFixed(1), fps: +(nOut / took * 1000).toFixed(1) } }
    }
  } catch (e) { c?.kill('SIGKILL'); film?.drop(); if (!seq) fs.rmSync(partial, { force: true, recursive: dcp }); throw e } finally { srcs.forEach(s => s.close()); fs.rmSync(tmp, { force: true }) }
  if (!seq) fs.renameSync(partial, o.out)
  const file = seq ? dirS : o.out, pr = seq ? null : await F.probe(o.out), want = n / fps
  if (pr && o.format !== 'gif' && Math.abs(pr.duration - want) > 2 / fps + 0.05) warn++
  return { file, duration: want, ...(kind && { encoder: hard ? 'puce vidéo' : 'processeur' }), measured: pr?.duration, frames: n, width: W, height: H, size: seq ? undefined : fs.statSync(o.out).size, speed: took ? { seconds: +(took / 1000).toFixed(1), fps: +(n / took * 1000).toFixed(1), waiting: { decode: +(stat.lecture / 1000).toFixed(1), gpu: +(stat.rendu / 1000).toFixed(1), encode: +(stat.encodage / 1000).toFixed(1) }, ...(process.env.CONTRECHAMP_PROF ? { passes: g.times().slice(0, 14) } : {}), sent_mb: Math.round(stat.octets / 1e6) } : undefined, loudness: loud ? { measured: loud.integrated, target: o.loudness ?? null, applied_gain: +vol.toFixed(1) } : 'aucun son', warnings: warn ? [`${warn} image(s) source illisible(s) ou durée inattendue`] : [] }
}
/** L'export en cours passe par la puce vidéo. */
let chipped = false
let stop = false
ipcRenderer.on('export:stop', () => { stop = true })
ipcRenderer.on('export:start', async (_, a) => { F.configure(a.ffmpeg, a.cache); F.setChip(a.chip); const film = (o: ExportOpts) => run(a.project, o, a.luts ?? {}, (f, m) => ipcRenderer.send('export:progress', f, m), () => stop); try { await document.fonts.ready; await Promise.all([...document.fonts].map(f => f.load())); ipcRenderer.send('export:done', { ok: true, result: await film(a.opts).catch(e => { if (!chipped || stop || !/^(Encodage|L’encodeur)/.test(e?.message)) throw e; console.warn('puce vidéo', e.message); return film({ ...a.opts, encoder: 'processeur' }) }) }) } catch (e: any) { ipcRenderer.send('export:done', { ok: false, error: e?.message ?? String(e) }) } })
ipcRenderer.send('export:ready'); void toSec
