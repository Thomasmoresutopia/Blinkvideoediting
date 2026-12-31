// Lecture : décodage matériel, rendu par le même moteur que l'export, horloge calée sur le son.
import { ALL_FORMATS, Input, UrlSource, VideoSampleSink, type VideoSample } from 'mediabunny'
import { audible, clipStrip, desk, duckCurve, nestKey, nestMix, pcmSpec, pcmTime, RATE, soundOf, type Desk, type Strip } from '../audio/graph'
import { audioReady } from '../audio/fx'
import type { Clip, Media, Project, Timeline } from '../core/types'
import { active, clipEnd, fpsOf, lane, lastFrame as duration, rankAt, toSec } from '../core/util'
import { allGrades } from '../core/grades'
import { parseCube, type Lut } from '../engine/curves'
import { NotReady, type Tex } from '../engine/gl'
import { Renderer, type Frame, type Need, type RenderOpts } from '../engine/renderer'
import { modelOf, needModels } from './models3d'
import { call, url } from './native'
import { current, get, seeks, set, toast, useStore, shown } from './store'

interface Iter { gen: AsyncGenerator<VideoSample, void, unknown>; pos: number; used: number; busy: boolean; at: number }
/** Un fichier vidéo décodé vers des textures, avec quelques lecteurs pour les usages simultanés du même rush. */
class Stream {
  private sink?: Promise<{ sink: VideoSampleSink; t0: number; last: number }>; private its: Iter[] = []; private wants = new Set<number>(); private pins = new Map<number, number>(); private wait = new Map<number, ((ok: boolean) => void)[]>(); private running = 0; private input?: Input; private n = 0; used = 0
  constructor(readonly path: string, private fps: number, private put: (i: number, s: VideoSample) => void | Promise<void>, private has: (i: number) => boolean) {}
  private open() { return this.sink ??= (async () => { this.input = new Input({ source: new UrlSource(url(this.path), { maxCacheSize: 12 << 20 }), formats: ALL_FORMATS }); const t = await this.input.getPrimaryVideoTrack(); if (!t) throw new Error('Pas d’image'); const t0 = await t.getFirstTimestamp(), end = await t.computeDuration(); return { sink: new VideoSampleSink(t), t0, last: Math.max(0, Math.round((end - t0) * this.fps) - 1) } })() }
  /** `pin` : demande qu'un déplacement de la tête de lecture ne doit pas annuler (regard de l'agent, mesure). */
  want(i: number, pin = false): Promise<boolean> { if (this.has(i)) return Promise.resolve(true); if (pin) this.pins.set(i, (this.pins.get(i) ?? 0) + 1); return new Promise(ok0 => { const ok = (r: boolean) => { if (pin) { const n = this.pins.get(i)! - 1; n ? this.pins.set(i, n) : this.pins.delete(i) } ok0(r) }; this.wait.set(i, [...(this.wait.get(i) ?? []), ok]); this.wants.add(i); this.pump() }) }
  /** Oublie les images demandées dont on n'a plus besoin. */
  keep(f: (i: number) => boolean) { for (const i of this.wants) if (!f(i) && !this.pins.has(i)) { this.wants.delete(i); this.done(i, false) } }
  private done(i: number, ok: boolean) { this.wait.get(i)?.forEach(f => f(ok)); this.wait.delete(i) }
  private async pump() {
    if (this.running >= 2) return; this.running++
    try {
      const S = await this.open()
      while (this.wants.size) {
        const free = this.its.filter(x => !x.busy), ws = [...this.wants].sort((a, b) => a - b); let i = -1, it: Iter | undefined
        for (const w of ws) { const c = free.filter(x => x.pos <= w && w - x.pos < Math.max(12, this.fps)).sort((a, b) => b.pos - a.pos)[0]; if (c) { i = w; it = c; break } }
        if (!it) { if (this.its.some(x => x.busy && ws.some(w => w >= x.pos && w - x.pos < this.fps))) break; i = ws[0]; if (this.its.length >= 3) { const v = free.sort((a, b) => a.used - b.used)[0]; if (!v) break; this.its.splice(this.its.indexOf(v), 1); v.gen.return().catch(() => {}) } const k = Math.min(i, S.last); it = { gen: S.sink.samples(S.t0 + (k + 0.25) / this.fps), pos: k, used: 0, busy: false, at: 0 }; this.its.push(it) }
        it.busy = true; it.used = ++this.n; it.at = performance.now()
        try {
          const r = await it.gen.next(); if (r.done || !r.value) { for (const w of this.wants) if (w >= it.pos) { this.wants.delete(w); this.done(w, false) } this.its.splice(this.its.indexOf(it), 1); continue }
          const s = r.value, k = Math.round((s.timestamp - S.t0) * this.fps); it.pos = k + 1
          // Une image dépassée, que plus personne n'attend, n'a pas à partir vers la carte graphique.
          if (this.wants.has(k) || [...this.wants].some(w => w < k && w >= i || w > S.last && k === S.last)) await this.put(k, s); s.close()
          for (const w of [...this.wants]) if (w === k || (w < k && w >= i) || (w > S.last && k === S.last)) { if (w !== k) this.alias(w, k); this.wants.delete(w); this.done(w, true) }
        } finally { it.busy = false }
      }
    } catch (e) { this.sink = undefined; for (const w of this.wants) this.done(w, false); this.wants.clear() } finally { this.running-- }
  }
  alias: (w: number, k: number) => void = () => {}
  /** Un lecteur garde un décodeur et une dizaine d'images : on ferme ceux qui ne servent plus. */
  rest(ms: number) { const t = performance.now(); this.its = this.its.filter(x => { if (x.busy || t - x.at < ms) return true; x.gen.return().catch(() => {}); return false }) }
  close() { for (const x of this.its) x.gen.return().catch(() => {}); this.its = []; this.pins.clear(); this.keep(() => false); this.input?.dispose(); this.sink = undefined }
}
interface Slot { tex: WebGLTexture; yuv?: Frame['yuv']; w: number; h: number; stacked?: boolean; bytes: number; used: number }

