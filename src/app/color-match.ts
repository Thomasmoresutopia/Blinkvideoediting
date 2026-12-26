// Raccord et équilibrage : on cherche les réglages d'un nœud en mesurant de vraies images rendues, pas en les devinant.
import type { Clip, GradeNode, Project, Timeline } from '../core/types'
import { clipEnd } from '../core/util'
import { player } from './player'
import { stats, type Stats } from './scopes'

type V = Record<string, number>
const KEYS = ['exposure', 'contrast', 'temp', 'tint', 'sat'] as const, STEP: V = { exposure: 0.15, contrast: 0.05, temp: 5, tint: 5, sat: 0.08 }, LO: V = { exposure: -3, contrast: 0.6, temp: -70, tint: -50, sat: 0.3 }, HI: V = { exposure: 3, contrast: 1.7, temp: 70, tint: 50, sat: 2 }, ZERO: V = { exposure: 0, contrast: 1, temp: 0, tint: 0, sat: 1 }
const samples = (c: Clip) => [0.2, 0.5, 0.8].map(k => c.start + Math.min(c.dur - 1, Math.floor(c.dur * k)))
async function measure(p: Project, tl: Timeline, c: Clip, node: GradeNode | null, at: number[]): Promise<Stats[]> {
  const g = c.grade?.nodes ?? [], nodes = node ? [node, ...g.filter(n => n.id !== node.id)] : g, k: Clip = { ...c, grade: { ...c.grade, nodes }, tin: undefined, tout: undefined, blend: undefined }, t2 = { ...tl, output: 'rec709' as const, clips: { ...tl.clips, [c.id]: k } }, p2 = { ...p, timelines: { ...p.timelines, [tl.id]: t2 } }; const out: Stats[] = []
  for (const f of at) out.push(stats(await player.grab(p2, t2, f, { width: 192, only: c.id }))); return out
}
const feat = (s: Stats[]) => { const a = (f: (q: Stats) => number) => s.reduce((x, q) => x + f(q), 0) / s.length; return [a(q => q.luma.p5), a(q => q.luma.p50) * 1.6, a(q => q.luma.p95), a(q => q.rgb.p50[0] - q.rgb.p50[1]) * 2.2, a(q => q.rgb.p50[2] - q.rgb.p50[1]) * 2.2, a(q => q.rgb.p95[0] - q.rgb.p95[1]), a(q => q.rgb.p95[2] - q.rgb.p95[1]), a(q => q.sat) * 0.6] }
/** Moindres carrés amortis, dérivées mesurées. */
async function solve(f: (v: V) => Promise<number[]>, x0: V, keys: readonly string[], reg = 0.004, iters = 5) {
  let x = { ...x0 }, r = await f(x), lam = 1e-3; const cost = (q: number[], v: V) => q.reduce((a, b) => a + b * b, 0) + keys.reduce((a, k) => a + reg * ((v[k] - ZERO[k]) / STEP[k] / 10) ** 2, 0); let c0 = cost(r, x)
  for (let it = 0; it < iters; it++) {
    const J: number[][] = []; for (const k of keys) { const q = await f({ ...x, [k]: x[k] + STEP[k] }); J.push(q.map((v, i) => (v - r[i]))) } const n = keys.length, A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => J[i].reduce((s, v, m) => s + v * J[j][m], 0) + (i === j ? lam + reg / 100 : 0))), b = keys.map((k, i) => -J[i].reduce((s, v, m) => s + v * r[m], 0) - reg / 100 * (x[k] - ZERO[k]) / STEP[k])
    for (let i = 0; i < n; i++) { let m = i; for (let j = i + 1; j < n; j++) if (Math.abs(A[j][i]) > Math.abs(A[m][i])) m = j; [A[i], A[m]] = [A[m], A[i]];[b[i], b[m]] = [b[m], b[i]]; for (let j = i + 1; j < n; j++) { const z = A[j][i] / (A[i][i] || 1e-9); for (let q = i; q < n; q++) A[j][q] -= z * A[i][q]; b[j] -= z * b[i] } } const d = new Array(n).fill(0); for (let i = n - 1; i >= 0; i--) d[i] = (b[i] - A[i].slice(i + 1).reduce((s, v, j) => s + v * d[i + 1 + j], 0)) / (A[i][i] || 1e-9)
    let ok = false; for (let s = 1; s > 0.1; s /= 2) { const y = { ...x }; keys.forEach((k, i) => { y[k] = Math.min(HI[k], Math.max(LO[k], x[k] + d[i] * STEP[k] * s)) }); const q = await f(y), c = cost(q, y); if (c < c0 - 1e-7) { x = y; r = q; c0 = c; ok = true; break } } if (!ok) { lam *= 20; if (lam > 1) break } else lam /= 3; if (c0 < 1e-5) break
  } return { x, err: Math.sqrt(r.reduce((a, b) => a + b * b, 0) / r.length) }
}
const round = (v: V) => ({ exposure: +v.exposure.toFixed(2), contrast: +v.contrast.toFixed(3), temp: +v.temp.toFixed(1), tint: +v.tint.toFixed(1), sat: +v.sat.toFixed(3) })
const start = (n?: GradeNode): V => Object.fromEntries(KEYS.map(k => [k, typeof (n as any)?.[k] === 'number' ? (n as any)[k] : ZERO[k]]))
/** Parenté de deux images, de 0,15 à 1 : on ne recopie le contraste et la densité d'une référence que si elle montre une scène comparable. Les blancs, eux, se raccordent toujours. */
export function kinship(a: Stats[], b: Stats[]) {
  const m = (s: Stats[], f: (q: Stats) => number) => s.reduce((x, q) => x + f(q), 0) / s.length, near = (x: number, y: number, e: number) => Math.exp(-(((x - y) / e) ** 2)), shape = (s: Stats[]) => (m(s, q => q.luma.p50) - m(s, q => q.luma.p5)) / Math.max(0.05, m(s, q => q.luma.p95) - m(s, q => q.luma.p5)), sk = (s: Stats[]) => m(s, q => q.skin?.share ?? 0)
  return Math.max(0.15, near(shape(a), shape(b), 0.3) * near(sk(a), sk(b), 0.15))
}
export async function matchTo(p: Project, tl: Timeline, target: Clip, ref: { clip: Clip; at?: number }, node: GradeNode) {
  const rs = await measure(p, tl, ref.clip, null, ref.at !== undefined ? [Math.min(clipEnd(ref.clip) - 1, Math.max(ref.clip.start, ref.at))] : samples(ref.clip)), R = feat(rs), at = samples(target), ts = await measure(p, tl, target, { ...node, ...ZERO } as any, at), kin = kinship(rs, ts), W = [kin, 0.35 + 0.65 * kin, 1, kin, kin, 1, 1, kin]
  const lim = (k: string, v: number) => { const [lo, hi] = ({ contrast: [1 - 0.35 * kin, 1 + 0.5 * kin], sat: [1 - 0.5 * kin, 1 + 0.6 * kin] } as Record<string, number[]>)[k] ?? [LO[k], HI[k]]; return Math.min(hi, Math.max(lo, v)) }, fit = (v: V) => Object.fromEntries(KEYS.map(k => [k, lim(k, v[k])])) as V
  const skin = (s: Stats[]) => { const q = s.filter(x => x.skin && x.skin.share > 0.03); return q.length ? q.reduce((a, x) => a + x.skin!.hueOffset, 0) / q.length : 0 }, sk0 = skin(ts)
  const r = await solve(async v => { const s = await measure(p, tl, target, { ...node, ...fit(v) }, at), d = skin(s); return [...feat(s).map((q, i) => (q - R[i]) * W[i]), sk0 && d ? Math.max(0, Math.abs(d) - Math.max(6, Math.abs(sk0))) / 60 : 0] }, fit(start(node)), KEYS, 0.004 + 0.012 * (1 - kin)); return { set: round(fit(r.x)), error: +r.err.toFixed(4), kinship: +kin.toFixed(2) }
}
export async function balance(p: Project, tl: Timeline, c: Clip, node: GradeNode) {
  const at = samples(c), base = (await measure(p, tl, c, { ...node, ...ZERO } as any, at)), A = (s: Stats[], f: (q: Stats) => number) => s.reduce((x, q) => x + f(q), 0) / s.length, mid0 = A(base, s => s.luma.p50), low = A(base, s => s.luma.p95) < 0.5, mid = Math.min(0.5, Math.max(low ? 0.22 : 0.34, mid0 * 0.6 + 0.42 * 0.4))
  // Une ambiance volontairement sombre ou colorée est respectée : la dominante n'est corrigée qu'aux trois quarts, la peau sert de garde-fou.
  const r = await solve(async v => { const s = await measure(p, tl, c, { ...node, ...v }, at), sk = s.filter(q => q.skin); return [(A(s, q => q.luma.p50) - mid) * 1.2, (A(s, q => q.luma.p1) - 0.035) * 1.2, (A(s, q => q.luma.p99) - 0.94) * 0.8, A(s, q => q.rgb.p95[0] - q.rgb.p95[1]) * 0.9, A(s, q => q.rgb.p95[2] - q.rgb.p95[1]) * 0.9, A(s, q => q.rgb.p5[0] - q.rgb.p5[1]) * 0.5, A(s, q => q.rgb.p5[2] - q.rgb.p5[1]) * 0.5, A(s, q => q.clippedHigh) * 2, sk.length ? A(sk, q => q.skin!.hueOffset) / 90 : 0] }, start(node), ['exposure', 'contrast', 'temp', 'tint'], 0.02); return { set: { ...round(r.x), sat: undefined }, before: base[1], at }
}

