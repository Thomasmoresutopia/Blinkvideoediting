// Mesures : les mêmes chiffres pour les instruments à l'écran et pour l'agent.
import { decodeOut, OUTPUTS, rgbToXyz } from '../engine/color'
import type { OutputSpace } from '../core/types'

/** Image à mesurer : octets, ou valeurs vidéo 0-1 en flottants pour les instruments à l'écran. */
export interface Img { data: Uint8Array | Float32Array; w: number; h: number }
export interface Stats { luma: { p1: number; p5: number; p50: number; p95: number; p99: number; mean: number }; rgb: { p5: number[]; p50: number[]; p95: number[]; mean: number[] }; sat: number; clippedHigh: number; clippedLow: number; cast: { hue: string; amount: number }; skin?: { share: number; luma: number; hueOffset: number; sat: number } }
/** Image à l'écran, prête à dessiner. */
export const bmpOf = (i: Img) => { const c = new OffscreenCanvas(i.w, i.h); c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(i.data.buffer as ArrayBuffer), i.w, i.h), 0, 0); return c }
const Y = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b
export function stats({ data: d, w, h }: Img): Stats {
  const n = w * h, H = [0, 1, 2, 3].map(() => new Uint32Array(256)), m = [0, 0, 0, 0]; let sat = 0, hi = 0, lo = 0, sk = 0, sl = 0, sh = 0, ss = 0, nn = 0, cb0 = 0, cr0 = 0
  for (let i = 0; i < n * 4; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], y = Y(r, g, b); H[0][r]++; H[1][g]++; H[2][b]++; H[3][Math.round(y)]++; m[0] += r; m[1] += g; m[2] += b; m[3] += y
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b); sat += mx ? (mx - mn) / mx : 0; if (mx >= 253) hi++; if (mx <= 3) lo++
    const cb = (b - y) / 1.8556, cr = (r - y) / 1.5748, c = Math.hypot(cb, cr); if (c < 26 && y > 40 && y < 235) { nn++; cb0 += cb; cr0 += cr }
    if (c > 9 && c < 70 && y > 45 && y < 235) { const a = Math.atan2(cr, cb) * 180 / Math.PI; if (Math.abs(a - 123) < 16) { sk++; sl += y; sh += a - 123; ss += c } }
  }
  const pc = (k: number, q: number) => { let s = 0; for (let i = 0; i < 256; i++) if ((s += H[k][i]) >= n * q) return i / 255; return 1 }, R = (v: number) => Math.round(v * 1000) / 1000, P = (q: number) => [0, 1, 2].map(k => R(pc(k, q)))
  const cb = nn ? cb0 / nn : 0, cr = nn ? cr0 / nn : 0, am = Math.hypot(cb, cr) / 128, an = Math.atan2(cr, cb) * 180 / Math.PI, hue = am < 0.012 ? 'neutre' : an > 135 || an < -170 ? 'jaune orangé' : an > 70 ? 'rouge magenta' : an > 15 ? 'magenta violet' : an > -45 ? 'bleu' : an > -100 ? 'cyan' : 'vert'
  return { luma: { p1: R(pc(3, 0.01)), p5: R(pc(3, 0.05)), p50: R(pc(3, 0.5)), p95: R(pc(3, 0.95)), p99: R(pc(3, 0.99)), mean: R(m[3] / n / 255) }, rgb: { p5: P(0.05), p50: P(0.5), p95: P(0.95), mean: [0, 1, 2].map(k => R(m[k] / n / 255)) }, sat: R(sat / n), clippedHigh: R(hi / n), clippedLow: R(lo / n), cast: { hue, amount: R(am) }, ...(sk > n * 0.01 ? { skin: { share: R(sk / n), luma: R(sl / sk / 255), hueOffset: R(sh / sk), sat: R(ss / sk / 128) } } : {}) }
}
export type Scope = 'forme' | 'luma' | 'parade' | 'vecteur' | 'histo' | 'cie'
export type Scale = '%' | '10 bits' | 'nits'
export interface ScopeOpts { scale?: Scale; zoom?: number; out?: OutputSpace; /** Pixel pointé dans l'image, en valeurs vidéo. */ mark?: number[] | null }
/** Luminance en nits d'une valeur vidéo : blanc SDR à 100 nits, HDR absolu. */
export const nitsOf = (v: number, out: OutputSpace) => { const l = decodeOut(out, v); return OUTPUTS[out].hdr ? l * 203 : l * 100 }
const TICKS: Record<Scale, number[]> = { '%': [0, 0.25, 0.5, 0.75, 1], '10 bits': [0, 256 / 1023, 512 / 1023, 768 / 1023, 1], nits: [] }
/** Contour du spectre visible, CIE 1931 (x, y), de 400 à 700 nm. */
const LOCUS = [.1733, .0048, .1726, .0048, .1714, .0051, .1689, .0069, .1644, .0109, .1566, .0177, .144, .0297, .1241, .0578, .0913, .1327, .0454, .295, .0082, .5384, .0139, .7502, .0743, .8338, .1547, .8059, .2296, .7543, .3016, .6923, .3731, .6245, .4441, .5547, .5125, .4866, .5752, .4242, .627, .3725, .6658, .334, .6915, .3083, .7079, .292, .719, .2809, .726, .274, .73, .27, .732, .268, .7334, .2666, .7344, .2656, .7347, .2653]
const TRI: [string, number[]][] = [['709', [.64, .33, .3, .6, .15, .06]], ['P3', [.68, .32, .265, .69, .15, .06]], ['2020', [.708, .292, .17, .797, .131, .046]]]
/** Trace un instrument. Intensité logarithmique, comme sur un moniteur de contrôle. */
export function drawScope(cx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, kind: Scope, im: Img, W: number, H: number, o: ScopeOpts = {}) {
  const { data: d, w, h } = im, K = d instanceof Float32Array ? 1 : 1 / 255, N = w * h * 4, scale = o.scale ?? '%', out = o.out ?? 'rec709', zoom = o.zoom ?? 1, A = new Float32Array(W * H * 3); cx.fillStyle = '#0d0d0d'; cx.fillRect(0, 0, W, H)
  const hit = (x: number, y: number, c: number, v: number) => { A[(y * W + x) * 3 + c] += v }
  // Une valeur tombe entre deux lignes : elle se partage, la courbe reste fine au lieu de sauter de ligne en ligne.
  const row = (x: number, v: number, c: number, k = 1) => { const y = (1 - Math.min(1, Math.max(0, v))) * (H - 1), a = Math.floor(y), t = y - a; hit(x, a, c, k * (1 - t)); if (t) hit(x, a + 1, c, k * t) }, dot = (X: number, Q: number, c: number, k: number) => { const a = Math.floor(X), b = Math.floor(Q), s = X - a, t = Q - b; if (a < 0 || b < 0 || a >= W - 1 || b >= H - 1) return; hit(a, b, c, k * (1 - s) * (1 - t)); hit(a + 1, b, c, k * s * (1 - t)); hit(a, b + 1, c, k * (1 - s) * t); hit(a + 1, b + 1, c, k * s * t) }
  const S = Math.min(W, H), R = S * 0.46, uv = (r: number, g: number, b: number) => { const y = Y(r, g, b); return [W / 2 + (b - y) / 1.8556 * 2 * R * zoom, H / 2 - (r - y) / 1.5748 * 2 * R * zoom] }, cs = Math.min((H - 18) / 0.86, W / 0.8), cX = (x: number) => W / 2 + (x - 0.38) * cs, cY = (y: number) => H - 6 - y * cs
  const M = rgbToXyz(OUTPUTS[out].gamut), xy = (r: number, g: number, b: number) => { const l = [r, g, b].map(v => decodeOut(out, v)), z = [0, 3, 6].map(i => M[i] * l[0] + M[i + 1] * l[1] + M[i + 2] * l[2]), s = z[0] + z[1] + z[2]; return s > 1e-4 ? [z[0] / s, z[1] / s] : null }
  if (kind === 'forme' || kind === 'parade' || kind === 'luma') for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (kind !== 'parade') { const X = Math.min(W - 1, (x * W / w) | 0); if (kind === 'luma') { const v = Y(d[i], d[i + 1], d[i + 2]) * K; for (let c = 0; c < 3; c++) row(X, v, c) } else for (let c = 0; c < 3; c++) row(X, d[i + c] * K, c) } else for (let c = 0; c < 3; c++) { const X = Math.min(W - 1, ((c + x / w * 0.97) * W / 3) | 0), v = d[i + c] * K; row(X, v, c); row(X, v, (c + 1) % 3, 0.3); row(X, v, (c + 2) % 3, 0.3) } }
  else if (kind === 'vecteur') for (let i = 0; i < N; i += 4) { const r = d[i] * K, g = d[i + 1] * K, b = d[i + 2] * K, [X, Q] = uv(r, g, b); dot(X, Q, 0, 0.35 + r); dot(X, Q, 1, 0.35 + g); dot(X, Q, 2, 0.35 + b) }
  else if (kind === 'cie') for (let i = 0; i < N; i += 4) { const r = d[i] * K, g = d[i + 1] * K, b = d[i + 2] * K; if (r + g + b < 0.06) continue; const p = xy(r, g, b); if (p) { const X = cX(p[0]), Q = cY(p[1]); dot(X, Q, 0, 0.35 + r); dot(X, Q, 1, 0.35 + g); dot(X, Q, 2, 0.35 + b) } }
  if (kind !== 'histo') { const img = cx.createImageData(W, H), q = img.data, k = 0.55 * Math.sqrt(W * H) / Math.sqrt(w * h) * (kind === 'vecteur' || kind === 'cie' ? 0.8 : 1); for (let i = 0; i < W * H; i++) { for (let c = 0; c < 3; c++) { const v = A[i * 3 + c]; q[i * 4 + c] = v ? 13 + Math.min(242, 78 * Math.log2(1 + v * k)) : 13 } q[i * 4 + 3] = 255 } cx.putImageData(img, 0, 0) }
  else { const B = 256, Hh = [0, 1, 2].map(() => new Float32Array(B)); for (let i = 0; i < N; i += 4) for (let c = 0; c < 3; c++) Hh[c][Math.min(B - 1, Math.max(0, Math.round(d[i + c] * K * (B - 1))))]++; let m = 1; for (const q of Hh) for (let i = 2; i < B - 2; i++) m = Math.max(m, Math.sqrt(q[i])); cx.globalCompositeOperation = 'lighter'; ['#a8322c', '#2f8f45', '#3159b8'].forEach((f, c) => { cx.fillStyle = f; cx.beginPath(); cx.moveTo(0, H); for (let i = 0; i < B; i++) cx.lineTo(i / (B - 1) * W, H - Math.min(1, Math.sqrt(Hh[c][i]) / m) * (H - 4)); cx.lineTo(W, H); cx.fill() }); cx.globalCompositeOperation = 'source-over' }
  cx.strokeStyle = 'rgba(255,255,255,.13)'; cx.lineWidth = 1; cx.font = `10px "Archivo Variable", sans-serif`; cx.fillStyle = 'rgba(255,255,255,.42)'
  const line = (a: number, b: number, c: number, e: number) => { cx.beginPath(); cx.moveTo(a, b); cx.lineTo(c, e); cx.stroke() }
  if (kind === 'forme' || kind === 'parade' || kind === 'luma') {
    const T: [number, string][] = scale === 'nits' ? (OUTPUTS[out].hdr ? [0, 1, 10, 100, 203, 1000, 4000, 10000] : [0, 1, 5, 10, 20, 50, 100]).map(n => { let a = 0, b = 1; for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (nitsOf(m, out) < n) a = m; else b = m } return [b, String(n)] }) : TICKS[scale].map(v => [v, scale === '%' ? String(Math.round(v * 100)) : String(Math.round(v * 1023))])
    let last = 1e9; for (const [v, t] of T) { const y = Math.round((1 - v) * (H - 1)) + 0.5; if (last - y < 12) continue; last = y; line(0, y, W, y); cx.fillText(t, 3, y < 11 ? 11 : y - 3) }
  }
  if (kind === 'vecteur') {
    const X = W / 2, Q = H / 2; for (const r of [0.25, 0.5, 0.75]) { cx.beginPath(); cx.arc(X, Q, R * r, 0, 7); cx.stroke() } if (zoom > 1) cx.fillText(`×${zoom}`, 4, 12); cx.strokeStyle = 'rgba(255,190,140,.55)'; const a = 123 * Math.PI / 180; line(X, Q, X + Math.cos(a) * R * 0.95, Q - Math.sin(a) * R * 0.95)
    for (const [n, r, g, b] of [['R', 1, 0, 0], ['Mg', 1, 0, 1], ['B', 0, 0, 1], ['Cy', 0, 1, 1], ['V', 0, 1, 0], ['J', 1, 1, 0]] as [string, number, number, number][]) { const [px, py] = uv(r * 0.75, g * 0.75, b * 0.75); cx.strokeStyle = 'rgba(255,255,255,.35)'; cx.strokeRect(px - 5, py - 5, 10, 10); cx.fillText(n, px + 8, py + 3) }
  }
  if (kind === 'cie') {
    cx.strokeStyle = 'rgba(255,255,255,.3)'; cx.beginPath(); for (let i = 0; i < LOCUS.length; i += 2) cx.lineTo(cX(LOCUS[i]), cY(LOCUS[i + 1])); cx.closePath(); cx.stroke()
    TRI.forEach(([n, t], i) => { cx.strokeStyle = cx.fillStyle = ['rgba(255,255,255,.75)', 'rgba(143,214,148,.7)', 'rgba(134,179,255,.7)'][i]; cx.beginPath(); for (let j = 0; j < 6; j += 2) cx.lineTo(cX(t[j]), cY(t[j + 1])); cx.closePath(); cx.stroke(); cx.fillText(n, cX(t[2]) + (i === 1 ? -14 : 4), cY(t[3]) - 3) }); cx.strokeStyle = 'rgba(255,255,255,.6)'; line(cX(.3127) - 3, cY(.329), cX(.3127) + 3, cY(.329)); line(cX(.3127), cY(.329) - 3, cX(.3127), cY(.329) + 3)
  }
  // Pixel pointé dans l'image, reporté sur l'instrument.
  if (o.mark) { const [r, g, b] = o.mark, ring = (x: number, y: number) => { cx.strokeStyle = '#000'; cx.lineWidth = 3; cx.beginPath(); cx.arc(x, y, 4.5, 0, 7); cx.stroke(); cx.strokeStyle = '#fff'; cx.lineWidth = 1.5; cx.beginPath(); cx.arc(x, y, 4.5, 0, 7); cx.stroke() }; if (kind === 'vecteur') { const [x, y] = uv(r, g, b); ring(x, y) } else if (kind === 'cie') { const p = xy(r, g, b); if (p) ring(cX(p[0]), cY(p[1])) } else if (kind !== 'histo') (kind === 'luma' ? [Y(r, g, b)] : o.mark).forEach((v, i) => { cx.strokeStyle = kind === 'luma' ? '#fff' : ['#ff8d82', '#8fd694', '#86b3ff'][i]; const y = Math.round((1 - Math.min(1, Math.max(0, v))) * (H - 1)) + 0.5, p = kind === 'parade' ? W / 3 : W; line(kind === 'parade' ? i * p : 0, y, kind === 'parade' ? (i + 1) * p : p, y) }) }
}