/** Coefficients d'une image décodée en trois plans, quand la conversion est connue exactement ; sinon le navigateur s'en charge. */
function planar(f: VideoFrame): [number, number, number, number] | undefined {
  const c = f.colorSpace, m = c.matrix === 'bt709' ? [0.2126, 0.0722] : c.matrix === 'smpte170m' || c.matrix === 'bt470bg' ? [0.299, 0.114] : undefined
  if (f.format !== 'I420' || !m || c.primaries && c.primaries !== 'bt709' || c.transfer && c.transfer !== 'bt709' && c.transfer !== 'iec61966-2-1') return
  return c.fullRange ? [0, 1, m[0], m[1]] : [16 / 255, 255 / 219, m[0], m[1]]
}

const LUTS = new Map<string, Lut | null>()
export async function needLuts(p: Project) { const paths = new Set<string>(); for (const t of Object.values(p.timelines)) for (const g of allGrades(t)) for (const n of g?.nodes ?? []) if (n.lut) paths.add(n.lut.path); for (const l of p.looks) for (const n of l.grade.nodes) if (n.lut) paths.add(n.lut.path); for (const f of paths) if (!LUTS.has(f)) { LUTS.set(f, null); try { LUTS.set(f, parseCube(await call('lut.read', f))) } catch (e: any) { toast(`LUT : ${e.message}`, true) } } for (const id of await needModels(p)) paths.add(id); return paths }

/** Seule la préparation des rushes a avancé : ni le montage ni les réglages d'image n'ont bougé. */
const sameFilm = (a: Project, b: Project) => a.timelines === b.timelines && a.active === b.active && a.mattes === b.mattes && a.trackers === b.trackers && a.shaders === b.shaders && a.looks === b.looks && Object.keys(b.media).every(k => { const x = a.media[k], y = b.media[k]; return x === y || x && x.space === y.space && x.duration === y.duration && x.path === y.path })