/** Couleur brute d'un plan, dans l'espace des paramètres de couleur. Sans point : médiane du fond vert ou bleu. */
export async function pickColour(p: Project, tl: Timeline, c: Clip, at?: number, pt?: [number, number], node?: string): Promise<string | undefined> {
  const k: Clip = { ...c, tin: undefined, tout: undefined, mask: undefined, blend: undefined }, t2: Timeline = { ...tl, output: 'rec709', clips: { ...tl.clips, [c.id]: k } }, f = Math.min(clipEnd(c) - 1, Math.max(c.start, at ?? c.start + (c.dur >> 1)))
  const { data: d, w, h } = await player.grab({ ...p, timelines: { ...p.timelines, [tl.id]: t2 } }, t2, f, { width: 480, only: c.id, raw: true, ...(node ? { node: { clip: c.id, id: node } } : {}) }), hit: number[][][] = [[], []], hex = (v: number[]) => '#' + v.map(x => Math.round(x).toString(16).padStart(2, '0')).join('')
  if (pt) { const X = Math.min(w - 1, Math.floor(pt[0] * w)), Y = Math.min(h - 1, Math.floor(pt[1] * h)), s = [0, 0, 0]; let n = 0; for (let y = Math.max(0, Y - 3); y <= Math.min(h - 1, Y + 3); y++) for (let x = Math.max(0, X - 3); x <= Math.min(w - 1, X + 3); x++, n++) for (let q = 0; q < 3; q++) s[q] += d[(y * w + x) * 4 + q]; return hex(s.map(v => v / n)) }
  // Un rush log est peu saturé : le seuil suit le vert ou le bleu le plus franc de l'image.
  for (const c of [1, 2]) { const z: number[][] = [], sat: number[] = []; for (let i = 0; i < d.length; i += 4) { const v = [d[i], d[i + 1], d[i + 2]], o = c === 1 ? Math.max(v[0], v[2]) : Math.max(v[0], v[1]); if (v[c] > 36 && v[c] < 250) { const q = (v[c] - o) / v[c]; if (q > 0.05) { z.push(v); sat.push(q) } } } if (sat.length < w * h * 0.01) continue; const top = [...sat].sort((a, b) => a - b)[Math.floor(sat.length * 0.97)]; if (top > (c === 1 ? 0.1 : 0.2)) hit[c - 1] = z.filter((_, i) => sat[i] > top * 0.6) }
  const z = hit[hit[0].length >= hit[1].length ? 0 : 1]; if (z.length < w * h * 0.01) return
  return hex([0, 1, 2].map(q => { const v = z.map(x => x[q]).sort((a, b) => a - b); return v[v.length >> 1] }))
}
