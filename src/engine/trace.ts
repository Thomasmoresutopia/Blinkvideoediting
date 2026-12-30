// Du dessin au volume : contours d'une image d'opacité, à une fraction de pixel près, pour le texte et les logos en relief.
export type Pt = [number, number]
/** Contours fermés où l'opacité vaut la moitié. Le plein est toujours du même côté : une aire positive est un bord extérieur, une négative un trou. */
export function contours(a: ArrayLike<number>, w: number, h: number, level = 0.5): Pt[][] {
  const v = (x: number, y: number) => x < 0 || y < 0 || x >= w || y >= h ? 0 : a[y * w + x], next = new Map<number, [number, number, number]>(), W = w + 2
  // Un point par arête coupée : arêtes horizontales (0) et verticales (1), numérotées depuis leur coin haut gauche.
  const key = (x: number, y: number, k: number) => ((y + 1) * W + x + 1) * 2 + k, cut = (p: number, q: number) => (level - p) / (q - p)
  for (let y = -1; y < h; y++) for (let x = -1; x < w; x++) {
    const p = v(x, y), q = v(x + 1, y), r = v(x + 1, y + 1), s = v(x, y + 1), c = (p >= level ? 1 : 0) | (q >= level ? 2 : 0) | (r >= level ? 4 : 0) | (s >= level ? 8 : 0); if (!c || c === 15) continue
    const T = () => [key(x, y, 0), x + cut(p, q), y] as const, R = () => [key(x + 1, y, 1), x + 1, y + cut(q, r)] as const, B = () => [key(x, y + 1, 0), x + cut(s, r), y + 1] as const, L = () => [key(x, y, 1), x, y + cut(p, s)] as const
    const go = (A: readonly [number, number, number], Z: readonly [number, number, number]) => { next.set(A[0], [Z[0], A[1], A[2]]) }, mid = (p + q + r + s) / 4 >= level
    switch (c) { case 1: go(L(), T()); break; case 2: go(T(), R()); break; case 3: go(L(), R()); break; case 4: go(R(), B()); break; case 6: go(T(), B()); break; case 7: go(L(), B()); break; case 8: go(B(), L()); break; case 9: go(B(), T()); break; case 11: go(B(), R()); break; case 12: go(R(), L()); break; case 13: go(R(), T()); break; case 14: go(T(), L()); break
      case 5: if (mid) { go(L(), B()); go(R(), T()) } else { go(L(), T()); go(R(), B()) } break
      case 10: if (mid) { go(T(), L()); go(B(), R()) } else { go(T(), R()); go(B(), L()) } break }
  }
  const out: Pt[][] = []; while (next.size) { const s = next.keys().next().value!; let k = s; const l: Pt[] = []; for (;;) { const e = next.get(k); if (!e) break; next.delete(k); l.push([e[1], e[2]]); k = e[0]; if (k === s) break } if (l.length > 3) out.push(l.reverse()) } return out
}
export const area = (l: Pt[]) => { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1] } return a / 2 }
/** Retire les points inutiles, à `tol` près (Douglas-Peucker). */
export function simplify(l: Pt[], tol: number): Pt[] {
  const n = l.length; if (n < 8) return l; let far = 0, d0 = 0; for (let i = 0; i < n; i++) { const d = (l[i][0] - l[0][0]) ** 2 + (l[i][1] - l[0][1]) ** 2; if (d > d0) { d0 = d; far = i } }
  const keep = new Uint8Array(n + 1); keep[0] = keep[far] = keep[n] = 1; const P = (i: number) => l[i % n], st: [number, number][] = [[0, far], [far, n]]
  while (st.length) { const [a, b] = st.pop()!, p = P(a), q = P(b), dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy); let m = tol, k = -1; for (let i = a + 1; i < b; i++) { const r = P(i), d = L > 1e-9 ? Math.abs((r[0] - p[0]) * dy - (r[1] - p[1]) * dx) / L : Math.hypot(r[0] - p[0], r[1] - p[1]); if (d > m) { m = d; k = i } } if (k > 0) { keep[k] = 1; st.push([a, k], [k, b]) } }
  return l.filter((_, i) => keep[i])
}
/** Rend leurs angles aux contours : le tracé coupe un coin d'un petit pan d'un pixel, on prolonge les deux côtés jusqu'à leur rencontre. Sans cela, le biseau d'un angle rentrant se retourne. */
export function sharpen(l: Pt[], tol: number): Pt[] {
  const d = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]), off = (p: Pt, a: Pt, b: Pt) => { const L = d(a, b); return L < 1e-9 ? d(p, a) : Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / L }
  const flat = (q: Pt[]) => { for (let go = true; go && q.length > 4;) { go = false; for (let i = 0; i < q.length && q.length > 4; i++) { const a = q[(i + q.length - 1) % q.length], b = q[(i + 1) % q.length]; if (d(q[i], b) < 0.05 || off(q[i], a, b) < tol) { q.splice(i, 1); go = true; i-- } } } return q }
  let q = flat([...l]); const n = q.length, long = q.map((p, i) => d(p, q[(i + 1) % n]) > 4); if (!long.some(Boolean)) return q
  // Chaque passage court entre deux longs côtés est un coin si leurs droites se croisent juste à côté.
  const s = long.indexOf(true), out: Pt[] = []; for (let k = 0; k < n;) { const i = (s + k) % n; let j = 1; while (j < n && !long[(i + j) % n]) j++; const run = Array.from({ length: j }, (_, t) => q[(i + 1 + t) % n]), a = q[i], b = run[0], c = run[run.length - 1], e = q[(i + j + 1) % n]; let len = 0; for (let t = 1; t < run.length; t++) len += d(run[t - 1], run[t])
    if (run.length > 1 && len < 2.6) { const ux = b[0] - a[0], uy = b[1] - a[1], vx = e[0] - c[0], vy = e[1] - c[1], D = ux * vy - uy * vx; if (Math.abs(D) > 0.35 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) { const t = ((c[0] - a[0]) * vy - (c[1] - a[1]) * vx) / D, X: Pt = [a[0] + ux * t, a[1] + uy * t]; if (d(X, b) < 2.6 && d(X, c) < 2.6) { out.push(X); k += j; continue } } } out.push(...run); k += j }
  return out.length > 2 ? out : q
}
export function inside(p: Pt, l: Pt[]) { let c = false; for (let i = 0, j = l.length - 1; i < l.length; j = i++) if ((l[i][1] > p[1]) !== (l[j][1] > p[1]) && p[0] < (l[j][0] - l[i][0]) * (p[1] - l[i][1]) / (l[j][1] - l[i][1]) + l[i][0]) c = !c; return c }
/** Formes pleines avec leurs trous. */
export function solids(a: ArrayLike<number>, w: number, h: number, tol = 0.16): { out: Pt[]; holes: Pt[][] }[] {
  const ls = contours(a, w, h).map(l => sharpen(simplify(l, tol), tol)).filter(l => l.length > 2 && Math.abs(area(l)) > 2), pos = ls.filter(l => area(l) > 0).map(out => ({ out, holes: [] as Pt[][], a: area(out) })).sort((x, y) => x.a - y.a)
  for (const l of ls) if (area(l) < 0) pos.find(q => q.a > -area(l) && inside(l[0], q.out))?.holes.push(l)
  return pos
}