export class Player {
  R: Renderer; canvas: HTMLCanvasElement; private streams = new Map<string, Stream>(); private cache = new Map<string, Slot>(); private bytes = 0; private tick = 0
  size = { w: 960, h: 540 }; dropped = 0; shown = 0; onFrame = new Set<(f: number) => void>(); private raf = 0; private pending = 0; private drawing = false; private again = false; level = [0, 0]
  audio = new Sound()
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas; this.R = this.engine()
    let prev = get(); useStore.subscribe(s => {
      const o = prev; prev = s
      if (s.ghost !== o.ghost) { if (s.playing) this.audio.restart(); this.draw() } else if (s.project !== o.project) { if (sameFilm(s.project, o.project)) { if (this.last && this.R.needs(s.project, active(s.project), Math.min(s.playhead, Math.max(0, duration(active(s.project)) - 1))).some(n => n.kind === 'media' && s.project.media[n.id]?.proxy !== o.project.media[n.id]?.proxy)) this.draw() } else { needLuts(s.project).then(p => { if (p.size) this.draw() }); if (s.playing) this.audio.restart(); this.draw() } }
      else if (s.playhead !== o.playhead && !s.playing || s.view !== o.view || s.compare !== o.compare || s.node !== o.node || s.gview !== o.gview || s.eye !== o.eye || s.gview && s.selection !== o.selection) this.draw()
      if (s.playing !== o.playing) s.playing ? this.start() : this.stop()
    }); seeks.add(() => { if (get().playing) this.audio.start(get().playhead); this.draw() })
    // Le pilote peut retirer la carte graphique à tout moment (veille, mise à jour, mémoire pleine). Rien du montage n'y vit : on reconstruit le moteur et l'image revient.
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; if (get().playing) set({ playing: false }) })
    canvas.addEventListener('webglcontextrestored', () => { this.revive(); toast('La carte graphique a été réinitialisée. L’image est revenue.') })
  }
  private lost = false
  /** Aucune carte graphique : le processeur calcule chaque pixel. */ private slow = false
  private engine() { const R = new Renderer(this.canvas); { const gl = R.gl.gl, x = gl.getExtension('WEBGL_debug_renderer_info'); this.slow = /swiftshader|llvmpipe|softpipe|basic render/i.test(String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER))); if (this.slow) this.ease = 0.5 } R.loadLut = p => LUTS.get(p) ?? undefined; R.loadModel = modelOf; return R }
  /** Rend de temps en temps la mémoire des lecteurs au repos. */ private sweep = setInterval(() => { for (const x of this.streams.values()) x.rest(6000) }, 3000)
  private revive() { for (const x of this.streams.values()) x.close(); this.streams.clear(); this.cache.clear(); this.images.clear(); this.spare.clear(); this.bytes = 0; this.held = undefined; this.last = null; this.R = this.engine(); this.lost = false; this.drawing = false; this.again = false; this.draw() }
  /** Finesse de l'image pendant la lecture. Elle baisse quand la machine ne suit pas, et remonte quand il reste de la marge ; à l'arrêt, l'image est toujours pleine. */
  ease = 1; private floor = 0; private pace = { f: 0, n: 0, late: 0, t: 0 }
  private adapt(step: number, tl: Timeline) { const p = this.pace, now = performance.now(); if (!p.t) { this.pace = { f: 0, n: 0, late: 0, t: now }; return } p.n += step; p.late += step - 1; if (now - p.t < 900) return; const r = p.late / Math.max(1, p.n); if (r > 0.12 && this.ease > 0.35) { this.floor = this.ease; this.ease = Math.max(0.35, this.ease * 0.7) } else if (!p.late) { p.f++; const up = Math.min(1, this.ease * 1.25); if (p.f >= 4 && up < (this.floor || 9) * 0.999) { this.ease = up; p.f = 0 } } void tl; this.pace = { f: p.late ? 0 : p.f, n: 0, late: 0, t: now } }
  resize(w: number, h: number) { if (w === this.size.w && h === this.size.h) return; this.size = { w, h }; this.draw() }

  // ——— Images
  private source(p: Project, n: Need): { path: string; fps: number; yuv?: boolean; stacked?: boolean; image?: boolean } | undefined { if (n.kind === 'matte') { const m = p.mattes[n.id]; return m && { path: m.path, fps: m.fps } } const m = p.media[n.id]; return m?.proxy ? { path: m.proxy, fps: m.fps || 25, stacked: !!m.hasAlpha && m.kind === 'video', image: m.kind === 'image', yuv: true } : undefined }
  /** Mémoire gardée pour les images décodées. Une puce graphique intégrée la prend sur celle du PC : 300 Mo pour une machine de 8 Go. */
  private get budget() { return Math.min(9e8, Math.max(2e8, (get().boot?.ram ?? 16e9) * 0.04)) }
  /** Images que la lecture demande d'avance : elles ne sont jamais chassées. */ private ahead = 0
  private room() {
    while (this.bytes > this.budget && this.cache.size > Math.max(24, this.ahead * 1.25)) { let k = '', u = Infinity; for (const [i, s] of this.cache) if (s.used < u) { u = s.used; k = i } const s = this.cache.get(k)!; this.bytes -= s.bytes; this.cache.delete(k); if (![...this.cache.values()].some(x => x.tex === s.tex)) this.release(s) }
  }
  private store(key: string, s: Omit<Slot, 'used'>) { if (this.cache.has(key)) return this.release(s as Slot); this.room(); this.cache.set(key, { ...s, used: ++this.tick }); this.bytes += s.bytes }
  /** Plans de textures laissés par des images oubliées : les remplir coûte moins que d'en créer. */
  private spare = new Map<string, WebGLTexture[]>()
  private release(s: Slot) { const gl = this.R.gl.gl; if (!s.yuv) { gl.deleteTexture(s.tex); return } const y = `${s.w}x${s.h}`, c = `${s.w / 2}x${s.h / 2}`; for (const [k, t] of [[y, s.tex], [c, s.yuv.cb], [c, s.yuv.cr]] as const) { const l = this.spare.get(k) ?? []; if (l.length < 16) l.push(t); else gl.deleteTexture(t); this.spare.delete(k); this.spare.set(k, l) } while (this.spare.size > 6) { const [k, l] = this.spare.entries().next().value!; l.forEach(t => gl.deleteTexture(t)); this.spare.delete(k) } }
  private plane(w: number, h: number, d: Uint8Array): WebGLTexture { const g = this.R.gl, gl = g.gl; let t = this.spare.get(`${w}x${h}`)?.pop(); if (t) { gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D, t) } else { t = g.scratch(); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, w, h); g.params() } gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RED, gl.UNSIGNED_BYTE, d); return t }
  private bufs: Uint8Array<ArrayBuffer>[] = []
  /** Image décodée → textures. Décodée par le processeur, elle part telle quelle, en trois plans : cinq fois moins d'attente et presque trois fois moins de mémoire que de la faire convertir en couleurs par le navigateur. Décodée par la carte graphique, elle y reste. */
  private async upload(key: string, f: VideoFrame, stacked?: boolean, yuv?: boolean) {
    const w = f.displayWidth, h = f.displayHeight, r = f.visibleRect, k = yuv && r && r.width === w && r.height === h && !(w % 2 || h % 2) ? planar(f) : undefined; if (this.cache.has(key)) return
    if (k) { const n = w * h, b = this.bufs.find(x => x.length === n * 1.5) ?? new Uint8Array(n * 1.5); this.bufs = this.bufs.filter(x => x !== b); const c = n / 4, R = this.R
      try { await f.copyTo(b, { layout: [{ offset: 0, stride: w }, { offset: n, stride: w / 2 }, { offset: n + c, stride: w / 2 }] }); if (R !== this.R || this.lost) return; const tex = this.plane(w, h, b.subarray(0, n)), cb = this.plane(w / 2, h / 2, b.subarray(n, n + c)), cr = this.plane(w / 2, h / 2, b.subarray(n + c)); return this.store(key, { tex, yuv: { cb, cr, k }, w, h, stacked, bytes: n * 1.5 }) }
      catch (e) { if (this.lost) return; console.warn('image en plans', e) } finally { if (this.bufs.length < 4) this.bufs.push(b) } }
    this.store(key, { tex: this.texture(f), w, h, stacked, bytes: w * h * 4 })
  }
  private texture(x: VideoFrame | ImageBitmap) { const g = this.R.gl, gl = g.gl, t = g.scratch(); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, x); g.params(); return t }
  private stream(path: string, fps: number, stacked?: boolean, yuv?: boolean) {
    let s = this.streams.get(path); if (!s) {
      s = new Stream(path, fps, async (i, v) => { const f = v.toVideoFrame(); try { await this.upload(`${path}#${i}`, f, stacked, yuv) } finally { f.close() } }, i => this.cache.has(`${path}#${i}`))
      s.alias = (w, k) => { const a = this.cache.get(`${path}#${k}`); if (a) this.cache.set(`${path}#${w}`, { ...a, bytes: 0 }) }; this.streams.set(path, s); while (this.streams.size > 12) { const v = [...this.streams.values()].filter(x => x !== s).sort((a, b) => a.used - b.used)[0]; v.close(); this.streams.delete(v.path) }
    } s.used = ++this.tick; return s
  }
  private images = new Map<string, Promise<boolean>>()
  private image(path: string) { const k = path + '#0'; if (this.cache.has(k)) return Promise.resolve(true); let p = this.images.get(k); if (!p) { p = (async () => { try { const b = await createImageBitmap(await (await fetch(url(path))).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); this.store(k, { tex: this.texture(b), w: b.width, h: b.height, bytes: b.width * b.height * 4 }); b.close(); return true } catch { return false } finally { this.images.delete(k) } })(); this.images.set(k, p) } return p }
  private idx = (n: Need, fps: number, image?: boolean) => image ? 0 : Math.floor(n.t * fps + 1e-3)
  private ask(p: Project, ns: Need[], pin = false) { return Promise.all(ns.map(n => { const s = this.source(p, n); if (!s) return false; return s.image ? this.image(s.path) : this.stream(s.path, s.fps, s.stacked, s.yuv).want(this.idx(n, s.fps), pin) })) }
  /** Images déjà décodées ; à défaut, la plus proche si l'on préfère un aperçu immédiat. */
  private frames(p: Project, ns: Need[], near = false): { map: Map<string, Frame>; full: boolean; blind: boolean } {
    const map = new Map<string, Frame>(); let full = true, blind = false
    for (const n of ns) { const s = this.source(p, n); if (!s) continue; const i = this.idx(n, s.fps, s.image); let c = this.cache.get(`${s.path}#${i}`); const stand = !c; if (!c) { full = false; if (near) for (let k = 1; k < 24 && !c; k++) c = this.cache.get(`${s.path}#${i - k}`) ?? this.cache.get(`${s.path}#${i + k}`) } if (c) { c.used = ++this.tick; map.set(n.key, { tex: c.tex, yuv: c.yuv, w: c.w, h: c.h, stacked: c.stacked, stand }) } else blind = true }
    return { map, full, blind }
  }
  /** Ce que montre la visionneuse : le montage, ou la sortie d'un nœud de composition. */
  private seen(p: Project, f: number): RenderOpts { const s = get(); if (!s.gview || p !== s.project) return {}; const c = current(s); return c?.graph?.nodes.some(n => n.id === s.gview) && f >= c.start && f < clipEnd(c) ? { node: { clip: c.id, id: s.gview }, ...(s.eye ? { eye: s.eye } : {}) } : {} }
  private held?: Tex
  /** Valeur exacte, en lumière linéaire, du pixel affiché en (u, v). */
  probe(u: number, v: number): Float32Array | null { const t = this.held; if (!t) return null; const gl = this.R.gl.gl, o = new Float32Array(4); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo!); gl.readPixels(Math.min(t.w - 1, Math.max(0, Math.floor(u * t.w))), Math.min(t.h - 1, Math.max(0, Math.floor(v * t.h))), 1, 1, gl.RGBA, gl.FLOAT, o); return o }
  /** Temps que met la carte graphique à calculer une image pleine, en ms. */ private cost = 0; private timing = false; private timed = 0
  /** Mesure sans attendre : la carte prévient quand elle a fini. */
  private clock() {
    if (this.slow || this.timing || this.lost || performance.now() - this.timed < 400) return; this.timed = performance.now(); const gl = this.R.gl.gl, s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), t0 = performance.now(); if (!s) return; gl.flush(); this.timing = true
    const see = () => { if (this.lost || gl !== this.R.gl.gl) { this.timing = false; return } if (gl.getSyncParameter(s, gl.SYNC_STATUS) !== gl.SIGNALED && performance.now() - t0 < 2000) { setTimeout(see, 4); return } gl.deleteSync(s); this.timing = false; const d = performance.now() - t0; this.cost = this.cost ? this.cost * 0.5 + d * 0.5 : d }; setTimeout(see, 0)
  }
  /** Pendant un geste, la carte peine : une image plus légère suit la main, l'image pleine vient quand elle s'arrête. */
  private get heavy() { return this.slow || this.cost > 14 }
  private swift = false
  private scaleFor(tl: Timeline) { const q = this.size.w / tl.width * (get().playing ? this.ease : this.swift && this.cost > 14 ? Math.max(0.4, Math.sqrt(12 / this.cost)) : 1); return Math.min(1, Math.max(0.1, q)) }
  /** Dessine l'image f. `near` accepte un remplaçant proche ; `hold` garde l'image précédente à l'écran plutôt qu'un trou noir quand un plan n'a encore rien de décodé. */
  private paint(p: Project, f: number, near: boolean, hold = false, quick = false) {
    const g = this.R.gl; if (this.baking = g.baking) return false; g.patient = true
    this.R.coarse = quick || get().playing && this.ease < 1; this.swift = quick; try { const done = this.compose(p, f, near, hold); if (done && !quick && !get().playing) this.clock(); return done } catch (e) { if (!(e instanceof NotReady)) throw e; this.baking = true; g.endFrame(); return false } finally { g.patient = false; this.R.coarse = false; this.swift = false }
  }
  /** Un effet se prépare encore sur la carte graphique : l'image précédente reste, la fenêtre continue de répondre. */
  private baking = false
  private compose(p: Project, f: number, near: boolean, hold: boolean) {
    const s = get(), tl = active(p), o: RenderOpts = { scale: this.scaleFor(tl), ...this.seen(p, f) }, W = Math.round(tl.width * o.scale!), H = Math.round(tl.height * o.scale!); const { map, full, blind } = this.frames(p, this.R.needs(p, tl, f, o), near); if (!full && !near || blind && hold && this.held) return false
    const t = this.R.render(p, tl, f, map, o); let cmp
    if (s.compare) { const z = s.compare.mode === 'grade' ? { p, f } : this.other(p, f); if (z) { const q = z.p, ql = active(q), fr = this.frames(q, this.R.needs(q, ql, z.f), true); cmp = this.R.render(q, ql.width === tl.width && ql.height === tl.height ? ql : { ...ql, width: tl.width, height: tl.height }, z.f, fr.map, { ...o, noGrade: s.compare.mode === 'grade' }) } }
    this.R.output(tl, t, 'present', { preview: true, view: s.view, cmp, split: s.compare?.split, frame: f, size: [W, H] }); this.shown = f; this.last = { p, f }; if (this.held) this.R.gl.adopt(this.held); this.held = this.R.gl.keep(t); this.R.gl.endFrame(); this.onFrame.forEach(x => x(f)); return true
  }
  last: { p: Project; f: number } | null = null
  /** Valeur vidéo du pixel pointé dans l'image, reportée sur les instruments. */
  mark: number[] | null = null
  onMark = new Set<() => void>()
  /** Affiche l'image de la tête de lecture dès qu'elle est prête ; les demandes intermédiaires sont sautées. */
  private fine = false; private finer: any
  draw() { if (get().playing || this.lost) return; if (this.drawing) { this.again = true; return } this.drawing = true; requestAnimationFrame(async () => {
    try { const s = get(), p = shown(s), tl = active(p), f = Math.min(s.playhead, Math.max(0, duration(tl) - 1)), ns = this.R.needs(p, tl, f, this.seen(p, f)), q = this.other(p, f)
      if (!this.frames(p, ns).full) this.paint(p, f, true, true, this.heavy)
      for (const x of this.streams.values()) x.keep(() => false)
      const w = this.ask(p, ns); if (q) { await needLuts(q.p); await this.ask(q.p, this.R.needs(q.p, active(q.p), q.f)) }; await w
      const quick = this.heavy && !this.fine; this.fine = false; clearTimeout(this.finer); if (quick) this.finer = setTimeout(() => { this.fine = true; this.draw() }, 140) // sans carte graphique, ou avec une petite, une image rapide suit le geste, l'image pleine vient quand il s'arrête
      while (!get().playing && !this.paint(p, f, true, false, quick) && this.baking && !this.lost && !this.again) await new Promise(r => setTimeout(r, 4))
    } catch (e: any) { if (this.lost || this.R.gl.gl.isContextLost()) return; console.error('rendu', e); toast(`Rendu : ${String(e.message).slice(0, 160)}`, true) } finally { this.drawing = false; if (this.again) { this.again = false; this.draw() } }
  }) }
  private start() {
    const s = get(); this.dropped = 0; this.pace = { f: 0, n: 0, late: 0, t: 0 }; if (this.cost > 30) this.ease = Math.min(this.ease, Math.max(0.35, Math.sqrt(26 / this.cost))); let lastF = -1; this.audio.start(s.playhead); cancelAnimationFrame(this.raf)
    const loop = () => {
      const s = get(); if (!s.playing) return; this.raf = requestAnimationFrame(loop)
      const p = shown(s), tl = active(p), end = s.loop && s.inOut ? s.inOut[1] : duration(tl); let f = this.audio.frame(tl)
      if (f >= end) { if (s.loop) { const a = s.inOut?.[0] ?? 0; set({ playhead: a }); this.audio.start(a); return } set({ playing: false, playhead: Math.max(0, end - 1) }); return }
      if (f === lastF) return
      const look: Need[] = [], ahead = Math.round(fpsOf(tl) * 0.5); for (let k = 0; k <= ahead; k++) if (f + k < end) look.push(...this.R.needs(p, tl, f + k, this.seen(p, f + k)))
      // Coupes à venir : aller chercher un autre rush prend du temps, on s'y prend quelques secondes d'avance.
      for (const t of tl.tracks) if (t.kind === 'video' && !t.mute) { const cs = lane(tl, t.id); for (let i = rankAt(cs, f + ahead) + 1, n = 0; cs[i] && n < 3 && cs[i].start < Math.min(end, f + fpsOf(tl) * 4); i++, n++) if (cs[i].media) for (let k = 0; k < 4; k++) look.push(...this.R.needs(p, tl, cs[i].start + k)) }
      const keys = new Map<string, Set<number>>(); for (const n of look) { const q = this.source(p, n); if (q && !q.image) { let z = keys.get(q.path); if (!z) keys.set(q.path, z = new Set()); z.add(this.idx(n, q.fps)) } } this.ahead = 0; for (const z of keys.values()) this.ahead += z.size; for (const [k, x] of this.streams) x.keep(i => !!keys.get(k)?.has(i)); this.ask(p, look)
      try { if (this.paint(p, f, false) || (this.pending++ > 6 && this.paint(p, f, true, this.pending < 45))) { if (lastF >= 0 && f > lastF) { if (f > lastF + 1) this.dropped += f - lastF - 1; this.adapt(f - lastF, tl) } lastF = f; this.pending = 0; set({ playhead: f }) } } catch (e: any) { set({ playing: false }); if (!this.lost && !this.R.gl.gl.isContextLost()) toast(`Rendu : ${e.message}`, true) }
    }; this.raf = requestAnimationFrame(loop)
  }
  private stop() { cancelAnimationFrame(this.raf); this.audio.stop(); this.draw() }

  /** Attend la copie de travail des rushes en préparation : une image noire tromperait l'agent et fausserait les mesures. */
  private async prepared(p: Project, ns: Need[]): Promise<Project> {
    const ids = [...new Set(ns.filter(n => n.kind === 'media' && !p.media[n.id]?.proxy).map(n => n.id))], late = () => ids.map(id => get().project.media[id]).filter(m => m && !m.proxy && m.status === 'pending'), end = Date.now() + 90000
    for (let l = late(); l.length; l = late()) { if (Date.now() > end) throw new Error(`${l.map(m => `« ${m.name} »`).join(', ')} : la copie de travail est encore en préparation. Réessaie dans un instant.`); await new Promise(r => setTimeout(r, 200)) }
    return ids.length ? { ...p, media: { ...p.media, ...Object.fromEntries(ids.map(id => [id, get().project.media[id] ?? p.media[id]]).filter(x => x[1])) } } : p
  }
  /** Rend une image quelconque sans toucher à l'affichage (regards de l'agent, vignettes, mesures). */
  async grab(p: Project, tl: Timeline, f: number, o: RenderOpts & { width?: number; view?: number; now?: boolean } = {}): Promise<{ data: Uint8Array; w: number; h: number }> {
    await needLuts(p); const ns = this.R.needs(p, tl, f, o); if (!o.now) p = await this.prepared(p, ns); await this.ask(p, ns, true); const { map } = this.frames(p, ns, true), scale = Math.min(1, (o.width ?? 960) / tl.width), g = this.R.gl
    const out = this.R.output(tl, this.R.render(p, tl, f, map, { ...o, scale }), 'u8', { preview: true, view: o.view })!, data = this.R.read(out), r = { data, w: out.w, h: out.h }; g.endFrame(); return r
  }
  /** Couleurs qui arrivent à un nœud d'étalonnage, aux points donnés (coordonnées du plan), dans l'espace de ce nœud. */
  /** Projet réduit au plan d'une référence, à placer à l'image `s.f`. */
  still(p: Project, id?: string): { p: Project; f: number } | null { const s = p.stills?.find(x => x.id === id); if (!s || s.clip.media && !p.media[s.clip.media]) return null; const tl = active(p), t: Timeline = { ...tl, id: 'reference', width: s.width, height: s.height, markers: [], tracks: [{ id: 'v', kind: 'video', name: 'V' }], clips: { [s.clip.id]: { ...s.clip, track: 'v', start: 0 } } }; return { p: { ...p, active: t.id, timelines: { ...p.timelines, [t.id]: t } }, f: s.f } }
  /** Projet et image à montrer à gauche de la séparation. */
  private other(p: Project, f: number) { const s = get(), c = s.compare; if (!c || c.mode === 'grade') return null; if (c.mode === 'still') return this.still(p, c.still); if (c.mode === 'version') { const t = p.timelines[c.timeline ?? '']; return t && t.id !== p.active ? { p: { ...p, active: t.id }, f: Math.max(0, Math.min(duration(t) - 1, Math.round(f * fpsOf(t) / fpsOf(active(p))))) } : null } const q = s.turns.find(x => x.id === c.turn)?.before; return q ? { p: q, f } : null }
  async tap(p: Project, tl: Timeline, clip: string, node: string, f: number, pts: number[][]): Promise<number[][]> {
    await needLuts(p); const tap = { clip, node, pts, out: [] as number[][] }, o = { only: clip, tap, scale: Math.min(1, 1280 / tl.width) }, ns = this.R.needs(p, tl, f, o); await this.ask(p, ns, true); this.R.render(p, tl, f, this.frames(p, ns, true).map, o); this.R.gl.endFrame(); return tap.out
  }
  /** Valeurs vidéo exactes de l'image affichée, en flottants : ce que montrent les instruments. En HDR, le vrai signal de sortie. */
  measure(w = 480): { data: Float32Array; w: number; h: number } | null { if (!this.last) return null; const { p, f } = this.last, tl = active(p); const { map } = this.frames(p, this.R.needs(p, tl, f), true), g = this.R.gl, d = g.depth; g.depth = 'f32'; try { const out = this.R.output(tl, this.R.render(p, tl, f, map, { scale: Math.min(1, w / tl.width) }), 'f32')!; return { data: this.R.readF(out), w: out.w, h: out.h } } finally { g.depth = d; g.endFrame() } }
  /** Un plan seul, tel que filmé et recadré au montage, en lumière linéaire. `graph` : une composition d'essai à la place de la sienne. */
  async plate(p: Project, tl: Timeline, c: Clip, f: number, width = 960, graph?: Clip['graph']): Promise<{ data: Float32Array; w: number; h: number }> {
    const k: Clip = { ...c, graph, fx: undefined, grade: undefined, track: 'v', tin: undefined, tout: undefined, opacity: undefined } as any, t: Timeline = { ...tl, id: 'mesure', grade: undefined, markers: [], tracks: [{ id: 'v', kind: 'video', name: 'V' }], clips: { [c.id]: k } }, q: Project = { ...p, active: t.id, timelines: { ...p.timelines, [t.id]: t } }, o = { scale: Math.min(1, width / tl.width) }, ns = this.R.needs(q, t, f, o), z = await this.prepared(q, ns)
    await this.ask(z, ns, true); const g = this.R.gl, x = this.R.render(z, active(z), f, this.frames(z, ns, true).map, o), r = { data: this.R.readF(x), w: x.w, h: x.h }; g.endFrame(); return r
  }
  /** Mesure l'image affichée, en petit. */
  sample(w = 480): { data: Uint8Array; w: number; h: number } | null { if (!this.last) return null; const { p, f } = this.last, tl = active(p); const { map } = this.frames(p, this.R.needs(p, tl, f), true); const out = this.R.output(tl, this.R.render(p, tl, f, map, { scale: Math.min(1, w / tl.width) }), 'u8', { preview: true })!; const r = { data: this.R.read(out), w: out.w, h: out.h }; this.R.gl.endFrame(); return r }
  thumb = async (p: Project, tl: Timeline, f: number, width = 160) => { const r = await this.grab(p, tl, f, { width, now: true }); return new ImageData(new Uint8ClampedArray(r.data.buffer as ArrayBuffer), r.w, r.h) }
}

