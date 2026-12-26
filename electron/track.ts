// Suivi de mouvement : coins de Shi-Tomasi, flot optique pyramidal de Lucas-Kanade, estimation robuste (RANSAC).
import { app3, inv3, mul3 } from '../src/core/util'

export interface Img { w: number; h: number; d: Float32Array }
export const toImg = (b: Uint8Array, w: number, h: number): Img => ({ w, h, d: Float32Array.from(b) })
export function pyramid(a: Img, levels = 4): Img[] {
  const o = [blur(a)]
  for (let l = 1; l < levels; l++) { const p = o[l - 1], w = p.w >> 1, h = p.h >> 1; if (w < 24 || h < 24) break; const d = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * 2 * p.w + x * 2; d[y * w + x] = (p.d[i] + p.d[i + 1] + p.d[i + p.w] + p.d[i + p.w + 1]) / 4 } o.push(l < 2 ? { w, h, d } : { w, h, d }) }
  return o
}
function blur(a: Img): Img { const { w, h, d } = a, t = new Float32Array(w * h), o = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; t[i] = (d[x ? i - 1 : i] + 2 * d[i] + d[x < w - 1 ? i + 1 : i]) / 4 } for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; o[i] = (t[y ? i - w : i] + 2 * t[i] + t[y < h - 1 ? i + w : i]) / 4 } return { w, h, d: o } }

