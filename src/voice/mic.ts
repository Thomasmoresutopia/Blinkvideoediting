// La conversation à voix haute : le micro, à qui l'on parle, ce qui s'exécute tout de suite, ce qui part à l'agent. L'audio reste sur la machine.
import { ask, cancelAgent } from '../agent/session'
import { call, native } from '../app/native'
import { player } from '../app/player'
import { get, set, tlOf, toast, useStore } from '../app/store'
import { carryAsk } from '../app/orders'
import { fpsOf } from '../core/util'
import { called } from './grammar'
import { decide, type Scene } from './turn'
import { run, voiceSet } from './reflex'
import { chime, hush, isSpeaking, lower, onQuiet, say, saying, speakEnd } from './speech'
const RATE = 16000, FR = 512, OPEN = 15000
const PROC = `registerProcessor('prise',class extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(${FR});this.n=0}process(i){const c=i[0][0];if(c)for(const v of c){this.b[this.n++]=v;if(this.n===${FR}){this.port.postMessage(this.b.slice());this.n=0}}return true}})`
let ctx: AudioContext | null = null, stream: MediaStream | null = null, hold = false, free = false, opening: Promise<boolean> | null = null, shut: any, until = 0, hinted = 0, fade: any
const V = (x: any) => set(s => ({ voice: { ...s.voice, ...x } })), doing = (fn: string, a: any = {}) => call('voice.do', fn, a).catch(() => {})
async function openMic(quiet = false) {
  if (ctx) return true; return opening ??= (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); ctx = new AudioContext({ sampleRate: RATE }); await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([PROC], { type: 'text/javascript' })))
      const n = new AudioWorkletNode(ctx, 'prise'); ctx.createMediaStreamSource(stream).connect(n); n.port.onmessage = e => frame(e.data); V({ error: undefined })
      // Casque débranché, micro changé : on reprend sur ce qui reste.
      stream.getAudioTracks()[0].onended = () => { closeMic(); if (free) setTimeout(() => { if (free && !ctx) void openMic(true).then(idle) }, 1200) }; return true
    } catch (e: any) { V({ state: 'off', error: e.name === 'NotAllowedError' ? 'Le micro est refusé. Autorisez Contrechamp dans les réglages de confidentialité du système.' : e.name === 'NotFoundError' ? 'Aucun micro détecté. Branchez-en un, l’écoute reprendra seule.' : e.message }); if (!quiet) toast(get().voice.error!, true); return false } finally { opening = null }
  })()
}
function closeMic() { stream?.getTracks().forEach(t => { t.onended = null; t.stop() }); void ctx?.close(); ctx = null; stream = null }
navigator.mediaDevices?.addEventListener('devicechange', () => { if (free && !ctx) void openMic(true).then(ok => { if (ok) idle() }) })
let shown = 0
/** 32 ms de son, du micro ou d'un essai. */
export function frame(f: Float32Array) { if (!hold && !free) return; native.frame(f); const t = performance.now(); if (t - shown > 60) { shown = t; let e = 0; for (const v of f) e += v * v; V({ level: Math.min(1, Math.sqrt(e / f.length) * 9) }) } }
const idle = () => { V({ state: hold ? 'hear' : free ? 'listen' : 'off', level: 0 }) }
/** La conversation reste ouverte quelques secondes : inutile de rappeler l'application à chaque phrase. */
function extend(ms = OPEN) { until = Date.now() + ms; V({ open: true }); clearTimeout(fade); fade = setTimeout(() => V({ open: false }), ms) }
const scene = (held: boolean): Scene => { const s = get(); return { held, always: s.settings.call === 'tout', open: Date.now() < until, playing: s.playing, busy: s.agent.state === 'busy' || s.turns.some(t => t.status === 'queued'), speaking: isSpeaking(), recording: !!s.rec, asking: s.asks[0]?.kind ?? null, said: saying() } }
let before: Scene | null = null

