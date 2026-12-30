// Graphe sonore commun à la lecture (AudioContext) et à l'export (OfflineAudioContext).
import type { Anim, AudioFx, Clip, Media, Project, Timeline, Track } from '../core/types'
import { gainAt } from '../core/ops'
import { at, clipEnd, fpsOf, group, isAnim, lane, lastFrame, speedAt, speedOf, srcTime, toSec } from '../core/util'
import { audioReady, chain, memoryOf, needsWorklet } from './fx'

export const RATE = 48000
/** Vitesse variable : une valeur par image, à partir de l'instant `in` du rush. */
export interface Warp { in: number; fps: number; v: number[] }
export interface PcmSpec { key: string; media: Media; speed: number; denoise: number; warp?: Warp }
const hash = (t: string) => { let a = 0x811c9dc5, b = 0x1b873593; for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 13) } return (a >>> 0).toString(36) + (b >>> 0).toString(36) }
/** Ce qu'un sous-montage fait entendre : il se mixe à part, puis se lit comme un rush. La clé change avec tout ce qui s'y entend. */
export function nestSound(p: Project, id: string): Media {
  const tl = p.timelines[id]
  return { id: 'nest:' + id, name: tl.name, kind: 'audio', path: '', duration: toSec(tl, lastFrame(tl)), width: 0, height: 0, fps: 0, hasAudio: true, codec: 'pcm', bitDepth: 32, space: 'rec709', size: 0, status: 'ready' }
}
const heard = new WeakMap<object, string>()
export function nestKey(p: Project, id: string, depth = 0): string {
  const tl = p.timelines[id]; if (!tl || depth > 8) return 'vide'; let k = heard.get(tl.clips); const cs = audible(tl)
  if (!k) heard.set(tl.clips, k = hash(JSON.stringify(cs.map(c => [c.media, c.nest, c.track, c.start, c.dur, c.in, c.speed, c.ramp, c.audio]))))
  return hash(JSON.stringify([k, tl.fps, tl.tracks.filter(t => t.kind === 'audio'), tl.buses, tl.master, [...new Set(cs.map(c => c.nest).filter(Boolean))].map(n => nestKey(p, n!, depth + 1)), [...new Set(cs.map(c => c.media).filter(Boolean))].map(m => p.media[m!]?.path)]))
}
/** Rush, ou sous-montage, dont un plan sonore tire son son. */
export const soundOf = (p: Project, c: Clip): Media | undefined => c.media ? p.media[c.media] : c.nest && p.timelines[c.nest] ? nestSound(p, c.nest) : undefined
/** Le son étiré (hauteur préservée) ou débruité est préparé une fois, puis lu de la même façon partout. */
export function pcmSpec(p: Project, c: Clip, tl?: Timeline): PcmSpec {
  const m = soundOf(p, c)!, s = c.ramp ? 1 : +speedOf(c).toFixed(4), d = +(c.audio?.denoise ?? 0).toFixed(2), id = c.nest ? 'nest' + nestKey(p, c.nest) : m.id
  if (c.ramp && tl) { const warp = { in: +c.in.toFixed(5), fps: fpsOf(tl), v: Array.from({ length: c.dur }, (_, f) => +speedAt(c, f + 0.5).toFixed(4)) }; return { key: `${id}|${d}|${hash(JSON.stringify(warp))}`, media: m, speed: 1, denoise: d, warp } }
  return { key: `${id}|${s}|${d}`, media: m, speed: s, denoise: d }
}
export function pcmFilter(speed: number, denoise: number): string | undefined {
  const f: string[] = []; if (denoise > 0) f.push(`highpass=f=60,afftdn=nr=${(6 + denoise * 24).toFixed(1)}:nf=-38:tn=1`)
  let s = Math.abs(speed); while (s > 2) { f.push('atempo=2'); s /= 2 } while (s < 0.5 && s > 0) { f.push('atempo=0.5'); s *= 2 } if (Math.abs(s - 1) > 1e-4) f.push(`atempo=${s.toFixed(5)}`); if (speed < 0) f.push('areverse'); return f.length ? f.join(',') : undefined
}
/** Position dans le PCM préparé (s) pour l'image locale f. */
export function pcmTime(tl: Timeline, c: Clip, m: Media, f: number) { const s = speedOf(c), d = toSec(tl, f); if (c.ramp) return d; return s >= 0 ? c.in / (s || 1) + d : (m.duration - (c.in + toSec(tl, c.dur) * -s)) / -s + d }

