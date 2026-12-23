// Sonie intégrée ITU-R BS.1770-4 (LUFS) calculée sur le mixage réel.
import { RATE } from './graph'
const HOP = RATE / 10, LEAD = RATE / 2
/** Mesure au fil de l'eau : un long métrage passe minute par minute, sans jamais tenir en entier dans la mémoire. Chaque bloc, sauf le dernier, compte un nombre entier de dixièmes de seconde. */
export class Meter {
  private e: number[] = []; private pk = 0; private tail: [Float32Array, Float32Array] | null = null
  async add(L: Float32Array, R: Float32Array) {
    const lead = this.tail?.[0].length ?? 0, ctx = new OfflineAudioContext(2, lead + L.length, RATE), b = ctx.createBuffer(2, lead + L.length, RATE); if (this.tail) { b.copyToChannel(this.tail[0] as any, 0); b.copyToChannel(this.tail[1] as any, 1) } b.copyToChannel(L as any, 0, lead); b.copyToChannel(R as any, 1, lead); const s = ctx.createBufferSource(); s.buffer = b
    const a = ctx.createIIRFilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585]), c = ctx.createIIRFilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621]); s.connect(a).connect(c).connect(ctx.destination); s.start()
    const o = await ctx.startRendering(), x = o.getChannelData(0), y = o.getChannelData(1), n = Math.floor(L.length / HOP); for (let i = 0; i < L.length; i++) this.pk = Math.max(this.pk, Math.abs(L[i]), Math.abs(R[i]))
    for (let i = 0; i < n; i++) { let q = 0; for (let k = lead + i * HOP; k < lead + (i + 1) * HOP; k++) q += x[k] * x[k] + y[k] * y[k]; this.e.push(q / HOP) } if (L.length >= LEAD) this.tail = [L.slice(-LEAD), R.slice(-LEAD)]
  }
  result(): { integrated: number; peak: number; short: number[] } {
    const e = this.e, n = e.length, win = (w: number) => { const r: number[] = []; for (let i = 0; i + w <= n; i++) { let q = 0; for (let k = 0; k < w; k++) q += e[i + k]; r.push(q / w) } return r }, db = (v: number) => -0.691 + 10 * Math.log10(v + 1e-12), bl = win(4).filter(v => db(v) > -70), avg = (v: number[]) => v.reduce((p, q) => p + q, 0) / (v.length || 1), g = db(avg(bl)) - 10
    return { integrated: bl.length ? db(avg(bl.filter(v => db(v) > g))) : -70, peak: 20 * Math.log10(this.pk + 1e-9), short: win(30).filter((_, i) => i % 10 === 0).map(db) }
  }
}
export async function loudness(L: Float32Array, R: Float32Array) { const m = new Meter(); await m.add(L, R); return m.result() }