native?.on.voice((e: any) => {
  if (e.on === 'gone') { const was = free; free = false; V({ state: 'off', ears: 'no' }); if (was) void handsFree(true); return }
  if (e.on === 'start') { before = scene(hold); lower(true); if (!before.playing) player?.audio.duck(true); V({ state: 'hear', partial: undefined, at: Math.max(0, get().playhead - Math.round(fpsOf(tlOf()) * 0.25)) }); return }
  // Un vrai mot, adressé à l'application : la voix se tait.
  if (e.on === 'partial') { V({ partial: e.text }); const to = decide(e.text, scene(hold)).do; if (to !== 'none' && to !== 'unaddressed') { if (isSpeaking()) hush(); player?.audio.duck(true) } return }
  player?.audio.duck(false); lower(false); if (e.on === 'none') { V({ partial: undefined }); if (before?.held && !free) toast('Je n’ai rien entendu.'); idle(); return }
  void heard(e.text, e.held, before ? { ...scene(e.held), open: before.open || Date.now() < until, speaking: before.speaking || isSpeaking(), said: before.said || saying(), playing: before.playing } : undefined)
})
/** Une phrase entendue. Exporté pour les essais. */
export async function heard(text: string, held = false, sc = scene(held)) {
  const a = decide(text, sc), c = called(text), shownAs = c.on ? c.rest ? `Contrechamp, ${c.rest[0].toLowerCase()}${c.rest.slice(1)}` : 'Contrechamp' : text, note = (act: string, order?: string) => V({ last: { text: shownAs, act, at: Date.now(), order }, partial: undefined }); idle()
  if (a.do === 'none') { note(''); return }
  if (a.do === 'unaddressed') { note('ignoré'); if (!get().playing && Date.now() - hinted > 60000) { hinted = Date.now(); toast('Dites « Contrechamp », puis votre demande.') } return }
  hush()
  if (a.do === 'wake') { extend(); chime('wake'); note('à l’écoute'); return }
  if (a.do === 'answer') { const q = get().asks[0]; if (!q) return; const o = q.options, pick = a.pick ? o[a.pick < 0 ? o.length - 1 : a.pick - 1] : a.yes ? o.find(x => x.kind === 'allow_once') ?? o.find(x => x.kind.startsWith('allow')) : o.find(x => x.kind.startsWith('reject')); extend(); chime(a.yes === false ? 'no' : 'ok'); note(pick?.name ?? 'Refusé'); q.answer?.(pick?.id ?? null); return }
  if (a.do === 'order') {
    if (a.hit.id === 'sleep') { note('en veille'); chime('sleep'); until = 0; V({ open: false }); if (get().settings.call === 'tout') await voiceSet({ call: 'nom' }); toast('En veille. Dites « Contrechamp » pour me rappeler.'); return }
    const r = await run(a.hit, a.text); if (r?.gone) return; if (r) { note(r.text, r.order); extend(); toast(r.text, r.bad); if (r.say) say(r.say, true); else if (r.bad) { chime('no'); if (!get().playing) say(r.text) } else if (!get().playing && !['stop', 'hush'].includes(a.hit.id)) chime('ok'); return }
  }
  extend(); if (a.do === 'correct') { cancelAgent(); speakEnd(); hush() } else if (get().agent.state === 'busy') say('Noté, je le fais ensuite.'); else chime('ok')
  const t = 'text' in a ? a.text : text, act = a.do === 'correct' ? 'correction' : 'à l’agent', id = ask(t[0].toUpperCase() + t.slice(1), true); note(act, id && carryAsk(t.replace(/[ .!…]+$/, ''), act, id))
}
/** L'écoute a besoin de son modèle : il se télécharge une fois, puis tout se passe sans réseau. */
async function ears(): Promise<boolean> {
  const s = await call('voice.state'); if (s.open) { V({ ears: 'yes' }); return true } V({ ears: s.ears ? 'yes' : 'wait' }); try { await call('voice.ears'); V({ ears: 'yes' }); void doing('words', { words: words() }); return true } catch (e: any) { V({ ears: 'no', error: `L’écoute n’est pas prête. ${e.message}` }); return false }
}
/** Noms propres au projet : personnages, lieux et plans se reconnaissent mieux. */
function words() { const p = get().project, tl = tlOf(), l = [...tl.tracks.map(t => t.name), ...Object.values(p.media).flatMap(m => [...(m.tags ?? []), m.name.replace(/\.\w+$/, '')]), ...Object.values(tl.clips).map(c => c.name), ...p.looks.map(k => k.name)]; return [...new Set(l.map(s => s.replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim()).filter(s => /^[\p{L} '’]{4,40}$/u.test(s)))].slice(0, 150) }
let wt: any; useStore.subscribe((s, o) => { if ((free || hold) && (s.project.media !== o.project.media || tlOf(s).tracks !== tlOf(o).tracks)) { clearTimeout(wt); wt = setTimeout(() => void doing('words', { words: words() }), 4000) } })
export async function talk(on: boolean) {
  if (on) { if (hold) return; hold = true; clearTimeout(shut); V({ state: 'hear', error: undefined }); const ok = await openMic(); if (!ok || !(await ears())) { hold = false; idle(); return } if (!hold) return; hush(); void doing('hold', { on: true }) }
  else { if (!hold) return; await new Promise(r => setTimeout(r, 150)); hold = false; void doing('hold', { on: false }); V({ state: 'think', level: 0 }); if (!free) shut = setTimeout(() => { if (!free && !hold) { closeMic(); idle() } }, 20000) }
}
export async function handsFree(on: boolean, quiet = false) {
  if (!on) { free = false; until = 0; V({ open: false }); void doing('open', { on: false }); if (!hold) closeMic(); idle(); await voiceSet({ handsFree: false }); return }
  if (!get().settings.handsFree) await voiceSet({ handsFree: true }); if (!(await ears())) return; if (!get().settings.handsFree) return; free = true; if (!(await openMic(quiet))) { return } await doing('open', { on: true }); idle()
}
/** Premier lancement : l'écoute et la voix se préparent seules, puis l'application se présente. */
export async function wakeUp() {
  const s = get().settings, v = await call('voice.state').catch(() => null); if (!v) return; const mouth = v.speaks && s.speak && (v.mouth || s.handsFree) ? call('voice.mouth').catch(() => {}) : null
  if (!s.handsFree) return; await handsFree(true, true); await mouth; if (free && !s.heard) { void voiceSet({ heard: true }); hello() }
}
addEventListener('online', () => { if (get().settings.handsFree && !free) void handsFree(true, true) })
const hello = () => { extend(30000); say('Bonjour. Je suis Contrechamp, et je vous écoute. Appelez-moi par mon nom, puis demandez ce que vous voulez. Pour des exemples, dites : Contrechamp, aide.') }
export const isFree = () => free
// La question posée par l'agent se dit, avec son prix ; la réponse aussi.
useStore.subscribe((s, o) => { const q = s.asks[0]; if (!q || q === o.asks[0] || !free && !s.turns.some(t => t.voice && t.status === 'run')) return; speakEnd(); say(q.kind === 'spend' ? `Cette génération est payante. ${q.title}. ${q.detail} Vous acceptez ?` : `J’ai besoin de votre accord. ${q.title}. Vous acceptez ?`, true); extend(45000) })
useStore.subscribe((s, o) => { if (s.playing !== o.playing) void doing('loud', { on: s.playing || isSpeaking() }); if (s.voice.saying !== o.voice.saying && !!s.voice.saying !== !!o.voice.saying) void doing('loud', { on: s.playing || !!s.voice.saying }); if (o.agent.state === 'busy' && s.agent.state === 'ready' && Date.now() < until + 120000 && s.turns[s.turns.length - 1]?.voice) extend() })
onQuiet(() => { if (until) extend() })