export type Pt = [number, number]
export function corners(a: Img, max = 300, inside?: (x: number, y: number) => boolean): Pt[] {
  const { w, h, d } = a, cell = Math.max(6, Math.round(Math.sqrt(w * h / max / (inside ? 6 : 1)))), out: { p: Pt; s: number }[] = [], R = 3
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h); for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; gx[i] = (d[i + 1] - d[i - 1]) / 2; gy[i] = (d[i + w] - d[i - w]) / 2 }
  for (let cy = 6; cy < h - 6; cy += cell) for (let cx = 6; cx < w - 6; cx += cell) {
    let bs = 0, bp: Pt | null = null
    for (let y = cy; y < Math.min(h - 6, cy + cell); y += 2) for (let x = cx; x < Math.min(w - 6, cx + cell); x += 2) {
      if (inside && !inside((x + 0.5) / w, (y + 0.5) / h)) continue
      let xx = 0, yy = 0, xy = 0; for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const k = (y + j) * w + x + i; xx += gx[k] * gx[k]; yy += gy[k] * gy[k]; xy += gx[k] * gy[k] }
      const s = (xx + yy) / 2 - Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy); if (s > bs) { bs = s; bp = [x, y] }
    }
    if (bp && bs > 60) out.push({ p: bp, s: bs })
  }
  return out.sort((a, b) => b.s - a.s).slice(0, max).map(o => o.p)
}
const samp = (a: Img, x: number, y: number) => { const w = a.w, X = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x, Y = y < 0 ? 0 : y > a.h - 1.001 ? a.h - 1.001 : y, i = X | 0, j = Y | 0, f = X - i, g = Y - j, k = j * w + i, d = a.d; return (d[k] * (1 - f) + d[k + 1] * f) * (1 - g) + (d[k + w] * (1 - f) + d[k + w + 1] * f) * g }
/** Suit un point de A vers B. `guess` : position initiale dans B. `A2` : jacobienne locale (échelle/rotation) du motif. */
function lk(A: Img[], B: Img[], p: Pt, guess: Pt, R = 7, J: [number, number, number, number] = [1, 0, 0, 1]): { p: Pt; err: number } | null {
  let gx = guess[0], gy = guess[1], err = 0; const n = (2 * R + 1) ** 2, T = new Float32Array(n), DX = new Float32Array(n), DY = new Float32Array(n)
  for (let l = Math.min(A.length, B.length) - 1; l >= 0; l--) {
    const s = 1 / (1 << l), a = A[l], b = B[l], px = (p[0] + 0.5) * s - 0.5, py = (p[1] + 0.5) * s - 0.5; let x = (gx + 0.5) * s - 0.5, y = (gy + 0.5) * s - 0.5
    let xx = 0, yy = 0, xy = 0, k = 0
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const u = px + J[0] * i + J[1] * j, v = py + J[2] * i + J[3] * j; T[k] = samp(a, u, v); const dx = (samp(a, u + J[0], v + J[2]) - samp(a, u - J[0], v - J[2])) / 2, dy = (samp(a, u + J[1], v + J[3]) - samp(a, u - J[1], v - J[3])) / 2; DX[k] = dx; DY[k] = dy; xx += dx * dx; yy += dy * dy; xy += dx * dy; k++ }
    const det = xx * yy - xy * xy; if (det < 1e-1) return null
    let mt = 0; for (let q = 0; q < n; q++) mt += T[q]; mt /= n
    for (let it = 0; it < 20; it++) {
      let mb = 0; k = 0; const V = new Float32Array(n); for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { V[k] = samp(b, x + i, y + j); mb += V[k++] } mb /= n
      let bx = 0, by = 0; err = 0; for (let q = 0; q < n; q++) { const e = T[q] - mt - (V[q] - mb); bx += e * DX[q]; by += e * DY[q]; err += Math.abs(e) }
      const ux = (yy * bx - xy * by) / det, uy = (xx * by - xy * bx) / det; x += ux; y += uy; if (ux * ux + uy * uy < 1e-4) break
    }
    gx = (x + 0.5) / s - 0.5; gy = (y + 0.5) / s - 0.5
    if (!(gx > -20 && gy > -20 && gx < A[0].w + 20 && gy < A[0].h + 20)) return null
  }
  return { p: [gx, gy], err: err / n }
}
export function flow(A: Img[], B: Img[], pts: Pt[], guess?: (p: Pt) => Pt, J?: [number, number, number, number]): (Pt | null)[] {
  return pts.map(p => { const f = lk(A, B, p, guess ? guess(p) : p, 7, J); if (!f || f.err > 14 || f.p[0] < 1 || f.p[1] < 1 || f.p[0] > B[0].w - 2 || f.p[1] > B[0].h - 2) return null; if (J) return f.p; const r = lk(B, A, f.p, p); return r && Math.hypot(r.p[0] - p[0], r.p[1] - p[1]) < 0.8 ? f.p : null })
}
export type Model = 'translation' | 'similarity' | 'homography'
const solve = (M: number[][], v: number[]) => { const n = v.length, a = M.map((r, i) => [...r, v[i]]); for (let i = 0; i < n; i++) { let p = i; for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r; if (Math.abs(a[p][i]) < 1e-12) return null;[a[i], a[p]] = [a[p], a[i]]; for (let r = 0; r < n; r++) if (r !== i) { const f = a[r][i] / a[i][i]; for (let c = i; c <= n; c++) a[r][c] -= f * a[i][c] } } return a.map((r, i) => r[n] / r[i]) }
function fit(m: Model, a: Pt[], b: Pt[]): number[] | null {
  const n = a.length
  if (m === 'translation') { let x = 0, y = 0; for (let i = 0; i < n; i++) { x += b[i][0] - a[i][0]; y += b[i][1] - a[i][1] } return [1, 0, x / n, 0, 1, y / n, 0, 0, 1] }
  if (m === 'similarity') { let ax = 0, ay = 0, bx = 0, by = 0; for (let i = 0; i < n; i++) { ax += a[i][0]; ay += a[i][1]; bx += b[i][0]; by += b[i][1] } ax /= n; ay /= n; bx /= n; by /= n; let p = 0, q = 0, s = 0; for (let i = 0; i < n; i++) { const x = a[i][0] - ax, y = a[i][1] - ay, u = b[i][0] - bx, v = b[i][1] - by; p += x * u + y * v; q += x * v - y * u; s += x * x + y * y } if (s < 1e-9) return null; p /= s; q /= s; return [p, -q, bx - p * ax + q * ay, q, p, by - q * ax - p * ay, 0, 0, 1] }
  // Homographie : moindres carrés sur coordonnées normalisées.
  const nz = (p: Pt[]) => { let x = 0, y = 0; for (const q of p) { x += q[0]; y += q[1] } x /= n; y /= n; let d = 0; for (const q of p) d += Math.hypot(q[0] - x, q[1] - y); const s = Math.SQRT2 * n / (d || 1); return [s, 0, -s * x, 0, s, -s * y, 0, 0, 1] }, Ta = nz(a), Tb = nz(b), A = Array.from({ length: 8 }, () => new Array(8).fill(0)), v = new Array(8).fill(0)
  for (let i = 0; i < n; i++) { const [x, y] = app3(Ta, ...a[i]), [u, w] = app3(Tb, ...b[i]); for (const [r, t] of [[[x, y, 1, 0, 0, 0, -u * x, -u * y], u], [[0, 0, 0, x, y, 1, -w * x, -w * y], w]] as [number[], number][]) for (let j = 0; j < 8; j++) { v[j] += r[j] * t; for (let k = 0; k < 8; k++) A[j][k] += r[j] * r[k] } }
  const h = solve(A, v); if (!h) return null; const H = mul3(inv3(Tb), mul3([...h, 1], Ta)); return H.map(q => q / H[8])
}
export function robust(m: Model, a: Pt[], b: Pt[], tol = 1.2): { H: number[]; inliers: number[] } | null {
  const k = m === 'translation' ? 1 : m === 'similarity' ? 2 : 4, n = a.length; if (n < Math.max(k, 3)) return null
  let best: number[] = [], s = 12345; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) % n
  const inl = (H: number[], t: number) => { const o: number[] = []; for (let i = 0; i < n; i++) { const q = app3(H, ...a[i]); if (Math.hypot(q[0] - b[i][0], q[1] - b[i][1]) < t) o.push(i) } return o }
  for (let it = 0; it < 400; it++) { const p = new Set<number>(); while (p.size < k) p.add(rnd()); const i = [...p], H = fit(m, i.map(x => a[x]), i.map(x => b[x])); if (!H || !H.every(isFinite)) continue; const o = inl(H, tol); if (o.length > best.length) { best = o; if (o.length > n * 0.95 && it > 30) break } }
  if (best.length < Math.max(k, 3)) return null
  let H: number[] | null = null; for (let r = 0; r < 4; r++) { H = fit(m, best.map(i => a[i]), best.map(i => b[i])); if (!H) return null; const o = inl(H, tol); if (o.length < best.length * 0.7) break; best = o }
  return H ? { H, inliers: best } : null
}
/** Suit une région (ou toute l'image) à partir de l'image de référence. Renvoie les homographies cumulées, en coordonnées normalisées. */
export class RegionTracker {
  private ref!: Img[]; private prev!: Img[]; private refPts: Pt[] = []; H = [1, 0, 0, 0, 1, 0, 0, 0, 1]; lost = 0; quality = 1
  constructor(private model: Model, private region: ((x: number, y: number) => boolean) | undefined, private exclude?: (x: number, y: number) => boolean) {}
  private ok = (x: number, y: number) => (!this.region || this.region(x, y)) && !this.exclude?.(x, y)
  start(a: Img) { this.ref = this.prev = pyramid(a); this.refPts = corners(a, this.region ? 200 : 350, this.region || this.exclude ? this.ok : undefined); return this.refPts.length }
  step(a: Img): number[] {
    const cur = pyramid(a), w = a.w, h = a.h, Hi = inv3(this.H); let next: number[] | null = null
    // 1. Mouvement depuis l'image précédente
    const src = corners(this.prev[0], this.region ? 160 : 260, (x, y) => { const q = app3(Hi, x * w, y * h); return q[0] >= 0 && q[1] >= 0 && q[0] < w && q[1] < h && this.ok(q[0] / w, q[1] / h) }), f = flow(this.prev, cur, src), A: Pt[] = [], B: Pt[] = []; src.forEach((p, i) => { if (f[i]) { A.push(p); B.push(f[i]!) } })
    const m: Model = A.length < 8 && this.model !== 'translation' ? (A.length < 5 ? 'translation' : 'similarity') : this.model, r = robust(m, A, B); let q = r ? r.inliers.length / Math.max(1, src.length) : 0
    if (r) next = mul3(r.H, this.H)
    // 2. Recalage direct sur la référence, qui annule la dérive
    if (next && this.refPts.length >= 8) {
      const N = next, J = (p: Pt): [number, number, number, number] => { const c = app3(N, ...p), i = app3(N, p[0] + 1, p[1]), j = app3(N, p[0], p[1] + 1), a = i[0] - c[0], d = i[1] - c[1], b = j[0] - c[0], e = j[1] - c[1], D = a * e - b * d; return Math.abs(D) < 0.05 ? [1, 0, 0, 1] : [e / D, -b / D, -d / D, a / D] }
      const C: Pt[] = [], D: Pt[] = []; for (const p of this.refPts) { const g = app3(N, ...p); if (g[0] < 2 || g[1] < 2 || g[0] > w - 3 || g[1] > h - 3) continue; const t = flow(this.ref, cur, [p], () => g, J(p))[0]; if (t && Math.hypot(t[0] - g[0], t[1] - g[1]) < 6) { C.push(p); D.push(t) } }
      const z = robust(this.model, C, D, 1); if (z && z.inliers.length >= Math.max(8, this.refPts.length * 0.25)) { next = z.H; q = Math.max(q, z.inliers.length / this.refPts.length) }
    }
    if (next && next.every(isFinite)) { this.H = next; this.lost = 0 } else this.lost++
    this.quality = q; this.prev = cur; const S = [w, 0, 0, 0, h, 0, 0, 0, 1]; return this.norm(S)
  }
  private norm(S: number[]) { const N = mul3(inv3(S), mul3(this.H, S)); return N.map(v => v / N[8]) }
}

