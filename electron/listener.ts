// Écoute continue : découpe la parole en phrases, relit la phrase pendant qu'on la dit, et juge quand elle est finie. Sans dépendance, pour être essayée hors de l'application.
import { patience } from '../src/voice/grammar'
export const RATE = 16000, FRAME = 512, MS = FRAME / RATE * 1000
export interface Ear { /** Probabilité de voix dans 32 ms de son. */ vad: (f: Float32Array) => Promise<number>; hear: (pcm: Float32Array) => Promise<string> }
export type Heard = { on: 'start' } | { on: 'partial'; text: string } | { on: 'end'; text: string; held: boolean; at: number; for: number } | { on: 'none' }
const PRE = 14, SETTLE = 160, LONG = 60 * RATE / FRAME, FILM = 14 * RATE / FRAME
export class Listener {
  /** Le film ou la voix de l'application sonne : il faut une parole plus franche pour l'interrompre. */ loud = false
  private free = false; private held = false; private pre: Float32Array[] = []; private buf: Float32Array[] = []; private live = false; private run = 0; private quiet = 0; private last = 0
  private text = ''; private upto = 0; private hearing = false; private next = 0; private turn = 0; private queue: Float32Array[] = []; private busy = false; private settled = -1
  private ear: Ear; private emit: (e: Heard) => void; private now: () => number
  constructor(ear: Ear, emit: (e: Heard) => void, now: () => number = Date.now) { this.ear = ear; this.emit = emit; this.now = now }
  open(on: boolean) { this.free = on; if (!on && !this.held) this.reset() }
  /** Touche ou bouton tenu : tout est pris, du début à la fin, sans juger des silences. */
  hold(on: boolean) { if (on === this.held) return; if (on) { const p = this.live ? this.buf : this.pre; this.reset(); this.held = this.live = true; this.buf = [...p]; this.emit({ on: 'start' }) } else { this.held = false; void this.finish(true) } }
  drop() { const h = this.held; this.reset(); this.held = this.live = h }
  private reset() { this.pre = []; this.buf = []; this.live = false; this.run = this.quiet = this.last = this.upto = this.next = 0; this.settled = -1; this.text = ''; this.turn++; this.hearing = false }
  async push(f: Float32Array) { this.queue.push(f); if (this.queue.length > 200) this.queue.splice(0, this.queue.length - 200); if (this.busy) return; this.busy = true; try { for (let x; x = this.queue.shift();) await this.frame(x) } finally { this.busy = false } }
  private async frame(f: Float32Array) {
    if (!this.free && !this.held) { this.pre.push(f); if (this.pre.length > PRE) this.pre.shift(); return }
    const p = await this.ear.vad(f), voice = p > (this.live ? 0.35 : this.loud ? 0.5 : 0.38); if (!this.free && !this.held) return
    if (!this.live) { this.pre.push(f); if (this.pre.length > PRE) this.pre.shift(); this.run = voice ? this.run + 1 : Math.max(0, this.run - 1); if (this.run < 3) return; this.live = true; this.buf = this.pre; this.pre = []; this.last = this.buf.length; this.quiet = 0; this.next = this.now() + 260; this.emit({ on: 'start' }); return }
    this.buf.push(f); if (voice) { this.quiet = 0; this.last = this.buf.length } else this.quiet += MS
    if (this.held) { if (this.now() >= this.next) this.listen(); return }
    // Dès que la voix se tait, la phrase entière est relue ; la suite dépend de ce qu'elle dit.
    if (this.quiet >= SETTLE && this.settled !== this.last) { if (!this.hearing) { this.settled = this.last; this.listen() } } else if (!this.quiet && this.now() >= this.next) this.listen()
    if (this.buf.length > (this.loud && !this.held ? FILM : LONG) || this.quiet >= SETTLE && this.upto >= this.last && this.quiet >= (this.text ? patience(this.text) : 500)) await this.finish(false)
  }
  private pcm(n = this.buf.length) { const o = new Float32Array(n * FRAME); for (let i = 0; i < n; i++) o.set(this.buf[i], i * FRAME); return o }
  private listen() {
    if (this.hearing) return; this.hearing = true; const id = this.turn, n = this.buf.length, t0 = this.now()
    this.ear.hear(this.pcm(n)).then(s => { if (id !== this.turn) return; const c = this.now() - t0; this.hearing = false; this.upto = n; this.next = this.now() + Math.max(320, c * 3); if (s && s !== this.text) this.emit({ on: 'partial', text: s }); this.text = s }, () => { if (id === this.turn) { this.hearing = false; this.next = this.now() + 1000; this.upto = n } })
  }
  private async finish(held: boolean) {
    const n = this.buf.length, done = this.upto >= this.last && !held, t = done ? this.text : null, pcm = done ? null : this.pcm(), len = n * FRAME / RATE; this.reset()
    const s = t ?? (pcm!.length < RATE * 0.2 ? '' : await this.ear.hear(pcm!).catch(() => '')); this.emit(s ? { on: 'end', text: s, held, at: this.now(), for: len } : { on: 'none' })
  }
}
