// Caméra retrouvée : à partir de points suivis dans un plan filmé, on calcule la position de la caméra à chaque image, la focale, la déformation de l'objectif et la place des points dans l'espace.
// Étapes : points suivis sur tout le plan, images clés, première paire, ajout des autres images une à une, puis ajustement de tout l'ensemble (faisceaux, Levenberg-Marquardt avec complément de Schur).
// Ici la caméra regarde vers +z et y descend ; tout est converti à la fin dans le repère de l'application. Mesures en demi-largeurs d'image, écarts en pixels d'une image de 1920.
import { corners, flow, pyramid, robust, type Img, type Pt } from './track'
import type { Solve } from '../src/engine/space'

type M = Float64Array | number[]
export interface Track { from: number; p: number[][] }
interface Obs { c: number; u: number; v: number; ok: boolean }
interface Point { X: number[]; obs: Obs[]; live: boolean }
interface Cam { R: number[]; t: number[] }
const PX = 960
const rnd = (s = 7) => () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff

// ——— Petites matrices, rangées par lignes
const mm = (a: M, b: M) => { const o = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]; return o as number[] }, mv = (a: M, v: M) => [a[0] * v[0] + a[1] * v[1] + a[2] * v[2], a[3] * v[0] + a[4] * v[1] + a[5] * v[2], a[6] * v[0] + a[7] * v[1] + a[8] * v[2]], tr = (a: M) => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]], I3 = () => [1, 0, 0, 0, 1, 0, 0, 0, 1], det = (a: M) => a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6])
const dot = (a: M, b: M) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], nrm = (a: number[]) => { const l = Math.hypot(...a) || 1; return a.map(x => x / l) }, cross = (a: M, b: M) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const expm = (w: number[]) => { const t = Math.hypot(...w), a = t < 1e-8 ? 1 : Math.sin(t) / t, b = t < 1e-8 ? 0.5 : (1 - Math.cos(t)) / (t * t), [x, y, z] = w; return [1 - b * (y * y + z * z), b * x * y - a * z, b * x * z + a * y, b * x * y + a * z, 1 - b * (x * x + z * z), b * y * z - a * x, b * x * z - a * y, b * y * z + a * x, 1 - b * (x * x + y * y)] }
/** Valeurs et vecteurs propres d'une matrice symétrique, de la plus petite à la plus grande (Jacobi). */
function eigen(A: number[][]): { v: number[][]; w: number[] } {
  const n = A.length, a = A.map(r => [...r]), V = A.map((_, i) => A.map((_, j) => +(i === j)))
  for (let s = 0; s < 60; s++) { let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] ** 2; if (off < 1e-26) break
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) { if (Math.abs(a[p][q]) < 1e-300) continue; const h = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(h || 1) / (Math.abs(h) + Math.sqrt(h * h + 1)), c = 1 / Math.sqrt(t * t + 1), k = t * c; for (let i = 0; i < n; i++) { const x = a[i][p], y = a[i][q]; a[i][p] = c * x - k * y; a[i][q] = k * x + c * y } for (let i = 0; i < n; i++) { const x = a[p][i], y = a[q][i]; a[p][i] = c * x - k * y; a[q][i] = k * x + c * y } for (let i = 0; i < n; i++) { const x = V[i][p], y = V[i][q]; V[i][p] = c * x - k * y; V[i][q] = k * x + c * y } } }
  const o = a.map((_, i) => i).sort((i, j) => a[i][i] - a[j][j]); return { w: o.map(i => a[i][i]), v: o.map(i => V.map(r => r[i])) }
}
function svd3(A: number[]): { U: number[]; s: number[]; V: number[] } {
  const B = mm(tr(A), A), e = eigen([[B[0], B[1], B[2]], [B[3], B[4], B[5]], [B[6], B[7], B[8]]]), v = [e.v[2], e.v[1], e.v[0]], s = [e.w[2], e.w[1], e.w[0]].map(x => Math.sqrt(Math.max(0, x))), u = v.map((q, i) => { const r = mv(A, q); return s[i] > 1e-12 * (s[0] || 1) ? r.map(x => x / s[i]) : r })
  u[0] = nrm(u[0]); u[1] = nrm(u[1].map((x, i) => x - u[0][i] * dot(u[0], u[1]))); if (s[2] <= 1e-9 * s[0]) u[2] = cross(u[0], u[1]); return { U: [u[0][0], u[1][0], u[2][0], u[0][1], u[1][1], u[2][1], u[0][2], u[1][2], u[2][2]], s, V: [v[0][0], v[1][0], v[2][0], v[0][1], v[1][1], v[2][1], v[0][2], v[1][2], v[2][2]] }
}
/** Rotation la plus proche qui amène les directions a sur les directions b. */
function align(a: number[][], b: number[][], w?: number[]) { const H = new Array(9).fill(0); a.forEach((p, k) => { for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) H[i * 3 + j] += (w ? w[k] : 1) * b[k][i] * p[j] }); const { U, V } = svd3(H), d = Math.sign(det(U) * det(V)) || 1, D = [1, 0, 0, 0, 1, 0, 0, 0, d]; return mm(U, mm(D, tr(V))) }
/** Résout un système symétrique défini positif, sur place. */
function chol(A: Float64Array, b: Float64Array, n: number): boolean {
  for (let j = 0; j < n; j++) { const J = j * n; let d = A[J + j]; for (let k = 0; k < j; k++) d -= A[J + k] * A[J + k]; if (!(d > 1e-300)) return false; const r = Math.sqrt(d), ir = 1 / r; A[J + j] = r; for (let i = j + 1; i < n; i++) { const I = i * n; let s = A[I + j]; for (let k = 0; k < j; k++) s -= A[I + k] * A[J + k]; A[I + j] = s * ir } }
  for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= A[i * n + k] * b[k]; b[i] = s / A[i * n + i] } for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let k = i + 1; k < n; k++) s -= A[k * n + i] * b[k]; b[i] = s / A[i * n + i] } return true
}

