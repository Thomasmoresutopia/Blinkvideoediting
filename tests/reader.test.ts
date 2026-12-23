// Lecture des sources à l'export : chaque image rendue doit être celle demandée, quel que soit le point d'entrée du plan.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import * as F from '../electron/ffmpeg'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-lecture-')), W = 64, H = 32, N = 400
// Une piste son accompagne chaque image : FFmpeg ne cadence pas de la même façon un fichier muet et un fichier sonore.
// Le numéro d'image est écrit en binaire, en neuf bandes noires ou blanches : il survit à la compression.
const bits = "255*mod(floor(N/pow(2,floor(X/7))),2)"
const number = (b: Buffer) => { let n = 0; for (let k = 0; k < 9; k++) if (b[(16 * W + k * 7 + 3)] > 127) n += 2 ** k; return n }
const cases = [['25', 'a.mp4', ['-g', '250', '-bf', '2']], ['30000/1001', 'b.mp4', ['-g', '150', '-bf', '3']], ['60000/1001', 'c.mov', ['-g', '37', '-bf', '0']], ['24000/1001', 'd.mkv', ['-g', '90', '-bf', '2']]] as const

beforeAll(() => { F.configure('ffmpeg', dir); for (const [r, f, g] of cases) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=black:s=${W}x${H}:r=${r},format=gray,geq=lum='${bits}'`, '-f', 'lavfi', '-i', 'anullsrc=r=48000', '-frames:v', String(N), '-shortest', '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', ...g, path.join(dir, f)]) }, 60000)
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

for (const [r, f] of cases) test(`images exactes et successives, ${f} à ${r}`, async () => {
  const [a, b = '1'] = r.split('/'), x = F.mediaReader({ path: path.join(dir, f), fps: +a / +b, kind: 'video', width: W, height: H, colorTags: { matrix: 'bt709', range: 'tv' } }, 'yuv420p', { fmt: 'gray' })
  for (const from of [0, 1, 30, 59, 61, 125, 250, 90, 320]) { const got: number[] = []; for (let i = from; i < from + 75; i++) got.push(number((await x.frame(i))!)); expect(got, `départ ${from}`).toEqual(Array.from({ length: 75 }, (_, i) => from + i)) }
  x.close()
}, 60000)