/** Son de la timeline, programmé par blocs depuis le PCM préparé. */
class Sound {
  ctx = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' }); private master = this.ctx.createGain(); private an = [this.ctx.createAnalyser(), this.ctx.createAnalyser()]; private desk?: Desk; private buses = new Map<string, { input: AudioNode; an: AnalyserNode }>(); private strips = new Map<string, { s: Strip; next: number; c: Clip; busy: boolean }>(); private srcs = new Set<AudioBufferSourceNode>(); private t0 = 0; private f0 = 0; private on = false; private timer: any; private gen = 0
  private files = new Map<string, Promise<string>>(); peaks = new Map<string, Uint8Array>()
  constructor() { const sp = this.ctx.createChannelSplitter(2); this.master.connect(this.ctx.destination); this.master.connect(sp); this.an.forEach((a, i) => { a.fftSize = 2048; sp.connect(a, i) }); audioReady(this.ctx).then(() => { this.armed = true }, () => {}) }
  frame(tl: Timeline) { const lat = this.ctx.outputLatency || 0; return Math.max(this.f0, Math.floor(this.f0 + (this.ctx.currentTime - lat - this.t0) * fpsOf(tl) + 1e-3)) }
  /** La dynamique se charge une fois par contexte ; ensuite le son part sans attendre. */ private armed = false
  start(f: number) { this.halt(); this.on = true; const g = ++this.gen; this.ctx.resume(); if (!this.armed) { this.f0 = f; this.t0 = this.ctx.currentTime + 1e6; audioReady(this.ctx).then(() => { this.armed = true; if (this.on && g === this.gen) this.start(get().playhead) }, e => { this.armed = true; console.error('son', e) }); return } this.f0 = f; this.t0 = this.ctx.currentTime + 0.12; const p = shown(), tl = active(p)
    const D = this.desk = desk(this.ctx, this.master, tl, f, this.t0), meter = (id: string, input: AudioNode, from: AudioNode) => { const an = this.ctx.createAnalyser(); an.fftSize = 1024; from.connect(an); this.buses.set(id, { input, an }) }
    for (const t of tl.tracks) if (t.kind === 'audio') { const b = D.tracks.get(t.id)!, s = duckCurve(p, tl, t, this.peaks, f); if (s) { if (s.length > 1) b.duck.setValueCurveAtTime(s, this.t0, (s.length - 1) / fpsOf(tl)) } meter(t.id, b.input, b.out) }
    D.buses.forEach((o, id) => meter(id, o, o)); void this.nests(p, tl).then(n => { if (n && tl.tracks.some(t => t.duck) && g === this.gen && this.on) this.restart() })
    const go = () => { if (this.on && g === this.gen) { this.fill(p, tl, g); this.timer = setTimeout(go, 200) } }; go() }
  private re: any; restart() { clearTimeout(this.re); this.re = setTimeout(() => { if (this.on) this.start(this.frame(active(shown()))) }, 90) }
  private halt() { clearTimeout(this.timer); for (const s of this.srcs) try { s.stop() } catch { /* pas commencé */ } this.srcs.clear(); this.strips.forEach(x => x.s.dispose()); this.strips.clear(); this.desk?.dispose(); this.desk = undefined; this.buses.forEach(b => b.an.disconnect()); this.buses.clear() }
  stop() { this.on = false; this.gen++; this.halt() }
  private mute = false; /** Film muet pendant une prise de voix sans casque. */ quiet(on: boolean) { this.mute = on; this.duck(false) }
  /** Instant de l'horloge sonore où passe une image. */ when(f: number) { return this.t0 + (f - this.f0) / fpsOf(active(shown())) }
  duck(on: boolean) { this.master.gain.setTargetAtTime(this.mute ? 0 : on ? 0.12 : 1, this.ctx.currentTime, 0.05) }
  /** Sous-montages déjà mixés, par clé. */ private mixes = new Map<string, Promise<string>>()
  /** Son d'un sous-montage : repris du disque, sinon mixé une fois pour toutes. */
  nest(p: Project, id: string): Promise<string> { const k = nestKey(p, id); let m = this.mixes.get(k); if (!m) { this.mixes.set(k, m = (async () => { const old = await call<{ path: string; peaks: Uint8Array } | null>('audio.nest', k); if (old) { this.peaks.set('nest:' + id, old.peaks); return old.path } const sub = p.timelines[id]; await this.nests(p, sub); const pk = await nestMix(p, id, (c, _, at, n) => this.read(p, c, at, n, sub), this.peaks, (b, at) => call('audio.nest.write', k, at, new Uint8Array(b.buffer))); this.peaks.set('nest:' + id, pk); return call<string>('audio.nest.write', k, 0, undefined, pk) })()); m.catch(() => this.mixes.delete(k)) } return m }
  /** Prépare d'avance les sous-montages qu'on va entendre. */
  async nests(p: Project, tl: Timeline) { let fresh = false; for (const c of audible(tl)) if (c.nest) { const had = this.peaks.get('nest:' + c.nest); await this.nest(p, c.nest).catch(() => {}); if (this.peaks.get('nest:' + c.nest) !== had) fresh = true } return fresh }
  file(p: Project, c: Clip, tl: Timeline = active(p)): Promise<string> | undefined { if (!soundOf(p, c)) return; const s = pcmSpec(p, c, tl); if (!s.media.hasAudio) return; if (c.nest) { let f = this.files.get(s.key); if (!f) { this.files.set(s.key, f = this.nest(p, c.nest).then(path => s.speed === 1 && !s.denoise && !s.warp ? path : call<string>('audio.prepare', { ...s.media, path }, s.speed, s.denoise, s.warp))); f.catch(() => this.files.delete(s.key)) } return f } if (s.speed === 1 && !s.denoise && !s.warp && s.media.pcm) return Promise.resolve(s.media.pcm); const k = s.key; let f = this.files.get(k); if (!f) { this.files.set(k, f = call<string>('audio.prepare', s.media, s.speed, s.denoise, s.warp)); f.catch(() => this.files.delete(k)) } return f }
  async read(p: Project, c: Clip, at: number, n: number, tl?: Timeline): Promise<Float32Array> { const f = await this.file(p, c, tl); if (!f) return new Float32Array(0); const r = await fetch(url(f), { headers: { range: `bytes=${at * 8}-${(at + n) * 8 - 1}` } }); if (!r.ok) return new Float32Array(0); const b = await r.arrayBuffer(); return new Float32Array(b, 0, Math.floor(b.byteLength / 8) * 2) }
  private fill(p: Project, tl: Timeline, g: number) {
    const now = this.f0 + (this.ctx.currentTime - this.t0) * fpsOf(tl), hor = now + fpsOf(tl) * 3
    for (const c of audible(tl)) {
      if (clipEnd(c) <= now || c.start >= hor) continue; let x = this.strips.get(c.id)
      if (!x) { const st = Math.max(c.start, this.f0), bus = this.buses.get(c.track); if (!bus) continue; x = { s: clipStrip(this.ctx, bus.input, tl, c, st - c.start, this.t0 + (st - this.f0) / fpsOf(tl)), next: st, c, busy: false }; this.strips.set(c.id, x) }
      if (x.busy || x.next >= clipEnd(c) || x.next >= hor) continue; const a = x.next, b = Math.min(clipEnd(c), a + Math.ceil(fpsOf(tl) * 2)), m = soundOf(p, c)!, y = x; y.busy = true; y.next = b
      const s0 = Math.max(0, Math.round(pcmTime(tl, c, m, a - c.start) * RATE)), n = Math.round(toSec(tl, b - a) * RATE)
      this.read(p, c, s0, n, tl).then(d => { y.busy = false; if (g !== this.gen || !d.length) return; const nf = d.length / 2, buf = this.ctx.createBuffer(2, nf, RATE), L = buf.getChannelData(0), R = buf.getChannelData(1); for (let i = 0; i < nf; i++) { L[i] = d[i * 2]; R[i] = d[i * 2 + 1] } const q = this.ctx.createBufferSource(); q.buffer = buf; q.connect(y.s.input); const at = this.t0 + (a - this.f0) / fpsOf(tl), late = this.ctx.currentTime - at; if (late < nf / RATE) { q.start(Math.max(at, this.ctx.currentTime), Math.max(0, late)); this.srcs.add(q); q.onended = () => this.srcs.delete(q) } }, () => { y.busy = false })
    }
  }
  private buf = new Float32Array(2048)
  private pk(a: AnalyserNode) { a.getFloatTimeDomainData(this.buf); let m = 0; for (let i = 0; i < a.fftSize; i++) m = Math.max(m, Math.abs(this.buf[i])); return m }
  levels(): [number, number] { return this.on ? [this.pk(this.an[0]), this.pk(this.an[1])] : [0, 0] }
  trackLevel(id: string) { const b = this.buses.get(id); return this.on && b ? this.pk(b.an) : 0 }
}
export let player: Player
export const initPlayer = (c: HTMLCanvasElement) => player ??= new Player(c)
export async function loadPeaks(m: Media) { if (!m.peaks || player?.audio.peaks.has(m.id)) return player?.audio.peaks.get(m.id); const d = new Uint8Array(await (await fetch(url(m.peaks))).arrayBuffer()); player?.audio.peaks.set(m.id, d); return d }
