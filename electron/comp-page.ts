// S'exécute dans la page d'une composition, avant ses propres scripts. Le temps y est tenu par le rendu : une image ne dépend que de son numéro, jamais de la vitesse de la machine.
import type { CompReport, CompSound } from '../src/comp/types'

interface Conf { vars: Record<string, any>; brand?: any; duration: number; overlay: boolean }
declare const window: any
// La page est filmée dans un cadre, au-dessus d'une bande de repères ; ses propres cadres à elle n'ont pas d'horloge.
if (window.parent === window.top && window.frameElement?.id === '__cadre') { window.parent = window; boot(window.__cutConf ?? { vars: {}, duration: 0, overlay: false }) }

function boot(C: Conf) {
  const errors: string[] = [], say = (s: string) => { if (errors.length < 30 && !errors.includes(s)) errors.push(s.slice(0, 400)) }
  addEventListener('error', (e: any) => { const t = e.target; if (t && t !== window && t.tagName) say(`${t.tagName.toLowerCase()} introuvable : ${t.src || t.href || ''}`); else say(`${e.message}${e.lineno ? ` (${String(e.filename).split('/').slice(3).join('/')}:${e.lineno})` : ''}`) }, true)
  addEventListener('unhandledrejection', (e: any) => say(String(e.reason?.message ?? e.reason)))
  const ce = console.error.bind(console); console.error = (...a) => { say(a.map(x => x?.message ?? String(x)).join(' ')); ce(...a) }

  // ——— Horloge
  const EPOCH = 1767225600000, D0 = Date, later = window.setTimeout.bind(window); let now = 0, live = false, seq = 1, turns = 0
  const wait = (ms: number) => new Promise(r => later(r, ms))
  performance.now = () => now
  window.Date = class extends D0 { constructor(...a: any[]) { a.length ? super(...(a as [any])) : super(EPOCH + now) } static now() { return EPOCH + now } }
  let r = 0x2f6e2b1; Math.random = () => { r = (r + 0x6d2b79f5) | 0; let t = Math.imul(r ^ r >>> 15, 1 | r); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
  interface T { id: number; at: number; fn: any; every?: number; a: any[] }
  const timers = new Map<number, T>(), frames = new Map<number, (t: number) => void>()
  const guard = (f: () => void) => { try { f() } catch (e: any) { say(e?.message ?? String(e)) } }
  const call = (t: T) => guard(() => typeof t.fn === 'function' ? t.fn(...t.a) : (0, eval)(String(t.fn)))
  // Avant la première image, l'horloge est arrêtée : seules les tâches immédiates passent, le temps que la page se construise.
  const add = (fn: any, ms: any, a: any[], every: boolean) => { const id = seq++, d = Math.max(every ? 4 : 0, +ms || 0); timers.set(id, { id, at: now + d, fn, every: every ? d : undefined, a }); if (!live && !every && d <= 4) later(() => { const t = timers.get(id); if (t && !live) { timers.delete(id); call(t) } }, d); return id }
  window.setTimeout = (f: any, ms?: any, ...a: any[]) => add(f, ms, a, false); window.setInterval = (f: any, ms?: any, ...a: any[]) => add(f, ms, a, true)
  window.clearTimeout = window.clearInterval = (id: number) => { timers.delete(id) }
  const batch = () => { const l = [...frames.values()]; frames.clear(); for (const f of l) guard(() => f(now)) }
  let queued = false; const pre = () => { if (queued || live || turns > 3) return; queued = true; later(() => { queued = false; turns++; if (!live) batch() }, 1) }
  window.requestAnimationFrame = (f: any) => { const id = seq++; frames.set(id, f); pre(); return id }; window.cancelAnimationFrame = (id: number) => { frames.delete(id) }
  window.requestIdleCallback = (f: any) => window.setTimeout(() => f({ didTimeout: false, timeRemaining: () => 10 }), 0)
  const clock = (to: number) => { for (let g = 0; g < 1e5; g++) { let n: T | undefined; for (const t of timers.values()) if (t.at <= to && (!n || t.at < n.at || t.at === n.at && t.id < n.id)) n = t; if (!n) break; now = Math.max(now, n.at); if (n.every) n.at += n.every; else timers.delete(n.id); call(n) } now = to }

  // ——— Toiles 3D
  // Sur certaines cartes graphiques, une toile WebGL affichée directement manque dans la capture, au hasard des images. La 3D se dessine donc à part, et la toile de la page en reçoit une copie faite par le processeur, que la capture voit toujours.
  interface Glass { gl: any; far: HTMLCanvasElement; ctx: CanvasRenderingContext2D; kind: string; raw?: Uint8Array; img?: ImageData }
  const glass = new Map<HTMLCanvasElement, Glass>(), CP = HTMLCanvasElement.prototype as any, get0 = CP.getContext
  const gl2 = (k: string) => k === 'experimental-webgl' ? 'webgl' : k
  function reflect(c: HTMLCanvasElement) {
    const g = glass.get(c); if (!g || g.gl.isContextLost()) return; const { gl, ctx } = g, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight; if (!w || !h) return; if (c.width !== g.far.width || c.height !== g.far.height) { size0.width.set!.call(c, g.far.width); size0.height.set!.call(c, g.far.height) }
    if (!g.img || g.img.width !== w || g.img.height !== h) { g.img = ctx.createImageData(w, h); g.raw = new Uint8Array(w * h * 4) }
    // L'état de la page est rendu tel quel : la lecture ne doit rien changer à ce qu'elle dessinera ensuite.
    const two = g.kind === 'webgl2', target = two ? gl.READ_FRAMEBUFFER : gl.FRAMEBUFFER, fb = gl.getParameter(two ? gl.READ_FRAMEBUFFER_BINDING : gl.FRAMEBUFFER_BINDING), packs = [gl.PACK_ALIGNMENT, ...(two ? [gl.PACK_ROW_LENGTH, gl.PACK_SKIP_PIXELS, gl.PACK_SKIP_ROWS] : [])].map(k => [k, gl.getParameter(k)]), pb = two ? gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) : null
    if (fb) gl.bindFramebuffer(target, null); if (pb) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); for (const [k] of packs) gl.pixelStorei(k, k === gl.PACK_ALIGNMENT ? 4 : 0); const rb = two ? gl.getParameter(gl.READ_BUFFER) : null; if (two && rb !== gl.BACK) gl.readBuffer(gl.BACK)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, g.raw)
    if (two && rb !== gl.BACK) gl.readBuffer(rb); for (const [k, v] of packs) gl.pixelStorei(k, v); if (pb) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pb); if (fb) gl.bindFramebuffer(target, fb)
    const raw = g.raw!, d = g.img.data, row = w * 4, at = gl.getContextAttributes() ?? {}; for (let y = 0; y < h; y++) d.set(raw.subarray((h - 1 - y) * row, (h - y) * row), y * row)
    if (at.alpha !== false && at.premultipliedAlpha !== false) { const u = new Uint32Array(d.buffer); for (let i = 0; i < u.length; i++) { const a = u[i] >>> 24; if (a === 255 || a === 0) continue; const j = i * 4, k = 255 / a; d[j] = d[j] * k; d[j + 1] = d[j + 1] * k; d[j + 2] = d[j + 2] * k } }
    ctx.putImageData(g.img, 0, 0)
  }
  const size0 = { width: Object.getOwnPropertyDescriptor(CP, 'width')!, height: Object.getOwnPropertyDescriptor(CP, 'height')! }
  CP.getContext = function (this: HTMLCanvasElement, kind: string, a?: any) {
    const k = gl2(String(kind)), old = glass.get(this); if (old) return old.kind === k ? old.gl : null
    // Les toiles 2D passent aussi par le processeur, pour la même raison.
    if (k === '2d') return get0.call(this, k, { ...a, willReadFrequently: true })
    if (k !== 'webgl' && k !== 'webgl2') return get0.call(this, kind, a)
    const c = this, far = document.createElement('canvas'); far.width = c.width; far.height = c.height; const gl = get0.call(far, k, { ...a, preserveDrawingBuffer: true, desynchronized: false }); if (!gl) return null
    const ctx = get0.call(c, '2d', { willReadFrequently: true }); if (!ctx) return null; glass.set(c, { gl, far, ctx, kind: k }); Object.defineProperty(gl, 'canvas', { value: c, configurable: true })
    for (const p of ['width', 'height'] as const) Object.defineProperty(c, p, { configurable: true, get: () => size0[p].get!.call(far), set: v => { size0[p].set!.call(far, v); size0[p].set!.call(c, v) } })
    const attr = c.setAttribute.bind(c); c.setAttribute = (n: string, v: string) => { attr(n, v); if (/^(width|height)$/i.test(n)) far.setAttribute(n, v) }
    for (const e of ['webglcontextlost', 'webglcontextrestored']) far.addEventListener(e, x => { const y = new Event(e, { cancelable: true }); c.dispatchEvent(y); if (y.defaultPrevented) x.preventDefault() })
    return gl
  }
  // Une copie demandée par la page (texture, export, autre toile) part toujours de l'image à jour.
  for (const n of ['toDataURL', 'toBlob', 'captureStream']) { const f = CP[n]; CP[n] = function (...a: any[]) { reflect(this); return f.apply(this, a) } }
  { const f = CanvasRenderingContext2D.prototype.drawImage as any; (CanvasRenderingContext2D.prototype as any).drawImage = function (s: any, ...a: any[]) { if (glass.has(s)) reflect(s); return f.call(this, s, ...a) }; const b = window.createImageBitmap; window.createImageBitmap = (s: any, ...a: any[]) => { if (glass.has(s)) reflect(s); return b.call(window, s, ...a) } }
  for (const P of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) if (P) for (const n of ['texImage2D', 'texSubImage2D']) { const f = P.prototype[n]; P.prototype[n] = function (...a: any[]) { const s = a[a.length - 1]; if (glass.has(s)) reflect(s); return f.apply(this, a) } }

  // ——— Réglages et marque
  const tl: Record<string, any> = window.__timelines = {}, byComp: Record<string, any> = {}, waits: Promise<any>[] = []
  const list = (e: Element | null | undefined) => { try { const l = JSON.parse(e?.getAttribute('data-composition-variables') ?? '[]'); return Array.isArray(l) ? l : [] } catch { say('data-composition-variables n’est pas un JSON valide.'); return [] } }
  /** Un réglage relié à la marque prend sa valeur tant que l'utilisateur n'en choisit pas une autre. */
  const fromBrand = (k: string) => { const b = C.brand; if (!b) return; return k === 'titre' || k === 'texte-police' ? b.fonts?.[k === 'titre' ? 'titre' : 'texte'] : k === 'nom' ? b.name : k === 'logo' ? b.logo : k === 'rayon' ? b.radius : b.colors?.[k] }
  const defs = (l: any[]) => Object.fromEntries(l.map(v => [v?.id, (v?.marque && fromBrand(v.marque)) ?? v?.default]).filter(v => v[0] && v[1] !== undefined))
  const top = () => ({ ...defs(list(document.documentElement)), ...[...document.querySelectorAll('[data-composition-variables]')].filter(e => e !== document.documentElement && !e.closest('[data-cut-scene]')).reduce((o, e) => ({ ...o, ...defs(list(e)) }), {}), ...C.vars })
  const scope = (e: Element) => { const s = e.closest('[data-cut-scene]'); return s ? { ...top(), ...byComp[s.getAttribute('data-cut-scene')!] } : top() }
  window.__hyperframes = { getVariables: top }; window.__hfVariables = C.vars
  const lengthNow = () => C.duration || parseFloat(document.querySelector('[data-composition-id][data-duration]')?.getAttribute('data-duration') ?? '') || 5
  window.contrechamp = { marque: C.brand ?? null, reglages: top, get duree() { return lengthNow() }, attendre: (p: Promise<any>) => { waits.push(p); return p } }
  const flat = (v: any) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v).replace(/[;{}<>\r\n]/g, '') : typeof v?.name === 'string' ? v.name : null
  const done = new WeakSet<Element>(), url = (v: any) => { const u = typeof v === 'string' ? v : v?.url; return typeof u === 'string' && u && !/^\s*javascript:/i.test(u) ? u : null }
  function bind(root: ParentNode) {
    for (const e of root.querySelectorAll('[data-var-text],[data-var-src]')) { if (done.has(e)) continue; done.add(e); const v = scope(e), k = e.getAttribute('data-var-text'), s = e.getAttribute('data-var-src')
      if (k && flat(v[k]) !== null) { const x = String(v[k]), n = [...e.childNodes].filter(c => c.nodeType === 3); if (!e.childElementCount) e.textContent = x; else if (n.length) n.forEach((c, i) => c.nodeValue = i ? '' : x); else e.prepend(x) }
      if (s && /^(img|video|audio|source)$/i.test(e.tagName) && url(v[s])) (e as any).src = url(v[s]) }
  }
  const style = (e: HTMLElement, v: Record<string, any>) => { for (const [k, x] of Object.entries(v)) { const s = flat(x); if (s !== null) e.style.setProperty('--' + k, s) } }
  const brand = () => { const b = C.brand, e = document.documentElement; if (!b || !e) return; for (const [k, v] of Object.entries(b.colors ?? {})) e.style.setProperty('--marque-' + k, String(v)); if (b.fonts?.titre) e.style.setProperty('--marque-titre', `"${b.fonts.titre}"`); if (b.fonts?.texte) e.style.setProperty('--marque-corps', `"${b.fonts.texte}"`); if (b.radius !== undefined) e.style.setProperty('--marque-rayon', b.radius + 'px') }
  // Les textes et les couleurs sont posés avant les scripts de la page, qui mesurent souvent leur contenu.
  let sized = false; const first = () => { const e = document.documentElement; if (!e) return
    // Une scène prend la taille qu'elle déclare, sauf si sa propre feuille de style en décide autrement.
    if (!sized && document.head) { sized = true; const s = document.createElement('style'); s.textContent = ':where([data-composition-id][data-width]){position:relative;width:attr(data-width px)}:where([data-composition-id][data-height]){height:attr(data-height px)}:where([data-composition-id] [data-composition-id][data-start]){position:absolute;left:0;top:0}'; document.head.prepend(s) }
    brand(); style(e, top()); bind(document) }
  const mo = new MutationObserver(first); mo.observe(document, { childList: true, subtree: true }); first()

  // ——— Scènes rangées dans leurs propres fichiers
  const seen = new Set<string>()
  function scoped(css: string, id: string) {
    const s = new CSSStyleSheet(); s.replaceSync(css.replace(/@import[^;]+;/g, '')); const inn: string[] = [], out: string[] = []
    for (const r of s.cssRules) (r instanceof CSSStyleRule || r instanceof CSSMediaRule || r instanceof CSSSupportsRule ? inn : out).push(r.cssText)
    return `${(css.match(/@import[^;]+;/g) ?? []).join('\n')}${out.join('\n')}\n@scope ([data-cut-scene="${id}"]) {\n${inn.join('\n')}\n}`
  }
  async function script(s: HTMLScriptElement, host: Element, id: string) {
    const n = document.createElement('script'); if (s.type) n.type = s.type
    if (s.src || s.getAttribute('src')) { const u = new URL(s.getAttribute('src')!, document.baseURI).href; if (seen.has(u)) return; seen.add(u); n.src = u; const p = new Promise(r => { n.onload = n.onerror = r }); document.head.append(n); await p; return }
    if (s.type && !/javascript/.test(s.type)) { n.textContent = s.textContent; host.append(n); return }
    // Chaque scène garde ses variables pour elle, et ses sélecteurs GSAP ne sortent pas de son cadre.
    window.__cutScene = { host, id }; n.textContent = `{const __s=window.__cutScene;const __hyperframes={...window.__hyperframes,getVariables:()=>window.__cut.vars(__s.id)};const __f=function(){${s.textContent}\n};window.gsap&&window.gsap.context?window.gsap.context(__f,__s.host):__f.call(window)}`; host.append(n)
  }
  async function mount(host: HTMLElement, k: number) {
    const src = host.getAttribute('data-composition-src')!, id = `${host.getAttribute('data-composition-id') ?? 'scene'}-${k}`; host.setAttribute('data-cut-mounted', '1'); host.setAttribute('data-cut-scene', id)
    const res = await fetch(src).catch(() => null); if (!res?.ok) { say(`Scène introuvable : ${src}`); return }
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html'), t = doc.querySelector('template'), frag = document.importNode(t ? t.content : (() => { const f = doc.createDocumentFragment(); f.append(...doc.querySelectorAll('head style, head link, head script'), ...doc.body.childNodes); return f })(), true)
    let own = {}; try { own = JSON.parse(host.getAttribute('data-variable-values') ?? '{}') } catch { say(`data-variable-values illisible sur ${src}`) }
    byComp[id] = { ...defs(list(doc.documentElement)), ...defs(list(frag.querySelector('[data-composition-variables]'))), ...own }
    const scripts = [...frag.querySelectorAll('script')]; scripts.forEach(s => s.remove())
    for (const l of frag.querySelectorAll('link[rel=stylesheet]')) { const u = new URL(l.getAttribute('href') ?? '', document.baseURI).href; if (seen.has(u)) { l.remove(); continue } seen.add(u) }
    for (const s of frag.querySelectorAll('style')) s.textContent = scoped(s.textContent ?? '', id)
    host.append(frag); style(host, byComp[id]); bind(host); for (const s of scripts) await script(s, host, id)
  }

  // ——— Plans minutés
  interface Clip { e: HTMLElement; start: number; end: number; vis: string; cut: string; off?: boolean }
  let clips: Clip[] = [], total = 0; const num = (v: string | null, d: number) => { const n = parseFloat(v ?? ''); return Number.isFinite(n) ? n : d }
  const compOf = (e: Element | null) => e?.closest('[data-composition-id]') ?? null, memo = new Map<Element, [number, number]>()
  const lengthOf = (x: any) => { if (!x) return 0; const d = typeof x === 'function' ? 0 : typeof x.totalDuration === 'function' ? x.totalDuration() : typeof x.duration === 'number' ? x.duration / 1000 : typeof x.effect?.getComputedTiming === 'function' ? Number(x.effect.getComputedTiming().endTime) / 1000 : 0; return Number.isFinite(d) && d < 1e5 ? d : 0 }
  /** Début et fin d'un élément, en secondes depuis le début de la composition. */
  function span(e: Element, deep = 0): [number, number] {
    const m = memo.get(e); if (m) return m; const parent = e.parentElement?.closest('[data-start]') ?? null, [ps, pe] = parent && deep < 40 ? span(parent, deep + 1) : [0, Infinity], s = e.getAttribute('data-start') ?? '0'; let a = parseFloat(s)
    if (!/^\s*-?[\d.]+\s*$/.test(s)) { const q = s.match(/^\s*([\w-]+?)\s*(?:([+-])\s*([\d.]+))?\s*$/), o = q && document.getElementById(q[1]); if (o && o !== e && deep < 40) a = span(o, deep + 1)[1] - ps + (q[2] ? (q[2] === '-' ? -1 : 1) * +q[3] : 0); else { a = 0; if (s !== 'interactive') say(`data-start="${s}" ne renvoie à aucun plan.`) } }
    const v = e as HTMLMediaElement, tag = e.tagName, rate = num(e.getAttribute('data-playback-rate'), 1), d = num(e.getAttribute('data-duration'), NaN)
    const own = Number.isFinite(d) ? d : /VIDEO|AUDIO/.test(tag) && Number.isFinite(v.duration) ? Math.max(0, (v.duration - num(e.getAttribute('data-media-start'), 0)) / rate) : tag === 'IMG' && e.classList.contains('clip') ? 3 : e.hasAttribute('data-composition-id') ? lengthOf(tl[e.getAttribute('data-composition-id')!]) || Infinity : Infinity
    const x: [number, number] = [ps + a, Math.min(pe, ps + a + own)]; memo.set(e, x); return x
  }
  const timed = (e: Element | null | undefined) => { const c = e?.closest('[data-start]'); return c ? span(c)[0] : 0 }
  const roots = () => { const l = [...document.querySelectorAll('[data-composition-id]')]; return l.filter(e => !l.some(o => o !== e && o.contains(e))) }

  // ——— Une image
  const born = new WeakMap<Animation, number>(), ended = new WeakSet<Animation>(); let startOf = new Map<string, number>()
  function drive(x: any, t: number) {
    const s = Math.max(0, t)
    if (typeof x === 'function') x(s); else if (typeof x.totalTime === 'function') { if (x.parent && window.gsap && x.parent !== window.gsap.globalTimeline) return; x.pause(); x.totalTime(Math.min(s, Math.max(0, x.totalDuration())), false) }
    else if (typeof x.seek === 'function') x.seek(s * 1000, false); else if ('currentTime' in x) { x.pause?.(); x.currentTime = s * 1000 }
  }
  const media = async (t: number) => { const w: Promise<any>[] = []
    for (const v of document.querySelectorAll('video')) { const [a, b] = v.hasAttribute('data-start') || v.closest('[data-start]') ? span(v.hasAttribute('data-start') ? v : v.closest('[data-start]')!) : [0, Infinity]; if (t < a - 1e-4 || t >= b) continue; const to = num(v.getAttribute('data-media-start'), 0) + (t - a) * num(v.getAttribute('data-playback-rate'), 1), end = Number.isFinite(v.duration) ? Math.max(0, v.duration - 0.02) : 0, x = v.loop && v.duration ? to % v.duration : Math.min(to, end); v.pause(); if (v.readyState < 1 || Math.abs(v.currentTime - x) < 1e-4 && v.readyState >= 2) continue
      w.push(Promise.race([new Promise<void>(ok => { v.addEventListener('seeked', () => { let hit = false; (v as any).requestVideoFrameCallback?.(() => { hit = true; ok() }); later(() => { if (!hit) ok() }, 60) }, { once: true }); v.currentTime = x + 1e-4 }), wait(4000)])) }
    await Promise.all(w) }
  async function step(t: number) {
    clock(Math.round(t * 1e6) / 1e3); const on = (c: Clip) => t >= c.start - 1e-4 && t < c.end - 1e-4; for (const c of clips) if (on(c) && c.off) { c.off = false; c.e.style.visibility = c.vis; c.e.style.clipPath = c.cut }
    for (const [k, x] of Object.entries(tl)) if (x) guard(() => drive(x, t - (startOf.get(k) ?? 0))); dispatchEvent(new CustomEvent('hf-seek', { detail: { time: t } })); batch(); for (const c of clips) if (!on(c)) { c.off = true; c.e.style.visibility = 'hidden'; c.e.style.clipPath = 'inset(50%)' }
    window.lottie?.getRegisteredAnimations?.().forEach((a: any) => guard(() => a.goToAndStop(t * 1000, false)))
    const own = new Set(Object.values(tl)); for (const a of document.getAnimations()) { if (own.has(a) || ended.has(a)) continue; if (!born.has(a)) born.set(a, t === 0 ? timed((a.effect as KeyframeEffect)?.target) : t); const e = Number(a.effect?.getComputedTiming().endTime ?? Infinity), x = (t - born.get(a)!) * 1000 * (a.playbackRate || 1); guard(() => { if (Number.isFinite(e) && x >= e) { a.finish(); ended.add(a) } else { a.pause(); a.currentTime = x } }) }
    for (const s of document.querySelectorAll('svg')) if (!s.ownerSVGElement && s.querySelector('animate,animateTransform,animateMotion,set')) { s.pauseAnimations(); s.setCurrentTime(Math.max(0, t - timed(s))) }
    await Promise.resolve(); await media(t); if (document.fonts.status === 'loading') await Promise.race([document.fonts.ready, wait(3000)])
        for (const c of glass.keys()) if (c.isConnected) guard(() => reflect(c))
  }

  /** Les scripts en module, ou qui attendent une police, inscrivent leur timeline plus tard. */
  async function enrolled() {
    const lost = () => [...document.querySelectorAll('[data-composition-id]:not([data-no-timeline])')].some(e => !tl[e.getAttribute('data-composition-id')!]); if (!document.querySelector('script')) return
    const slow = !!document.querySelector('script[type=module]'); let n = -1, still = 0; for (let i = 0; i < 400 && lost(); i++) { await wait(50); const m = performance.getEntriesByType('resource').length + Object.keys(tl).length * 1000; still = m === n && document.fonts.status !== 'loading' ? still + 1 : 0; n = m; if (still >= (slow ? 40 : 12)) break }
  }
  async function ready(): Promise<CompReport> {
    if (document.readyState !== 'complete') await Promise.race([new Promise(r => addEventListener('load', r, { once: true })), wait(15000)])
    for (const s of document.querySelectorAll('script[src]')) seen.add((s as HTMLScriptElement).src)
    for (let k = 0, h; k < 200 && (h = document.querySelector<HTMLElement>('[data-composition-src]:not([data-cut-mounted])')); k++) await mount(h, k)
    mo.disconnect(); first(); await wait(30); await Promise.race([Promise.all(waits), wait(20000)]); await enrolled()
    const el = [...document.querySelectorAll<HTMLMediaElement>('video,audio')]; for (const v of el) { v.preload = 'auto'; v.autoplay = false; v.pause(); v.muted = true }
    await Promise.race([Promise.all([...[...document.images].map(i => i.complete ? 0 : new Promise(r => { i.addEventListener('load', r); i.addEventListener('error', r) })), ...el.map(v => v.readyState >= (v.tagName === 'VIDEO' ? 2 : 1) || v.error ? 0 : new Promise(r => { v.addEventListener(v.tagName === 'VIDEO' ? 'loadeddata' : 'loadedmetadata', r); v.addEventListener('error', r) }))]), wait(15000)]); await Promise.race([document.fonts.ready, wait(8000)])
    if (!C.overlay) { const b = document.body && getComputedStyle(document.body).backgroundColor, h = getComputedStyle(document.documentElement).backgroundColor; if (/, 0\)|transparent/.test(b) && /, 0\)|transparent/.test(h) && !roots().some(e => !/, 0\)|transparent/.test(getComputedStyle(e).backgroundColor))) window.__cutClear = true }
    memo.clear(); const root = roots()[0]; let len = C.duration || num(root?.getAttribute('data-duration') ?? null, 0) || lengthOf(tl[root?.getAttribute('data-composition-id') ?? '']) || 0
    const all = [...document.querySelectorAll<HTMLElement>('[data-start]')].filter(e => e !== root); if (!len) len = Math.max(0, ...all.map(e => span(e)[1]).filter(Number.isFinite), ...Object.values(tl).map(lengthOf)); total = len
    for (const [k] of Object.entries(tl)) { const e = document.querySelector(`[data-composition-id="${CSS.escape(k)}"][data-start]`) ?? document.querySelector(`[data-composition-id="${CSS.escape(k)}"]`); startOf.set(k, e && e !== root ? timed(e) : 0) }
    clips = all.filter(e => e.tagName !== 'AUDIO' && !e.closest('template')).map(e => { const [start, end] = span(e); return { e, start, end: end >= total - 1e-3 ? Infinity : end, vis: e.style.visibility === 'hidden' ? '' : e.style.visibility, cut: e.style.clipPath } })
    const audio: CompSound[] = []; for (const v of el) { const s = v.currentSrc || v.src || (v.querySelector('source') as HTMLSourceElement)?.src; if (!s || v.error) continue; const film = v.tagName === 'VIDEO', has = v.getAttribute('data-has-audio'); if (film && has !== 'true' && (has === 'false' || v.hasAttribute('muted') || !v.hasAttribute('data-volume'))) continue; const [a, b] = v.hasAttribute('data-start') ? span(v) : [timed(v), Infinity]; audio.push({ src: s, start: a, duration: Math.min(b, total) - a, from: num(v.getAttribute('data-media-start'), 0), volume: num(v.getAttribute('data-volume'), 1), rate: num(v.getAttribute('data-playback-rate'), 1), fadeIn: num(v.getAttribute('data-fade-in'), 0), fadeOut: num(v.getAttribute('data-fade-out'), 0) }) }
    live = true; for (const c of clips) c.off = true; await step(0)
    return { duration: total, errors, blocked: [], audio: audio.filter(a => a.duration > 0.01 && a.volume > 0), clips: all.map(e => { const [a, b] = span(e); return { id: e.id || e.getAttribute('data-composition-id') || e.tagName.toLowerCase(), start: +a.toFixed(3), duration: +((Number.isFinite(b) ? b : total) - a).toFixed(3), kind: e.hasAttribute('data-composition-id') ? 'scene' : e.tagName.toLowerCase() } }) }
  }
  window.__cut = { ready, step, errors: () => errors, jump: () => !timers.size && (!frames.size || Object.keys(tl).length > 0), vars: (id: string) => ({ ...top(), ...byComp[id] }), clear: () => !!window.__cutClear }
}
