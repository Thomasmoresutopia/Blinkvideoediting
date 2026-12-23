// Sonie intégrée ITU-R BS.1770-4 (LUFS) calculée sur le mixage réel.
import { RATE } from './graph'
export async function loudness(L: Float32Array, R: Float32Array): Promise<{ integrated: number; peak: number; short: number[] }> {
  const ctx = new OfflineAudioContext(2, L.length, RATE), b = ctx.createBuffer(2, L.length, RATE); b.copyToChannel(L as any, 0); b.copyToChannel(R as any, 1); const s = ctx.createBufferSource(); s.buffer = b
  const a = ctx.createIIRFilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585]), c = ctx.createIIRFilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621]); s.connect(a).connect(c).connect(ctx.destination); s.start()
  const o = await ctx.startRendering(), x = o.getChannelData(0), y = o.getChannelData(1), hop = RATE / 10, n = Math.floor(L.length / hop), e = new Float64Array(n); let pk = 0; for (let i = 0; i < L.length; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]))
  for (let i = 0; i < n; i++) { let q = 0; for (let k = i * hop; k < (i + 1) * hop; k++) q += x[k] * x[k] + y[k] * y[k]; e[i] = q / hop }
  const win = (w: number) => { const r: number[] = []; for (let i = 0; i + w <= n; i++) { let q = 0; for (let k = 0; k < w; k++) q += e[i + k]; r.push(q / w) } return r }, db = (v: number) => -0.691 + 10 * Math.log10(v + 1e-12), bl = win(4).filter(v => db(v) > -70), avg = (v: number[]) => v.reduce((p, q) => p + q, 0) / (v.length || 1), g = db(avg(bl)) - 10
  return { integrated: bl.length ? db(avg(bl.filter(v => db(v) > g))) : -70, peak: 20 * Math.log10(pk + 1e-9), short: win(30).filter((_, i) => i % 10 === 0).map(db) }
}
