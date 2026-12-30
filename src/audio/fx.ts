// Traitements du son : les mêmes nœuds servent à la lecture et à l'export, le rendu est donc identique.
import type { AudioFx, AudioFxType, ParamDef } from '../core/types'

export interface AudioFxDef { id: AudioFxType; label: string; doc: string; params: ParamDef[] }
const n = (id: string, label: string, min: number, max: number, def: number, unit?: string): ParamDef => ({ id, label, type: 'float', min, max, def, unit })
const PLACES = ['pièce', 'salle', 'église', 'couloir', 'voiture', 'plaque'], FILTERS = ['téléphone', 'radio', 'mégaphone', 'derrière une porte', 'sous l’eau']
const mix = (def: number) => n('melange', 'Mélange', 0, 1, def)
export const AUDIO_FX: AudioFxDef[] = [
  { id: 'eq', label: 'Égaliseur', doc: 'Sept bandes : coupe-bas, plateau grave, trois cloches, plateau aigu, coupe-haut. 0 Hz coupe un filtre, 0 dB laisse une bande neutre.', params: [n('hp', 'Coupe-bas', 0, 1000, 0, 'Hz'), n('lf', 'Graves, fréquence', 30, 500, 120, 'Hz'), n('lg', 'Graves', -24, 24, 0, 'dB'),
    n('f1', 'Bande 1, fréquence', 40, 2000, 250, 'Hz'), n('g1', 'Bande 1', -24, 24, 0, 'dB'), n('q1', 'Bande 1, finesse', 0.2, 12, 1), n('f2', 'Bande 2, fréquence', 200, 8000, 1200, 'Hz'), n('g2', 'Bande 2', -24, 24, 0, 'dB'), n('q2', 'Bande 2, finesse', 0.2, 12, 1), n('f3', 'Bande 3, fréquence', 1000, 16000, 3500, 'Hz'), n('g3', 'Bande 3', -24, 24, 0, 'dB'), n('q3', 'Bande 3, finesse', 0.2, 12, 1),
    n('hf', 'Aigus, fréquence', 2000, 16000, 8000, 'Hz'), n('hg', 'Aigus', -24, 24, 0, 'dB'), n('lp', 'Coupe-haut', 0, 20000, 0, 'Hz')] },
  { id: 'compresseur', label: 'Compresseur', doc: 'Resserre les écarts de niveau. gain compense la baisse.', params: [n('seuil', 'Seuil', -60, 0, -20, 'dB'), n('rapport', 'Rapport', 1, 20, 3), n('attaque', 'Attaque', 0.1, 200, 8, 'ms'), n('relache', 'Relâche', 10, 1500, 140, 'ms'), n('genou', 'Genou', 0, 24, 6, 'dB'), n('gain', 'Gain', -12, 24, 3, 'dB'), mix(1)] },
  { id: 'porte', label: 'Porte de bruit', doc: 'Baisse le son entre les phrases, quand il passe sous le seuil.', params: [n('seuil', 'Seuil', -80, 0, -45, 'dB'), n('plage', 'Réduction', 0, 60, 18, 'dB'), n('attaque', 'Ouverture', 0.1, 50, 2, 'ms'), n('maintien', 'Maintien', 0, 1000, 120, 'ms'), n('relache', 'Fermeture', 10, 1500, 180, 'ms')] },
  { id: 'desesseur', label: 'Dé-esseur', doc: 'Adoucit les « s » et les « ch » d’une voix sans ternir le reste.', params: [n('freq', 'Fréquence', 3000, 11000, 5800, 'Hz'), n('seuil', 'Seuil', -60, 0, -32, 'dB'), n('plage', 'Réduction', 0, 24, 9, 'dB')] },
  { id: 'reverb', label: 'Réverbération', doc: 'Place un son dans un lieu : pièce, salle, église, couloir, voiture, plaque. duree 0 garde celle du lieu.', params: [{ id: 'lieu', label: 'Lieu', type: 'enum', def: 'pièce', opts: PLACES }, n('duree', 'Durée', 0, 10, 0, 's'), n('predelai', 'Retard', 0, 200, 0, 'ms'), n('clarte', 'Clarté', 0, 1, 0.5), mix(0.25)] },
  { id: 'echo', label: 'Écho', doc: 'Répétitions qui s’éteignent.', params: [n('temps', 'Temps', 0.02, 2, 0.35, 's'), n('retour', 'Retour', 0, 0.9, 0.35), n('clarte', 'Coupe-haut', 500, 16000, 4500, 'Hz'), mix(0.3)] },
  { id: 'saturation', label: 'Saturation', doc: 'Réchauffe, puis fait gronder.', params: [n('force', 'Force', 0, 1, 0.25), mix(1)] },
  { id: 'telephone', label: 'Son filtré', doc: 'Fait entendre une voix au téléphone, à la radio, au mégaphone, derrière une porte ou sous l’eau.', params: [{ id: 'type', label: 'Type', type: 'enum', def: 'téléphone', opts: FILTERS }, mix(1)] },
  { id: 'limiteur', label: 'Limiteur', doc: 'Aucune crête au-dessus du plafond.', params: [n('plafond', 'Plafond', -24, 0, -1.5, 'dB'), n('relache', 'Relâche', 5, 1000, 90, 'ms')] },
]
export const audioFx = (id: string) => AUDIO_FX.find(d => d.id === id)
const val = (f: AudioFx, id: string): any => f.params[id] ?? audioFx(f.type)!.params.find(p => p.id === id)!.def

