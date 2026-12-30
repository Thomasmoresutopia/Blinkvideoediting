// Voix de Contrechamp : chaque phrase est synthétisée pendant que la précédente se dit, et se tait dès qu'on parle.
import { call } from '../app/native'
import { get, set } from '../app/store'
let ctx: AudioContext | undefined, out: GainNode | undefined, buf = '', said = '', last = '', turn = 0, chain: Promise<void> = Promise.resolve(), left = 0, at = 0; const live = new Set<AudioBufferSourceNode>(), ends = new Set<() => void>()
const audio = () => { if (!ctx) { ctx = new AudioContext({ latencyHint: 'interactive' }); out = ctx.createGain(); out.connect(ctx.destination) } void ctx.resume(); return { ctx, out: out! } }
const clean = (s: string) => s.replace(/```[\s\S]*?```/g, '').replace(/^\s*[-*•] /gm, '').replace(/[*_`#>]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim()
/** Ce que l'oreille attend et que l'écrit ne dit pas. */
export const spoken = (s: string) => clean(s).replace(/(\d)[\s\u202f]?%/g, '$1 pour cent').replace(/([-−–])\s?(\d+(?:,\d+)?)\s?dB/g, 'moins $2 décibels').replace(/(\d)\s?dB/g, '$1 décibels').replace(/(^|\s)[-−–](\d)/g, '$1moins $2').replace(/(\d)\s?i\/s/g, '$1 images par seconde').replace(/\b(\d{1,2}):(\d{2}):(\d{2}):(\d{2})\b/g, (_, h, m, s) => `${+h ? `${+h} heure ` : ''}${+m ? `${+m} minute${+m > 1 ? 's' : ''} ` : ''}${+s} seconde${+s > 1 ? 's' : ''}`).replace(/\b0?(\d{1,2}):(\d{2})\b/g, (_, m, s) => `${+m ? `${+m} minute${+m > 1 ? 's' : ''} ` : ''}${+s}`).replace(/\bH\.?264\b/g, 'H 264').replace(/\bLUFS\b/g, 'loufs').replace(/\b(MP4|DCP|EDL)\b/g, m => [...m].join(' ')).replace(/(\d)\.(\d)/g, '$1,$2').trim()
const done = (id: number) => { if (id !== turn) return; if (!--left) { said = ''; set(s => ({ voice: { ...s.voice, saying: undefined, speechPending: false } })); ends.forEach(f => f()) } }
function system(s: string, id: number) { if (!('speechSynthesis' in window)) { done(id); return } const u = new SpeechSynthesisUtterance(s), lang = get().settings.language || 'fr', vs = speechSynthesis.getVoices(), v = vs.find(x => x.name === get().settings.voice) ?? vs.find(x => x.lang.startsWith(lang) && x.localService) ?? vs.find(x => x.lang.startsWith(lang)); if (!vs.length) { done(id); return } if (v) u.voice = v; u.lang = v?.lang ?? lang; u.rate = 1.08; u.onend = u.onerror = () => done(id); speechSynthesis.speak(u) }
function push(t: string) {
  const s = spoken(t); if (!/[\p{L}\p{N}]/u.test(s)) return; const id = turn, st = get().settings; left++; if (left === 1) set(q => ({ voice: { ...q.voice, speechPending: true } })); said = (said + ' ' + s).slice(-600); last = clean(t)
  const made = call<{ wav: Float32Array; rate: number } | null>('voice.do', 'say', { text: s, voice: st.mouth || 'F1', speed: st.pace || 1.1 }).catch(() => null)
  chain = chain.then(async () => {
    const r = await made; if (id !== turn) return; set(q => ({ voice: { ...q.voice, saying: clean(t) } })); if (!r) { system(s, id); return } if (!r.wav.length) { done(id); return }
    const a = audio(), b = a.ctx.createBuffer(1, r.wav.length, r.rate); b.copyToChannel(new Float32Array(r.wav), 0); const q = a.ctx.createBufferSource(); q.buffer = b; q.connect(a.out); at = Math.max(a.ctx.currentTime + 0.02, at); q.start(at); at += b.duration + 0.06; live.add(q); q.onended = () => { live.delete(q); done(id) }
  })
}
/** Une coupure concerne aussi les phrases qui arriveront après le clic. */
export function beginReply() {
  if (get().voice.replyMuted) set(s => ({voice: {...s.voice, replyMuted: false}}))
}
export function silenceReply() {
  set(s => ({voice: {...s.voice, replyMuted: true}}))
  hush()
}

/** Réponse de l'agent, au fil de l'eau : une phrase part dès qu'elle est complète. */
export function speakChunk(t: string) { if (get().voice.replyMuted || !get().settings.speak) return; buf += t; let m; while ((m = buf.match(/^([\s\S]*?[.!?…:]["»]?)(\s+)/))) { push(m[1]); buf = buf.slice(m[0].length) } }
export function speakEnd() { if (!get().voice.replyMuted && get().settings.speak && buf.trim()) push(buf); buf = '' }
/** Phrase de l'application elle-même. `always` : on l'a demandée, elle se dit même voix coupée. */
export function say(t: string, always = false) { if (always || get().settings.speak) push(t) }
export function hush() { const was = left > 0; buf = ''; said = ''; left = 0; at = 0; turn++; chain = Promise.resolve(); for (const q of live) try { q.stop() } catch { /* pas commencé */ } live.clear(); if ('speechSynthesis' in window) speechSynthesis.cancel(); if (was) { set(s => ({ voice: { ...s.voice, saying: undefined, speechPending: false } })); ends.forEach(f => f()) } lower(false) }
/** Baisse la voix le temps de savoir si quelqu'un parle vraiment. */
export const lower = (on: boolean) => { if (ctx) out!.gain.setTargetAtTime(on ? 0.15 : 1, ctx.currentTime, 0.03) }
export const isSpeaking = () => left > 0, saying = () => said, lastSaid = () => last, onQuiet = (f: () => void) => { ends.add(f); return () => { ends.delete(f) } }
/** Petits sons : entendu, compris, refusé, en veille. */
export function chime(k: 'wake' | 'ok' | 'no' | 'sleep') {
  const a = audio(), t = a.ctx.currentTime + 0.01; for (const [f, d, l] of { wake: [[660, 0, 0.09], [990, 0.08, 0.16]], ok: [[880, 0, 0.07]], no: [[330, 0, 0.1], [262, 0.1, 0.18]], sleep: [[660, 0, 0.12], [440, 0.12, 0.22]] }[k]) { const o = a.ctx.createOscillator(), g = a.ctx.createGain(); o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(k === 'ok' ? 0.035 : 0.07, t + d + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + d + l); o.connect(g).connect(a.ctx.destination); o.start(t + d); o.stop(t + d + l + 0.02) }
}
