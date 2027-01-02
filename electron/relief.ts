// Passe de relief : orientation et distance de chaque surface d'un plan, calculées sur la machine, puis lumière d'origine estimée.
import path from 'node:path'
import * as ort from 'onnxruntime-node'
import { TILES, pairs, reliefSize, sunOf, type Relief } from '../src/core/relief'
import type { Media } from '../src/core/types'
import { mediaReader, probe } from './ffmpeg'
import { MATTE, Writer, backend, ensure, frames, session, type Range } from './vision'

type P = (f: number, msg?: string) => void
/** Petit côté de l'image lue par le modèle. */
const SIDE = { rapide: 336, fin: 448 } as const
export type Fineness = keyof typeof SIDE
const median = (l: Float32Array | number[]) => { const s = Float32Array.from(l as any).sort(); return s[s.length >> 1] }

export async function surface(m: Media, r: Range, out: string, fine: Fineness, onP: P, signal?: AbortSignal): Promise<{ from: number; to: number; fps: number; width: number; height: number; relief: Relief; backend: string }> {
  const dir = await ensure('relief', (f, s) => onP(f * 0.15, s), signal), s = await session(path.join(dir, 'model.onnx')), pix = (await probe(m.path)).video!.pix, [a, b] = m.kind === 'image' ? [0, 1] : frames(m, r), [iw, ih] = reliefSize(m.width, m.height, SIDE[fine] ?? SIDE.fin), N = iw * ih, rd = mediaReader(m, pix, { w: iw, h: ih, fmt: 'rgb24' })
  const see = async (i: number) => { const img = Uint8Array.from((await rd.frame(i))!), px = new Float32Array(N * 3); for (let c = 0; c < 3; c++) for (let q = 0; q < N; q++) px[c * N + q] = img[q * 3 + c]; const o = await s.run({ pixel_values: new ort.Tensor('float32', px, [1, 3, ih, iw]) }), [dh, dw] = o.predicted_depth.dims.slice(-2); if (dw !== iw || dh !== ih) throw new Error(`Le modèle de relief a rendu ${dw} × ${dh} points au lieu de ${iw} × ${ih}.`); const d = o.predicted_depth.data as Float32Array, n = Float32Array.from(o.predicted_normal.data as Float32Array), z = new Float32Array(N); for (let q = 0; q < N; q++) { z[q] = 1 / Math.max(0.05, d[q]); const l = Math.hypot(n[q], n[N + q], n[2 * N + q]) || 1; n[q] /= l; n[N + q] /= l; n[2 * N + q] /= l } return { img, n, z } }
  const wr = new Writer(out, iw, ih * TILES, m.kind === 'image' ? 25 : m.fps, 'gray', MATTE), noise = new Float32Array(N * TILES); { let k = 12345; for (let i = 0; i < noise.length; i++) { k = (k * 1103515245 + 12345) & 0x7fffffff; noise[i] = k / 0x7fffffff - 0.5 } }
  try {
    // Trois images donnent l'étendue des distances et celle du sujet : la même règle vaut ensuite pour tout le plan.
    const probes = b - a > 2 ? [a, (a + b) >> 1, b - 1] : [a], lo: number[] = [], hi: number[] = [], sj: number[] = [], rows: number[][] = []
    for (const i of probes) {
      if (signal?.aborted) throw new Error('Annulé'); const { z } = await see(i), q = Float32Array.from(z).sort(); lo.push(q[Math.floor(N * 0.004)]); hi.push(q[Math.floor(N * 0.997)])
      // Le sujet : ce qui est au milieu du cadre, plutôt devant.
      const l: number[] = []; for (let y = 0; y < ih; y += 3) for (let x = 0; x < iw; x += 3) { const u = (x / iw - 0.5) / 0.24, v = (y / ih - 0.5) / 0.3; if (u * u + v * v < 1) l.push(z[y * iw + x]) } l.sort((x, y) => x - y); sj.push(l[Math.floor(l.length * 0.6)]); onP(0.15 + 0.05 * sj.length / probes.length, 'Étendue des distances')
    }
    const far = Math.min(...lo) * 0.7, near = Math.max(...hi) * 1.3, mid = median(sj), every = Math.max(1, Math.floor((b - a) / 14)); let prev: { n: Float32Array; z: Float32Array; img: Uint8Array } | undefined, scale = 0
    for (let i = a; i < b; i++) {
      if (signal?.aborted) throw new Error('Annulé'); const c = await see(i), { n, z } = c
      if (prev) {
        let e = 0; for (let q = 0; q < N * 3; q += 7) e += Math.abs(c.img[q] - prev.img[q]); const cut = e / (N * 3 / 7) > 42
        if (cut) scale = 0
        else {
          // L'échelle d'une image seule flotte un peu : on retient la dérive lente, pas le tremblement.
          const l: number[] = []; for (let q = 0; q < N; q += 11) l.push(Math.log(prev.z[q] / z[q])); scale = median(l) * 0.85; const k = Math.exp(scale); for (let q = 0; q < N; q++) z[q] *= k
          for (let q = 0; q < N; q++) {
            // Là où l'image n'a pas bougé, la surface non plus.
            const move = (Math.abs(c.img[q * 3] - prev.img[q * 3]) + Math.abs(c.img[q * 3 + 1] - prev.img[q * 3 + 1]) + Math.abs(c.img[q * 3 + 2] - prev.img[q * 3 + 2])) / 90, dn = (n[q] - prev.n[q]) ** 2 + (n[N + q] - prev.n[N + q]) ** 2 + (n[2 * N + q] - prev.n[2 * N + q]) ** 2, dz = Math.abs(z[q] - prev.z[q]) / prev.z[q], keep = 0.72 * Math.exp(-move * move - dn * 3 - dz * 6)
            let x = n[q] + (prev.n[q] - n[q]) * keep, y = n[N + q] + (prev.n[N + q] - n[N + q]) * keep, w = n[2 * N + q] + (prev.n[2 * N + q] - n[2 * N + q]) * keep; const g = Math.hypot(x, y, w) || 1; x /= g; y /= g; w /= g; n[q] = x; n[N + q] = y; n[2 * N + q] = w; z[q] += (prev.z[q] - z[q]) * keep
          }
        }
      }
      if ((i - a) % every === 0) rows.push(...pairs(c.img, n, z, iw, ih, 700, 7 + i))
      prev = c; const o = new Uint8Array(N * TILES), put = (k: number, v: number) => { o[k] = Math.min(255, Math.max(0, Math.round(v * 255 + noise[k] * 0.9))) }
      for (let q = 0; q < N; q++) { put(q, n[q] * 0.5 + 0.5); put(N + q, n[N + q] * 0.5 + 0.5); put(2 * N + q, (z[q] - far) / (near - far)) }
      await wr.write(o); onP(0.2 + 0.8 * (i - a + 1) / (b - a), `Relief ${i - a + 1}/${b - a} (${backend()})`)
    }
    await wr.end(); const still = m.kind === 'image', R = (v: number) => +v.toPrecision(6)
    return { from: still ? 0 : a / m.fps, to: still ? 36000 : b / m.fps, fps: still ? 1 / 36000 : m.fps, width: iw, height: ih * TILES, relief: { near: R(near), far: R(far), subject: R(1 / mid), ...sunOf(rows) }, backend: backend() }
  } catch (e) { wr.abort(); throw e } finally { rd.close() }
}
