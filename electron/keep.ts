// Garder le vrai plan : recale une vidéo retouchée par une IA sur la prise d'origine, puis ne garde d'elle que la zone retouchée, ou seulement sa lumière.
import { areas, box, changed, grain, grainTile, grey, judge, level, lightOf, likeness, matched, plane, seam, toned, touching, type KeepReport } from '../src/core/keep'
import type { Matte, Media } from '../src/core/types'
import { mul3 } from '../src/core/util'
import { mediaReader, probe } from './ffmpeg'
import { corners, flow, pyramid, robust, type Img, type Pt } from './track'
import { PRORES, Writer, boxf, even, frames, type Range } from './vision'

type P = (f: number, msg?: string) => void
/** `zone` : l'IA ne remplace que ce qui a changé, ou le détourage donné. `lumiere` : le vrai plan (ou le sujet détouré) reste, éclairé comme l'IA l'a fait. */
export interface KeepOpts { mode: 'zone' | 'lumiere'; /** Instant du plan où commence l'image de l'IA, en secondes. */ start: number; grow: number; soft: number; grain: boolean; /** Ne fabrique rien si le bilan est mauvais. */ strict?: boolean }
export interface KeepResult { from: number; to: number; report: KeepReport; verdict: string; notes: string[]; made: boolean; grain_added: number }
const matteOf = (x: Matte, w: number, h: number) => mediaReader({ path: x.path, fps: x.fps, kind: 'video', width: w, height: h, colorTags: { matrix: 'bt709', range: 'tv' } }, 'yuv420p', { w, h, fmt: 'gray' })
const unit = (b: Uint8Array) => { const o = new Float32Array(b.length); for (let i = 0; i < o.length; i++) o[i] = b[i] / 255; return o }
const shift = (x: number, y: number) => [1, 0, x, 0, 1, y, 0, 0, 1], scale = (k: number) => [k, 0, 0, 0, k, 0, 0, 0, 1]
/** Image `g` (gw × gh) vue depuis le plan (w × h) par M, en pixels. `hole` vaut 0 là où elle ne couvre pas le plan. */
function see(g: Float32Array, gw: number, gh: number, M: number[], w: number, h: number): { d: Float32Array; hole: Float32Array } {
  const d = new Float32Array(w * h * 3), hole = new Float32Array(w * h).fill(1)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const z = M[6] * x + M[7] * y + M[8], u0 = (M[0] * x + M[1] * y + M[2]) / z, v0 = (M[3] * x + M[4] * y + M[5]) / z, i = y * w + x; if (u0 < -1 || v0 < -1 || u0 > gw || v0 > gh) hole[i] = 0; const u = Math.min(gw - 1.001, Math.max(0, u0)), v = Math.min(gh - 1.001, Math.max(0, v0)), X = u | 0, Y = v | 0, f = u - X, q = v - Y, k = (Y * gw + X) * 3, l = gw * 3; for (let c = 0; c < 3; c++) d[i * 3 + c] = (g[k + c] * (1 - f) + g[k + 3 + c] * f) * (1 - q) + (g[k + l + c] * (1 - f) + g[k + l + 3 + c] * f) * q }
  return { d, hole }
}
/** Agrandit une petite image entrelacée à `n` couches, valeur au pixel (x, y) de la grande. */
const lens = (a: Float32Array, w: number, h: number, n: number, W: number, H: number) => (x: number, y: number, c: number) => { const u = Math.min(w - 1.001, Math.max(0, (x + 0.5) / W * w - 0.5)), v = Math.min(h - 1.001, Math.max(0, (y + 0.5) / H * h - 0.5)), X = u | 0, Y = v | 0, f = u - X, q = v - Y, k = (Y * w + X) * n + c; return (a[k] * (1 - f) + a[k + n] * f) * (1 - q) + (a[k + w * n] * (1 - f) + a[k + w * n + n] * f) * q }

