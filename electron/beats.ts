// Pulsation d'une musique : temps, premiers temps, changements d'allure. Du calcul, sans modèle : la même musique donne toujours les mêmes temps.
// Principe : flux spectral par bandes, allure estimée par autocorrélation sur des fenêtres glissantes puis suivie dans le temps, enfin le chemin de temps le plus régulier qui passe par les attaques (Ellis, « Beat Tracking by Dynamic Programming », 2007), ici avec une allure qui peut changer.
import { fft } from './sync'

export interface Beats { bpm: number; beats: number[]; /** Rang des premiers temps de mesure, supposés. */ bars: number[]; meter: number; /** 0 à 1 : à quel point les attaques tombent sur les temps. */ sure: number; sections: { from: number; to: number; bpm: number; level: number }[]; hits: number[] }
export const RATE = 22050
const HOP = 220, WIN = 1024, HZ = RATE / HOP, LO = 50, HI = 210

/** Montées d'énergie par centième de seconde, ramenées à une force comparable d'un bout à l'autre du morceau. */
function onsets(x: Float32Array) {
  const n = Math.max(0, Math.floor(x.length / HOP)), edges = [0, 110, 220, 440, 880, 1760, 3500, 7000, 11000].map(f => Math.round(f / RATE * WIN)), nb = edges.length - 1, w = Float32Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / WIN)), re = new Float32Array(WIN), im = new Float32Array(WIN), flux = new Float32Array(n), low = new Float32Array(n), level = new Float32Array(n); let was = new Float32Array(WIN / 2), top = 0
  const mags = Array.from({ length: 3 }, () => new Float32Array(WIN / 2))
  for (let t = 0; t < n; t++) {
    // Fenêtre centrée sur l'instant : une attaque se date à son début, pas à la fin de la fenêtre.
    const a = t * HOP - WIN / 2; let e = 0; for (let i = 0; i < WIN; i++) { const v = x[a + i] ?? 0; re[i] = v * w[i]; im[i] = 0; e += v * v } level[t] = e / WIN; fft(re, im)
    const now = mags[t % 3]; let s = 0; for (let b = 0; b < nb; b++) { let up = 0; for (let k = Math.max(1, edges[b]); k < edges[b + 1]; k++) { const m = Math.log1p(200 * Math.hypot(re[k], im[k]) / WIN * 2); now[k] = m; const d = m - was[k]; if (d > 0) up += d } up /= edges[b + 1] - Math.max(1, edges[b]); s += up; if (b < 2) low[t] += up } was = mags[(t + 2) % 3]; flux[t] = t < 3 ? 0 : s; top = Math.max(top, s)
  }
  // Moyenne locale retirée, puis force locale égalisée : un passage doux garde sa pulsation.
  const half = Math.round(HZ * 0.4), big = Math.round(HZ * 4), sum = new Float64Array(n + 1); for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + flux[i]; const o = new Float32Array(n); for (let i = 0; i < n; i++) { const a = Math.max(0, i - half), b = Math.min(n, i + half + 1); o[i] = Math.max(0, flux[i] - (sum[b] - sum[a]) / (b - a)) }
  const sq = new Float64Array(n + 1); for (let i = 0; i < n; i++) sq[i + 1] = sq[i] + o[i] * o[i]; const all = Math.sqrt(sq[n] / Math.max(1, n)); return { o: o.map((v, i) => { const a = Math.max(0, i - big), b = Math.min(n, i + big + 1); return v / (Math.sqrt((sq[b] - sq[a]) / (b - a)) + all * 0.25 + 1e-9) }), low, level, n, loud: top > 0.02 }
}

