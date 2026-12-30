// Ce qu'un plan filmé dit de lui-même : son bruit, sa douceur, sa lumière. Uniquement des mesures sur les pixels, en lumière linéaire ACEScg.
export interface Plate { data: Float32Array; w: number; h: number }
const L = (d: Float32Array, i: number) => 0.2722 * d[i] + 0.6741 * d[i + 1] + 0.0537 * d[i + 2], code = (v: number) => Math.sign(v) * Math.abs(v) ** (1 / 2.4)
/** Lumière d'une image, codée comme en vidéo ou laissée linéaire. */
export function luma(p: Plate, coded = true): Float32Array { const o = new Float32Array(p.w * p.h); for (let i = 0; i < o.length; i++) { const v = L(p.data, i * 4); o[i] = coded ? code(v) : v } return o }
/** Couleur moyenne d'un disque. x, y et r en part de la largeur et de la hauteur. */
export function mean(p: Plate, x = 0.5, y = 0.5, r = 2): number[] { let s = [0, 0, 0], n = 0; const R = r * p.w, X = x * p.w, Y = y * p.h; for (let j = Math.max(0, Math.floor(Y - R)); j < Math.min(p.h, Y + R); j++) for (let i = Math.max(0, Math.floor(X - R)); i < Math.min(p.w, X + R); i++) { if ((i - X) ** 2 + (j - Y) ** 2 > R * R) continue; const k = (j * p.w + i) * 4; s = s.map((v, q) => v + p.data[k + q]); n++ } return s.map(v => v / Math.max(1, n)) }
export const bright = (c: number[]) => 0.2722 * c[0] + 0.6741 * c[1] + 0.0537 * c[2]

/** Grain des zones unies : écart type en signal vidéo, et taille en pixels de l'image donnée. */
export function noise(p: Plate): { sigma: number; size: number } {
  const g = luma(p), B = 12, out: { s: number; c: number }[] = []
  for (let y = 1; y + B < p.h; y += B) for (let x = 1; x + B < p.w; x += B) {
    // Un plan incliné est retiré de chaque bloc : un dégradé n'est pas du grain.
    let m = 0, gx = 0, gy = 0, q = 0; const c = (B - 1) / 2; for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { const v = g[(y + j) * p.w + x + i]; m += v; gx += v * (i - c); gy += v * (j - c); q += (i - c) ** 2 } m /= B * B; gx /= q; gy /= q; if (m < 0.06 || m > 0.95) continue
    let v2 = 0, c1 = 0, n1 = 0; const e = (i: number, j: number) => g[(y + j) * p.w + x + i] - m - gx * (i - c) - gy * (j - c); for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { const a = e(i, j); v2 += a * a; if (i) { c1 += a * e(i - 1, j); n1++ } } out.push({ s: Math.sqrt(v2 / (B * B - 3)), c: v2 > 1e-12 ? c1 / n1 / (v2 / (B * B)) : 0 })
  }
  if (out.length < 8) return { sigma: 0, size: 1.4 }; out.sort((a, b) => a.s - b.s); const l = out.slice(0, Math.max(6, Math.floor(out.length * 0.2))), s = l[l.length >> 1], c = l.reduce((a, x) => a + x.c, 0) / l.length
  return { sigma: s.s < 0.0008 ? 0 : s.s, size: Math.max(1, Math.min(4, 1 + Math.max(0, c) * 2.4)) }
}
/** Douceur des contours les plus nets : largeur du flou, en pixels. Zéro : aussi net que les pixels le permettent. */
export function softness(p: Plate): number {
  const g = luma(p), l: { d: number; r: number }[] = []; for (let y = 2; y < p.h - 2; y += 2) for (let x = 3; x < p.w - 3; x++) { const i = y * p.w + x, a = Math.abs(g[i + 1] - g[i]), b = Math.abs(g[i + 2] - g[i - 1]); if (b > 0.12) l.push({ d: b, r: a / b }) } if (l.length < 40) return 0
  l.sort((a, b) => b.r - a.r); const r = Math.min(1, l[Math.floor(l.length * 0.08)].r); let best = 0, e = 9; for (let s = 0.05; s < 4; s += 0.05) { const q = erf(0.5 / (Math.SQRT2 * s)) / erf(1.5 / (Math.SQRT2 * s)); if (Math.abs(q - r) < e) { e = Math.abs(q - r); best = s } } return best < 0.45 ? 0 : +best.toFixed(2)
}
const erf = (x: number) => { const t = 1 / (1 + 0.3275911 * x), y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return y }

