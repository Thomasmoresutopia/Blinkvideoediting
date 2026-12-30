// Espace 3D : positions, caméra et projection. Rien d'autre que du calcul : le moteur, les poignées de la visionneuse, le suivi de caméra et les essais lisent les mêmes formules.
// Repère : x vers la droite, y vers le haut, z vers celui qui regarde. Une unité vaut un mètre. Matrices 4 × 4 rangées par colonnes.
export type V3 = [number, number, number]
export type M4 = number[]
export const I4: M4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
/** Largeur du capteur Super 35, en millimètres. */
export const S35 = 24.89

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k], dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], len = (a: V3) => Math.hypot(...a), unit = (a: V3): V3 => { const l = len(a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 1] }
export function mul4(a: M4, b: M4): M4 { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o }
export const app4 = (m: M4, p: V3): V3 => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]]
/** Direction : la translation ne compte pas. */
export const dir4 = (m: M4, p: V3): V3 => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2], m[1] * p[0] + m[5] * p[1] + m[9] * p[2], m[2] * p[0] + m[6] * p[1] + m[10] * p[2]]
export const at4 = (m: M4): V3 => [m[12], m[13], m[14]]
/** Inverse d'une matrice affine. */
export function inv4(m: M4): M4 {
  const [a, b, c, , d, e, f, , g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, k = 1 / (a * A + b * B + c * C || 1e-30), o = [A * k, (c * h - b * i) * k, (b * f - c * e) * k, 0, B * k, (a * i - c * g) * k, (c * d - a * f) * k, 0, C * k, (b * g - a * h) * k, (a * e - b * d) * k, 0, 0, 0, 0, 1], t = dir4(o, at4(m)); o[12] = -t[0]; o[13] = -t[1]; o[14] = -t[2]; return o
}
/** Rotation en degrés : d'abord autour de y (lacet), puis x (site), puis z (roulis), comme une tête de caméra. */
export function rot4(r: V3): M4 { const [x, y, z] = r.map(v => v * Math.PI / 180), a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z); return [c * e + d * f * b, a * f, c * f * b - d * e, 0, d * e * b - c * f, a * e, d * f + c * e * b, 0, a * d, -b, a * c, 0, 0, 0, 0, 1] }
/** Angles de la partie rotation d'une matrice sans échelle. */
export function angles(m: M4): V3 { const s = -m[9], k = 180 / Math.PI; return Math.abs(s) < 0.9999999 ? [Math.asin(Math.max(-1, Math.min(1, s))) * k, Math.atan2(m[8], m[10]) * k, Math.atan2(m[1], m[5]) * k] : [Math.sign(s) * 90, Math.atan2(-m[2], m[0]) * k, 0] }
export const scale4 = (s: V3): M4 => [s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, 0, 0, 0, 1]
export function trs(p: V3, r: V3 = [0, 0, 0], s: V3 = [1, 1, 1]): M4 { const m = mul4(rot4(r), scale4(s)); m[12] = p[0]; m[13] = p[1]; m[14] = p[2]; return m }
/** Place d'un objet d'après ses réglages : il tourne et grandit autour de son pivot, donné dans son propre repère. */
export function placed(v: Record<string, any>): M4 { const k = +(v.scale ?? 1) || 1e-6, m = trs(v.pos, v.rot, [k, k, k]), q = v.pivot as V3 | undefined; if (!q || !(q[0] || q[1] || q[2])) return m; const d = dir4(m, q); m[12] += q[0] - d[0]; m[13] += q[1] - d[1]; m[14] += q[2] - d[2]; return m }
/** Regarde de `p` vers `t`, avec un roulis en degrés. L'axe z de la matrice s'éloigne de la cible. */
export function look(p: V3, t: V3, roll = 0): M4 {
  let z = unit(sub(p, t)); if (len(sub(p, t)) < 1e-9) z = [0, 0, 1]; let x = cross([0, 1, 0], z); x = len(x) < 1e-6 ? [1, 0, 0] : unit(x); const y = cross(z, x), m = [...x, 0, ...y, 0, ...z, 0, ...p, 1]
  return roll ? mul4(m, rot4([0, 0, roll])) : m
}
export function quat4(q: number[], p: V3): M4 { const [x, y, z, w] = q; return [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0, 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0, 2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0, ...p, 1] }
export function toQuat(m: M4): number[] {
  const [a, b, c, , d, e, f, , g, h, i] = m, t = a + e + i; let q: number[]
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; q = [(f - h) / s, (g - c) / s, (b - d) / s, s / 4] } else if (a > e && a > i) { const s = Math.sqrt(1 + a - e - i) * 2; q = [s / 4, (d + b) / s, (g + c) / s, (f - h) / s] } else if (e > i) { const s = Math.sqrt(1 + e - a - i) * 2; q = [(d + b) / s, s / 4, (h + f) / s, (g - c) / s] } else { const s = Math.sqrt(1 + i - a - e) * 2; q = [(g + c) / s, (h + f) / s, s / 4, (b - d) / s] }
  const l = Math.hypot(...q); return q.map(v => v / l)
}
export function slerp(a: number[], b: number[], k: number): number[] { let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]; const s = d < 0 ? -1 : 1; d = Math.min(1, Math.abs(d)); const t = Math.acos(d), u = t < 1e-5 ? 1 - k : Math.sin((1 - k) * t) / Math.sin(t), v = (t < 1e-5 ? k : Math.sin(k * t) / Math.sin(t)) * s, q = a.map((x, i) => x * u + b[i] * v), l = Math.hypot(...q); return q.map(x => x / l) }

