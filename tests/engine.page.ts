import { Renderer, effectSource, transitionSource } from '../src/engine/renderer'
import { EFFECTS } from '../src/engine/effects'
import { TRANSITIONS } from '../src/engine/transitions'
import * as SH from '../src/engine/shaders'
import { SPACES, gamutMatrix, rgbToXyz } from '../src/engine/color'
import type { Project, Timeline } from '../src/core/types'
const cv = document.createElement('canvas'); const R = new Renderer(cv), g = R.gl, gl = g.gl; g.depth = 'f32'
const W = window as any
const texF = (d: Float32Array, w: number, h: number) => { const t = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, d); g.params(gl.NEAREST); return t }
const tex8 = (d: Uint8Array, w: number, h: number) => { const t = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, d); g.params(); return t }
W.transfer = (space: string, vals: number[], dir: 'decode' | 'encode') => {
  const id = (SPACES as any)[space].id, d = new Float32Array(vals.length * 4); vals.forEach((v, i) => d.set([v, v, v, 1], i * 4)); const t = texF(d, vals.length, 1), o = g.tex(vals.length, 1, 'f32')
  g.use(SH.HEAD + `uniform sampler2D uTex;uniform int uS;void main(){vec4 v=texture(uTex,vUv);o=vec4(${dir}RGB(uS,v.rgb),1.);}`).s('uTex', t).i('uS', id).draw(o)
  const b = new Float32Array(vals.length * 4); gl.readPixels(0, 0, vals.length, 1, gl.RGBA, gl.FLOAT, b); g.free(o); return vals.map((_, i) => b[i * 4])
}
W.matrix = (n: string) => rgbToXyz(n); W.gamut = gamutMatrix
W.compileAll = () => { const bad: string[] = []; for (const e of EFFECTS) for (const p of e.passes) try { g.compile(effectSource(e.params, p.glsl)) } catch (x: any) { bad.push(e.id + ': ' + x.message.slice(0, 300)) } for (const t of TRANSITIONS) for (const ps of t.passes?.concat({ glsl: t.glsl }) ?? [{ glsl: t.glsl }]) try { g.compile(transitionSource(t.params, ps.glsl)) } catch (x: any) { bad.push('tr ' + t.id + ': ' + x.message.slice(0, 300)) } for (const [k, v] of Object.entries(SH)) if (typeof v === 'string' && v.includes('main()')) try { g.compile(v) } catch (x: any) { bad.push(k + ': ' + x.message.slice(0, 400)) } return { bad, n: EFFECTS.length, t: TRANSITIONS.length } }
const proj = (w: number, h: number, extra: any = {}): [Project, Timeline] => {
  const tl: Timeline = { id: 't', name: 't', width: w, height: h, fps: [25, 1], output: 'rec709', markers: [], tracks: [{ id: 'v1', kind: 'video', name: 'V1' }, { id: 'v2', kind: 'video', name: 'V2' }], clips: { a: { id: 'a', kind: 'media', media: 'm', name: 'a', track: 'v1', start: 0, dur: 50, in: 0, ...extra } } }
  const p: Project = { v: 1, id: 'p', name: 'p', active: 't', timelines: { t: tl }, mattes: {}, trackers: {}, shaders: {}, looks: [], media: { m: { id: 'm', name: 'm', kind: 'image', path: '', duration: 10, width: w, height: h, fps: 25, hasAudio: false, codec: '', bitDepth: 8, space: extra.space ?? 'rec709', size: 0, status: 'ready' } } }
  return [p, tl]
}
const image = (w: number, h: number) => { const d = new Uint8Array(w * h * 4); let s = 7; for (let i = 0; i < d.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = i % 4 === 3 ? 255 : (s >> 16) & 255 } return d }
W.identity = (extra: any = {}) => { const w = 64, h = 36, d = image(w, h), t = tex8(d, w, h), [p, tl] = proj(w, h, extra); const o = R.render(p, tl, 0, new Map([['media:m@0', { tex: t, w, h }]])); const r = R.read(R.output(tl, o, 'u8')!), r16 = R.read(R.output(tl, o, 'u16')!); let mx = 0, m16 = 0; for (let i = 0; i < d.length; i++) { mx = Math.max(mx, Math.abs(d[i] - r[i])); const v = r16[i * 2] + 256 * r16[i * 2 + 1]; m16 = Math.max(m16, Math.abs(v / 257 - d[i])) } R.gl.endFrame(); return { mx, m16, err: gl.getError() } }
const ramp = (w: number, h: number) => { const d = new Uint8Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; d[i] = d[i + 1] = d[i + 2] = Math.round(x / (w - 1) * 255); d[i + 3] = 255 } return d }
W.ramp = (extra: any, space?: string) => { const w = 256, h = 4, t = tex8(ramp(w, h), w, h), [p, tl] = proj(w, h, { ...extra, space }); const o = R.render(p, tl, 0, new Map([['media:m@0', { tex: t, w, h }]])); const r = R.read(R.output(tl, o, 'u8')!); R.gl.endFrame(); return Array.from({ length: 256 }, (_, i) => [r[(w + i) * 4], r[(w + i) * 4 + 1], r[(w + i) * 4 + 2]]) }
W.R = R; W.ready = true
// Un titre animé crée une image par position : au-delà du cache, la dernière doit rester lisible.
W.longTitle = () => { const w = 160, h = 90, [p, tl] = proj(w, h); tl.clips = { t: { id: 't', kind: 'title', name: 't', track: 'v1', start: 0, dur: 80, in: 0, title: { text: 'AB CD EF', size: 400, in: { type: 'rise', per: 'word', dur: 40 } } } } as any
  const shot = (r: Renderer, f: number) => { const b = r.read(r.output(tl, r.render(p, tl, f, new Map()), 'u8')!); r.gl.endFrame(); return b }; const bad: number[] = []; for (let f = 0; f < 60; f++) { const b = shot(R, f), k = new Renderer(document.createElement('canvas')); k.gl.depth = 'f32'; const c = f % 7 === 0 || f > 22 && f < 30 ? shot(k, f) : b; if (b.some((v, i) => Math.abs(v - c[i]) > 1)) bad.push(f); k.gl.gl.getExtension('WEBGL_lose_context')?.loseContext() } return { bad, err: gl.getError() } }

