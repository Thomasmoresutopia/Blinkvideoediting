// Relief d'un plan : de quel côté regarde chaque surface, et à quelle distance. Calculs purs, partagés par la mesure, le moteur et les essais.

/** Trois tuiles de gris empilées dans une vidéo ordinaire : normale x, normale y, puis 1/distance. */
export const TILES = 3
/** Ce qu'une passe de relief dit en plus de ses images. `near` et `far` : 1/distance aux deux bouts de la troisième tuile. `subject` : distance du sujet. `sun` : d'où venait la lumière au tournage, en pente de logarithme de luminance par unité de normale. `sure` : part de la variation que cette lumière explique. */
export interface Relief { near: number; far: number; subject: number; sun: [number, number, number]; sure: number }
/** Taille donnée au modèle, petit côté voulu : des multiples de 28. Avec un nombre impair de carreaux de 14, il rend une image plus étroite que celle qu'il reçoit, et le relief sort cisaillé. */
export const reliefSize = (w: number, h: number, side: number): [number, number] => { const k = side / Math.max(1, Math.min(w, h)), f = (v: number) => 28 * Math.max(1, Math.round(v * k / 28)); return [f(w), f(h)] }
export const unpackZ = (r: Pick<Relief, 'near' | 'far'>, v: number) => 1 / Math.max(1e-6, r.far + (r.near - r.far) * v)

const solve3 = (M: number[], v: number[]): number[] | null => { const a = [[M[0], M[1], M[2], v[0]], [M[1], M[3], M[4], v[1]], [M[2], M[4], M[5], v[2]]]; for (let i = 0; i < 3; i++) { let p = i; for (let r = i + 1; r < 3; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r; if (Math.abs(a[p][i]) < 1e-12) return null;[a[i], a[p]] = [a[p], a[i]]; for (let r = 0; r < 3; r++) if (r !== i) { const f = a[r][i] / a[i][i]; for (let c = i; c < 4; c++) a[r][c] -= f * a[i][c] } } return a.map((r, i) => r[3] / r[i]) }
/**
 * Lumière d'origine d'un plan. Deux points voisins de même teinte ont sans doute la même matière : si l'un est plus clair, c'est qu'il est mieux tourné vers la lumière. On retrouve la direction qui explique le mieux ces écarts.
 * `l` : lignes [écart de normale x, y, z, écart de logarithme de luminance].
 */
export function sunOf(l: number[][]): { sun: [number, number, number]; sure: number } {
  const none = { sun: [0, 0, 0] as [number, number, number], sure: 0 }; l = l.filter(q => q.every(Number.isFinite)); if (l.length < 60) return none; let a = [0, 0, 0], w = l.map(() => 1)
  for (let it = 0; it < 14; it++) {
    const M = [0, 0, 0, 0, 0, 0], v = [0, 0, 0]; l.forEach((q, i) => { const k = w[i]; M[0] += k * q[0] * q[0]; M[1] += k * q[0] * q[1]; M[2] += k * q[0] * q[2]; M[3] += k * q[1] * q[1]; M[4] += k * q[1] * q[2]; M[5] += k * q[2] * q[2]; for (let c = 0; c < 3; c++) v[c] += k * q[c] * q[3] })
    const t = (M[0] + M[3] + M[5]) * 0.02 + 1e-9; M[0] += t; M[3] += t; M[5] += t; const s = solve3(M, v); if (!s) return none; a = s
    const e = l.map(q => Math.abs(q[3] - a[0] * q[0] - a[1] * q[1] - a[2] * q[2])), m = [...e].sort((x, y) => x - y)[e.length >> 1] || 1e-6; w = e.map(x => 1 / (1 + (x / (2 * m)) ** 2))
  }
  let xy = 0, xx = 0, yy = 0; l.forEach((q, i) => { const p = a[0] * q[0] + a[1] * q[1] + a[2] * q[2]; xy += w[i] * p * q[3]; xx += w[i] * p * p; yy += w[i] * q[3] * q[3] }); const sure = Math.max(0, xy / Math.sqrt(xx * yy + 1e-12)), n = Math.hypot(...a), k = Math.min(1, sure / 0.25) * Math.min(1, 1.6 / Math.max(1e-6, n))
  return { sun: a.map(x => +(x * k).toFixed(4)) as [number, number, number], sure: +sure.toFixed(3) }
}
/** Couples de points voisins utiles à `sunOf`. `rgb` : image 8 bits ; `n` : normales en trois plans ; `z` : 1/distance. */
export function pairs(rgb: Uint8Array, n: Float32Array, z: Float32Array, w: number, h: number, max = 1500, seed = 7): number[][] {
  const N = w * h, out: number[][] = [], lin = (v: number) => (v / 255) ** 2.2; let s = seed; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  for (let t = 0; t < max * 40 && out.length < max; t++) {
    const x = 6 + (rnd() * (w - 12) | 0), y = 6 + (rnd() * (h - 12) | 0), X = x + Math.round((rnd() - 0.5) * 12), Y = y + Math.round((rnd() - 0.5) * 12), i = y * w + x, j = Y * w + X; if (i === j || Math.abs(z[i] - z[j]) > 0.04 * z[i]) continue
    const d = [n[i] - n[j], n[N + i] - n[N + j], n[2 * N + i] - n[2 * N + j]]; if (Math.hypot(...d) < 0.12) continue
    const a = [0, 1, 2].map(c => lin(rgb[i * 3 + c])), b = [0, 1, 2].map(c => lin(rgb[j * 3 + c])), A = a[0] + a[1] + a[2], B = b[0] + b[1] + b[2]; if (A < 0.03 || B < 0.03 || A > 2.6 || B > 2.6) continue
    if (Math.abs(a[0] / A - b[0] / B) + Math.abs(a[1] / A - b[1] / B) > 0.02) continue; out.push([...d, Math.max(-1.5, Math.min(1.5, Math.log(A / B)))])
  }
  return out
}