/** `out` absent : mesure seulement, sans rien fabriquer. */
export async function keep(m: Media, r: Range, g: Media, matte: Matte | undefined, o: KeepOpts, out: string | undefined, onP: P, signal?: AbortSignal): Promise<KeepResult> {
  const stop = () => { if (signal?.aborted) throw new Error('Annulé') }, pv = (await probe(m.path)).video!, gp = (await probe(g.path)).video!, still = g.kind === 'image', gf = g.fps || 25, gn = still ? 1 : Math.max(1, Math.round(g.duration * gf)), W = even(m.width), H = even(m.height)
  let [a, b] = m.kind === 'image' ? [0, 1] : frames(m, r); if (!still && m.kind !== 'image') { a = Math.max(a, Math.ceil(o.start * m.fps - 0.5)); b = Math.min(b, Math.floor((o.start + g.duration * 1.12) * m.fps) + 1) } const n = b - a; if (n < 1) throw new Error('Cette vidéo d’IA ne couvre aucune image du plan.')
  const tw = even(Math.min(640, W)), th = even(tw * H / W), as = W / H, ag = g.width / g.height, fits = Math.abs(ag / as - 1) < 0.03 ? [[tw, th]] : [[ag < as ? tw : th * ag, ag < as ? tw / ag : th], [ag < as ? th * ag : tw, ag < as ? th : tw / ag]].map(q => q.map(even)), zone = o.mode === 'zone', mi = (i: number) => Math.round((i / (m.fps || 25) - (matte?.from ?? 0)) * (matte?.fps ?? 1))
  const open: { close(): void }[] = [], rd = <T extends { close(): void }>(x: T) => { open.push(x); return x }
  try {
    // 1. Le temps : décalage et durée, sur de petites images.
    const sw = even(Math.min(176, tw)), sh = even(sw * H / W), A = rd(mediaReader(m, pv.pix, { w: sw, h: sh, fmt: 'rgb24' })), k0 = sw / tw, small: Float32Array[] = [], marks: Float32Array[] = [], mr = matte && rd(matteOf(matte, sw, sh))
    for (let i = a; i < b; i++) { stop(); small.push(grey(unit((await A.frame(i))!))); if (mr) { const q = box(unit((await mr.frame(Math.max(0, mi(i))))!), sw, sh, 3); marks.push(q.map(v => zone ? (v > 0.02 ? 0 : 1) : (v > 0.5 ? 1 : 0))) } } A.close(); mr?.close(); onP(0.06, 'Lecture du plan')
    const tries = Array.from({ length: Math.min(7, n) }, (_, i) => Math.round(i * (n - 1) / Math.max(1, Math.min(7, n) - 1))); let best = { s: -2, fit: 0, late: 0, stretch: 1 }, seq: Float32Array[] = []
    const J = (i: number, late: number, stretch: number) => still ? 0 : Math.min(gn - 1, Math.max(0, Math.round(((a + i) / (m.fps || 25) - o.start) * stretch * gf + late)))
    for (let f = 0; f < fits.length; f++) {
      const gw = even(fits[f][0] * k0), gh = even(fits[f][1] * k0), G = rd(mediaReader(g, gp.pix, { w: gw, h: gh, fmt: 'rgb24' })), l: Float32Array[] = [], T = shift((gw - sw) / 2, (gh - sh) / 2); for (let j = 0; j < gn; j++) { stop(); l.push(grey(see(unit((await G.frame(j))!), gw, gh, T, sw, sh).d)) } G.close()
      const span = n / (m.fps || 25), ratio = g.duration / span, ways = !still && ratio > 0.88 && ratio < 1.13 && Math.abs(ratio - 1) > 0.006 ? [1, ratio] : [1]; let here = { s: -2, late: 0, stretch: 1 }
      for (const stretch of ways) for (const late of still ? [0] : [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5]) { let s = 0; for (const i of tries) s += likeness(small[i], l[J(i, late, stretch)], sw, sh, marks[i]); s /= tries.length; if (s > here.s + (here.s < -1 ? 0 : 0.006)) here = { s, late, stretch } }
      if (here.s > best.s + 0.01) { best = { ...here, fit: f }; seq = l }
    }
    const j = (i: number) => J(i, best.late, best.stretch), [gw, gh] = fits[best.fit]; onP(0.14, 'Recalage dans le temps')

    // 2. La place, puis la teinte, à des images repères.
    const S = rd(mediaReader(m, pv.pix, { w: tw, h: th, fmt: 'rgb24' })), G = rd(mediaReader(g, gp.pix, { w: gw, h: gh, fmt: 'rgb24' })), X = matte && rd(matteOf(matte, tw, th)), base = shift((gw - tw) / 2, (gh - th) / 2), kn = Math.min(n, 18, Math.max(6, Math.round(n / 8))), keys = [...new Set(Array.from({ length: kn }, (_, i) => Math.round(i * (n - 1) / Math.max(1, kn - 1))))]
    // Le sujet se juge dans son cœur : ses derniers pixels sont déjà mêlés au décor, qui, lui, a le droit de changer.
    const core = (q: Float32Array) => { const e = box(q, tw, th, Math.max(2, Math.round(th * 0.025))).map(v => v > 0.985 ? 1 : 0), n = e.reduce((s, v) => s + v, 0); return n > tw * th * 0.003 ? e : box(q, tw, th, 1).map(v => v > 0.5 ? 1 : 0) }
    const where = async (i: number) => { const q = X && unit((await X.frame(Math.max(0, mi(a + i))))!); return { q, ok: q ? zone ? box(q, tw, th, Math.max(3, Math.round(o.grow * th / 1080))).map(v => v > 0.01 ? 0 : 1) : core(q) : new Float32Array(tw * th).fill(1) } }
    const px = (d: Float32Array, w: number, h: number): Img => ({ w, h, d: grey(d).map(v => v * 255) }), poses: (number[] | null)[] = [], raw: { s: Float32Array; g: Float32Array; ok: Float32Array }[] = []
    for (const i of keys) {
      stop(); const s = unit((await S.frame(a + i))!), q = unit((await G.frame(j(i)))!), { ok } = await where(i); raw.push({ s, g: q, ok }); const I = px(s, tw, th), K = px(q, gw, gh), pt = corners(I, 260, (x, y) => ok[Math.min(th - 1, (y * th) | 0) * tw + Math.min(tw - 1, (x * tw) | 0)] > 0.5), to = flow(pyramid(I), pyramid(K), pt, p => [p[0] + base[2], p[1] + base[5]]), F: Pt[] = [], T: Pt[] = []; pt.forEach((p, z) => { if (to[z]) { F.push(p); T.push(to[z]!) } })
      const h = F.length >= 24 ? robust('homography', F, T, 1) : F.length >= 8 ? robust('similarity', F, T, 1) : null; poses.push(h && h.inliers.length >= Math.max(8, pt.length * 0.22) ? h.H.map(v => v / h.H[8]) : null); onP(0.14 + 0.1 * poses.length / keys.length, 'Recalage de l’image')
    }
    S.close(); G.close(); X?.close()
    const C: Pt[] = [[0, 0], [tw, 0], [0, th], [tw, th], [tw / 2, th / 2]], at = (M: number[], p: Pt): Pt => { const z = M[6] * p[0] + M[7] * p[1] + M[8]; return [(M[0] * p[0] + M[1] * p[1] + M[2]) / z, (M[3] * p[0] + M[4] * p[1] + M[5]) / z] }, gap = (M: number[], N: number[]) => C.reduce((s, p) => { const x = at(M, p), y = at(N, p); return s + Math.hypot(x[0] - y[0], x[1] - y[1]) }, 0) / C.length
    // Une pose loin de toutes les autres est une erreur de mesure. Quand elles se ressemblent, une seule vaut pour tout le plan : rien ne tremble.
    const good = poses.filter(x => x) as number[][], mid = good.length ? good.map(M => ({ M, e: good.reduce((s, N) => s + Math.min(8, gap(M, N)), 0) })).sort((x, y) => x.e - y.e)[0].M : base, near = good.filter(M => gap(M, mid) < 6), avg = near.length ? mid.map((_, c) => near.reduce((s, M) => s + M[c], 0) / near.length) : base, calm = !near.length || near.reduce((s, M) => s + gap(M, avg), 0) / near.length < 0.6
    const plan = keys.map((_, z) => { if (calm) return gap(avg, base) < 0.2 ? base : avg; const l = [-1, 0, 1].map(d => poses[z + d]).filter(M => M && gap(M, mid) < 6) as number[][]; return l.length ? l[0].map((_, c) => l.reduce((s, M) => s + M[c], 0) / l.length) : avg })
    const tone = raw.map((k, z) => { const v = see(k.g, gw, gh, plan[z], tw, th); k.g = v.d; for (let i = 0; i < k.ok.length; i++) k.ok[i] *= v.hole[i]; return zone ? [0, 1, 2].map(c => level(plane(k.s, c), plane(k.g, c), k.ok)) : [0, 1, 2].map(() => ({ a: 1, b: 0 })) })
    const between = <T,>(i: number, f: (z: number) => T, mix: (x: T, y: T, k: number) => T): T => { let z = 0; while (z < keys.length - 2 && keys[z + 1] < i) z++; if (keys.length < 2) return f(0); const k = Math.min(1, Math.max(0, (i - keys[z]) / (keys[z + 1] - keys[z]))); return mix(f(z), f(z + 1), k) }
    const poseAt = (i: number) => between(i, z => plan[z], (x, y, k) => x.map((v, c) => v + (y[c] - v) * k)), smooth = tone.map((_, z) => [0, 1, 2].map(c => { const l = tone.slice(Math.max(0, z - 1), z + 2); return { a: l.reduce((s, t) => s + t[c].a, 0) / l.length, b: l.reduce((s, t) => s + t[c].b, 0) / l.length } })), toneAt = (i: number) => between(i, z => smooth[z], (x, y, k) => x.map((v, c) => ({ a: v.a + (y[c].a - v.a) * k, b: v.b + (y[c].b - v.b) * k })))

    // 3. Ce qui a changé, et de combien l'IA s'est écartée du plan.
    const sum = { match: 0, colour: 0, spill: 0, taken: 0, seam: 0 }; let worst = 0; const often = new Float32Array(tw * th)
    const far = Math.round(th * 0.14)
    raw.forEach((k, z) => {
      const fixed = matched(k.s, k.g, smooth[z]), { mask } = changed(k.s, zone ? fixed : k.g, tw, th), ok = k.ok, inside = matte && zone; if (inside) { const more = touching(mask, ok.map(v => 1 - v), tw, th, far); for (let i = 0; i < ok.length; i++) if (more[i]) ok[i] = 0 } sum.match += likeness(grey(k.s), grey(k.g), tw, th, zone && !matte ? ok.map((v, i) => v * (1 - mask[i])) : ok); let q = 0, c = 0, sp = 0, tk = 0; for (let i = 0; i < ok.length; i++) { if (mask[i] && ok[i]) { sp++; often[i]++ } if (inside ? !ok[i] : mask[i]) tk++; if (ok[i] && !(zone && mask[i])) { q++; for (let e = 0; e < 3; e++) c += Math.abs(k.s[i * 3 + e] - k.g[i * 3 + e]) / 3 } }
      sum.colour += q ? c / q : 0; sum.spill += sp / ok.length; sum.taken += tk / ok.length
      if (zone) { const keepOut = ok.map((v, i) => inside ? v : v * (1 - mask[i])), f = seam(k.s, fixed, keepOut, tw, th, Math.round(th * 0.045)), edge = box(keepOut, tw, th, 2); let e = 0, m2 = 0; for (let i = 0; i < ok.length; i++) if (edge[i] > 0.1 && edge[i] < 0.9 && keepOut[i]) { m2++; for (let x = 0; x < 3; x++) e += Math.abs(k.s[i * 3 + x] - fixed[i * 3 + x] - f[i * 3 + x]) / 3 } if (m2 > 20) { sum.seam += e / m2; worst = Math.max(worst, e / m2) } }
    })
    const N = raw.length, e = small.map((s, i) => { const q = seq[j(i)], k = marks[i]; let v = 0, c = 0; for (let x = 0; x < s.length; x++) if (!k || k[x]) { v += q[x] - s[x]; c++ } return c ? v / c : 0 }); let fl = 0; for (let i = 2; i < e.length; i++) fl += Math.abs(e[i] - 2 * e[i - 1] + e[i - 2]) / 2; void worst
    const R = (v: number, d = 3) => +v.toFixed(d), slide = near.length ? near.reduce((s, M) => s + gap(M, base), 0) / near.length * W / tw : 0, lim = Math.min(1, g.width / (gw / tw * W)), report: KeepReport = { match: R(sum.match / N, 2), late: best.late, stretch: R(best.stretch, 3), slide_px: R(slide, 2), colour_shift: R(sum.colour / N * 100, 2), spill: R(zone && !matte ? 0 : sum.spill / N), taken: R(zone ? sum.taken / N : 1), seam: R(sum.seam / N * 100, 2), flicker: R(fl / Math.max(1, e.length - 2) * 100, 2), sharpness: R(lim, 2) }
    const said = judge(report, zone); if (fits.length > 1) said.notes.push(best.fit ? 'L’IA a recadré le plan : ce qu’elle n’a pas vu reste d’origine.' : 'L’IA a changé le format de l’image : le plan y a été retrouvé.'); if (Math.abs(gf - m.fps) > 0.05 && !still) said.notes.push(`L’IA a rendu ${+gf.toFixed(2)} images par seconde pour un plan à ${+m.fps.toFixed(2)} : des images sont répétées dans la zone.`)
    const spots = zone && !matte ? areas(often.map(v => v > raw.length * 0.5 ? 1 : 0), tw, th) : []; if (spots.length > 1) said.notes.push(`L’IA a changé ${spots.length} endroits : ${spots.slice(0, 4).map(x => x.where).join(', ')}. Si l’un d’eux est de trop, détourer ce qui doit changer, puis reposer la même vidéo avec ce détourage : rien n’est à repayer.`)
    const done = { from: a / (m.fps || 25), to: b / (m.fps || 25), report, verdict: said.verdict, notes: said.notes }; raw.length = 0; if (!out || o.strict && said.verdict === 'à refaire') return { ...done, made: false, grain_added: 0 }

    // 4. Zone trouvée toute seule : une forme par image, calmée dans le temps.
    const S2 = rd(mediaReader(m, pv.pix, { w: tw, h: th, fmt: 'rgb24' })), G2 = rd(mediaReader(g, gp.pix, { w: gw, h: gh, fmt: 'rgb24' })), found: Uint8Array[] = [], X2 = zone && matte ? rd(matteOf(matte, tw, th)) : undefined
    if (zone) for (let i = 0; i < n; i++) { stop(); const s = unit((await S2.frame(a + i))!), v = see(unit((await G2.frame(j(i)))!), gw, gh, poseAt(i), tw, th), c = changed(s, matched(s, v.d, toneAt(i)), tw, th).mask, mask = X2 ? touching(c, box(unit((await X2.frame(Math.max(0, mi(a + i))))!), tw, th, 2).map(x => x > 0.01 ? 1 : 0), tw, th, far) : c; found.push(Uint8Array.from(mask, (x, k) => x * v.hole[k])); onP(0.25 + 0.15 * i / n, 'Recherche de ce qui a changé') }
    const shape = (i: number) => { const q = new Float32Array(tw * th); let c = 0; for (let d = -3; d <= 3; d++) { const f = found[i + d]; if (!f) continue; c++; for (let k = 0; k < q.length; k++) q[k] += f[k] } const t = new Float32Array(q.length); for (let k = 0; k < q.length; k++) t[k] = q[k] / c > 0.35 ? 1 : 0; const gr = Math.max(2, Math.round(o.grow * th / 1080)), x = box(t, tw, th, gr).map(v => v > 0.01 ? 1 : 0), f = Math.max(1, Math.round(o.soft * th / 1080)); return box(box(Float32Array.from(x), tw, th, f), tw, th, f) }

    // 5. L'image finie, en seize bits. Hors de la zone, pas un pixel ne vient de l'IA.
    const K = W / tw, GW = even(gw * K), GH = even(gh * K), hs = rd(mediaReader(m, pv.pix, { w: W, h: H, fmt: 'rgba64le' })), hg = rd(mediaReader(g, gp.pix, { w: GW, h: GH, fmt: 'rgba64le' })), hm = matte && rd(matteOf(matte, W, H)), S3 = rd(mediaReader(m, pv.pix, { w: tw, h: th, fmt: 'rgb24' })), G3 = rd(mediaReader(g, gp.pix, { w: gw, h: gh, fmt: 'rgb24' })), X3 = matte && rd(matteOf(matte, tw, th))
    const col = PRORES(pv), wr = new Writer(out, W, H, m.fps || 25, 'rgba64le', zone ? ['-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuva444p10le', '-c:v', 'prores_ks', '-profile:v', '4', '-alpha_bits', '16', ...col.slice(col.indexOf('-vendor'))] : col), T = 512; let tile: Float32Array | undefined, add = 0, light: { gain: Float32Array; lift: Float32Array; s: Float32Array } | undefined
    try {
      for (let i = 0; i < n; i++) {
        stop(); const src = Uint8Array.from((await hs.frame(a + i))!), d = new Uint16Array(src.buffer), gb = (await hg.frame(j(i)))!, q = new Uint16Array(gb.buffer, gb.byteOffset, gb.length / 2), s = unit((await S3.frame(a + i))!), M0 = poseAt(i), v = see(unit((await G3.frame(j(i)))!), gw, gh, M0, tw, th), t = toneAt(i), M = mul3(scale(K), mul3(M0, scale(1 / K)))
        if (i === 0 && o.grain) { const y = (z: Uint16Array, w: number, h: number) => { const o2 = new Float32Array(w * h); for (let k = 0; k < o2.length; k++) o2[k] = (0.2126 * z[k * 4] + 0.7152 * z[k * 4 + 1] + 0.0722 * z[k * 4 + 2]) / 65535; return o2 }, p = grain(y(d, W, H), W, H), z = grain(y(q, GW, GH), GW, GH); add = Math.sqrt(Math.max(0, p.sigma ** 2 - z.sigma ** 2)); if (add < 0.0012) add = 0; if (add) tile = grainTile(T, p.near) }
        let alpha: (k: number, x: number, y: number) => number, field: ((x: number, y: number, c: number) => number) | undefined, gain: typeof field, lift: typeof field; const mt = hm && (await hm.frame(Math.max(0, mi(a + i))))!
        if (zone) {
          let low = shape(i); const more = lens(low, tw, th, 1, W, H); if (mt) { const gr = Math.max(1, Math.round(o.grow * H / 1080)), f = Math.max(1, Math.round(o.soft * H / 1080)), e0 = boxf(Float32Array.from(mt, x => x > 40 ? 1 : 0), W, H, gr), c = new Float32Array(W * H); for (let k = 0; k < c.length; k++) c[k] = e0[k] > 0.004 ? 1 : 0; const al = boxf(boxf(c, W, H, f), W, H, f); alpha = (k, x, y) => Math.max(al[k], more(x, y, 0)); low = low.slice(); for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) low[y * tw + x] = Math.max(low[y * tw + x], al[Math.min(H - 1, Math.round((y + 0.5) * K)) * W + Math.min(W - 1, Math.round((x + 0.5) * K))]) } else alpha = (_, x, y) => more(x, y, 0)
          const fixed = matched(s, v.d, t), free = new Float32Array(tw * th); for (let k = 0; k < free.length; k++) free[k] = (low[k] < 0.02 ? 1 : 0) * v.hole[k]; field = lens(seam(s, fixed, free, tw, th, Math.round(th * 0.045)), tw, th, 3, W, H)
        } else {
          const on = X3 && unit((await X3.frame(Math.max(0, mi(a + i))))!), l = lightOf(s, v.d, tw, th, Math.max(3, Math.round(th * 0.016)), 8e-4, on); if (light) for (let k = 0; k < tw * th; k++) { const mv = (Math.abs(s[k * 3] - light.s[k * 3]) + Math.abs(s[k * 3 + 1] - light.s[k * 3 + 1]) + Math.abs(s[k * 3 + 2] - light.s[k * 3 + 2])) * 12, kp = 0.6 * Math.exp(-mv * mv); if (kp > 0.02) for (let c = k * 3; c < k * 3 + 3; c++) { l.gain[c] += (light.gain[c] - l.gain[c]) * kp; l.lift[c] += (light.lift[c] - l.lift[c]) * kp } } light = { ...l, s }
          gain = lens(l.gain, tw, th, 3, W, H); lift = lens(l.lift, tw, th, 3, W, H); alpha = k => mt ? Math.min(1, Math.max(0, mt[k] / 255)) : 1
        }
        const ox = (i * 197) % T, oy = (i * 331) % T, lw = GW * 4, out2 = zone ? 2 : Math.round(W * 0.02) // un nouveau décor s'étire sur le mince bord que l'IA n'a pas couvert, plutôt que de laisser voir l'ancien
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const k = y * W + x, z = alpha(k, x, y), p = k * 4; if (zone) d[p + 3] = Math.round(Math.min(1, z) * 65535); if (zone && z <= 0) continue
          let nx = 0; if (add) nx = tile![((y + oy) % T) * T + (x + ox) % T] * add * 65535
          const den = M[6] * x + M[7] * y + M[8], u0 = (M[0] * x + M[1] * y + M[2]) / den, v0 = (M[3] * x + M[4] * y + M[5]) / den; if (u0 < -out2 || v0 < -out2 || u0 > GW + out2 || v0 > GH + out2) { if (zone) d[p + 3] = 0; continue }
          const u = Math.min(GW - 1.001, Math.max(0, u0)), w = Math.min(GH - 1.001, Math.max(0, v0)), X0 = u | 0, Y0 = w | 0, f = u - X0, e1 = w - Y0, b0 = (Y0 * GW + X0) * 4
          for (let c = 0; c < 3; c++) {
            const ai = (q[b0 + c] * (1 - f) + q[b0 + 4 + c] * f) * (1 - e1) + (q[b0 + lw + c] * (1 - f) + q[b0 + lw + 4 + c] * f) * e1
            if (zone) d[p + c] = Math.min(65535, Math.max(0, (toned(ai / 65535, t[c]) + field!(x, y, c)) * 65535 + nx))
            else { const mine = gain!(x, y, c) * d[p + c] + lift!(x, y, c) * 65535; d[p + c] = Math.min(65535, Math.max(0, (ai + nx) * (1 - z) + mine * z)) }
          }
        }
        await wr.write(src); onP(0.4 + 0.6 * (i + 1) / n, `Raccord ${i + 1}/${n}`)
      }
      await wr.end()
    } catch (x) { wr.abort(); throw x }
    return { ...done, made: true, grain_added: R(add * 100, 2) }
  } finally { for (const x of open) x.close() }
}

