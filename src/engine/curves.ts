import type { Zone } from '../core/types'

// Courbes : interpolation cubique monotone (Fritsch-Carlson), sans dépassement entre deux points.
export function curveFn(pts: number[][], wrap = false): (x: number) => number {
  let p = [...pts].sort((a, b) => a[0] - b[0]).filter((q, i, a) => !i || q[0] - a[i - 1][0] > 1e-5)
  if (!p.length) return x => x
  if (wrap) p = [...p.slice(-2).map(q => [q[0] - 1, q[1]]), ...p, ...p.slice(0, 2).map(q => [q[0] + 1, q[1]])]
  if (p.length === 1) return () => p[0][1]
  const n = p.length, d: number[] = [], m: number[] = []
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]))
  for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2)
  for (let i = 0; i < n - 1; i++) {
    if (!d[i]) { m[i] = m[i + 1] = 0; continue }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i] }
  }
  return x => {
    if (x <= p[0][0]) return p[0][1] + (x - p[0][0]) * (wrap ? 0 : m[0])
    if (x >= p[n - 1][0]) return p[n - 1][1] + (x - p[n - 1][0]) * (wrap ? 0 : m[n - 1])
    let i = 0; while (x > p[i + 1][0]) i++
    const h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h, t2 = t * t, t3 = t2 * t
    return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1]
  }
}
export interface Lut { size: number; data: Float32Array; min: number[]; max: number[]; title?: string }
export function parseCube(txt: string): Lut {
  let size = 0, one = 0; const min = [0, 0, 0], max = [1, 1, 1], v: number[] = []; let title
  for (const raw of txt.split(/\r?\n/)) {
    const l = raw.trim(); if (!l || l[0] === '#') continue
    if (/^TITLE/i.test(l)) { title = l.replace(/^TITLE\s*"?|"$/gi, ''); continue }
    const p = l.split(/\s+/)
    if (/^LUT_3D_SIZE/i.test(l)) size = +p[1]
    else if (/^LUT_1D_SIZE/i.test(l)) one = +p[1]
    else if (/^DOMAIN_MIN/i.test(l)) p.slice(1, 4).forEach((x, i) => min[i] = +x)
    else if (/^DOMAIN_MAX/i.test(l)) p.slice(1, 4).forEach((x, i) => max[i] = +x)
    else if (/^LUT_3D_INPUT_RANGE/i.test(l)) { min.fill(+p[1]); max.fill(+p[2]) }
    else if (/^[-+.\d]/.test(l)) for (let i = 0; i < 3; i++) v.push(+p[i])
  }
  if (one && !size) { // 1D → cube équivalent
    size = 33; const o = new Float32Array(size ** 3 * 3), s = (x: number, ch: number) => { const f = x * (one - 1), i = Math.min(one - 2, Math.floor(f)); return v[i * 3 + ch] + (v[i * 3 + 3 + ch] - v[i * 3 + ch]) * (f - i) }
    let k = 0; for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) { o[k++] = s(r / (size - 1), 0); o[k++] = s(g / (size - 1), 1); o[k++] = s(b / (size - 1), 2) }
    return { size, data: o, min, max, title }
  }
  if (!size || size > 129 || v.length !== size ** 3 * 3 || v.some(x => !isFinite(x))) throw new Error('Fichier .cube invalide ou incomplet.')
  return { size, data: new Float32Array(v), min, max, title }
}

/** Zones d'exposition, en diaphragmes autour du gris moyen. Les trois premières agissent sous leur seuil, les autres au-dessus. */
export const ZONES: { id: Zone; label: string; at: number; soft: number; up: boolean }[] = [
  { id: 'noir', label: 'Noirs', at: -4.5, soft: 1.5, up: false }, { id: 'sombre', label: 'Sombres', at: -2.5, soft: 1.5, up: false }, { id: 'ombre', label: 'Ombres', at: 0, soft: 2, up: false },
  { id: 'clair', label: 'Clairs', at: 0, soft: 2, up: true }, { id: 'haut', label: 'Hautes lumières', at: 1.2, soft: 1, up: true }, { id: 'speculaire', label: 'Éclats', at: 2.4, soft: 0.8, up: true },
]
/** Champ de déplacement passant exactement par les points donnés : [teinte, saturation, Δteinte, Δsaturation, Δlumière]. Rend [Δu, Δv, Δlumière, 0] dans le plan des couleurs. */
export function warpField(pts: number[][], size = 0.16): (h: number, s: number) => number[] {
  const T = Math.PI * 2, uv = (h: number, s: number) => [s * Math.cos(h * T), s * Math.sin(h * T)], P = pts.slice(0, 48).map(p => uv(p[0], p[1])), D = pts.slice(0, 48).map((p, i) => { const q = uv(p[0] + (p[2] ?? 0), Math.max(0, p[1] + (p[3] ?? 0))); return [q[0] - P[i][0], q[1] - P[i][1], p[4] ?? 0] }), n = P.length
  // Deux points voisins qui tirent en sens contraire réduisent chacun leur étendue : sans cela, le champ s'emballerait entre eux.
  const top = Math.max(1e-6, ...D.map(d => Math.hypot(...d))), S = P.map((a, i) => Math.max(0.004, Math.min(size, ...P.map((b, j) => i === j ? size : 1.1 * Math.hypot(a[0] - b[0], a[1] - b[1]) / Math.min(1, 2 * Math.hypot(...D[i].map((v, k) => v - D[j][k])) / top + 1e-6)))))
  const phi = (a: number[], b: number[], r: number) => Math.exp(-((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) / (r * r)), A = P.map((a, i) => [...P.map((b, j) => phi(a, b, S[j]) + (i === j ? 1e-5 : 0)), ...D[i]])
  for (let i = 0; i < n; i++) { let m = i; for (let j = i + 1; j < n; j++) if (Math.abs(A[j][i]) > Math.abs(A[m][i])) m = j; [A[i], A[m]] = [A[m], A[i]]; for (let j = 0; j < n; j++) if (j !== i) { const k = A[j][i] / A[i][i]; for (let q = i; q < n + 3; q++) A[j][q] -= k * A[i][q] } }
  const W = A.map((r, i) => [0, 1, 2].map(c => r[n + c] / r[i]))
  // Le gris ne se colore pas : le champ s'éteint près du centre.
  return (h, s) => { const p = uv(h, s), o = [0, 0, 0, 0], e = Math.min(1, s / 0.05), k = e * e * (3 - 2 * e); for (let i = 0; i < n; i++) { const f = phi(p, P[i], S[i]) * k; for (let c = 0; c < 3; c++) o[c] += W[i][c] * f } const l = Math.hypot(...o) / top; if (l > 1.1) for (let c = 0; c < 3; c++) o[c] *= 1.1 / l; return o }
}