export const SIDES = ['gauche', 'droite', 'face', 'contre-jour', 'dessus'] as const
export type Side = typeof SIDES[number]
/** D'où semble venir la lumière : une supposition tirée de la répartition des parties claires, jamais une certitude. */
export function guessLight(p: Plate): { from: Side; tint: number[]; hard: number; sure: number } {
  const g = luma(p, false), s = Float32Array.from(g).sort(), hi = s[Math.floor(s.length * 0.97)], lo = s[Math.floor(s.length * 0.1)], md = s[s.length >> 1]; let n = 0, X = 0, Y = 0, c = [0, 0, 0], left = 0, right = 0; for (let i = 0; i < g.length; i++) { const x = i % p.w / p.w; if (x < 0.4) left += g[i]; else if (x > 0.6) right += g[i]; if (g[i] >= hi) { n++; X += x; Y += Math.floor(i / p.w) / p.h; c = c.map((v, k) => v + p.data[i * 4 + k]) } } X /= n; Y /= n
  const tilt = (left - right) / Math.max(1e-6, left + right), m = Math.max(...c, 1e-6), pull = (0.5 - X) * 1.2 + tilt, back = Y < 0.3 && hi > md * 6 && Math.abs(X - 0.5) < 0.3; const top = c.map(v => v / m), pale = top.map(v => 0.35 + 0.65 * v)
  return { from: back ? 'contre-jour' : Math.abs(pull) < 0.1 ? 'dessus' : pull > 0 ? 'gauche' : 'droite', tint: pale, hard: Math.max(0, Math.min(1, Math.log2(Math.max(1, hi / Math.max(1e-5, lo))) / 9)), sure: Math.min(0.6, Math.abs(pull) + (back ? 0.4 : 0)) }
}

/** Droite 1/distance = pente × carte + base, d'après les points dont la distance est connue. `fit` : part de la variation expliquée. */
export function depthLine(l: { d: number; i: number }[]): { slope: number; base: number; fit: number; n: number } | null {
  if (l.length < 20) return null; let w = l.map(() => 1), a = 0, b = 0; const run = () => { let S = 0, x = 0, y = 0, xx = 0, xy = 0; l.forEach((q, k) => { S += w[k]; x += w[k] * q.d; y += w[k] * q.i; xx += w[k] * q.d * q.d; xy += w[k] * q.d * q.i }); const D = S * xx - x * x; if (D < 1e-9) return false; a = (S * xy - x * y) / D; b = (y - a * x) / S; return true }
  for (let it = 0; it < 12; it++) { if (!run()) return null; const e = l.map(q => Math.abs(q.i - a * q.d - b)), m = [...e].sort((p, q) => p - q)[e.length >> 1] || 1e-9; w = e.map(v => 1 / (1 + (v / (2.5 * m)) ** 2)) }
  const W = w.reduce((p, q) => p + q, 0), y = l.reduce((p, q, k) => p + w[k] * q.i, 0) / W, t = l.reduce((p, q, k) => p + w[k] * (q.i - y) ** 2, 0), r = l.reduce((p, q, k) => p + w[k] * (q.i - a * q.d - b) ** 2, 0); return { slope: a, base: b, fit: Math.max(0, 1 - r / Math.max(1e-12, t)), n: l.length }
}

/** Écart, en pixels, entre l'endroit prévu et l'endroit réel d'un détail d'une image à l'autre. Rien si le détail n'est pas reconnu. */
export function slip(a: Float32Array, b: Float32Array, w: number, h: number, from: number[], to: number[], R = 10, S = 7): { x: number; y: number; r: number } | null {
  const at = (g: Float32Array, x: number, y: number) => { const X = Math.floor(x), Y = Math.floor(y), f = x - X, q = y - Y, i = Y * w + X; return (g[i] * (1 - f) + g[i + 1] * f) * (1 - q) + (g[i + w] * (1 - f) + g[i + w + 1] * f) * q }, m = R + S + 2
  if ([from, to].some(p => p[0] < m || p[1] < m || p[0] > w - m || p[1] > h - m)) return null; const n = (2 * R + 1) ** 2, A = new Float32Array(n), B = new Float32Array(n); let k = 0, s = 0, v = 0; for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) s += A[k++] = at(a, from[0] + x, from[1] + y); s /= n; for (k = 0; k < n; k++) v += (A[k] -= s) ** 2; if (v / n < 1e-4) return null
  const M: number[][] = []; let best = [-2, 0, 0]; for (let j = -S; j <= S; j++) { const row: number[] = []; for (let i = -S; i <= S; i++) { let q = 0, z = 0, c = 0; k = 0; for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) q += B[k++] = at(b, to[0] + i + x, to[1] + j + y); q /= n; for (k = 0; k < n; k++) { const e = B[k] - q; z += e * e; c += e * A[k] } const r = c / Math.sqrt(v * z + 1e-12); row.push(r); if (r > best[0]) best = [r, i, j] } M.push(row) }
  if (best[0] < 0.8) return null; const [r, i, j] = best, u = i + S, t = j + S, fit = (l?: number, m2?: number, q?: number) => l === undefined || m2 === undefined || q === undefined ? 0 : Math.max(-0.5, Math.min(0.5, (l - q) / (2 * (l - 2 * m2 + q) || 1e9))); return { x: i + fit(M[t][u - 1], r, M[t][u + 1]), y: j + fit(M[t - 1]?.[u], r, M[t + 1]?.[u]), r }
}