export const audible = (tl: Timeline): Clip[] => { const as = tl.tracks.filter(t => t.kind === 'audio'), solo = as.some(t => t.solo); return as.filter(t => !t.mute && (!solo || t.solo)).flatMap(t => lane(tl, t.id).filter(c => c.on !== false && (c.media || c.nest) && speedOf(c) !== 0 && !c.audio?.mute)) }

const compMakeup = (T: number, R: number) => 0.6 * (T - T / R) // compense le gain automatique de DynamicsCompressorNode
export interface Strip { input: AudioNode; output: GainNode; dispose: () => void }
/** Programme une courbe : une valeur par image là où elle bouge, rien ailleurs. */
function automate(q: AudioParam, v: Anim | undefined, def: number, map: (x: number) => number, f0: number, t0: number, fps: number, to: number) {
  q.setValueAtTime(map(at(v, f0, def)), t0); if (!isAnim(v)) return; const k = v.k
  for (let i = 1; i < k.length; i++) { const a = k[i - 1], b = k[i]; if (b.t <= f0 || a.t >= to || a.v === b.v) continue; const s = Math.max(a.t, f0); q.setValueAtTime(map(at(v, s, def)), t0 + (s - f0) / fps); if (a.e === 'hold') { q.setValueAtTime(map(b.v), t0 + (b.t - f0) / fps); continue } for (let f = Math.floor(s) + 1; f <= Math.min(b.t, to); f++) q.linearRampToValueAtTime(map(at(v, f, def)), t0 + (f - f0) / fps) }
}
const lin = (d: number) => 10 ** (d / 20)
export interface Desk { tracks: Map<string, { input: AudioNode; duck: AudioParam; out: AudioNode }>; buses: Map<string, AudioNode>; out: AudioNode; dispose: () => void }
/** La console : pistes, bus, départs et sortie générale. t0 : instant du contexte où passe l'image f0 ; les courbes sont programmées jusqu'à l'image `to`. */
export function desk(ctx: BaseAudioContext, dest: AudioNode, tl: Timeline, f0: number, t0: number, to = Infinity, o: { master?: boolean } = {}): Desk {
  const fps = fpsOf(tl), all: { dispose: () => void }[] = [], own: AudioNode[] = []; to = Math.min(to, f0 + 4 * 3600 * fps)
  const strip = (fx: AudioFx[] | undefined, gain: Anim | undefined, pan: Anim | undefined, on = true) => { const c = chain(ctx, fx), g = ctx.createGain(), p = ctx.createStereoPanner(); all.push(c); own.push(g, p); if (on) automate(g.gain, gain, 0, lin, f0, t0, fps, to); else g.gain.value = 0; automate(p.pan, pan, 0, x => x, f0, t0, fps, to); c.output.connect(g).connect(p); return { input: c.input, out: p as AudioNode } }
  const M = strip(o.master === false ? undefined : tl.master?.fx, tl.master?.gain, undefined); M.out.connect(dest)
  const buses = new Map((tl.buses ?? []).map(b => { const s = strip(b.fx, b.gain, b.pan, !b.mute); s.out.connect(M.input); return [b.id, s] as const })), tracks = new Map<string, { input: AudioNode; duck: AudioParam; out: AudioNode }>()
  for (const t of tl.tracks) if (t.kind === 'audio') { const s = strip(t.fx, t.gain, t.pan), d = ctx.createGain(); own.push(d); d.connect(s.input); s.out.connect(buses.get(t.bus ?? '')?.input ?? M.input); for (const x of t.sends ?? []) { const b = buses.get(x.bus); if (!b) continue; const g = ctx.createGain(); own.push(g); g.gain.value = lin(x.gain); s.out.connect(g).connect(b.input) } tracks.set(t.id, { input: d, duck: d.gain, out: s.out }) }
  return { tracks, buses: new Map([...buses].map(([k, b]) => [k, b.out])), out: M.out, dispose: () => { all.forEach(c => c.dispose()); own.forEach(n => n.disconnect()) } }
}
const everyFx = (tl: Timeline) => [tl.master?.fx, ...(tl.buses ?? []).map(b => b.fx), ...tl.tracks.map(t => t.fx), ...Object.values(tl.clips).map(c => c.audio?.fx)]
/** À attendre avant `desk` et `clipStrip`. */
export const deskReady = (ctx: BaseAudioContext, tl: Timeline) => everyFx(tl).some(needsWorklet) ? audioReady(ctx) : Promise.resolve()
/** Passé, en secondes, dont dépend le mixage à un instant donné. */
export const memory = (tl: Timeline) => { const m = (l: AudioFx[] | undefined) => memoryOf(l); return m(tl.master?.fx) + Math.max(0, ...(tl.buses ?? []).map(b => m(b.fx))) + Math.max(0, ...tl.tracks.map(t => m(t.fx))) + Math.max(0, ...Object.values(tl.clips).map(c => m(c.audio?.fx))) }
/** Tranche d'un plan. t0 : instant du contexte où commence l'image locale f0. */
export function clipStrip(ctx: BaseAudioContext, dest: AudioNode, tl: Timeline, c: Clip, f0: number, t0: number): Strip {
  const a = c.audio ?? {}, g = ctx.createGain(), nodes: AudioNode[] = [], fps = fpsOf(tl); let head: AudioNode | null = null, tail: AudioNode | null = null
  const add = (n: AudioNode) => { nodes.push(n); if (tail) tail.connect(n); else head = n; tail = n }
  const eq = (type: BiquadFilterType, f: number, gain: number, q = 0.7) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.gain.value = gain; b.Q.value = q; add(b) }
  if (a.hp) eq('highpass', a.hp, 0); if (a.low) eq('lowshelf', 140, a.low); if (a.mid) eq('peaking', 2200, a.mid, 0.8); if (a.high) eq('highshelf', 7500, a.high)
  if (a.comp) { const k = ctx.createDynamicsCompressor(), T = -12 - a.comp * 20, R = 1.5 + a.comp * 4.5; k.threshold.value = T; k.ratio.value = R; k.knee.value = 8; k.attack.value = 0.006; k.release.value = 0.16; add(k); const m = ctx.createGain(); m.gain.value = 10 ** ((compMakeup(T, R) + a.comp * 5) / 20); add(m) }
  const X = a.fx?.length ? chain(ctx, a.fx) : undefined; if (X) { if (tail) (tail as AudioNode).connect(X.input); else head = X.input; tail = X.output }
  add(g); const end = c.dur, step = 1, still = typeof (a.gain ?? 0) === 'number'
  g.gain.setValueAtTime(gainAt(c, f0), t0)
  const pts: number[] = []; if (still) { for (let f = 0; f <= (a.fadeIn ?? 0); f += step) pts.push(f); for (let f = Math.max(0, end - (a.fadeOut ?? 0)); f <= end && a.fadeOut; f += step) pts.push(f) } else for (let f = Math.max(0, Math.ceil(f0)); f <= Math.min(end, f0 + 3600 * fps); f += step) pts.push(f)
  let prev = -1; for (const f of pts) if (f > f0 && f !== prev) { g.gain.linearRampToValueAtTime(gainAt(c, f), t0 + (f - f0) / fps); prev = f }
  let out: AudioNode = g; if (a.pan !== undefined && at(a.pan, 0, 0) !== 0 || typeof a.pan === 'object') { const p = ctx.createStereoPanner(); p.pan.setValueAtTime(at(a.pan, f0, 0), t0); if (typeof a.pan === 'object') for (let f = Math.ceil(f0); f < end; f += 4) p.pan.linearRampToValueAtTime(at(a.pan, f, 0), t0 + (f - f0) / fps); nodes.push(p); g.connect(p); out = p }
  out.connect(dest); return { input: head!, output: g, dispose: () => { X?.dispose(); nodes.forEach(n => n.disconnect()) } }
}
/** Courbe d'abaissement automatique : la piste s'efface quand un son synchrone (dialogue) dépasse le seuil. Une valeur par image de [from, to[ ; quatre secondes d'élan suffisent pour que le résultat ne dépende pas du découpage. */
export function duckCurve(p: Project, tl: Timeline, t: Track, peaks: Map<string, Uint8Array>, from = 0, to = lastFrame(tl) + 1): Float32Array | null {
  if (!t.duck) return null; const fps = fpsOf(tl), lead = Math.min(from, Math.round(fps * 4)), z = from - lead, pre = Math.round(fps * 0.2), n = Math.max(0, to - z + pre), on = new Uint8Array(n)
  for (const c of audible(tl)) { if (c.track === t.id || clipEnd(c) <= z || c.start >= z + n || group(tl, c).length < 2 && !p.media[c.media ?? '']?.transcript) continue; const pk = peaks.get(c.media ?? 'nest:' + c.nest); if (!pk) continue; const s = Math.abs(speedOf(c)); for (let f = Math.max(0, z - c.start), e = Math.min(c.dur, z + n - c.start); f < e; f++) { const i = Math.floor((c.ramp ? srcTime(tl, c, f) : c.in + toSec(tl, f) * s) * 100); let m = 0; for (let k = 0; k < 4; k++) m = Math.max(m, pk[i + k] ?? 0); if ((m / 255) ** 2 > 0.022) on[c.start + f - z] = 1 } }
  const hold = Math.round(fps * 0.45), w = new Uint8Array(n); for (let i = 0; i < n; i++) if (on[i]) for (let k = -pre; k <= hold; k++) if (i + k >= 0 && i + k < n) w[i + k] = 1
  const o = new Float32Array(n), g = 10 ** (t.duck / 20), A = 1 - Math.exp(-1 / (fps * 0.1)), R = 1 - Math.exp(-1 / (fps * 0.35)); let v = 1; for (let i = 0; i < n; i++) { const target = w[i] ? g : 1; v += (target - v) * (target < v ? A : R); o[i] = v } return o.subarray(lead, Math.max(lead, n - pre))
}
/** Mixage hors ligne d'un segment [from, to[ en secondes. */
export async function mixdown(p: Project, tl: Timeline, from: number, to: number, load: (c: Clip, m: Media, at: number, n: number) => Promise<Float32Array>, peaks: Map<string, Uint8Array>, gain = 1, /** Pistes à garder ; les baisses automatiques tiennent compte de toutes. */ keep?: Set<string>, o: { /** false : sans les traitements de la sortie générale. */ master?: boolean } = {}): Promise<[Float32Array, Float32Array]> {
  const pre = Math.min(from, 2 + memory(tl)), n = Math.max(1, Math.round((to - from + pre) * RATE)), ctx = new OfflineAudioContext(2, n, RATE), master = ctx.createGain(); master.gain.value = gain; master.connect(ctx.destination); const fps = fpsOf(tl), a = from - pre
  await deskReady(ctx, tl); const D = desk(ctx, master, tl, a * fps, 0, to * fps + 1, o)
  for (const t of tl.tracks) if (t.kind === 'audio') { const b = D.tracks.get(t.id)!, s = duckCurve(p, tl, t, peaks, Math.floor(a * fps), Math.ceil(to * fps) + 1); if (s) { if (s.length > 1) b.duck.setValueCurveAtTime(s, 0, Math.min((s.length - 1) / fps, n / RATE)) } }
  for (const c of audible(tl)) {
    if (keep && !keep.has(c.track)) continue; const s = toSec(tl, c.start), e = toSec(tl, clipEnd(c)); if (e <= a || s >= to) continue; const m = soundOf(p, c)!, st = Math.max(s, a), en = Math.min(e, to), f0 = (st - s) * fps, len = Math.round((en - st) * RATE)
    if (len < 1) continue; const d = await load(c, m, Math.max(0, Math.round(pcmTime(tl, c, m, f0) * RATE)), len); const nf = d.length / 2; if (nf < 1) continue; const buf = ctx.createBuffer(2, nf, RATE), L = buf.getChannelData(0), R = buf.getChannelData(1); for (let i = 0; i < nf; i++) { L[i] = d[i * 2]; R[i] = d[i * 2 + 1] }
    const x = clipStrip(ctx, D.tracks.get(c.track)!.input, tl, c, f0, st - a), q = ctx.createBufferSource(); q.buffer = buf; q.connect(x.input); q.start(st - a)
  }
  const r = await ctx.startRendering(), k = Math.round(pre * RATE); return [r.getChannelData(0).slice(k), r.getChannelData(1).slice(k)]
}
/** Mixe un sous-montage entier, minute par minute : `sink` reçoit la stéréo entrelacée. Rend ses crêtes par centième de seconde. */
export async function nestMix(p: Project, id: string, load: (c: Clip, m: Media, at: number, n: number) => Promise<Float32Array>, peaks: Map<string, Uint8Array>, sink: (b: Float32Array, at: number) => Promise<unknown> | unknown): Promise<Uint8Array> {
  const tl = p.timelines[id], D = toSec(tl, lastFrame(tl)), pk = new Uint8Array(Math.ceil(D * 100) + 1)
  for (let t = 0; t < D - 1e-6; t += 60) {
    const [L, R] = await mixdown(p, tl, t, Math.min(D, t + 60), load, peaks), k = Math.round(t * RATE), o = new Float32Array(L.length * 2)
    for (let i = 0; i < L.length; i++) { o[i * 2] = L[i]; o[i * 2 + 1] = R[i]; const v = Math.min(255, Math.round(Math.sqrt(Math.max(Math.abs(L[i]), Math.abs(R[i]))) * 255)), j = Math.floor((k + i) / 480); if (v > pk[j]) pk[j] = v } await sink(o, k)
  } return pk
}