// ——— Points suivis sur tout le plan
/** Suit des centaines de points d'une image à l'autre, et en ajoute dès qu'il en manque. `skip` : zones à ignorer (sujets mobiles détourés). */
export class Follower {
  tracks: Track[] = []; private live: { t: Track; p: Pt; v: Pt }[] = []; private prev?: Img[]; n = 0
  constructor(private max = 420, private skip?: (x: number, y: number, f: number) => boolean) {}
  push(a: Img) {
    const cur = pyramid(a), f = this.n++, { w, h } = a
    if (this.prev) { const g = new Map(this.live.map(l => [l.p, l.v])), q = flow(this.prev, cur, this.live.map(l => l.p), p => { const v = g.get(p)!; return [p[0] + v[0], p[1] + v[1]] }), next: typeof this.live = []; this.live.forEach((l, i) => { const p = q[i]; if (!p || p[0] < 8 || p[1] < 8 || p[0] > w - 9 || p[1] > h - 9 || this.skip?.((p[0] + 0.5) / w, (p[1] + 0.5) / h, f)) return; l.t.p.push(this.norm(p, w, h)); next.push({ t: l.t, p, v: [p[0] - l.p[0], p[1] - l.p[1]] }) }); this.live = next }
    if (this.live.length < this.max * 0.8) {
      const c = Math.max(8, Math.round(Math.sqrt(w * h / this.max) * 0.7)), W = Math.ceil(w / c), busy = new Set(this.live.map(l => Math.floor(l.p[1] / c) * W + Math.floor(l.p[0] / c))), near = (x: number, y: number) => { const i = Math.floor(x * w / c), j = Math.floor(y * h / c); return busy.has(j * W + i) }
      for (const p of corners(cur[0], this.max * 3, (x, y) => !near(x, y) && !this.skip?.(x, y, f))) { if (this.live.length >= this.max) break; const k = Math.floor(p[1] / c) * W + Math.floor(p[0] / c); if (busy.has(k)) continue; busy.add(k); const t = { from: f, p: [this.norm(p, w, h)] }; this.tracks.push(t); this.live.push({ t, p, v: [0, 0] }) }
    }
    this.prev = cur; return this.live.length
  }
  private norm = (p: Pt, w: number, h: number) => [(p[0] + 0.5 - w / 2) / (w / 2), (p[1] + 0.5 - h / 2) / (w / 2)]
}
const seen = (t: Track, f: number) => t.p[f - t.from]
const common = (ts: Track[], a: number, b: number) => ts.filter(t => seen(t, a) && seen(t, b))

