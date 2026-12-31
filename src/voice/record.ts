// Enregistrer une voix sur le film : voix off, ou réplique redite (postsynchronisation). Le micro passe par la même horloge que le film, la prise tombe donc à sa place.
import { call } from '../app/native'
import { player } from '../app/player'
import { addMedia, commit, get, play, seek, set, tlOf, useStore } from '../app/store'
import type { Media } from '../core/types'
import { clipEnd, duration, fpsOf, uid } from '../core/util'
import { tailCut } from '../core/post'

export interface Ask { /** Image du film où la voix commence. */ from: number; to?: number; kind: 'voix' | 'doublage'; /** Réplique d'origine, coupée après une bonne prise. */ clip?: string; /** Texte à lire, affiché en grand. */ text?: string; /** Le film s'entend pendant la prise : au casque seulement. */ monitor?: boolean; /** Prises enchaînées sans rien redire. */ loops?: number; group?: string; by?: 'agent' | 'voice' | 'user'; order?: string }
export interface Take { media: string; name: string; clip?: string; n: number; duration_s: number; peak_db: number; /** Retard du micro et des haut-parleurs, déduit. */ lag_ms: number; note?: string }
const PROC = `registerProcessor('prise-son',class extends AudioWorkletProcessor{process(i){const c=i[0][0];if(c)this.port.postMessage([currentFrame,c.slice()]);return true}})`, RATE = 48000, LEAD = 3
let ended: ((how: 'voix' | 'main') => void) | null = null, last: Ask | null = null
export const recording = () => !!get().rec, lastAsk = () => last
/** Arrête la prise. « voix » : le mot « stop » est dans l'enregistrement, on l'en retire. */
export const finish = (how: 'voix' | 'main' = 'main') => ended?.(how)
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