/** Une caméra prête à projeter. `m` : repère de la caméra → monde ; elle regarde vers −z. */
export interface Cam {
  m: M4; focal: number; sensor: number
  /** Distance du point net, en mètres. */ focus: number
  /** Ouverture. 0 : tout est net. */ fstop: number
  /** Durée d'obturation, en images. */ shutter: number
  /** Cadre utile dans l'image d'une caméra retrouvée : [échelle x, échelle y, décalage x, décalage y], origine en haut à gauche. */ crop?: number[]
  /** Déformation en barillet de l'objectif filmé, en unités de demi-largeur. */ k1?: number
}
/** Distance où un objet d'un mètre de haut remplit exactement la hauteur de l'image. */
export const fillAt = (focal: number, sensor: number, aspect: number) => focal * aspect / sensor
export const camDefault = (aspect: number): Cam => { const d = fillAt(35, S35, aspect); return { m: trs([0, 0, d]), focal: 35, sensor: S35, focus: d, fstop: 0, shutter: 0 } }
/** Projection OpenGL, par colonnes. */
export function projection(c: Cam, aspect: number, near: number, far: number): M4 {
  const x = 2 * c.focal / c.sensor, y = x * aspect, s = c.crop, m = [x, 0, 0, 0, 0, y, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]
  if (s) { const [a, b, u, v] = s, X = 1 / a, Y = 1 / b, tx = X - 1 - 2 * u * X, ty = 1 - Y + 2 * v * Y; m[0] *= X; m[5] *= Y; m[8] = -tx; m[9] = -ty }
  return m
}
/** Point du monde → image (origine en haut à gauche), et distance devant la caméra. */
export function project(c: Cam, aspect: number, p: V3): [number, number, number] {
  const q = app4(inv4(c.m), p), P = projection(c, aspect, 0.1, 100), w = -q[2]; let x = (P[0] * q[0] + P[8] * q[2]) / w, y = (P[5] * q[1] + P[9] * q[2]) / w
  if (c.k1) [x, y] = bend(c.k1, aspect, x, y); return [x / 2 + 0.5, 0.5 - y / 2, w]
}
/** Demi-droite qui passe par un point de l'image. */
export function ray(c: Cam, aspect: number, u: number, v: number): { o: V3; d: V3 } { let x = u * 2 - 1, y = 1 - v * 2; if (c.k1) [x, y] = unbend(c.k1, aspect, x, y); const P = projection(c, aspect, 0.1, 100); return { o: at4(c.m), d: unit(dir4(c.m, [(x + P[8]) / P[0], (y + P[9]) / P[5], -1])) } }
/** Déformation radiale, du point idéal au point filmé. */
export function bend(k: number, aspect: number, x: number, y: number): [number, number] { const Y = y / aspect, r = 1 + k * (x * x + Y * Y); return [x * r, y * r] }
export function unbend(k: number, aspect: number, x: number, y: number): [number, number] { let a = x, b = y; for (let i = 0; i < 12; i++) { const Y = b / aspect, r = 1 + k * (a * a + Y * Y); a = x / r; b = y / r } return [a, b] }
/** Où une demi-droite coupe un plan donné par un point et une normale. */
export function hitPlane(r: { o: V3; d: V3 }, p: V3, n: V3): V3 | null { const k = dot(r.d, n); if (Math.abs(k) < 1e-6) return null; const t = dot(sub(p, r.o), n) / k; return t > 0 ? add(r.o, mul(r.d, t)) : null }

/** Caméra retrouvée à partir d'un plan filmé. `poses` : une ligne par image du média, [x, y, z, qx, qy, qz, qw]. */
export interface Solve { id: string; label: string; media: string; from: number; fps: number; focal: number; sensor: number; k1?: number; poses: number[][]; /** Points du décor : x, y, z, puis erreur en pixels. */ points: number[][]; /** Écart moyen entre les points filmés et leur reprojection, en pixels d'une image de 1920. */ error: number; /** Part des images retrouvées. */ kept: number; fixed?: boolean; /** Pour chaque image : écart moyen en pixels, points en accord, points suivis. */ per?: number[][]; /** Échelle réglée sur une vraie mesure, et non supposée. */ known?: boolean }
export function poseAt(s: Solve, t: number): M4 { const x = Math.max(0, Math.min(s.poses.length - 1, (t - s.from) * s.fps)), i = Math.min(s.poses.length - 1, Math.floor(x + 1e-6)), k = Math.max(0, x - i), a = s.poses[i], b = s.poses[Math.min(s.poses.length - 1, i + 1)]; return quat4(slerp(a.slice(3), b.slice(3), k), [0, 1, 2].map(j => a[j] + (b[j] - a[j]) * k) as V3) }

/** Suite quasi aléatoire bien répartie, pour les échantillons de flou, d'ombre douce et de bord. */
export function halton(i: number, b: number) { let f = 1, r = 0; for (i++; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b) } return r }
/** Un point du carré unité ramené au disque, sans le déformer. */
export function disc(u: number, v: number): [number, number] { const a = 2 * u - 1, b = 2 * v - 1; if (!a && !b) return [0, 0]; const [r, t] = Math.abs(a) > Math.abs(b) ? [a, Math.PI / 4 * (b / a)] : [b, Math.PI / 2 - Math.PI / 4 * (a / b)]; return [r * Math.cos(t), r * Math.sin(t)] }