// ——— L'ensemble : caméras, points, objectif
class World {
  cams = new Map<number, Cam>(); F = 2; k = 0
  constructor(public pts: Point[]) {}
  proj(c: Cam, X: number[]): [number, number, number] { const p = mv(c.R, X), z = p[2] + c.t[2], x = this.F * (p[0] + c.t[0]) / z, y = this.F * (p[1] + c.t[1]) / z, d = 1 + this.k * (x * x + y * y); return [x * d, y * d, z] }
  ideal(u: number, v: number) { let a = u, b = v; if (this.k) for (let i = 0; i < 8; i++) { const d = 1 + this.k * (a * a + b * b); a = u / d; b = v / d } return [a / this.F, b / this.F] }
  err(p: Point, o: Obs) { const q = this.proj(this.cams.get(o.c)!, p.X); return q[2] > 1e-6 ? Math.hypot(q[0] - o.u, q[1] - o.v) * PX : 1e6 }
  stats() { const l: number[] = []; for (const p of this.pts) if (p.live) for (const o of p.obs) if (o.ok && this.cams.has(o.c)) l.push(this.err(p, o)); l.sort((a, b) => a - b); return { n: l.length, mean: l.length ? l.reduce((a, b) => a + b, 0) / l.length : 1e6, med: l[l.length >> 1] ?? 1e6 } }
  /** Écarte les mesures trop loin de leur place, et rappelle celles qui y reviennent. */
  prune(tol: number) { for (const p of this.pts) if (p.live) { let n = 0; for (const o of p.obs) if (this.cams.has(o.c)) { o.ok = this.err(p, o) < tol; if (o.ok) n++ } if (n < 2) p.live = false } }
  /** Position d'une caméra seule, les points étant connus. */
  pose(f: number, from: Cam, fixed = false): { c: Cam; n: number; e: number } | null {
    let c: Cam = { R: [...from.R], t: [...from.t] }; const l = this.pts.filter(p => p.live).flatMap(p => { const o = p.obs.find(o => o.c === f); return o ? [{ p, o }] : [] }); if (l.length < 6) return null
    const cost = (c: Cam, s: number) => { let e = 0; for (const { p, o } of l) { const q = this.proj(c, p.X), r = q[2] > 1e-6 ? ((q[0] - o.u) ** 2 + (q[1] - o.v) ** 2) * PX * PX : 1e6; e += Math.log1p(r / (s * s)) } return e }
    for (const s of [24, 6, 2]) { let mu = 1e-4, best = cost(c, s); for (let it = 0; it < 14; it++) {
      const A = new Float64Array(36), b = new Float64Array(6); for (const { p, o } of l) { const J = this.jac(c, p.X); if (!J) continue; const r = [(J.q[0] - o.u) * PX, (J.q[1] - o.v) * PX], w = 1 / (s * s + r[0] ** 2 + r[1] ** 2); for (let a = 0; a < 2; a++) for (let i = 0; i < 6; i++) { if (fixed && i > 2) continue; b[i] -= w * J.c[a * 6 + i] * r[a]; for (let j = 0; j <= i; j++) A[i * 6 + j] += w * J.c[a * 6 + i] * J.c[a * 6 + j] } }
      let done = false; for (let tr = 0; tr < 6; tr++) { const B = A.slice(), x = b.slice(); for (let i = 0; i < 6; i++) B[i * 7] += mu * B[i * 7] + 1e-9; if (!chol(B, x, 6)) { mu *= 10; continue } const n: Cam = { R: mm(expm([x[0], x[1], x[2]]), c.R), t: [c.t[0] + x[3], c.t[1] + x[4], c.t[2] + x[5]] }, e = cost(n, s); if (e < best) { done = best - e < 1e-7 * best; best = e; c = n; mu = Math.max(1e-9, mu / 10); break } mu *= 10; if (tr === 5) done = true } if (done) break
    } }
    let n = 0, e = 0; for (const { p, o } of l) { const q = this.proj(c, p.X), r = q[2] > 0 ? Math.hypot(q[0] - o.u, q[1] - o.v) * PX : 1e6; if (r < 4) { n++; e += r } } return { c, n, e: n ? e / n : 1e6 }
  }
  /** Dérivées d'une projection : caméra (rotation, translation), point, focale (logarithme) et déformation. */
  jac(c: Cam, X: number[]) {
    const p = mv(c.R, X), Y = [p[0] + c.t[0], p[1] + c.t[1], p[2] + c.t[2]], z = Y[2]; if (z < 1e-6) return null; const F = this.F, k = this.k, a = F * Y[0] / z, b = F * Y[1] / z, r2 = a * a + b * b, d = 1 + k * r2, D = [d + 2 * k * a * a, 2 * k * a * b, 2 * k * a * b, d + 2 * k * b * b], g = F / z * PX, P = [g, 0, -a / z * PX, 0, g, -b / z * PX], Q = [D[0] * P[0], D[1] * P[4], D[0] * P[2] + D[1] * P[5], D[2] * P[0], D[3] * P[4], D[2] * P[2] + D[3] * P[5]], C = new Array(12), G = new Array(6)
    for (let r = 0; r < 2; r++) { const [x, y, w] = [Q[r * 3], Q[r * 3 + 1], Q[r * 3 + 2]]; C[r * 6] = -y * p[2] + w * p[1]; C[r * 6 + 1] = x * p[2] - w * p[0]; C[r * 6 + 2] = -x * p[1] + y * p[0]; C[r * 6 + 3] = x; C[r * 6 + 4] = y; C[r * 6 + 5] = w; for (let j = 0; j < 3; j++) G[r * 3 + j] = x * c.R[j] + y * c.R[3 + j] + w * c.R[6 + j] }
    return { q: [a * d, b * d], c: C as number[], p: G as number[], i: [(D[0] * a + D[1] * b) * PX, a * r2 * PX, (D[2] * a + D[3] * b) * PX, b * r2 * PX] }
  }
  /** Ajuste tout ensemble. */
  bundle(o: { F?: boolean; k?: boolean; it?: number; s?: number; fixed?: boolean; only?: number[]; abort?: () => void }) {
    const ids = [...this.cams.keys()].filter(i => !o.only || o.only.includes(i)).sort((a, b) => a - b), at = new Map(ids.map((id, i) => [id, i])), nc = ids.length, dF = o.F ? 1 : 0, dk = o.k ? 1 : 0, N = nc * 6 + dF + dk, s2 = (o.s ?? 2) ** 2, pts = this.pts.filter(p => p.live), use = pts.map(p => p.obs.filter(q => q.ok && at.has(q.c))), L0 = nc * 6
    const cost = () => { let e = 0; for (let i = 0; i < pts.length; i++) for (const q of use[i]) { const r = this.proj(this.cams.get(q.c)!, pts[i].X); e += Math.log1p(r[2] > 1e-6 ? ((r[0] - q.u) ** 2 + (r[1] - q.v) ** 2) * PX * PX / s2 : 1e6) } if (this.k) e += this.k * this.k * 50; return e }
    let mu = 1e-3, best = cost()
    for (let it = 0; it < (o.it ?? 12); it++) {
      o.abort?.(); const H = new Float64Array(N * N), b = new Float64Array(N), Vp: { V: number[]; g: number[]; W: Float64Array; cs: number[] }[] = []
      for (let i = 0; i < pts.length; i++) {
        const V = [0, 0, 0, 0, 0, 0], g = [0, 0, 0], ob = use[i], cs: number[] = [], W = new Float64Array(ob.length * 18 + 6), wi = ob.length * 18
        ob.forEach(q => { const ci = at.get(q.c)!, J = this.jac(this.cams.get(q.c)!, pts[i].X); if (!J) return; const r0 = (J.q[0] - q.u) * PX, r1 = (J.q[1] - q.v) * PX, w = 1 / (s2 + r0 * r0 + r1 * r1), B = ci * 6, n = cs.length; cs.push(ci)
          for (let a = 0; a < 2; a++) { const r = a ? r1 : r0, P0 = J.p[a * 3], P1 = J.p[a * 3 + 1], P2 = J.p[a * 3 + 2]; V[0] += w * P0 * P0; V[1] += w * P0 * P1; V[2] += w * P0 * P2; V[3] += w * P1 * P1; V[4] += w * P1 * P2; V[5] += w * P2 * P2; g[0] -= w * P0 * r; g[1] -= w * P1 * r; g[2] -= w * P2 * r
            for (let x = 0; x < 6; x++) { const c = J.c[a * 6 + x] * w; b[B + x] -= c * r; for (let y = 0; y <= x; y++) H[(B + x) * N + B + y] += c * J.c[a * 6 + y]; W[n * 18 + x * 3] += c * P0; W[n * 18 + x * 3 + 1] += c * P1; W[n * 18 + x * 3 + 2] += c * P2 }
            for (let e = 0; e < 2; e++) { if (e ? !dk : !dF) continue; const E = L0 + (e ? dF : 0), c = J.i[a * 2 + e] * w; b[E] -= c * r; for (let y = 0; y < 6; y++) H[E * N + B + y] += c * J.c[a * 6 + y]; H[E * N + E] += c * J.i[a * 2 + e]; if (e && dF) H[E * N + L0] += c * J.i[a * 2]; W[wi + e * 3] += c * P0; W[wi + e * 3 + 1] += c * P1; W[wi + e * 3 + 2] += c * P2 } } })
        Vp.push({ V, g, W, cs })
      }
      if (dk) { H[(N - 1) * N + N - 1] += 100; b[N - 1] -= 100 * this.k }
      let stop = false; for (let tr = 0; tr < 8; tr++) {
        const S = H.slice(), x = b.slice(); for (let i = 0; i < N; i++) S[i * N + i] += mu * S[i * N + i] + 1e-9; const inv: number[][] = []
        for (let i = 0; i < pts.length; i++) {
          const { V, g, W, cs } = Vp[i], a = V[0] * (1 + mu) + 1e-9, d = V[3] * (1 + mu) + 1e-9, f = V[5] * (1 + mu) + 1e-9, B = V[1], C = V[2], E = V[4], D = a * (d * f - E * E) - B * (B * f - E * C) + C * (B * E - d * C), z = 1 / D, U = [(d * f - E * E) * z, (C * E - B * f) * z, (B * E - C * d) * z, (a * f - C * C) * z, (B * C - a * E) * z, (a * d - B * B) * z]; inv.push(U)
          const m = cs.length, wi = W.length - 6, ext = dF + dk, rows = m * 6 + ext, Y = new Float64Array(rows * 3), Wr = (r: number) => r < m * 6 ? Math.floor(r / 6) * 18 + (r % 6) * 3 : wi + (r - m * 6 + (dF ? 0 : 1)) * 3, idx = (r: number) => r < m * 6 ? cs[Math.floor(r / 6)] * 6 + r % 6 : L0 + r - m * 6
          for (let r = 0; r < rows; r++) { const q = Wr(r), p0 = W[q], p1 = W[q + 1], p2 = W[q + 2]; Y[r * 3] = p0 * U[0] + p1 * U[1] + p2 * U[2]; Y[r * 3 + 1] = p0 * U[1] + p1 * U[3] + p2 * U[4]; Y[r * 3 + 2] = p0 * U[2] + p1 * U[4] + p2 * U[5]; x[idx(r)] -= Y[r * 3] * g[0] + Y[r * 3 + 1] * g[1] + Y[r * 3 + 2] * g[2] }
          for (let r = 0; r < rows; r++) { const R = idx(r) * N, y0 = Y[r * 3], y1 = Y[r * 3 + 1], y2 = Y[r * 3 + 2]; for (let c = 0; c <= r; c++) { const q = Wr(c); S[R + idx(c)] -= y0 * W[q] + y1 * W[q + 1] + y2 * W[q + 2] } }
        }
        if (o.fixed) for (let i = 0; i < nc; i++) for (let j = 3; j < 6; j++) { const r = i * 6 + j; for (let c = 0; c < N; c++) { S[r * N + c] = 0; S[c * N + r] = 0 } S[r * N + r] = 1; x[r] = 0 }
        if (!chol(S, x, N)) { mu *= 10; continue }
        const oldC = ids.map(i => this.cams.get(i)!), oldX = pts.map(p => p.X), oF = this.F, ok = this.k
        ids.forEach((id, i) => { const c = oldC[i], B = i * 6; this.cams.set(id, { R: mm(expm([x[B], x[B + 1], x[B + 2]]), c.R), t: [c.t[0] + x[B + 3], c.t[1] + x[B + 4], c.t[2] + x[B + 5]] }) }); if (dF) this.F = oF * Math.exp(Math.max(-0.3, Math.min(0.3, x[L0]))); if (dk) this.k = Math.max(-0.4, Math.min(0.4, ok + x[N - 1]))
        for (let i = 0; i < pts.length; i++) { const { g, W, cs } = Vp[i], U = inv[i], h = [...g], wi = W.length - 6; cs.forEach((c, n) => { for (let q = 0; q < 6; q++) { const v = x[c * 6 + q], z = n * 18 + q * 3; h[0] -= W[z] * v; h[1] -= W[z + 1] * v; h[2] -= W[z + 2] * v } }); if (dF) for (let j = 0; j < 3; j++) h[j] -= W[wi + j] * x[L0]; if (dk) for (let j = 0; j < 3; j++) h[j] -= W[wi + 3 + j] * x[N - 1]; const X = oldX[i]; pts[i].X = [X[0] + U[0] * h[0] + U[1] * h[1] + U[2] * h[2], X[1] + U[1] * h[0] + U[3] * h[1] + U[4] * h[2], X[2] + U[2] * h[0] + U[4] * h[1] + U[5] * h[2]] }
        const e = cost(); if (e < best) { stop = best - e < 1e-6 * best; best = e; mu = Math.max(1e-10, mu / 8); break } ids.forEach((id, i) => this.cams.set(id, oldC[i])); pts.forEach((p, i) => { p.X = oldX[i] }); this.F = oF; this.k = ok; mu *= 6; if (tr === 7) stop = true
      } if (stop) break
    } return best
  }
  /** Place un point vu de plusieurs caméras. Rend l'angle sous lequel il est vu, en degrés. */
  tri(p: Point): number {
    const l = p.obs.filter(o => this.cams.has(o.c)); if (l.length < 2) return 0; const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0], ds: number[][] = [], os: number[][] = []
    for (const o of l) { const c = this.cams.get(o.c)!, q = this.ideal(o.u, o.v), d = nrm(mv(tr(c.R), [q[0], q[1], 1])), C = mv(tr(c.R), c.t).map(x => -x); ds.push(d); os.push(C); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const k = +(i === j) - d[i] * d[j]; A[i][j] += k; b[i] += k * C[j] } }
    const M = [A[0][0], A[0][1], A[0][2], A[1][0], A[1][1], A[1][2], A[2][0], A[2][1], A[2][2]], D = det(M); if (Math.abs(D) < 1e-14) return 0; const col = (j: number) => { const Q = [...M]; for (let i = 0; i < 3; i++) Q[i * 3 + j] = b[i]; return det(Q) / D }; p.X = [col(0), col(1), col(2)]
    let ang = 0; for (let i = 0; i < l.length; i += Math.max(1, l.length >> 3)) { const a = nrm([0, 1, 2].map(k => p.X[k] - os[i][k])), z = nrm([0, 1, 2].map(k => p.X[k] - os[l.length - 1][k])); ang = Math.max(ang, Math.acos(Math.min(1, Math.abs(dot(a, z)))) * 180 / Math.PI); if (dot(a, ds[i]) < 0) return 0 } return ang
  }
  grow(min: number, tol: number) { let n = 0; for (const p of this.pts) if (!p.live) { const l = p.obs.filter(o => this.cams.has(o.c)); if (l.length < 2) continue; if (this.tri(p) < min) continue; let good = 0; for (const o of l) { o.ok = this.err(p, o) < tol; if (o.ok) good++ } if (good >= 2 && good >= l.length * 0.6) { p.live = true; n++ } } return n }
}

