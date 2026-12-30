// Suites d'images : reconnaissance, entrée EXR et DPX sans perte, écriture EXR.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ffmpeg from 'ffmpeg-static'
import { afterAll, describe, expect, it } from 'vitest'
import * as F from '../electron/ffmpeg'
import { exr, exrInfo, find, gather, load, nameOf } from '../electron/sequence'
import { fromPrimaries, primariesOf } from '../src/engine/color'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-')), ff = ffmpeg as unknown as string; F.configure(ff, dir); afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
const W = 64, H = 40, seen = (f: string, pix: string, n = 1) => execFileSync(ff, ['-v', 'error', '-i', f, '-frames:v', String(n), '-f', 'rawvideo', '-pix_fmt', pix, '-'], { maxBuffer: 1 << 28 })
const pic = (k = 0) => { const p = new Float32Array(W * H * 4); for (let i = 0; i < W * H; i++) { p[i * 4] = (i % W) / W * 12 + k; p[i * 4 + 1] = Math.floor(i / W) / H; p[i * 4 + 2] = i % 7 ? 0.18 : 0.001; p[i * 4 + 3] = 1 } return p }
const back = (c: number) => c <= 0.155251141552511 ? (c - 0.0729055341958355) / 10.5402377416545 : 2 ** (c * 17.52 - 9.72)
describe('suites d’images', () => {
  it('reconnaît une suite, ses trous et les photos isolées', () => {
    const l = [...Array.from({ length: 20 }, (_, i) => `/r/plan_v2.${1001 + i}.exr`).filter((_, i) => i !== 5), '/r/IMG_0001.jpg', '/r/IMG_0002.jpg', '/r/film.mov'], g = gather(l); expect(g.seqs).toHaveLength(1); expect(g.seqs[0]).toMatchObject({ pre: 'plan_v2.', from: 1001, to: 1020, missing: [1006] }); expect(nameOf(g.seqs[0])).toBe(path.join('/r', 'plan_v2.[1001-1020].exr')); expect(g.rest).toHaveLength(3)
  })
  it('écrit un EXR que FFmpeg relit à l’identique, en-tête compris', async () => {
    const p = pic(), f = path.join(dir, 'un.exr'); fs.writeFileSync(f, await exr(p, W, H, { chroma: primariesOf('ap1'), fps: [25, 1], tc: [1, 2, 3, 4], note: 'essai' })); const d = new Float32Array(new Uint8Array(seen(f, 'gbrpf32le')).buffer), n = W * H; let e = 0; for (let i = 0; i < n; i++) for (const [c, o] of [[0, 2], [1, 0], [2, 1]]) e = Math.max(e, Math.abs(d[i + o * n] - p[i * 4 + c]) / Math.max(0.01, p[i * 4 + c])); expect(e).toBeLessThan(6e-4)
    const x = exrInfo(f); expect(x.width).toBe(W); expect(x.fps).toBe(25); expect(x.layers).toEqual([{ name: '', part: 0, channels: ['B', 'G', 'R'] }]); expect(x.chroma![0]).toBeCloseTo(0.713)
  })
  it('garde un bruit incompressible et la transparence', async () => { const p = new Float32Array(W * H * 4).map(() => Math.random() * 100), f = path.join(dir, 'bruit.exr'); for (let i = 3; i < p.length; i += 4) p[i] = Math.random(); fs.writeFileSync(f, await exr(p, W, H, { alpha: true, chroma: primariesOf('ap1'), fps: [24, 1] })); const d = new Float32Array(new Uint8Array(seen(f, 'gbrapf32le')).buffer), n = W * H; let e = 0; for (let i = 0; i < n; i++) e = Math.max(e, Math.abs(d[i + 2 * n] - p[i * 4]) / (p[i * 4] + 0.01), Math.abs(d[i + 3 * n] - p[i * 4 + 3])); expect(e).toBeLessThan(1e-3) })
  it('fait d’une suite EXR un rush qui garde les hautes lumières, trou comblé', async () => {
    const d2 = path.join(dir, 'plan'); fs.mkdirSync(d2); for (let k = 0; k < 6; k++) if (k !== 3) fs.writeFileSync(path.join(d2, `p.${String(k + 1).padStart(4, '0')}.exr`), await exr(pic(k), W, H, { chroma: primariesOf('ap1'), fps: [25, 1] }))
    const s = find(path.join(d2, 'p.%04d.exr')); expect(s).toMatchObject({ from: 1, to: 6, missing: [4] }); const r = await load(s, { fps: 25, out: path.join(dir, 'p.mkv') }); expect(r.space).toBe('acescct2'); expect(r.notes[0]).toMatch(/manquante/); const b = new Uint16Array(new Uint8Array(seen(r.path, 'gbrp16le', 9)).buffer), n = W * H; expect(b.length).toBe(n * 3 * 6)
    const at = (f: number, i: number, o: number) => back(b[f * n * 3 + o * n + i] / 65535); for (const i of [5, 63, 1500]) { expect(at(0, i, 2) / pic()[i * 4]).toBeCloseTo(1, 2); expect(at(5, i, 2) / pic(5)[i * 4]).toBeCloseTo(1, 2); expect(at(0, i, 1)).toBeCloseTo(pic()[i * 4 + 2], 3) } expect(at(3, 63, 2)).toBeCloseTo(at(2, 63, 2), 5)
  })
  it('convertit les primaires écrites dans le fichier', async () => { const d2 = path.join(dir, 'rouge'); fs.mkdirSync(d2); const p = new Float32Array(W * H * 4); for (let i = 0; i < p.length; i += 4) { p[i] = 1; p[i + 3] = 1 } for (let k = 1; k < 3; k++) fs.writeFileSync(path.join(d2, `r${String(k).padStart(3, '0')}.exr`), await exr(p, W, H, { chroma: primariesOf('rec709'), fps: [25, 1] })); const r = await load(find(d2), { fps: 25, out: path.join(dir, 'r.mkv') }), b = new Uint16Array(new Uint8Array(seen(r.path, 'gbrp16le')).buffer), M = fromPrimaries(primariesOf('rec709')), n = W * H; expect(back(b[2 * n] / 65535)).toBeCloseTo(M[0], 3); expect(back(b[0] / 65535)).toBeCloseTo(M[3], 3); expect(back(b[n] / 65535)).toBeCloseTo(M[6], 3) })
  it('entre une suite DPX 10 bits au code près', async () => { const d2 = path.join(dir, 'dpx'); fs.mkdirSync(d2); execFileSync(ff, ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=25`, '-frames:v', '6', '-pix_fmt', 'gbrp10le', path.join(d2, 'd_%05d.dpx')]); const r = await load(find(path.join(d2, 'd_00003.dpx')), { fps: 25, out: path.join(dir, 'd.mkv') }); expect(r).toMatchObject({ frames: 6, space: 'rec709' }); const a = new Uint16Array(new Uint8Array(seen(path.join(d2, 'd_00001.dpx'), 'gbrp10le')).buffer), b = new Uint16Array(new Uint8Array(seen(r.path, 'gbrp10le')).buffer); expect(b.length).toBe(a.length); let e = 0; a.forEach((v, i) => e = Math.max(e, Math.abs(v - b[i]))); expect(e).toBeLessThanOrEqual(1) })
})