/** Dynamique écrite à la main : elle répond à l'échantillon près et ne retarde rien, sauf le limiteur, qui regarde 1,3 ms en avant. */
const WORKLET = `
const dB = x => 20 * Math.log10(x + 1e-9), lin = d => Math.pow(10, d / 20)
class Dyn extends AudioWorkletProcessor {
  constructor(o) { super(); this.o = o.processorOptions; this.env = 0; this.g = 0; this.hold = 0; this.z = [[0,0,0,0],[0,0,0,0]]; this.live = true
    if (this.o.mode === 'limiteur') { this.n = 64; this.buf = [new Float32Array(64), new Float32Array(64)]; this.pk = new Float32Array(64); this.i = 0 }
    if (this.o.mode === 'desesseur') { const w = 2 * Math.PI * this.o.freq / sampleRate, c = Math.cos(w), a = Math.sin(w) / (2 * 0.7071), n = 1 + a; this.b = [(1 + c) / 2 / n, -(1 + c) / n, (1 + c) / 2 / n, -2 * c / n, (1 - a) / n] }
    this.port.onmessage = () => { this.live = false } }
  process(ins, outs) {
    const I = ins[0], O = outs[0], o = this.o, k = ms => 1 - Math.exp(-1 / (ms / 1000 * sampleRate)); if (!I.length) { for (const c of O) c.fill(0); if (o.mode !== 'limiteur') return this.live }
    const L = I[0] || new Float32Array(O[0].length), R = I[1] || L, l = O[0], r = O[1] || O[0], N = l.length
    if (o.mode === 'limiteur') { const c = lin(o.plafond), rel = k(o.relache), n = this.n; for (let i = 0; i < N; i++) { const p = Math.max(Math.abs(L[i]), Math.abs(R[i])), j = this.i; const x = this.buf[0][j], y = this.buf[1][j]; this.buf[0][j] = L[i]; this.buf[1][j] = R[i]; this.pk[j] = p; this.i = (j + 1) % n
        if (!this.top || j === this.topAt || p >= this.top) { if (p >= (this.top || 0)) { this.top = p; this.topAt = j } else { this.top = 0; for (let q = 0; q < n; q++) if (this.pk[q] >= this.top) { this.top = this.pk[q]; this.topAt = q } } }
        const want = this.top > c ? c / this.top : 1; if (this.g === 0) this.g = 1; if (want < this.g) this.g += (want - this.g) * 0.09; else this.g += (want - this.g) * rel; let a = x * this.g, b = y * this.g; if (a > c) a = c; else if (a < -c) a = -c; if (b > c) b = c; else if (b < -c) b = -c; l[i] = a; r[i] = b } return this.live }
    if (o.mode === 'compresseur') { const at = k(o.attaque), re = k(o.relache), m = lin(o.gain), W = o.genou, sl = 1 / o.rapport - 1; for (let i = 0; i < N; i++) { const p = Math.max(Math.abs(L[i]), Math.abs(R[i])), x = dB(p) - o.seuil, t = 2 * x < -W ? 0 : 2 * Math.abs(x) <= W ? sl * (x + W / 2) ** 2 / (2 * W || 1) : sl * x; this.g += (t - this.g) * (t < this.g ? at : re); const v = lin(this.g) * m, u = o.melange; l[i] = L[i] * (1 - u + v * u); r[i] = R[i] * (1 - u + v * u) } return this.live }
    if (o.mode === 'porte') { const at = k(o.attaque), re = k(o.relache), H = o.maintien / 1000 * sampleRate, e = k(4); for (let i = 0; i < N; i++) { const p = Math.max(Math.abs(L[i]), Math.abs(R[i])); this.env = p > this.env ? p : this.env + (p - this.env) * e; const d = dB(this.env); if (d > o.seuil) this.hold = H; else if (d > o.seuil - 4 && this.hold > 0) this.hold = Math.max(this.hold, 1); else if (this.hold > 0) this.hold--; const t = this.hold > 0 ? 0 : -o.plage; this.g += (t - this.g) * (t > this.g ? at : re); const v = lin(this.g); l[i] = L[i] * v; r[i] = R[i] * v } return this.live }
    const b = this.b, at = k(1), re = k(45), hp = (x, z) => { const y = b[0] * x + b[1] * z[0] + b[2] * z[1] - b[3] * z[2] - b[4] * z[3]; z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y; return y }
    for (let i = 0; i < N; i++) { const a = hp(L[i], this.z[0]), c = hp(R[i], this.z[1]), p = Math.max(Math.abs(a), Math.abs(c)); this.env += (p - this.env) * (p > this.env ? at : re); const over = dB(this.env) - o.seuil, v = lin(-Math.min(o.plage, Math.max(0, over) * 0.75)) - 1; l[i] = L[i] + a * v; r[i] = R[i] + c * v } return this.live
  }
}
registerProcessor('contrechamp-dyn', Dyn)`
let module = ''
const loaded = new WeakMap<BaseAudioContext, Promise<void>>()
/** À attendre avant de construire une chaîne qui contient de la dynamique. */
export function audioReady(ctx: BaseAudioContext): Promise<void> { let p = loaded.get(ctx); if (!p) { module ||= URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })); loaded.set(ctx, p = ctx.audioWorklet.addModule(module)) } return p }