/** Matrice fondamentale robuste entre deux images. */
function fundamental(a: number[][], b: number[][], tol: number): { F: number[]; inl: number[] } | null {
  const n = a.length; if (n < 12) return null; const R = rnd(), f8 = (ix: number[]) => { const A = Array.from({ length: 9 }, () => new Array(9).fill(0)); for (const i of ix) { const [x, y] = a[i], [u, v] = b[i], r = [u * x, u * y, u, v * x, v * y, v, x, y, 1]; for (let j = 0; j < 9; j++) for (let k = 0; k < 9; k++) A[j][k] += r[j] * r[k] } const f = eigen(A).v[0], { U, s, V } = svd3(f); return mm(U, mm([s[0], 0, 0, 0, s[1], 0, 0, 0, 0], tr(V))) }
  const dist = (F: number[], i: number) => { const p = [a[i][0], a[i][1], 1], q = [b[i][0], b[i][1], 1], l = mv(F, p), m = mv(tr(F), q); return Math.abs(dot(q, l)) / Math.sqrt(l[0] ** 2 + l[1] ** 2 + m[0] ** 2 + m[1] ** 2) * PX }
  let best: number[] = []; for (let it = 0; it < 260; it++) { const s = new Set<number>(); while (s.size < 8) s.add(Math.floor(R() * n)); const F = f8([...s]), l: number[] = []; for (let i = 0; i < n; i++) if (dist(F, i) < tol) l.push(i); if (l.length > best.length) best = l; if (best.length > n * 0.96 && it > 40) break }
  if (best.length < 12) return null; let F = f8(best); for (let k = 0; k < 3; k++) { const l: number[] = []; for (let i = 0; i < n; i++) if (dist(F, i) < tol) l.push(i); if (l.length < 12) break; best = l; F = f8(l) } return { F, inl: best }
}
const med = (l: number[]) => { const s = [...l].sort((a, b) => a - b); return s[s.length >> 1] ?? 0 }