// Un plan opaque qui remplit le cadre dispense de décoder et de dessiner ce qu'il recouvre ; dès qu'il laisse voir quelque chose, tout revient.
W.hidden = () => {
  const w = 64, h = 36, t = tex8(image(w, h), w, h), u = tex8(ramp(w, h), w, h), out: any = {}
  const run = (top: any) => { const [p, tl] = proj(w, h); p.media.n = { ...p.media.m, id: 'n' }; const f = new Map([['media:m@0', { tex: t, w, h }], ['media:n@0', { tex: u, w, h }]]); const shot = (x: Timeline) => { const b = R.read(R.output(x, R.render(p, x, 0, f), 'u8')!); R.gl.endFrame(); return b }
    const b = { id: 'b', kind: 'media', media: 'n', name: 'b', track: 'v2', start: 0, dur: 50, in: 0, ...top } as any, both = { ...tl, clips: { ...tl.clips, b } }, alone = { ...tl, clips: { b } }
    const x = shot(both), y = shot(alone); return { rushes: R.needs(p, both, 0).length, ecart: x.reduce((m, v, i) => Math.max(m, Math.abs(v - y[i])), 0) } }
  out.plein = run({}); out.agrandi = run({ tf: { scale: 1.4, x: 0.1 } }); out.reduit = run({ tf: { scale: 0.6 } }); out.translucide = run({ tf: { opacity: 0.5 } }); out.tourne = run({ tf: { rot: 30 } }); out.incruste = run({ blend: 'screen' }); return out
}