/** Période (en centièmes) la plus plausible à chaque pas, tenue par la continuité : une allure change rarement d'une mesure à l'autre. */
function pace(o: Float32Array, n: number) {
  const avg = o.reduce((s, v) => s + v, 0) / n, z = o.map(v => v - avg), own: Float32Array[] = []
  const step = Math.round(HZ), span = Math.round(HZ * 8), P: number[] = []; for (let b = LO; b <= HI; b *= 1.01) P.push(60 * HZ / b); const T = Math.max(1, Math.ceil(n / step)), score: Float32Array[] = []
  for (let t = 0; t < T; t++) {
    const mid = Math.min(n - 1, t * step + (step >> 1)), a = Math.max(0, Math.min(mid - (span >> 1), n - span)), b = Math.min(n, a + span), ac = new Float32Array(Math.min(b - a, Math.ceil(P[0] * 4) + 3)); for (let l = 1; l < ac.length; l++) { let s = 0; for (let i = a; i + l < b; i++) s += o[i] * o[i + l]; ac[l] = s / (b - a - l) } { let v0 = 0; for (let i = a; i < b; i++) v0 += z[i] * z[i]; v0 /= b - a; own.push(Float32Array.from(P, p => { let v = 0; for (let l = Math.round(p) - 1; l <= Math.round(p) + 1; l++) { let s = 0; for (let i = a; i + l < b; i++) s += z[i] * z[i + l]; v = Math.max(v, s / (b - a - l) / (v0 + 1e-9)) } return v })) } const m = Math.max(...ac) || 1, at = (l: number) => { const k = Math.floor(l), f = l - k; return k + 1 < ac.length ? ((ac[k] * (1 - f) + ac[k + 1] * f) / m) : 0 }
    // Une vraie période se retrouve à ses multiples ; l'oreille préfère les allures proches de 115 par minute.
    score.push(Float32Array.from(P, p => (at(p) + 0.6 * at(2 * p) + 0.3 * at(3 * p) + 0.4 * at(4 * p)) / 2.3 * Math.exp(-0.5 * (Math.log2(60 * HZ / p / 115) / 0.75) ** 2)))
  }
  const K = P.length, D = score[0].slice(), from: Int16Array[] = []; for (let t = 1; t < T; t++) { let best = 0; for (let k = 1; k < K; k++) if (D[k] > D[best]) best = k; const was = D.slice(), f = new Int16Array(K); for (let k = 0; k < K; k++) { let j = best, v = was[best] - 0.22; for (let d = -3; d <= 3; d++) { const q = k + d; if (q >= 0 && q < K && was[q] - Math.abs(d) * 0.012 > v) { v = was[q] - Math.abs(d) * 0.012; j = q } } D[k] = v + score[t][k]; f[k] = j } from.push(f) }
  let k = D.indexOf(Math.max(...D)); const path = [k]; for (let t = from.length - 1; t >= 0; t--) path.unshift(k = from[t][k]); return { period: (i: number) => P[path[Math.min(T - 1, Math.floor(i / step))]], step, held: path.map((k, t) => own[t][k]) }
}