export interface Solved { poses: number[][]; F: number; k1: number; error: number; kept: number; points: number[][]; mode: 'libre' | 'pied' | 'fixe'; ground: boolean; /** Part des mesures en accord. */ share: number; notes: string[]; /** Pour chaque image : écart moyen en pixels, points en accord, points suivis. */ per: number[][] }
/** Retrouve la caméra. `n` : nombre d'images. `aspect` : largeur sur hauteur. `focal` : focale connue, en largeurs de capteur. */
export function solveTracks(all: Track[], n: number, aspect: number, o: { focal?: number; onP?: (f: number, m: string) => void; abort?: () => void } = {}): Solved {
  const say = (f: number, m: string) => { o.abort?.(); o.onP?.(f, m) }, tracks = all.filter(t => t.p.length >= Math.min(8, Math.max(3, n * 0.3))), notes: string[] = []; if (tracks.length < 24) throw new Error('Trop peu de points à suivre : il faut un décor net et détaillé, visible assez longtemps.')
  // Images clés : une nouvelle dès que l'image a assez changé.
  const keysAt = (gap: number) => { const k = [0]; for (let f = 1; f < n; f++) { const c = common(tracks, k[k.length - 1], f), m = med(c.map(t => { const a = seen(t, k[k.length - 1]), b = seen(t, f); return Math.hypot(a[0] - b[0], a[1] - b[1]) })); if (c.length < 60 && f - k[k.length - 1] > 2 || m > gap) k.push(f) } if (k[k.length - 1] !== n - 1) k.push(n - 1); return k }
  let gap = 0.035, keys = keysAt(gap); while (keys.length > 44) keys = keysAt(gap *= 1.35); const spread = med(tracks.map(t => { const a = t.p[0], b = t.p[t.p.length - 1]; return Math.hypot(a[0] - b[0], a[1] - b[1]) })) * PX
  const still = common(tracks, 0, n - 1).length > 20 && Math.max(...keys.map(k => med(common(tracks, 0, k).map(t => Math.hypot(seen(t, 0)[0] - seen(t, k)[0], seen(t, 0)[1] - seen(t, k)[1]))))) * PX < 1.2
  const F0 = o.focal ? 2 * o.focal : 0, make = () => new World(tracks.map(t => ({ X: [0, 0, 1], live: false, obs: Array.from({ length: t.p.length }, (_, i) => ({ c: t.from + i, u: t.p[i][0], v: t.p[i][1], ok: true })) })))
  const done = (w: World, mode: Solved['mode'], error: number, kept: number): Solved => finish(w, n, aspect, mode, error, kept, notes, F0)
  if (still) { const w = make(); w.F = F0 || 2 * 35 / 24.89; for (let f = 0; f < n; f++) w.cams.set(f, { R: I3(), t: [0, 0, 0] }); notes.push('La caméra ne bouge pas : sa focale et le relief du décor ne se déduisent pas de l’image. Focale supposée de 35 mm.'); for (const p of w.pts) { const a = w.ideal(p.obs[0].u, p.obs[0].v); p.X = [a[0] * 4, a[1] * 4, 4]; p.live = true } return done(w, 'fixe', 0, 1) }
  if (keys.length < 3) keys = [...new Set([0, Math.round(n / 3), Math.round(2 * n / 3), n - 1])]

  // Une rotation seule explique-t-elle le mouvement ? Sinon, quelle paire d'images montre le mieux le relief ?
  say(0.02, 'Choix des images clés'); let pair = { a: 0, b: 0, s: 0, r: 0 }; const span = Math.max(1, keys.length >> 4)
  for (let i = 0; i < keys.length; i += span) for (let j = i + 1; j < Math.min(keys.length, i + 14); j++) { const c = common(tracks, keys[i], keys[j]); if (c.length < 40) break; const H = robust('homography', c.map(t => seen(t, keys[i]).map(x => x * PX) as Pt), c.map(t => seen(t, keys[j]).map(x => x * PX) as Pt), 2); if (!H) continue; const res = med(c.map(t => { const p = seen(t, keys[i]), q = seen(t, keys[j]), z = H.H[6] * p[0] * PX + H.H[7] * p[1] * PX + H.H[8]; return Math.hypot((H.H[0] * p[0] * PX + H.H[1] * p[1] * PX + H.H[2]) / z - q[0] * PX, (H.H[3] * p[0] * PX + H.H[4] * p[1] * PX + H.H[5]) / z - q[1] * PX) })), s = Math.min(res, 12) * Math.min(1, c.length / 150); if (s > pair.s) pair = { a: keys[i], b: keys[j], s, r: res } }

  /** Rotation d'une image à l'autre si la caméra tourne sur elle-même, en écartant ce qui n'y obéit pas. */
  const spin = (w: World, a: number, b: number) => { const c = common(tracks, a, b), A = c.map(t => { const q = w.ideal(...seen(t, a) as [number, number]); return nrm([q[0], q[1], 1]) }), B = c.map(t => { const q = w.ideal(...seen(t, b) as [number, number]); return nrm([q[0], q[1], 1]) }); let ws = c.map(() => 1), R = I3(); for (let k = 0; k < 12; k++) { R = align(A, B, ws); ws = A.map((p, i) => { const q = mv(R, p), d = Math.hypot(q[0] - B[i][0], q[1] - B[i][1], q[2] - B[i][2]) * w.F * PX; return 1 / (1 + (d / 4) ** 2) }) } return R }
  const nodal = (F: number, free: boolean) => { const w = make(); w.F = F; w.cams.set(keys[0], { R: I3(), t: [0, 0, 0] }); for (let i = 1; i < keys.length; i++) w.cams.set(keys[i], { R: mm(spin(w, keys[i - 1], keys[i]), w.cams.get(keys[i - 1])!.R), t: [0, 0, 0] }); for (const p of w.pts) { const l = p.obs.filter(o => w.cams.has(o.c)); if (l.length < 2) continue; const m = l[l.length >> 1], q = w.ideal(m.u, m.v), c = w.cams.get(m.c)!; p.X = mv(tr(c.R), nrm([q[0], q[1], 1])).map(x => x * 10); p.live = true } w.bundle({ fixed: true, it: 10, s: 6, F: free }); w.prune(8); w.bundle({ fixed: true, it: 10, F: free }); w.prune(4); w.bundle({ fixed: true, it: 10, F: free }); return w }
  const guesses = F0 ? [F0] : [18, 24, 32, 45, 65, 100, 160].map(f => 2 * f / 24.89)
  if (pair.r < 0.9) {
    say(0.1, 'Caméra sur pied'); let best: { w: World; e: number } | undefined; for (const F of guesses) { const w = nodal(F, !F0), s = w.stats(), e = s.mean * (1 + Math.max(0, 0.6 - s.n / Math.max(1, w.pts.reduce((a, p) => a + (p.live ? p.obs.filter(o => w.cams.has(o.c)).length : 0), 0))) * 4); if (s.n > 40 && (!best || e < best.e)) best = { w, e } }
    if (!best) throw new Error('Les points suivis ne s’accordent pas entre eux : le plan est peut-être trop flou ou plein de sujets mobiles.'); const w = best.w; rest(w, true); if (!o.focal && spread < 120) notes.push('La caméra tourne très peu : la focale trouvée est approximative.'); w.bundle({ fixed: true, it: 8, F: !F0, only: undefined, s: 1.5, abort: o.abort }); const s = w.stats(); return done(w, 'pied', s.mean, w.cams.size / n)
  }

  // ——— Caméra qui se déplace
  const c0 = common(tracks, pair.a, pair.b), Fm = fundamental(c0.map(t => seen(t, pair.a)), c0.map(t => seen(t, pair.b)), 1.5), index = new Map(tracks.map((t, i) => [t, i]))
  const extend = (w: World, list: number[], free: boolean, k = false) => { let since = 0; const todo = new Set(list.filter(i => !w.cams.has(i))); while (todo.size) { o.abort?.(); const have = [...w.cams.keys()]; let b = -1, bd = 1e9; for (const f of todo) { const d = Math.min(...have.map(h => Math.abs(h - f))); if (d < bd) { bd = d; b = f } } todo.delete(b); const near = have.reduce((x, h) => Math.abs(h - b) < Math.abs(x - b) ? h : x), c = w.cams.get(near)!, second = have.filter(h => h !== near && Math.sign(near - h) === Math.sign(b - near)).reduce((x, h) => x < 0 || Math.abs(h - near) < Math.abs(x - near) ? h : x, -1), cands = [w.pose(b, c)]; if (second >= 0) { const d = w.cams.get(second)!, k = (b - near) / (near - second), D = mm(c.R, tr(d.R)), lg = logm(D).map(x => x * k); cands.push(w.pose(b, { R: mm(expm(lg), c.R), t: c.t.map((x, i) => x + (x - d.t[i]) * k) })) } const r = cands.filter(x => !!x).sort((x, y) => y!.n - x!.n || x!.e - y!.e)[0]; if (!r || r.n < 10) continue; w.cams.set(b, r.c); w.grow(1.2, 4); if (++since % 3 === 0 || w.cams.size < 6) { w.bundle({ it: 5, F: free && w.cams.size > 4, k: k && w.cams.size > 8, s: 3 }); w.prune(6) } } }
  const score = (w: World, list: number[]) => { const s = w.stats(), tot = w.pts.reduce((a, p) => a + p.obs.filter(o => w.cams.has(o.c)).length, 0); return { e: s.mean, cover: s.n / Math.max(1, tot) * Math.min(1, list.filter(i => w.cams.has(i)).length / list.length), n: s.n } }
  const near = keys.filter(k => k >= pair.a && k <= pair.b), trial = near.length > 9 ? near.filter((_, i) => i % Math.ceil(near.length / 9) === 0 || i === near.length - 1) : near.length < 5 ? [...new Set([...near, ...keys.slice(Math.max(0, keys.indexOf(pair.a) - 2), keys.indexOf(pair.b) + 3)])] : near
  let best: { w: World; v: number } | undefined, gi = 0; for (const F of guesses) for (const how of ['paire', 'plat'] as const) {
    say(0.06 + 0.4 * gi++ / (guesses.length * 2), 'Recherche de la focale et du relief'); const w = make(); w.F = F
    if (how === 'paire') {
      if (!Fm) continue; const E = mm([F, 0, 0, 0, F, 0, 0, 0, 1], mm(Fm.F, [F, 0, 0, 0, F, 0, 0, 0, 1])), { U, V } = svd3(E), Wm = [0, -1, 0, 1, 0, 0, 0, 0, 1], sg = (R: number[]) => det(R) < 0 ? R.map(x => -x) : R, R1 = sg(mm(U, mm(Wm, tr(V)))), R2 = sg(mm(U, mm(tr(Wm), tr(V)))), t = [U[2], U[5], U[8]]; let top = 0, pick: Cam | undefined
      for (const R of [R1, R2]) for (const s of [1, -1]) { w.cams.set(pair.a, { R: I3(), t: [0, 0, 0] }); w.cams.set(pair.b, { R, t: t.map(x => x * s) }); let k = 0; for (const i of Fm.inl.slice(0, 160)) { const p = w.pts[index.get(c0[i])!]; if (w.tri(p) > 0.05) { const z = w.proj(w.cams.get(pair.a)!, p.X)[2], y = w.proj(w.cams.get(pair.b)!, p.X)[2]; if (z > 0 && y > 0) k++ } } if (k > top) { top = k; pick = w.cams.get(pair.b) } } if (!pick) continue; w.cams.set(pair.b, pick)
      for (const i of Fm.inl) { const p = w.pts[index.get(c0[i])!]; if (w.tri(p) > 0.4 && w.err(p, p.obs.find(o => o.c === pair.b)!) < 12) p.live = true } if (w.pts.filter(p => p.live).length < 12) continue; w.bundle({ it: 15, s: 4 }); w.prune(8)
    } else {
      // Décor à une même distance et caméra immobile : l'ajustement creuse lui-même le relief. Sauve les plans face à un mur ou à peine en mouvement.
      const mid = trial[trial.length >> 1]; w.cams.set(mid, { R: I3(), t: [0, 0, 0] }); for (const f of trial) if (f !== mid) w.cams.set(f, { R: spin(w, mid, f), t: [0, 0, 0] }); const R = rnd(3); for (const p of w.pts) { const l = p.obs.filter(o => w.cams.has(o.c)); if (l.length < 3) continue; const m = l[l.length >> 1], q = w.ideal(m.u, m.v), c = w.cams.get(m.c)!; p.X = mv(tr(c.R), [q[0], q[1], 1]).map(x => x * (3 + R() * 0.6)); p.live = true } w.bundle({ it: 25, s: 20 }); w.bundle({ it: 15, s: 5 }); w.prune(8); w.bundle({ it: 10, s: 3 })
    }
    extend(w, trial, false); w.bundle({ it: 12, s: 3 }); w.prune(5); if (!F0) w.bundle({ it: 20, F: true, s: 2 }); else w.bundle({ it: 10, s: 2 }); w.prune(3); w.grow(1, 3); w.bundle({ it: 8, F: !F0, s: 2 })
    const s = score(w, trial), deep = w.pts.filter(p => p.live && p.X[2] > 0).length, v = s.n < 60 || deep < 12 || w.F < 0.35 || w.F > 60 ? 1e9 : (s.e + 0.15) / Math.max(0.05, s.cover) ** 2; if (!best || v < best.v) best = { w, v }; if (v < 0.5 && gi > 5) break
  }
  if (!best || best.v >= 1e9) throw new Error('La caméra n’a pas pu être retrouvée : il faut un décor fixe et détaillé, et une caméra qui se déplace un peu.')
  const w = best.w; say(0.5, 'Reconstruction du plan'); extend(w, keys, !F0, true); w.bundle({ it: 14, F: !F0, k: true, s: 2, abort: o.abort }); w.prune(3); w.grow(0.8, 3); w.bundle({ it: 14, F: !F0, k: true, s: 1.5, abort: o.abort }); w.prune(2.5); w.grow(0.8, 2.5); w.bundle({ it: 10, F: !F0, k: true, s: 1.5, abort: o.abort })
  // Un déplacement infime devant un décor lointain se confond avec une caméra sur pied : on garde la plus simple des deux si elle colle presque aussi bien.
  { const C = [...w.cams.values()].map(c => mv(tr(c.R), c.t).map(x => -x)), far = med(w.pts.filter(p => p.live).map(p => Math.hypot(...p.X.map((x, i) => x - C[0][i])))), go = Math.max(...C.map(c => Math.hypot(...c.map((x, i) => x - C[0][i])))); if (go < far * 0.02) { const e0 = w.stats(); let top: { w: World; e: number } | undefined; for (const F of F0 ? [F0] : [w.F, w.F / 1.6, w.F * 1.5]) { const q = nodal(F, !F0), x = q.stats(); if (x.n > e0.n * 0.6 && (!top || x.mean < top.e)) top = { w: q, e: x.mean } } if (top && top.e < e0.mean * 1.5 + 0.15) { rest(top.w, true); top.w.bundle({ fixed: true, it: 8, F: !F0, s: 1.5, abort: o.abort }); return done(top.w, 'pied', top.w.stats().mean, top.w.cams.size / n) } } }
  // Focale vraiment déterminée ? Un déplacement sans rotation s'explique aussi bien avec une autre focale et un décor plus ou moins profond.
  let hold = !!F0; if (!F0) {
    say(0.64, 'Contrôle de la focale'); const F1 = w.F, k1 = w.k, cams = new Map(w.cams), X = w.pts.map(p => p.X), back = () => { w.F = F1; w.k = k1; w.cams = new Map(cams); w.pts.forEach((p, i) => { p.X = X[i] }) }, e0 = w.stats().mean, as = (F: number) => { const n = Math.max(1, Math.ceil(Math.abs(Math.log(F / w.F)) / 0.06)), r = (F / w.F) ** (1 / n); for (let j = 0; j < n; j++) { w.F *= r; for (const [i, c] of w.cams) w.cams.set(i, { R: c.R, t: [c.t[0], c.t[1], c.t[2] * r] }); w.bundle({ it: j === n - 1 ? 10 : 4, k: !!w.k, s: 1.5, abort: o.abort }) } return w.stats().mean }
    const e = Math.min(as(F1 * 1.18), (back(), as(F1 / 1.18))); if (e < e0 * 1.03 + 0.004) { const c = 2 * 35 / 24.89; back(); for (let i = 0; i < 8 && Math.abs(Math.log(c / w.F)) > 1e-6; i++) as(Math.abs(Math.log(c / w.F)) < 0.2 ? c : w.F * Math.exp(0.18 * Math.sign(c - w.F))); if (w.stats().mean < e0 * 1.25 + 0.03) { hold = true; notes.push('Le mouvement ne permet pas de déduire la focale (déplacement sans rotation) : elle est supposée de 35 mm. Les objets posés tiendront ; pour des profondeurs justes, donnez la focale du tournage.') } else back() } else back()
  }
  say(0.7, 'Position à chaque image'); rest(w, false); if (Math.abs(w.k) < 0.004) w.k = 0
  if (n <= 260) { say(0.8, 'Ajustement de tout le plan'); w.bundle({ it: 6, F: !hold, k: !!w.k, s: 1.5, abort: o.abort }); w.prune(2.5); w.bundle({ it: 4, F: !hold, k: !!w.k, s: 1.5, abort: o.abort }) }
  steady(w); const s = w.stats(); if (s.mean > 3) throw new Error('Le calcul ne tombe pas assez juste (écart de plus de 3 pixels) : essayez un passage plus court, ou détourez d’abord les sujets mobiles.')
  return done(w, 'libre', s.mean, w.cams.size / n)

  /** Une image mal vue (flou, éclair, passage devant l'objectif) saute hors du chemin : elle est reprise depuis ses voisines, ou placée entre elles. */
  function steady(w: World) { const at = (f: number) => { const c = w.cams.get(f)!; return mv(tr(c.R), c.t).map(x => -x) }, mid = (a: Cam, b: Cam, k: number): Cam => { const lg = logm(mm(b.R, tr(a.R))).map(x => x * k); const R = mm(expm(lg), a.R), ca = mv(tr(a.R), a.t).map(x => -x), cb = mv(tr(b.R), b.t).map(x => -x); return { R, t: mv(R, ca.map((x, i) => x + (cb[i] - x) * k)).map(x => -x) } }
    for (let pass = 0; pass < 2; pass++) { const f = [...w.cams.keys()].sort((a, b) => a - b), d = f.map((q, i) => i && i < f.length - 1 ? Math.hypot(...at(q).map((x, j) => x - (at(f[i - 1])[j] + at(f[i + 1])[j]) / 2)) : 0), m = med(d.slice(1, -1)); f.forEach((q, i) => { if (!i || i === f.length - 1 || d[i] < m * 7 || d[i] < d[i - 1] || d[i] < d[i + 1]) return; const c = mid(w.cams.get(f[i - 1])!, w.cams.get(f[i + 1])!, (q - f[i - 1]) / (f[i + 1] - f[i - 1])), r = w.pose(q, c), old = w.cams.get(q)!; w.cams.set(q, r?.c ?? c); if (Math.hypot(...at(q).map((x, j) => x - mv(tr(c.R), c.t).map(x => -x)[j])) > m * 5) { let e = 0, k = 0; w.cams.set(q, c); for (const p of w.pts) if (p.live) { const ob = p.obs.find(x => x.c === q && x.ok); if (ob) { e += w.err(p, ob); k++ } } if (k > 30 && e / k > 4) w.cams.set(q, old) } }) } }
  /** Toutes les images, à partir des images clés. */
  function rest(w: World, fixed: boolean) { for (let f = 0; f < n; f++) if (!w.cams.has(f)) { const h = [...w.cams.keys()].reduce((x, q) => Math.abs(q - f) < Math.abs(x - f) ? q : x), r = w.pose(f, w.cams.get(h)!, fixed); if (r && r.n >= 8) w.cams.set(f, r.c) } w.prune(3) }
}
const logm = (R: number[]) => { const c = Math.max(-1, Math.min(1, (R[0] + R[4] + R[8] - 1) / 2)), t = Math.acos(c), k = t < 1e-6 ? 0.5 : t / (2 * Math.sin(t)); return [(R[7] - R[5]) * k, (R[2] - R[6]) * k, (R[3] - R[1]) * k] }