const ROOMS: Record<string, { t: number; pre: number; er: number[]; hi: number; lo: number; early: number }> = {
  'pièce': { t: 0.45, pre: 4, er: [7, 11, 17, 23, 31], hi: 0.55, lo: 1, early: 0.7 }, 'salle': { t: 1.6, pre: 18, er: [19, 29, 37, 53, 67, 83], hi: 0.6, lo: 1.1, early: 0.45 }, 'église': { t: 4.5, pre: 35, er: [41, 59, 83, 113, 149], hi: 0.4, lo: 1.25, early: 0.25 },
  'couloir': { t: 1.1, pre: 8, er: [12, 24, 36, 48, 60, 72, 84], hi: 0.7, lo: 0.8, early: 0.9 }, 'voiture': { t: 0.12, pre: 1, er: [2, 3, 5, 7], hi: 0.25, lo: 1.3, early: 1 }, 'plaque': { t: 1.8, pre: 0, er: [], hi: 0.9, lo: 0.7, early: 0 },
}
const irs = new Map<string, AudioBuffer>()
/** Réponse du lieu : premières réflexions, puis traîne dense dont les aigus s'éteignent plus vite. Toujours la même pour les mêmes réglages. */
function room(ctx: BaseAudioContext, f: AudioFx): AudioBuffer {
  const R = ROOMS[val(f, 'lieu')] ?? ROOMS['pièce'], T = val(f, 'duree') || R.t, pre = R.pre + val(f, 'predelai'), bright = val(f, 'clarte'), key = [ctx.sampleRate, val(f, 'lieu'), T, pre, bright].join(), hit = irs.get(key); if (hit) return hit
  const sr = ctx.sampleRate, P = Math.round(pre / 1000 * sr), N = P + Math.ceil(T * 1.1 * sr) + 64, b = new AudioBuffer({ numberOfChannels: 2, length: N, sampleRate: sr }), split = 1 - Math.exp(-2 * Math.PI * (1500 + bright * 6000) / sr), kl = 6.9078 / (T * R.lo * sr), kh = 6.9078 / (T * (R.hi * (0.5 + bright)) * sr); let e = 0
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let s = 0x9e3779b9 ^ (c * 0x5bd1e995), low = 0; for (let i = P; i < N; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; const w = (s >>> 0) / 2147483648 - 1; low += (w - low) * split; const t = i - P, rise = Math.min(1, t / (0.012 * sr)); d[i] = rise * (low * 1.6 * Math.exp(-kl * t) + (w - low) * 0.8 * Math.exp(-kh * t)) } R.er.forEach((ms, j) => { const i = P + Math.round((ms + (c ? 1.7 * (j % 3) : 0.9 * ((j + 1) % 3))) / 1000 * sr); if (i < N) d[i] += R.early * 9 * 0.82 ** j * ((j + c) % 2 ? -1 : 1) * Math.sqrt(sr / 48000) }); for (const v of d) e += v * v }
  const g = Math.SQRT2 / Math.sqrt(e); for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < N; i++) d[i] *= g } irs.set(key, b); if (irs.size > 24) irs.delete(irs.keys().next().value!); return b
}
const shape = (k: number) => { const c = new Float32Array(4097), d = 1 + k * 24; for (let i = 0; i < 4097; i++) { const x = i / 2048 - 1; c[i] = Math.tanh(x * d) / Math.tanh(d) * (1 - k * 0.35) } return c }
/** Secondes de passé dont dépend le son d'un traitement : l'export part d'autant plus tôt. */
export function memoryOf(l: AudioFx[] | undefined): number {
  let t = 0; for (const f of l ?? []) if (f.on) t += f.type === 'reverb' ? (val(f, 'duree') || ROOMS[val(f, 'lieu')]?.t || 1) * 1.1 + 0.3 : f.type === 'echo' ? Math.min(20, val(f, 'temps') * (1 + 7 / -Math.log(Math.max(0.02, val(f, 'retour'))))) : f.type === 'eq' || f.type === 'telephone' || f.type === 'saturation' ? 0 : 1.5; return t
}
export const needsWorklet = (l: AudioFx[] | undefined) => !!l?.some(f => f.on && ['compresseur', 'porte', 'desesseur', 'limiteur'].includes(f.type))
export interface Chain { input: AudioNode; output: AudioNode; dispose: () => void }
/** Monte les traitements bout à bout. */
export function chain(ctx: BaseAudioContext, l: AudioFx[] | undefined): Chain {
  const input = ctx.createGain(), all: AudioNode[] = [input]; let tail: AudioNode = input
  const add = <N extends AudioNode>(x: N) => { all.push(x); return x }, on = (x: AudioNode) => { tail.connect(x); tail = x }
  const biq = (type: BiquadFilterType, f: number, g = 0, q = 0.707) => { const b = add(ctx.createBiquadFilter()); b.type = type; b.frequency.value = Math.min(f, ctx.sampleRate / 2 - 100); b.gain.value = g; b.Q.value = type === 'highpass' || type === 'lowpass' ? 20 * Math.log10(q) : q; return b }
  /** Branche un circuit à côté du son direct, selon le mélange. */
  const aside = (first: AudioNode, last: AudioNode, k: number, keep = 1 - k) => { const dry = add(ctx.createGain()), wet = add(ctx.createGain()), sum = add(ctx.createGain()); dry.gain.value = keep; wet.gain.value = k; tail.connect(dry).connect(sum); tail.connect(first); last.connect(wet).connect(sum); tail = sum }
  const line = (l: AudioNode[]) => { for (let i = 1; i < l.length; i++) l[i - 1].connect(l[i]); return [l[0], l[l.length - 1]] as const }
  for (const f of l ?? []) {
    if (!f.on || !audioFx(f.type)) continue; const v = (id: string) => val(f, id)
    switch (f.type) {
      case 'eq': if (v('hp') > 0) { on(biq('highpass', v('hp'), 0, 0.541)); on(biq('highpass', v('hp'), 0, 1.307)) } if (v('lg')) on(biq('lowshelf', v('lf'), v('lg'))); for (const i of [1, 2, 3]) if (v('g' + i)) on(biq('peaking', v('f' + i), v('g' + i), v('q' + i))); if (v('hg')) on(biq('highshelf', v('hf'), v('hg'))); if (v('lp') > 0) { on(biq('lowpass', v('lp'), 0, 0.541)); on(biq('lowpass', v('lp'), 0, 1.307)) } break
      case 'compresseur': case 'porte': case 'desesseur': case 'limiteur': on(add(new AudioWorkletNode(ctx, 'contrechamp-dyn', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: { mode: f.type, ...Object.fromEntries(audioFx(f.type)!.params.map(p => [p.id, v(p.id)])) } }))); break
      case 'reverb': { const c = add(ctx.createConvolver()); c.normalize = false; c.buffer = room(ctx, f); const k = v('melange'); aside(c, c, k, Math.min(1, 2 * (1 - k))); break }
      case 'echo': { const d = add(ctx.createDelay(2.1)), b = add(ctx.createGain()), lp = biq('lowpass', v('clarte')); d.delayTime.value = v('temps'); b.gain.value = v('retour'); d.connect(lp); lp.connect(b); b.connect(d); const k = v('melange'); aside(d, lp, k, Math.min(1, 2 * (1 - k))); break }
      case 'saturation': { const w = add(ctx.createWaveShaper()); w.curve = shape(v('force')); w.oversample = '4x'; aside(w, w, v('melange')); break }
      case 'telephone': { const k = v('type'), w = add(ctx.createWaveShaper()), g = add(ctx.createGain()); w.oversample = '4x'
        const L = k === 'téléphone' ? [biq('highpass', 380, 0, 0.9), biq('highpass', 320), biq('peaking', 1700, 5, 0.9), w, biq('lowpass', 3300, 0, 0.9), biq('lowpass', 3400), g] : k === 'radio' ? [biq('highpass', 240), biq('peaking', 2400, 4, 0.8), w, biq('lowpass', 5200), g] : k === 'mégaphone' ? [biq('highpass', 500, 0, 1), biq('peaking', 1900, 11, 1.4), w, biq('lowpass', 4600), g] : k === 'sous l’eau' ? [biq('lowpass', 420, 0, 1.4), biq('lowpass', 600), biq('peaking', 180, 5, 1), g] : [biq('lowpass', 620, 0, 0.8), biq('lowpass', 900), biq('peaking', 140, 3, 0.9), g]
        w.curve = shape(k === 'mégaphone' ? 0.5 : k === 'téléphone' ? 0.12 : 0.08); g.gain.value = k === 'mégaphone' ? 0.5 : k === 'téléphone' ? 1.1 : 1; const [a, b] = line(L); aside(a, b, v('melange')); break }
    }
  }
  return { input, output: tail, dispose: () => { for (const x of all) { x.disconnect(); if (typeof AudioWorkletNode !== 'undefined' && x instanceof AudioWorkletNode) x.port.postMessage(0) } } }
}
/** Réglages prêts à l'emploi. */
export const AUDIO_PRESETS: { id: string; label: string; doc: string; fx: Omit<AudioFx, 'id' | 'on'>[] }[] = [
  { id: 'voix', label: 'Voix claire', doc: 'Dialogue ou entretien', fx: [{ type: 'eq', params: { hp: 85, f1: 280, g1: -2.5, q1: 1.1, f3: 3800, g3: 2, q3: 0.8 } }, { type: 'desesseur', params: {} }, { type: 'compresseur', params: { seuil: -24, rapport: 3, gain: 4 } }] },
  { id: 'voix-off', label: 'Voix off', doc: 'Narration proche et tenue', fx: [{ type: 'eq', params: { hp: 70, lg: 2, lf: 160, f1: 350, g1: -2.5, f3: 4200, g3: 2.5, q3: 0.8 } }, { type: 'desesseur', params: { seuil: -34 } }, { type: 'compresseur', params: { seuil: -26, rapport: 4, attaque: 5, gain: 6 } }] },
  { id: 'fond', label: 'Musique sous une voix', doc: 'Creuse la place de la parole', fx: [{ type: 'eq', params: { f2: 1800, g2: -4.5, q2: 0.6, f3: 3500, g3: -2, q3: 0.8 } }] },
  { id: 'telephone', label: 'Au téléphone', doc: 'Voix entendue dans le combiné', fx: [{ type: 'telephone', params: { type: 'téléphone' } }] }, { id: 'radio', label: 'À la radio', doc: 'Petit haut-parleur', fx: [{ type: 'telephone', params: { type: 'radio' } }] }, { id: 'megaphone', label: 'Mégaphone', doc: 'Projeté et saturé', fx: [{ type: 'telephone', params: { type: 'mégaphone' } }] },
  { id: 'porte', label: 'Derrière une porte', doc: 'Son étouffé par une cloison', fx: [{ type: 'telephone', params: { type: 'derrière une porte' } }] }, { id: 'eau', label: 'Sous l’eau', doc: 'Plus rien au-dessus des graves', fx: [{ type: 'telephone', params: { type: 'sous l’eau' } }] },
  ...PLACES.map(l => ({ id: { 'pièce': 'piece', 'église': 'eglise' }[l] ?? l, label: { 'pièce': 'Dans une pièce', 'salle': 'Dans une salle', 'église': 'Dans une église', 'couloir': 'Dans un couloir', 'voiture': 'Dans une voiture', 'plaque': 'Réverbération de studio' }[l]!, doc: 'Réverbération', fx: [{ type: 'reverb' as const, params: { lieu: l, melange: l === 'voiture' ? 0.35 : 0.28 } }] })),
  { id: 'sortie', label: 'Sortie générale', doc: 'Colle légère et plafond', fx: [{ type: 'compresseur', params: { seuil: -16, rapport: 1.6, attaque: 25, relache: 250, gain: 1 } }, { type: 'limiteur', params: {} }] },
]