export function beats(x: Float32Array): Beats {
  const { o, low, level, n, loud } = onsets(x), none: Beats = { bpm: 0, beats: [], bars: [], meter: 4, sure: 0, sections: [], hits: [] }; if (n < HZ * 3 || !loud) return none
  const { period, held } = pace(o, n), C = new Float32Array(n), back = new Int32Array(n).fill(-1), soft = o.map((v, i) => 0.25 * (o[i - 1] ?? 0) + 0.5 * v + 0.25 * (o[i + 1] ?? 0)); let first = true
  // Autour d'un changement, l'allure d'avant et celle d'après sont toutes deux admises : ce sont les attaques qui disent où elle bascule.
  const near = Math.round(3 * HZ); for (let t = 0; t < n; t++) { const ps = [...new Set([period(t), period(Math.max(0, t - near)), period(Math.min(n - 1, t + near))])], far = Math.max(...ps), close = Math.min(...ps); let v = -Infinity, j = -1; for (let q = Math.max(0, Math.round(t - 2 * far)); q <= t - close / 2; q++) { let d = Infinity; for (const p of ps) d = Math.min(d, Math.abs(Math.log((t - q) / p))); const s = C[q] - 60 * d * d; if (s > v) { v = s; j = q } } C[t] = soft[t] + (first && v < 0.01 ? 0 : Math.max(0, v)); if (v > 0 && !(first && v < 0.01)) back[t] = j; if (first && soft[t] > 0.5) first = false }
  const tail = Math.max(0, Math.round(n - 1.5 * period(n - 1))); let e = tail; for (let t = tail; t < n; t++) if (C[t] > C[e]) e = t; const b: number[] = []; for (let t = e; t >= 0; t = back[t]) b.unshift(t); if (b.length < 4) return none
  // Un temps se cale sur l'attaque voisine la plus forte, à trois centièmes près, puis entre deux centièmes.
  const fine = b.map(t => { let k = t; for (let d = -3; d <= 3; d++) if ((o[t + d] ?? 0) > o[k] * 1.0001) k = t + d; const l = o[k - 1] ?? 0, c = o[k], r = o[k + 1] ?? 0, m = l - 2 * c + r; return (k + (m < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (l - r) / m)) : 0)) / HZ })
  // Les bords sans musique ne battent pas.
  const max = Math.max(...level), on = (t: number) => { const i = Math.round(t * HZ); let v = 0; for (let k = -20; k <= 40; k += 5) v = Math.max(v, level[i + k] ?? 0); return v > max * 1e-4 }; const B = fine.filter(on); if (B.length < 4) return none
  // La pulsation est sûre quand les attaques se répètent vraiment d'un temps à l'autre : du bruit n'y ressemble pas.
  const av = (l: number[]) => l.reduce((s, v) => s + v, 0) / Math.max(1, l.length), sure = Math.max(0, Math.min(1, ([...held].sort((x, y) => x - y)[held.length >> 1] - 0.08) * 1.8))
  // Première croche de la mesure : là où le grave appuie, en trois ou en quatre temps.
  const bass = B.map(t => { const i = Math.round(t * HZ); let v = 0; for (let k = -2; k <= 2; k++) v = Math.max(v, low[i + k] ?? 0); return v + 0.4 * (o[i] ?? 0) / 4 }); let meter = 4, phase = 0, bestM = -1; for (const m of [4, 3]) for (let p = 0; p < m; p++) { const a = av(bass.filter((_, i) => i % m === p)), r = av(bass.filter((_, i) => i % m !== p)), s = (a - r) / (a + r + 1e-9) - (m === 3 ? 0.06 : 0); if (s > bestM) { bestM = s; meter = m; phase = p } }
  const gap = B.slice(1).map((t, i) => t - B[i]), med = (l: number[]) => [...l].sort((a, c) => a - c)[l.length >> 1], S: Beats['sections'] = [], lev = (a: number, c: number) => { let s = 0, k = 0; for (let i = Math.round(a * HZ); i < Math.min(n, c * HZ); i++) { s += level[i]; k++ } return +(10 * Math.log10(s / Math.max(1, k) + 1e-10)).toFixed(1) }
  // Une partie change quand l'allure s'écarte de plus de six pour cent pendant au moins quatre temps.
  let a = 0; for (let i = 0; i < gap.length; i++) { const p = med(gap.slice(a, Math.max(a + 1, i))), q = med(gap.slice(i, i + 5)); if (i - a >= 4 && gap.length - i >= 4 && Math.abs(q / p - 1) > 0.06 && Math.abs(gap[i] / p - 1) > 0.05) { S.push({ from: B[a], to: B[i], bpm: 60 / med(gap.slice(a, i)), level: 0 }); a = i } } S.push({ from: B[a], to: B.at(-1)!, bpm: 60 / med(gap.slice(a)), level: 0 }); for (const s of S) { s.level = lev(s.from, s.to); s.bpm = +s.bpm.toFixed(1); s.from = +s.from.toFixed(3); s.to = +s.to.toFixed(3) }
  // Accents : attaques nettement au-dessus de leurs voisines, les appuis où une coupe se remarque.
  const pk: [number, number][] = []; for (let i = 2; i < n - 2; i++) if (o[i] > 2.5 && o[i] >= o[i - 1] && o[i] > o[i + 1] && o[i] >= o[i - 2] && o[i] >= o[i + 2]) pk.push([i / HZ, o[i]]); const hits = pk.sort((x, y) => y[1] - x[1]).slice(0, Math.max(8, Math.round(n / HZ / 4))).map(q => +q[0].toFixed(3)).sort((x, y) => x - y)
  return { bpm: +(60 / med(gap)).toFixed(1), beats: B.map(t => +t.toFixed(3)), bars: B.map((_, i) => i).filter(i => i % meter === phase), meter, sure: +sure.toFixed(2), sections: S, hits }
}