/** Passe dans le repère de l'application : y vers le haut, sol à zéro, un mètre par unité si l'on suppose l'objectif à 1,60 m du sol. */
function finish(w: World, n: number, aspect: number, mode: Solved['mode'], error: number, kept: number, notes: string[], F0: number): Solved {
  void F0; const all = w.pts.filter(p => p.obs.length > 5), share = mode === 'fixe' ? 1 : all.reduce((a, p) => a + (p.live ? p.obs.filter(o => o.ok && w.cams.has(o.c)).length : 0), 0) / Math.max(1, all.reduce((a, p) => a + p.obs.length, 0)); if (share < 0.5) notes.unshift(`Seule une partie des points suivis (${Math.round(share * 100)} %) s’accorde avec cette caméra : des sujets mobiles occupent sans doute l’image. Détourez-les et relancez en les excluant.`)
  const per = Array.from({ length: n }, () => [0, 0, 0]); for (const p of w.pts) for (const o of p.obs) { const q = per[o.c]; if (!q) continue; q[2]++; if (p.live && o.ok && w.cams.has(o.c)) { q[1]++; q[0] += mode === 'fixe' ? 0 : w.err(p, o) } } for (const q of per) q[0] = q[1] ? +(q[0] / q[1]).toFixed(2) : -1
  const T = [1, 0, 0, 0, -1, 0, 0, 0, -1], cams: { R: number[]; C: number[] }[] = []; let last: { R: number[]; C: number[] } | undefined
  for (let f = 0; f < n; f++) { const c = w.cams.get(f); if (c) { const Rt = tr(c.R), C = mv(T, mv(Rt, c.t).map(x => -x)); last = { R: mm(T, mm(Rt, T)), C } } if (last) cams[f] = last } for (let f = n - 1, q = last!; f >= 0; f--) if (cams[f]) q = cams[f]; else cams[f] = q
  let P = w.pts.filter(p => p.live && p.obs.filter(o => o.ok && w.cams.has(o.c)).length >= 3).map(p => { const l = p.obs.filter(o => o.ok && w.cams.has(o.c)); return { X: mv(T, p.X), e: l.reduce((a, o) => a + w.err(p, o), 0) / l.length } })
  const col = (R: number[], j: number) => [R[j], R[3 + j], R[6 + j]]; let up = nrm(cams.reduce((a, c) => { const u = col(c.R, 1); return a.map((x, i) => x + u[i]) }, [0, 0, 0])), ground = false, off = 0
  const turn = (from: number[], to: number[]) => { const v = cross(from, to), s = Math.hypot(...v), c = dot(from, to); return s < 1e-9 ? I3() : expm(v.map(x => x / s * Math.atan2(s, c))) }, apply = (R: number[], k = 1, t = [0, 0, 0]) => { for (const c of new Set(cams)) { c.R = mm(R, c.R); c.C = mv(R, c.C).map((x, i) => x * k + t[i]) } P = P.map(p => ({ X: mv(R, p.X).map((x, i) => x * k + t[i]), e: p.e })) }
  apply(turn(up, [0, 1, 0]))
  if (mode === 'libre') {
    // Sol : le plan à peu près horizontal qui porte le plus de points sous la caméra.
    const H = med(cams.map(c => c.C[1])), low = P.filter(p => p.X[1] < H), D = med(P.map(p => Math.hypot(...p.X.map((x, i) => x - cams[n >> 1].C[i])))), tol = D * 0.012, R = rnd(11); let top: { n: number[]; d: number; k: number } | undefined
    for (let it = 0; it < 700 && low.length > 12; it++) { const a = low[Math.floor(R() * low.length)].X, b = low[Math.floor(R() * low.length)].X, c = low[Math.floor(R() * low.length)].X; let m = cross(b.map((x, i) => x - a[i]), c.map((x, i) => x - a[i])); if (Math.hypot(...m) < 1e-9) continue; m = nrm(m); if (m[1] < 0) m = m.map(x => -x); if (m[1] < 0.88) continue; const d = dot(m, a); let k = 0, under = 0; for (const p of low) { const z = dot(m, p.X) - d; if (Math.abs(z) < tol) k++; else if (z < -tol * 3) under++ } k -= under * 0.6; if (!top || k > top.k) top = { n: m, d, k } }
    if (top && top.k >= Math.max(14, low.length * 0.1)) { const l = low.filter(p => Math.abs(dot(top!.n, p.X) - top!.d) < tol * 1.5), c = [0, 1, 2].map(i => l.reduce((s, p) => s + p.X[i], 0) / l.length), A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; for (const p of l) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) A[i][j] += (p.X[i] - c[i]) * (p.X[j] - c[j]); let m = eigen(A).v[0]; if (m[1] < 0) m = m.map(x => -x); const h = med(cams.map(q => dot(m, q.C))) - dot(m, c); if (m[1] > 0.85 && h > D * 0.04) { const Q = turn(m, [0, 1, 0]); apply(Q); ground = true; off = mv(Q, c)[1] } }
    if (!ground) { const l = P.map(p => p.X[1]).sort((a, b) => a - b); off = l[Math.floor(l.length * 0.04)] ?? H - D / 3; notes.push('Aucun sol net dans l’image : la hauteur zéro est posée au bas du décor. orient_camera la fixe à partir de points choisis.') }
    const h = Math.max(1e-6, med(cams.map(c => c.C[1])) - off), k = ground ? 1.6 / h : 4 / D; apply(I3(), k, [0, -off * k, 0]); if (ground) notes.push('Échelle supposée : objectif à 1,60 m du sol. orient_camera la règle sur une longueur connue.')
  } else apply(I3(), 1, [-cams[0].C[0], 1.6 - cams[0].C[1], -cams[0].C[2]])
  // Origine : au sol, devant la caméra du milieu du plan ; elle y arrive en regardant vers −z.
  const c = cams[n >> 1], z = col(c.R, 2).map(x => -x), yaw = Math.atan2(-z[0], -z[2]), Ry = expm([0, -yaw, 0]); let d = nrm([0, 1, 2].map(i => z[i] - col(c.R, 1)[i] * (0.42 / aspect / w.F * 2) * 0.5)); if (d[1] > -0.05) d = nrm([d[0], -0.3, d[2]]); let t = -c.C[1] / d[1]; if (!(t > 0) || t > 12) t = 5 / Math.hypot(d[0], d[2]); const g = [c.C[0] + d[0] * t, 0, c.C[2] + d[2] * t]; apply(Ry, 1, mv(Ry, g).map((x, i) => i === 1 ? 0 : -x))
  const poses = cams.map(c => { const q = quat(c.R); return [...c.C, ...q].map(x => +x.toFixed(7)) }), F = w.F; for (let i = 1; i < n; i++) { let s = 0; for (let k = 3; k < 7; k++) s += poses[i][k] * poses[i - 1][k]; if (s < 0) for (let k = 3; k < 7; k++) poses[i][k] *= -1 }
  return { per, poses, F, k1: w.k, error, kept, mode, ground, share, notes, points: P.sort((a, b) => a.e - b.e).slice(0, 1500).map(p => [...p.X.map(x => +x.toFixed(4)), +p.e.toFixed(2)]) }
}
function quat(R: number[]) { const t = R[0] + R[4] + R[8]; let q: number[]; if (t > 0) { const s = Math.sqrt(t + 1) * 2; q = [(R[7] - R[5]) / s, (R[2] - R[6]) / s, (R[3] - R[1]) / s, s / 4] } else if (R[0] > R[4] && R[0] > R[8]) { const s = Math.sqrt(1 + R[0] - R[4] - R[8]) * 2; q = [s / 4, (R[1] + R[3]) / s, (R[2] + R[6]) / s, (R[7] - R[5]) / s] } else if (R[4] > R[8]) { const s = Math.sqrt(1 + R[4] - R[0] - R[8]) * 2; q = [(R[1] + R[3]) / s, s / 4, (R[5] + R[7]) / s, (R[2] - R[6]) / s] } else { const s = Math.sqrt(1 + R[8] - R[0] - R[4]) * 2; q = [(R[2] + R[6]) / s, (R[5] + R[7]) / s, s / 4, (R[3] - R[1]) / s] } const l = Math.hypot(...q); return q.map(x => x / l) }
export const toSolve = (s: Solved, o: { id: string; label: string; media: string; from: number; fps: number; sensor?: number }): Solve => { const sensor = o.sensor ?? 24.89; return { id: o.id, label: o.label, media: o.media, from: o.from, fps: o.fps, sensor, focal: s.F * sensor / 2, ...(s.k1 ? { k1: s.k1 } : {}), poses: s.poses, points: s.points, error: s.error, kept: s.kept, per: s.per, ...(s.mode !== 'libre' ? { fixed: true } : {}) } }
