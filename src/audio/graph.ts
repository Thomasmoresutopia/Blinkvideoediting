// Graphe sonore commun à la lecture (AudioContext) et à l'export (OfflineAudioContext).
import type { Clip, Media, Project, Timeline, Track } from '../core/types'
import { gainAt } from '../core/ops'
import { at, clipEnd, fpsOf, group, lane, lastFrame, speedOf, toSec } from '../core/util'

export const RATE = 48000
export interface PcmSpec { key: string; media: Media; speed: number; denoise: number }
/** Le son étiré (hauteur préservée) ou débruité est préparé une fois, puis lu de la même façon partout. */
export function pcmSpec(p: Project, c: Clip): PcmSpec { const m = p.media[c.media!], s = +speedOf(c).toFixed(4), d = +(c.audio?.denoise ?? 0).toFixed(2); return { key: `${m.id}|${s}|${d}`, media: m, speed: s, denoise: d } }
export function pcmFilter(speed: number, denoise: number): string | undefined {
  const f: string[] = []; if (denoise > 0) f.push(`highpass=f=60,afftdn=nr=${(6 + denoise * 24).toFixed(1)}:nf=-38:tn=1`)
  let s = Math.abs(speed); while (s > 2) { f.push('atempo=2'); s /= 2 } while (s < 0.5 && s > 0) { f.push('atempo=0.5'); s *= 2 } if (Math.abs(s - 1) > 1e-4) f.push(`atempo=${s.toFixed(5)}`); if (speed < 0) f.push('areverse'); return f.length ? f.join(',') : undefined
}
/** Position dans le PCM préparé (s) pour l'image locale f. */
export function pcmTime(tl: Timeline, c: Clip, m: Media, f: number) { const s = speedOf(c), d = toSec(tl, f); return s >= 0 ? c.in / (s || 1) + d : (m.duration - (c.in + toSec(tl, c.dur) * -s)) / -s + d }

export const audible = (tl: Timeline): Clip[] => { const as = tl.tracks.filter(t => t.kind === 'audio'), solo = as.some(t => t.solo); return as.filter(t => !t.mute && (!solo || t.solo)).flatMap(t => lane(tl, t.id).filter(c => c.on !== false && c.media && speedOf(c) !== 0 && !c.audio?.mute)) }