/** Une prise, ou plusieurs à la suite. */
export async function record(o: Ask, signal?: AbortSignal): Promise<Take[]> {
  if (get().rec) throw new Error('Un enregistrement est déjà en cours.'); last = o; const out: Take[] = [], n = Math.max(1, Math.min(20, o.loops ?? 1)); last.group = o.group ??= uid('pr')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } }).catch(e => { throw new Error(e.name === 'NotFoundError' ? 'Aucun micro détecté.' : 'Le micro est refusé.') })
  try { for (let i = 0; i < n; i++) { const t = await take(o, stream, signal); if (t === null) break; out.push(t); if (stopAll) break } } finally { stream.getTracks().forEach(t => t.stop()); set({ rec: null }); player.audio.quiet(false); stopAll = false }
  if (!out.length) throw new Error(signal?.aborted ? 'Annulé' : 'Je n’ai entendu aucune voix pendant la prise.'); return out
}
let stopAll = false
async function take(o: Ask, stream: MediaStream, signal?: AbortSignal): Promise<Take | null> {
  const A = player.audio, ctx = A.ctx, tl = tlOf(), fps = fpsOf(tl), D = duration(tl), film = D > 0 && o.from < D - 1, start = film ? Math.max(0, o.from - Math.round(LEAD * fps)) : o.from, still = film ? LEAD - (o.from - start) / fps : LEAD; await ctx.resume()
  const w = A as any; if (!w.prise) { await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([PROC], { type: 'text/javascript' }))); w.prise = true }
  const src = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, 'prise-son', { numberOfOutputs: 0 }), parts: Float32Array[] = [], lags: number[] = []; let first = -1, peak = 0, shown = 0
  node.port.onmessage = e => { const [f, c] = e.data as [number, Float32Array]; if (first < 0) first = f; parts.push(c); for (const v of c) if (Math.abs(v) > peak) peak = Math.abs(v); const t = performance.now(); if (t - shown > 60) { shown = t; let m = 0; for (const v of c) m = Math.max(m, Math.abs(v)); const r = get().rec; if (r) set({ rec: { ...r, level: m } }) } }; src.connect(node)
  if (get().playing) play(false); if (film) seek(start); A.quiet(!o.monitor); set({ rec: { state: 'compte', from: o.from, to: o.to, text: o.text, kind: o.kind, level: 0 } })
  // Trois coups, une seconde entre chacun ; la voix part sur le quatrième, muet.
  const t0 = ctx.currentTime + 0.25; for (let i = 0; i < LEAD; i++) { const q = ctx.createOscillator(), g = ctx.createGain(), t = t0 + i; q.frequency.value = 1000; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12, t + 0.004); g.gain.setValueAtTime(0.12, t + 0.07); g.gain.linearRampToValueAtTime(0, t + 0.08); q.connect(g).connect(ctx.destination); q.start(t); q.stop(t + 0.1) }
  let how: 'voix' | 'main' | 'fin' = 'fin'; const go = new Promise<void>(ok => {
    let rolled = false, un = () => {}; const end = (h: typeof how) => { how = h; ended = null; clearInterval(id); un(); signal?.removeEventListener('abort', stop); ok() }, stop = () => end('main'); ended = h => { stopAll = true; end(h) }; signal?.addEventListener('abort', stop)
    const id = setInterval(() => {
      lags.push(ctx.outputLatency || 0)
      const now = ctx.currentTime, r = get().rec; if (film && !rolled && now >= t0 + still - 0.12) { rolled = true; play(true); un = useStore.subscribe((s, p) => { if (p.playing && !s.playing && s.playhead < duration(tlOf(s)) - 2) { stopAll = true; end('main') } }) }
      const at = film && rolled ? A.when(o.from) : t0 + LEAD; if (r?.state === 'compte' && now >= at) set({ rec: { ...r, state: 'prise' } }); if (o.to !== undefined && now >= at + (o.to - o.from) / fps + 0.35) end('fin')
    }, 15)
  }); await go; await wait(60); const at = film ? A.when(o.from) : t0 + LEAD; src.disconnect(); node.port.onmessage = null; node.disconnect(); if (get().playing) play(false)
  // Le son arrive en retard de ce que mettent le micro et les haut-parleurs (mesure médiane sur la prise, l'instantanée varie) ; l'image, elle, attend déjà ces derniers.
  const late = (stream.getAudioTracks()[0].getSettings() as any).latency ?? 0.01, lag = late + (lags.sort((a, b) => a - b)[lags.length >> 1] ?? 0), skip = Math.max(0, Math.round((at + lag) * RATE) - first), all = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); { let i = 0; for (const p of parts) { all.set(p, i); i += p.length } }
  let pcm = all.subarray(Math.min(all.length, skip)); if ((how as string) === 'voix') pcm = pcm.subarray(0, tailCut(pcm, RATE)); peak = 0; for (const v of pcm) if (Math.abs(v) > peak) peak = Math.abs(v)
  if (signal?.aborted || pcm.length < RATE * 0.2 || peak < 0.004) return null
  const k = Object.values(get().project.media).filter(m => m.take?.group === o.group).length + 1, serie = new Set(Object.values(get().project.media).flatMap(m => m.take && m.take.group !== o.group ? [m.take.group] : [])).size + 1, name = `${o.kind === 'doublage' ? 'Doublage' : 'Voix off'} ${serie}, prise ${k}`
  const m = await call<Media>('take.save', new Float32Array(pcm), RATE, name); m.take = { group: o.group!, n: k }; addMedia(m)
  const t = tlOf(), track = o.kind === 'doublage' ? 'Doublage' : 'Voix off', cs: [string, any][] = []; if (!t.tracks.some(x => x.name === track)) cs.push(['add_track', { kind: 'audio', name: track }], ['update_track', { track, role: 'dialogue' }])
  const old = Object.values(t.clips).find(c => c.media && get().project.media[c.media]?.take?.group === o.group); if (old) cs.push(['delete_clips', { clips: [old.id] }]); cs.push(['add_clips', { clips: [{ media: m.id, at: o.from, track, hp: 80 }] }]); if (o.kind === 'doublage' && o.clip && t.clips[o.clip]) cs.push(['update_clips', { clips: [o.clip], audio: { mute: true } }])
  const r = commit(cs, { by: o.by ?? 'voice', order: o.order, label: name, select: false }) as any[], clip = r?.flatMap((x: any) => x?.clips ?? []).find((x: any) => x?.track === track)?.id
  const db = 20 * Math.log10(peak); return { media: m.id, name, clip, n: k, duration_s: +(pcm.length / RATE).toFixed(2), peak_db: +db.toFixed(1), lag_ms: +(lag * 1000).toFixed(1), ...(db > -0.3 ? { note: 'Le micro a saturé : éloignez-vous ou baissez son niveau, puis refaites la prise.' } : db < -36 ? { note: 'La voix est très faible : rapprochez-vous du micro.' } : {}) }
}
/** Où commencer quand on dit seulement « enregistre » : le passage marqué, sinon la tête de lecture. */
export function here(kind: Ask['kind']): Ask {
  const s = get(), tl = tlOf(); if (kind === 'doublage') { const v = new Set(tl.tracks.filter(t => t.kind === 'video').map(t => t.id)), a = Object.values(tl.clips).filter(c => !v.has(c.track) && c.media && c.start <= s.playhead && clipEnd(c) > s.playhead), c = a.find(c => c.link) ?? a[0]; if (!c && !s.inOut) throw new Error('Il n’y a pas de réplique à cet endroit. Placez-vous sur le plan à doubler.'); return { kind, from: s.inOut?.[0] ?? c.start, to: s.inOut?.[1] ?? clipEnd(c), clip: c?.id } }
  return { kind, from: s.inOut?.[0] ?? s.playhead, to: s.inOut?.[1] }
}