/** Couche de gris la plus utile au suivi d'une zone : la direction de couleur qui y varie le plus, étirée. Un repère rouge sur fond vert a la même luminance que lui, et disparaîtrait d'un gris ordinaire. */
export function contrast(rgb: Uint8Array, w: number, h: number, inside?: (x: number, y: number) => boolean): (rgb: Uint8Array) => Img {
  const luma = [0.2126, 0.7152, 0.0722]; let v = luma, mean = [0, 0, 0], gain = 1
  if (inside) {
    const C = [0, 0, 0, 0, 0, 0], idx: number[] = []; let n = 0; const S = 2
    for (let y = S; y < h - S; y++) for (let x = S; x < w - S; x++) { if (!inside((x + 0.5) / w, (y + 0.5) / h)) continue; const i = (y * w + x) * 3; idx.push(i); n++; for (let c = 0; c < 3; c++) mean[c] += rgb[i + c]; for (const o of [S * 3, S * w * 3]) { const a = rgb[i + o] - rgb[i - o], b = rgb[i + o + 1] - rgb[i - o + 1], c = rgb[i + o + 2] - rgb[i - o + 2]; C[0] += a * a; C[1] += a * b; C[2] += a * c; C[3] += b * b; C[4] += b * c; C[5] += c * c } }
    if (n > 8) {
      mean = mean.map(q => q / n); let u = luma; for (let k = 0; k < 40; k++) { const a = [C[0] * u[0] + C[1] * u[1] + C[2] * u[2], C[1] * u[0] + C[3] * u[1] + C[4] * u[2], C[2] * u[0] + C[4] * u[1] + C[5] * u[2]], l = Math.hypot(...a); if (l < 1e-6) break; u = a.map(q => q / l) }
      v = u; const d = Float32Array.from(idx, i => Math.abs((rgb[i] - mean[0]) * v[0] + (rgb[i + 1] - mean[1]) * v[1] + (rgb[i + 2] - mean[2]) * v[2])).sort(); gain = Math.min(4, Math.max(1, 90 / Math.max(1, d[Math.floor(d.length * 0.99)])))
    } else mean = [0, 0, 0]
  }
  return q => { const d = new Float32Array(w * h); for (let i = 0, j = 0; i < d.length; i++, j += 3) d[i] = ((q[j] - mean[0]) * v[0] + (q[j + 1] - mean[1]) * v[1] + (q[j + 2] - mean[2]) * v[2]) * gain + (inside ? 128 : 0); return { w, h, d } }
}
/** Ressemblance de deux fenêtres, de -1 à 1, sans tenir compte de la lumière ni du contraste. */
function likeness(A: Img, a: Pt, B: Img, b: Pt, rx: number, ry: number, st = 1) {
  let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0; for (let j = -ry; j <= ry; j += st) for (let i = -rx; i <= rx; i += st) { const p = samp(A, a[0] + i, a[1] + j), q = samp(B, b[0] + i, b[1] + j); n++; sa += p; sb += q; aa += p * p; bb += q * q; ab += p * q }
  const va = aa - sa * sa / n, vb = bb - sb * sb / n; return va < n || vb < n * 0.2 ? 0 : (ab - sa * sb / n) / Math.sqrt(va * vb)
}
/** Variance d'une fenêtre. */
function spread(A: Img, a: Pt, rx: number, ry: number) { let n = 0, m = 0, q = 0; for (let j = -ry; j <= ry; j++) for (let i = -rx; i <= rx; i++) { const v = samp(A, a[0] + i, a[1] + j); n++; m += v; q += v * v } return q / n - (m / n) ** 2 }
/** Suit un seul motif, comme un repère collé sur un fond vert : recherche alentour puis calage plus fin que le pixel, toujours sur l'image de départ pour ne pas dériver. */
export class PatternTracker {
  private ref!: Img[]; private last!: Img[]; private lastAt: Pt; private v: Pt = [0, 0]; private at: Pt; lost = 0; quality = 1
  constructor(private c: Pt, private rx: number, private ry: number) { this.at = this.lastAt = c }
  /** Vrai si le motif se distingue assez de ce qui l'entoure. */
  start(a: Img) { this.ref = this.last = pyramid(a); const { c, rx, ry } = this; let far = -1; for (const [x, y] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) far = Math.max(far, likeness(a, c, a, [c[0] + x * rx * 0.7, c[1] + y * ry * 0.7], rx, ry)); 
    // Le grain disparaît quand on réduit l'image, un vrai motif reste.
    const l = Math.min(rx, ry) >= 8 && this.ref.length > 2 ? 2 : 1, s = 1 / (1 << l), keep = spread(this.ref[l], [(c[0] + 0.5) * s - 0.5, (c[1] + 0.5) * s - 0.5], rx * s, ry * s) / Math.max(1e-6, spread(this.ref[0], c, rx, ry))
    return far > -1 && far < 0.96 && keep > (l === 2 ? 0.25 : 0.6) }
  step(a: Img): number[] {
    const cur = pyramid(a), { c, rx, ry } = this, g: Pt = [this.at[0] + this.v[0], this.at[1] + this.v[1]]; let l = 0; while (l < cur.length - 1 && Math.min(rx, ry) / (1 << (l + 1)) >= 4) l++
    const s = 1 / (1 << l), T: Pt = [(c[0] + 0.5) * s - 0.5, (c[1] + 0.5) * s - 0.5], G: Pt = [(g[0] + 0.5) * s - 0.5, (g[1] + 0.5) * s - 0.5], X = Math.max(2, rx * s), Y = Math.max(2, ry * s), D = Math.ceil(Math.max(6, Math.max(X, Y) * 1.5)); let best = -2, bp = G
    for (let j = -D; j <= D; j++) for (let i = -D; i <= D; i++) { const q: Pt = [G[0] + i, G[1] + j]; if (q[0] < 0 || q[1] < 0 || q[0] > cur[l].w - 1 || q[1] > cur[l].h - 1) continue; const z = likeness(this.ref[l], T, cur[l], q, X, Y) - 0.02 * Math.hypot(i, j) / D; if (z > best) { best = z; bp = q } }
    const near: Pt = [(bp[0] + 0.5) / s - 0.5, (bp[1] + 0.5) / s - 0.5], R = Math.min(24, Math.max(5, Math.round(Math.max(rx, ry)))), lv = Math.min(2, l + 1), st = Math.max(1, Math.round(Math.max(rx, ry) / 16)); let p = near, q = likeness(this.ref[0], c, cur[0], near, rx, ry, st)
    for (const [A, o] of [[this.ref, c], [this.last, this.lastAt]] as const) { const f = lk(A.slice(0, lv), cur.slice(0, lv), o, near, R); if (!f || Math.hypot(f.p[0] - near[0], f.p[1] - near[1]) > Math.max(rx, ry)) continue; const z = likeness(this.ref[0], c, cur[0], f.p, rx, ry, st); if (z > q + (A === this.ref ? 0 : 0.03)) { q = z; p = f.p } }
    if (q > 0.5) { this.v = this.lost ? [0, 0] : [p[0] - this.at[0], p[1] - this.at[1]]; this.at = p; this.lost = 0; this.last = cur; this.lastAt = p } else { this.lost++; this.v = [0, 0] }
    this.quality = Math.max(0, q); return [1, 0, (this.at[0] - c[0]) / a.w, 0, 1, (this.at[1] - c[1]) / a.h, 0, 0, 1]
  }
}
