// Micro : appui long pour parler, ou mains libres avec détection de parole. L'audio reste sur la machine.
import { ask } from '../agent/session'
import { call } from '../app/native'
import { player } from '../app/player'
import { get, set, toast } from '../app/store'
import { reflex } from './reflex'
import { hush, isSpeaking } from './speech'
const RATE = 16000, FR = 512
const PROC = `registerProcessor('prise',class extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(${FR});this.n=0}process(i){const c=i[0][0];if(c)for(const v of c){this.b[this.n++]=v;if(this.n===${FR}){this.port.postMessage(this.b.slice());this.n=0}}return true}})`
let ctx: AudioContext | null = null, stream: MediaStream | null = null, hold = false, free = false, chunks: Float32Array[] = [], pre: Float32Array[] = [], noise = 0.004, voiced = 0, quiet = 0, talking = false, opening: Promise<boolean> | null = null, shut: any
const V = (x: any) => set(s => ({ voice: { ...s.voice, ...x } }))
async function openMic() {
  if (ctx) return true; return opening ??= (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); ctx = new AudioContext({ sampleRate: RATE }); await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([PROC], { type: 'text/javascript' })))
      const n = new AudioWorkletNode(ctx, 'prise'); ctx.createMediaStreamSource(stream).connect(n); n.port.onmessage = e => frame(e.data); return true
    } catch (e: any) { V({ state: 'off', error: e.name === 'NotAllowedError' ? 'Le micro est refusé. Autorisez Contrechamp dans les réglages de confidentialité du système.' : e.name === 'NotFoundError' ? 'Aucun micro détecté.' : e.message }); toast(get().voice.error!, true); return false } finally { opening = null }
  })()
}
function closeMic() { stream?.getTracks().forEach(t => t.stop()); ctx?.close(); ctx = null; stream = null }
/** Traite 32 ms de son. Exporté pour les essais. */
export function frame(f: Float32Array) {
  let e = 0, z = 0; for (let i = 0; i < f.length; i++) { e += f[i] * f[i]; if (i && f[i] * f[i - 1] < 0) z++ } const r = Math.sqrt(e / f.length), sp = r > Math.max(0.008, noise * 3.2) && z < f.length * 0.45; if (!sp) noise = noise * 0.95 + Math.min(r, 0.05) * 0.05
  if (hold || talking || free) V({ level: Math.min(1, r * 9) })
  if (hold) { chunks.push(f); return } if (!free) return
  if (!talking) { pre.push(f); if (pre.length > 12) pre.shift(); voiced = sp ? voiced + 1 : Math.max(0, voiced - 1); if (voiced >= (isSpeaking() || get().playing ? 9 : 4)) { talking = true; quiet = 0; chunks = pre; pre = []; hush(); player?.audio.duck(true); V({ state: 'hear' }) } }
  else { chunks.push(f); quiet = sp ? 0 : quiet + 1; if (quiet > 25 || chunks.length > 30 * RATE / FR) { talking = false; voiced = 0; player?.audio.duck(false); finish(); } }
}
async function finish() {
  const c = chunks; chunks = []; const n = c.reduce((s, x) => s + x.length, 0); if (n < RATE * 0.25) { idle(); return } const pcm = new Float32Array(n); let o = 0; for (const x of c) { pcm.set(x, o); o += x.length } V({ state: 'think', level: 0 })
  try { const t = await call<string>('dictate', pcm); if (t) heard(t); else if (!free) toast('Je n’ai rien entendu.') } catch (e: any) { toast(`Reconnaissance vocale : ${e.message}`, true) } idle()
}
export function heard(t: string) { const r = reflex(t); if (r) { V({ partial: `« ${t.replace(/[.!]$/, '')} »` }); toast(r); setTimeout(() => V({ partial: undefined }), 2500) } else ask(t, true) }
const idle = () => V({ state: free ? 'listen' : 'off', level: 0 })
export async function talk(on: boolean) {
  if (on) { if (hold) return; hold = true; hush(); chunks = []; V({ state: 'hear', error: undefined }); player?.audio.duck(true); if (!(await openMic())) { hold = false; player?.audio.duck(false) } }
  else { if (!hold) return; await new Promise(r => setTimeout(r, 120)); hold = false; player?.audio.duck(false); if (!free) { clearTimeout(shut); shut = setTimeout(() => { if (!free && !hold) closeMic() }, 20000) } if (get().voice.state !== 'off') await finish() }
}
export async function handsFree(on: boolean) { if (on) { if (!(await openMic())) return; free = true; idle() } else { free = false; talking = false; closeMic(); idle() } call('settings.set', { handsFree: on }).then(s => set({ settings: s })) }
export const isFree = () => free