// ——— Transitions : deux images d'essai, l'une chaude à rayures, l'autre froide à carreaux, ou deux photos.
const pair = new Map<string, any[]>()
const scene = (w: number, h: number, clear = false) => {
  const k = `${w}x${h}${clear}`, hit = pair.get(k); if (hit) return hit; const r = [0, 1].map(n => { const d = new Float32Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, a = clear && (x < w / 4 || y > h * 3 / 4) ? 0 : 1, u = x / w, v = y / h, z = n ? ((Math.floor(u * 12) + Math.floor(v * 7)) % 2 ? 0.5 : 0.15) : (Math.sin(u * 40 + v * 12) > 0 ? 0.6 : 0.25); d.set(n ? [z * 0.3 * a, z * 0.6 * a, z * a, a] : [z * a, z * 0.55 * a, z * 0.25 * a, a], i) } const t = g.tex(w, h, 'f32'); (g as any).live.delete(t); gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D, t.t); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.FLOAT, d); return t }); pair.set(k, r); return r
}
const pix = (t: any) => { const b = new Float32Array(t.w * t.h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo!); gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, b); return b }
/** Chaque transition, à l'endroit et à l'envers : part exactement du plan sortant, arrive exactement au plan entrant, change vraiment l'image, sans valeur folle ni fond opaque. */
W.transitions = () => { g.depth = 'f32'; const w = 160, h = 90, [p] = proj(w, h), [A, B] = scene(w, h), z = scene(w, h, true), a = pix(A), b = pix(B), e = pix(z[0]), out: any[] = [], far = (x: Float32Array, y: Float32Array) => { let m = 0, s = 0; for (let i = 0; i < x.length; i++) { const d = Math.abs(x[i] - y[i]); if (!(d <= m)) m = d; s += d } return [m, s / x.length] }
  for (const t of TRANSITIONS) for (const reverse of [false, true]) { const at = (k: number, q = [A, B]) => { const r = R.transition(p, { type: t.id, dur: 10, params: { reverse } }, q[0], q[1], k, 1.3), d = pix(r); g.endFrame(); return d }, s = at(0), f = at(1), m = at(0.5); let mad = 0, over = 0; for (const k of [0.02, 0.3, 0.5, 0.7, 0.98]) { const d = at(k); for (let i = 0; i < d.length; i++) { if (!Number.isFinite(d[i]) || d[i] < -0.02) mad++; if (i % 4 === 3 && d[i] > 1.001) over++ } } const c = at(0.02, z), hole = far(c, e), near = Math.max(far(at(0.004), a)[1], far(at(0.996), b)[1]); out.push({ id: t.id, reverse, debut: far(s, a)[0], fin: far(f, b)[0], milieu: Math.max(far(m, a)[1], far(m, b)[1]) > 0 ? Math.min(far(m, a)[1], far(m, b)[1]) : 0, fous: mad, alpha: over, trou: hole[1], saut: near }) } g.depth = 'f16'; return { out, err: gl.getError() } }
/** Planche : une rangée d'instants pour chaque transition, entre deux images fournies. */
W.sheet = async (ids: string[], a: string, b: string, ks: number[], w: number, params: any = {}) => { const im = await Promise.all([a, b].map(async u => createImageBitmap(await (await fetch(u)).blob()))), h = Math.round(w * 9 / 16), cv = document.createElement('canvas'); cv.width = w * ks.length; cv.height = (h + 16) * ids.length; const c = cv.getContext('2d')!; c.fillStyle = '#222'; c.fillRect(0, 0, cv.width, cv.height); const [p, tl] = proj(w, h), T = im.map(i => { const o = new OffscreenCanvas(w, h); o.getContext('2d')!.drawImage(i, 0, 0, w, h); const t = g.scratch(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, o.getContext('2d')!.getImageData(0, 0, w, h)); g.params(); const l = g.tex(w, h, 'f16'); (g as any).live.delete(l); return g.use(SH.HEAD + 'uniform sampler2D uTex;void main(){o=vec4(fromCode(texture(uTex,vUv).rgb),1.);}').s('uTex', t).draw(l) })
  ids.forEach((id, y) => { c.fillStyle = '#fff'; c.font = '12px sans-serif'; c.fillText(id, 4, y * (h + 16) + 12); ks.forEach((k, x) => { const r = R.transition(p, { type: id, dur: 10, params: params[id] }, T[0], T[1], k, k), o = R.output(tl, r, 'u8')!, d = new Uint8ClampedArray(w * h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, o.fbo!); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d); g.endFrame(); c.putImageData(new ImageData(d, w, h), x * w, y * (h + 16) + 16) }) }); return cv.toDataURL('image/jpeg', 0.88) }
W.ids = () => TRANSITIONS.map(t => t.id)
