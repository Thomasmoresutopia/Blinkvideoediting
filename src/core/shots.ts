// Lecture d'un rush image par image : mouvement de caméra, échelle de plan, regard, lumière, netteté. Que des mesures ; ce qui ne se mesure pas reste vide.
import type { Card, Known, Move, Size } from './cards'

export const CARDS = 1
/** Mesures d'un instant. Les vitesses sont en largeur d'image par seconde, l'agrandissement en proportion par seconde. */
export interface Tick { t: number; luma: number; clip: number; warm: number; sharp: number; /** Écart à l'image précédente, 0 à 1. */ diff: number; dx: number; dy: number; zoom: number; roll: number; /** Part de l'image qui suit le mouvement d'ensemble. */ fit: number }
export interface Face { t: number; x: number; y: number; w: number; h: number; score: number; /** Orientation du visage : négatif vers la gauche de l'image, positif vers la droite. */ yaw: number }

/** Mouvement d'ensemble entre deux images grises : translation, agrandissement, rotation. Moindres carrés itérés, les points qui n'obéissent pas au mouvement comptent moins. */
export function motion(a: Float32Array, b: Float32Array, W: number, H: number): { dx: number; dy: number; zoom: number; roll: number; fit: number } {
  let p = [0, 0, 0, 0], sigma = 24, fit = 0
  const go = (step: number, iters: number) => {
    const cx = W / 2, cy = H / 2; for (let it = 0; it < iters; it++) {
      const A = new Float64Array(16), B = new Float64Array(4); let ok = 0, n = 0, sum = 0
      for (let y = 3; y < H - 3; y += step) for (let x = 3; x < W - 3; x += step) {
        const X = x - cx, Y = y - cy, u = x + p[0] + p[2] * X - p[3] * Y, v = y + p[1] + p[2] * Y + p[3] * X; if (u < 1 || v < 1 || u >= W - 2 || v >= H - 2) continue; const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, o = j * W + i
        const s = (q: number) => b[q] * (1 - fu) * (1 - fv) + b[q + 1] * fu * (1 - fv) + b[q + W] * (1 - fu) * fv + b[q + W + 1] * fu * fv, g = s(o), gx = (s(o + 1) - s(o - 1)) / 2, gy = (s(o + W) - s(o - W)) / 2, e = a[y * W + x] - g, w = 1 / (1 + (e / sigma) ** 2); n++; if (Math.abs(e) < 12) ok++; sum += Math.abs(e)
        const J = [gx, gy, gx * X + gy * Y, -gx * Y + gy * X]; for (let r = 0; r < 4; r++) { B[r] += w * J[r] * e; for (let c = r; c < 4; c++) A[r * 4 + c] += w * J[r] * J[c] }
      }
      if (n < 50) return; for (let r = 0; r < 4; r++) for (let c = 0; c < r; c++) A[r * 4 + c] = A[c * 4 + r]; const d = solve4(A, B); if (!d) return; for (let k = 0; k < 4; k++) p[k] += d[k]; fit = ok / n; sigma = Math.max(6, Math.min(24, 2.5 * sum / n)); if (Math.hypot(d[0], d[1]) < 0.01 && Math.abs(d[2]) < 1e-4) break
    }
  }
  // Du grossier au fin : les grands déplacements se trouvent sur une image réduite.
  const small = (s: Float32Array) => { const w = W >> 2, h = H >> 2, o = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) v += s[(y * 4 + j) * W + x * 4 + i]; o[y * w + x] = v / 16 } return o }
  if (W >= 128) { const q = motion(small(a), small(b), W >> 2, H >> 2); p = [q.dx * W, q.dy * W, q.zoom, q.roll] } go(W >= 128 ? 3 : 1, W >= 128 ? 5 : 14)
  // Un mouvement de caméra explique presque toute l'image. S'il ne l'explique guère mieux que l'immobilité, c'est le sujet qui bouge.
  if (W >= 128) { let e0 = 0, e1 = 0; const cx = W / 2, cy = H / 2; for (let y = 4; y < H - 4; y += 3) for (let x = 4; x < W - 4; x += 3) { const X = x - cx, Y = y - cy, u = Math.round(x + p[0] + p[2] * X - p[3] * Y), v = Math.round(y + p[1] + p[2] * Y + p[3] * X), o = y * W + x; if (u < 0 || v < 0 || u >= W || v >= H) continue; const l = Math.min(20, Math.abs(a[o] - b[o])); e0 += l; e1 += Math.min(l + 3, Math.min(20, Math.abs(a[o] - b[v * W + u]))) } const big = Math.hypot(p[0], p[1]) > 0.75 || Math.abs(p[2]) * W / 4 > 0.75 || Math.abs(p[3]) * W / 4 > 0.75; if (big && e1 > e0 * 0.82 || !big && e0 < 40) p = [0, 0, 0, 0] }
  return { dx: p[0] / W, dy: p[1] / W, zoom: p[2], roll: p[3], fit }
}
function solve4(A: Float64Array, B: Float64Array): number[] | null { const m = Array.from({ length: 4 }, (_, r) => [...A.slice(r * 4, r * 4 + 4), B[r]]); for (let c = 0; c < 4; c++) { let p = c; for (let r = c + 1; r < 4; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r; if (Math.abs(m[p][c]) < 1e-6) return null; [m[c], m[p]] = [m[p], m[c]]; for (let r = 0; r < 4; r++) if (r !== c) { const f = m[r][c] / m[c][c]; for (let k = c; k < 5; k++) m[r][k] -= f * m[c][k] } } return m.map((r, i) => r[4] / r[i]) }

const med = (a: number[]) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] }, mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length), dev = (a: number[]) => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))) }, r2 = (v: number) => Math.round(v * 100) / 100, sure = (v: number) => r2(Math.max(0, Math.min(1, v)))
/** Un visage de 27 % de la hauteur, c'est un cadrage à la poitrine. Les bornes suivent les proportions du corps, un visage détecté valant un dixième de la taille. */
const SIZES: [number, Size][] = [[0.62, 'tres-gros-plan'], [0.34, 'gros-plan'], [0.17, 'rapproche'], [0.12, 'americain'], [0.07, 'moyen'], [0.03, 'ensemble'], [0, 'general']]
export function sizeOf(face: number): Known<Size> { const i = SIZES.findIndex(([m]) => face >= m), [lo, v] = SIZES[i], hi = i ? SIZES[i - 1][0] : 1.2, d = Math.min(Math.log(face / Math.max(lo, 0.01)), Math.log(hi / face)); return { v, by: 'mesure', sure: sure(0.55 + d) } }
export function moveOf(l: Tick[]): Known<Move> | undefined {
  if (l.length < 3) return; const dx = l.map(x => x.dx), dy = l.map(x => x.dy), z = l.map(x => x.zoom), mx = med(dx), my = med(dy), mz = med(z), mr = med(l.map(x => x.roll)), fit = mean(l.map(x => x.fit)), shake = Math.hypot(dev(dx), dev(dy)), same = (a: number[], m: number) => a.filter(x => x * m > 0).length / a.length
  if (fit < 0.35 && l.some(x => x.diff > 0.02)) return { v: 'mobile', by: 'mesure', sure: 0.4 }
  // Avancer rapproche tout ; le bord s'éloigne du centre de la moitié de l'agrandissement.
  const c: [Move, number, number][] = [[mx > 0 ? 'panoramique-gauche' : 'panoramique-droite', Math.abs(mx), same(dx, mx)], [my > 0 ? 'panoramique-haut' : 'panoramique-bas', Math.abs(my), same(dy, my)], [mz > 0 ? 'avant' : 'arriere', Math.abs(mz) / 2, same(z, mz)], ['roulis', Math.abs(mr) / 5, same(l.map(x => x.roll), mr)]]
  const [v, k, s] = c.sort((a, b) => b[1] - a[1])[0]; if (k > 0.012 && s > 0.75) return { v, by: 'mesure', sure: sure((0.4 + Math.min(0.5, k * 6)) * fit * s + 0.15) }
  if (shake > 0.02) return { v: 'portee', by: 'mesure', sure: sure(0.4 + shake * 6) }; return { v: 'fixe', by: 'mesure', sure: sure(0.95 - k * 20 - shake * 10) }
}
/** Découpe un rush en fiches : aux changements de plan, puis là où le cadrage ou le mouvement changent durablement. */
export function cardsOf(ticks: Tick[], faces: Face[], cuts: number[], duration: number, fps: number): Card[] {
  const edges = [0, ...cuts.filter(c => c > 0.2 && c < duration - 0.2), duration], out: Card[] = []
  for (let i = 0; i < edges.length - 1; i++) {
    const a = edges[i], b = edges[i + 1], one = (x: number, y: number): Card => {
      // Les bords d'un plan portent l'image du voisin : ils ne comptent pas.
      const l = ticks.filter(t => t.t > x + 1 / fps && t.t < y), all = l.length ? l : ticks.filter(t => t.t >= x && t.t < y), f = faces.filter(q => q.t >= x && q.t < y), times = new Set(f.map(q => q.t)), counts = [...times].map(t => f.filter(q => q.t === t).length), big = [...times].map(t => f.filter(q => q.t === t).sort((p, q) => q.h - p.h)[0]), looked = new Set(all.map(t => Math.round(t.t))).size
      const c: Card = { from: r2(x), to: r2(y), v: CARDS, luma: r2(mean(all.map(t => t.luma))), clipped: r2(mean(all.map(t => t.clip))), warm: r2(mean(all.map(t => t.warm))), sharp: r2(med(all.map(t => t.sharp))), motion: r2(mean(l.map(t => t.diff))), steady: r2(Math.max(0, 1 - 12 * Math.hypot(dev(l.map(t => t.dx)), dev(l.map(t => t.dy))))) }
      const m = moveOf(l); if (m) c.move = m; const share = looked ? times.size / Math.max(1, looked) : 0; if (f.length && share > 0.3) { const n = Math.round(med(counts)); c.faces = { v: n, by: 'mesure', sure: sure(counts.filter(k => k === n).length / counts.length) }; const s = sizeOf(med(big.map(q => q.h))); c.size = { ...s, sure: sure(s.sure! * (0.5 + share / 2)) }; const y0 = med(big.map(q => q.yaw)), same = big.filter(q => Math.abs(y0) < 0.22 ? Math.abs(q.yaw) < 0.22 : q.yaw * y0 > 0).length / big.length; c.look = { v: Math.abs(y0) < 0.22 ? 'camera' : y0 < 0 ? 'gauche' : 'droite', by: 'mesure', sure: sure(same * (0.5 + Math.min(0.5, Math.abs(Math.abs(y0) - 0.22)))) } } else if (looked > 0) c.faces = { v: 0, by: 'mesure', sure: 0.7 }
      if (c.luma! < 0.12) c.light = { v: 'sombre', by: 'mesure', sure: 0.8 }; else if (c.luma! > 0.7) c.light = { v: 'clair', by: 'mesure', sure: 0.8 }; return c
    }
    if (b - a <= 6) { out.push(one(a, b)); continue }
    // Long plan : fenêtres de deux secondes, réunies tant que rien ne change.
    const n = Math.max(1, Math.round((b - a) / 2)), w = (b - a) / n, wins = Array.from({ length: n }, (_, k) => one(a + k * w, a + (k + 1) * w)), key = (c: Card) => `${(c.move?.sure ?? 0) > 0.45 ? c.move!.v : ''}|${c.size?.v ?? ''}|${c.faces?.v ?? ''}`; let s = 0
    for (let k = 1; k <= n; k++) if (k === n || key(wins[k]) !== key(wins[s]) && (k + 1 >= n || key(wins[k + 1]) !== key(wins[s])) || (k - s) * w >= 30) { out.push(one(a + s * w, a + k * w)); s = k }
  }
  return out
}