const compMakeup = (T: number, R: number) => 0.6 * (T - T / R) // compense le gain automatique de DynamicsCompressorNode
export interface Strip { input: AudioNode; output: GainNode; dispose: () => void }
export function trackBus(ctx: BaseAudioContext, dest: AudioNode, t: Track) { const g = ctx.createGain(), d = ctx.createGain(), p = ctx.createStereoPanner(); g.gain.value = 10 ** ((t.gain ?? 0) / 20); p.pan.value = t.pan ?? 0; d.connect(g).connect(p).connect(dest); return { input: d, duck: d.gain, update: (n: Track) => { g.gain.value = 10 ** ((n.gain ?? 0) / 20); p.pan.value = n.pan ?? 0 }, dispose: () => { d.disconnect(); g.disconnect(); p.disconnect() } } }
/** Tranche d'un plan. t0 : instant du contexte où commence l'image locale f0. */
export function clipStrip(ctx: BaseAudioContext, dest: AudioNode, tl: Timeline, c: Clip, f0: number, t0: number): Strip {
  const a = c.audio ?? {}, g = ctx.createGain(), nodes: AudioNode[] = [], fps = fpsOf(tl); let head: AudioNode | null = null, tail: AudioNode | null = null
  const add = (n: AudioNode) => { nodes.push(n); if (tail) tail.connect(n); else head = n; tail = n }
  const eq = (type: BiquadFilterType, f: number, gain: number, q = 0.7) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.gain.value = gain; b.Q.value = q; add(b) }
  if (a.hp) eq('highpass', a.hp, 0); if (a.low) eq('lowshelf', 140, a.low); if (a.mid) eq('peaking', 2200, a.mid, 0.8); if (a.high) eq('highshelf', 7500, a.high)
  if (a.comp) { const k = ctx.createDynamicsCompressor(), T = -12 - a.comp * 20, R = 1.5 + a.comp * 4.5; k.threshold.value = T; k.ratio.value = R; k.knee.value = 8; k.attack.value = 0.006; k.release.value = 0.16; add(k); const m = ctx.createGain(); m.gain.value = 10 ** ((compMakeup(T, R) + a.comp * 5) / 20); add(m) }
  add(g); const end = c.dur, step = 1, still = typeof (a.gain ?? 0) === 'number'
  g.gain.setValueAtTime(gainAt(c, f0), t0)
  const pts: number[] = []; if (still) { for (let f = 0; f <= (a.fadeIn ?? 0); f += step) pts.push(f); for (let f = Math.max(0, end - (a.fadeOut ?? 0)); f <= end && a.fadeOut; f += step) pts.push(f) } else for (let f = Math.max(0, Math.ceil(f0)); f <= Math.min(end, f0 + 3600 * fps); f += step) pts.push(f)
  let prev = -1; for (const f of pts) if (f > f0 && f !== prev) { g.gain.linearRampToValueAtTime(gainAt(c, f), t0 + (f - f0) / fps); prev = f }
  let out: AudioNode = g; if (a.pan !== undefined && at(a.pan, 0, 0) !== 0 || typeof a.pan === 'object') { const p = ctx.createStereoPanner(); p.pan.setValueAtTime(at(a.pan, f0, 0), t0); if (typeof a.pan === 'object') for (let f = Math.ceil(f0); f < end; f += 4) p.pan.linearRampToValueAtTime(at(a.pan, f, 0), t0 + (f - f0) / fps); nodes.push(p); g.connect(p); out = p }
  out.connect(dest); return { input: head!, output: g, dispose: () => nodes.forEach(n => n.disconnect()) }
}
/** Courbe d'abaissement automatique : la piste s'efface quand un son synchrone (dialogue) dépasse le seuil. Une valeur par image de [from, to[ ; quatre secondes d'élan suffisent pour que le résultat ne dépende pas du découpage. */
export function duckCurve(p: Project, tl: Timeline, t: Track, peaks: Map<string, Uint8Array>, from = 0, to = lastFrame(tl) + 1): Float32Array | null {
  if (!t.duck) return null; const fps = fpsOf(tl), lead = Math.min(from, Math.round(fps * 4)), z = from - lead, pre = Math.round(fps * 0.2), n = Math.max(0, to - z + pre), on = new Uint8Array(n)
  for (const c of audible(tl)) { if (c.track === t.id || clipEnd(c) <= z || c.start >= z + n || group(tl, c).length < 2 && !p.media[c.media!].transcript) continue; const pk = peaks.get(c.media!); if (!pk) continue; const s = Math.abs(speedOf(c)); for (let f = Math.max(0, z - c.start), e = Math.min(c.dur, z + n - c.start); f < e; f++) { const i = Math.floor((c.in + toSec(tl, f) * s) * 100); let m = 0; for (let k = 0; k < 4; k++) m = Math.max(m, pk[i + k] ?? 0); if ((m / 255) ** 2 > 0.022) on[c.start + f - z] = 1 } }
  const hold = Math.round(fps * 0.45), w = new Uint8Array(n); for (let i = 0; i < n; i++) if (on[i]) for (let k = -pre; k <= hold; k++) if (i + k >= 0 && i + k < n) w[i + k] = 1
  const o = new Float32Array(n), g = 10 ** (t.duck / 20), A = 1 - Math.exp(-1 / (fps * 0.1)), R = 1 - Math.exp(-1 / (fps * 0.35)); let v = 1; for (let i = 0; i < n; i++) { const target = w[i] ? g : 1; v += (target - v) * (target < v ? A : R); o[i] = v } return o.subarray(lead, Math.max(lead, n - pre))
}
/** Mixage hors ligne d'un segment [from, to[ en secondes. */
export async function mixdown(p: Project, tl: Timeline, from: number, to: number, load: (c: Clip, m: Media, at: number, n: number) => Promise<Float32Array>, peaks: Map<string, Uint8Array>, gain = 1, /** Pistes à garder ; les baisses automatiques tiennent compte de toutes. */ keep?: Set<string>): Promise<[Float32Array, Float32Array]> {
  const pre = Math.min(from, 2), n = Math.max(1, Math.round((to - from + pre) * RATE)), ctx = new OfflineAudioContext(2, n, RATE), master = ctx.createGain(); master.gain.value = gain; master.connect(ctx.destination); const fps = fpsOf(tl), a = from - pre, buses = new Map<string, ReturnType<typeof trackBus>>()
  for (const t of tl.tracks) if (t.kind === 'audio') { const b = trackBus(ctx, master, t), s = duckCurve(p, tl, t, peaks, Math.floor(a * fps), Math.ceil(to * fps) + 1); if (s) { if (s.length > 1) b.duck.setValueCurveAtTime(s, 0, Math.min((s.length - 1) / fps, n / RATE)) } buses.set(t.id, b) }
  for (const c of audible(tl)) {
    if (keep && !keep.has(c.track)) continue; const s = toSec(tl, c.start), e = toSec(tl, clipEnd(c)); if (e <= a || s >= to) continue; const m = p.media[c.media!], st = Math.max(s, a), en = Math.min(e, to), f0 = (st - s) * fps, len = Math.round((en - st) * RATE)
    if (len < 1) continue; const d = await load(c, m, Math.max(0, Math.round(pcmTime(tl, c, m, f0) * RATE)), len); const nf = d.length / 2; if (nf < 1) continue; const buf = ctx.createBuffer(2, nf, RATE), L = buf.getChannelData(0), R = buf.getChannelData(1); for (let i = 0; i < nf; i++) { L[i] = d[i * 2]; R[i] = d[i * 2 + 1] }
    const x = clipStrip(ctx, buses.get(c.track)!.input, tl, c, f0, st - a), q = ctx.createBufferSource(); q.buffer = buf; q.connect(x.input); q.start(st - a)
  }
  const r = await ctx.startRendering(), k = Math.round(pre * RATE); return [r.getChannelData(0).slice(k), r.getChannelData(1).slice(k)]
}
