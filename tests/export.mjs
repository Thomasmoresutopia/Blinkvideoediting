// De bout en bout, dans l'application réelle : le fichier exporté montre-t-il exactement ce que montre l'aperçu ?
// Le rush porte un numéro d'image codé en bandes et une piste son ; le montage saute dans le fichier, superpose, fond et anime un long titre.
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launch } from './app.mjs'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-export-')), W = 640, H = 360, FF = process.env.FFMPEG ?? 'ffmpeg', src = path.join(dir, 'rush.mp4'), out = path.join(dir, 'film.mov')
execFileSync(FF, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=black:s=${W}x${H}:r=30000/1001,format=gray,geq=lum='16+200*mod(floor(N/pow(2,floor(X/64))),2)*lt(Y,120)+gte(Y,120)*(60+X/8)'`, '-f', 'lavfi', '-i', 'aevalsrc=0.06*sin(2*PI*440*t)+0.9*sin(2*PI*997*t)*lt(mod(t\\,0.5)\\,0.006):s=48000', '-frames:v', '420', '-shortest', '-c:v', 'libx264', '-crf', '10', '-g', '150', '-bf', '3', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', src])
let bad = 0; const ok = (n, c, x = '') => { console.log(c ? 'ok  ' : 'ECHEC', n, x); if (!c) bad++ }
const bits = (d, at) => { let v = 0; for (let b = 0; b < 10; b++) if (d[at + (60 * W + b * 64 + 32) * 4] > 110) v |= 1 << b; return v }
const { app, w } = await launch()
try {
  await w.evaluate(f => window.cc.importPaths([f]), src); await w.waitForFunction(() => Object.values(window.cc.get().project.media).every(m => m.status === 'ready'), null, { timeout: 60000 })
  const shots = [[95, 40], [300, 50], [12, 30], [201, 30]], r = await w.evaluate(async ([shots, W, H]) => {
    const c = window.cc, m = Object.values(c.get().project.media)[0], fps = m.fps, s = f => f / fps + 0.001; c.dispatch('create_timeline', { name: 'essai', width: W, height: H, fps: +fps.toFixed(3) })
    c.commit([['add_clips', { clips: shots.map(([a, n]) => ({ media: m.id, in: s(a), out: s(a + n) })) }], ['add_clips', { clips: [{ media: m.id, in: s(150), out: s(170), at: 60, track: 'V2', video_only: true }] }]])
    c.dispatch('add_title', { title: { text: 'UN TITRE LONG', size: 120, y: 0.75, in: { type: 'rise', per: 'char', dur: 20 }, out: { type: 'fade', dur: 20 } }, at: 85, duration: 64 })
    const o = []; for (let f = 0; f < 150; f += 7) { const g = await c.player.grab(c.get().project, c.tlOf(), f, { width: W }); o.push([f, Array.from(g.data)]) } return o
  }, [shots, W, H])
  const want = f => { if (f >= 60 && f < 80) return 150 + f - 60; for (const [a, n] of shots) { if (f < n) return a + f; f -= n } }
  ok('aperçu : images exactes', r.every(([f, d]) => bits(d, 0) === want(f)), JSON.stringify(r.filter(([f, d]) => bits(d, 0) !== want(f)).map(([f, d]) => [f, bits(d, 0), want(f)]).slice(0, 5)))
  await w.evaluate(o => window.native.call('export.start', window.cc.get().project, { timeline: window.cc.tlOf().id, format: 'prores4444', out: o }, {}), out)
  const raw = execFileSync(FF, ['-loglevel', 'error', '-i', out, '-vf', 'scale=in_color_matrix=bt709:in_range=tv,format=rgba', '-f', 'rawvideo', '-'], { maxBuffer: 1e9 }), N = W * H * 4, n = raw.length / N, wrong = []
  for (let f = 0; f < n; f++) if (bits(raw, f * N) !== want(f)) wrong.push([f, bits(raw, f * N), want(f)])
  ok('export : images exactes', n === 150 && !wrong.length, `${n} images ${JSON.stringify(wrong.slice(0, 5))}`)
  let mx = 0, where = -1; for (const [f, d] of r) for (let y = 130; y < H; y += 6) for (let x = 5; x < W; x += 9) { const i = (y * W + x) * 4; let a = 1e9; for (const j of [0, -4, 4, -W * 4, W * 4]) a = Math.min(a, Math.max(...[0, 1, 2].map(q => Math.abs(d[i + q] - raw[f * N + i + j + q])))); if (a > mx) { mx = a; where = f } }
  ok('export : mêmes couleurs que l’aperçu, titre compris', mx <= 12, `écart maximal ${mx} sur 255, image ${where}`)
  // Toutes les transitions, à l'endroit et à l'envers : l'aperçu et le fichier montrent la même image, au milieu comme sur les bords.
  const tr = path.join(dir, 'transitions.mov'), q = await w.evaluate(async ([W, H]) => {
    const c = window.cc, m = Object.values(c.get().project.media)[0], ids = c.transitions(), n = 7; c.dispatch('create_timeline', { name: 'transitions', width: W, height: H, fps: +m.fps.toFixed(3) }); c.commit([['add_clips', { clips: Array.from({ length: ids.length + 1 }, (_, i) => ({ media: m.id, in: (20 + i * 37 % 340) / m.fps + 0.001, out: (20 + i * 37 % 340 + n) / m.fps + 0.001, video_only: true })) }]]); const l = Object.values(c.tlOf().clips).sort((a, b) => a.start - b.start)
    c.commit(ids.map((id, i) => ['set_transition', { clips: [l[i + 1].id], type: id, duration: 6, params: { reverse: i % 2 === 1 } }])); const o = []; for (let i = 0; i < ids.length; i++) { const f = l[i + 1].start + [-1, 0, 1][i % 3], g = await c.player.grab(c.get().project, c.tlOf(), f, { width: W }); const d = []; for (let y = 1; y < H; y += 5) for (let x = 1; x < W; x += 5) for (let k = 0; k < 3; k++) d.push(g.data[(y * W + x) * 4 + k]); o.push([ids[i], f, d]) } return o
  }, [W, H])
  await w.evaluate(o => window.native.call('export.start', window.cc.get().project, { timeline: window.cc.tlOf().id, format: 'prores4444', out: o }, {}), tr); const far = []
  { const raw = execFileSync(FF, ['-loglevel', 'error', '-i', tr, '-vf', 'scale=in_color_matrix=bt709:in_range=tv,format=rgba', '-f', 'rawvideo', '-'], { maxBuffer: 2e9 }); for (const [id, f, d] of q) { let s = 0, k = 0; for (let y = 1; y < H; y += 5) for (let x = 1; x < W; x += 5) for (let q = 0; q < 3; q++) s += Math.abs(raw[f * N + (y * W + x) * 4 + q] - d[k++]); if (s / k > 3) far.push(`${id} ${(s / k).toFixed(1)}`) } }
  ok(`export : ${q.length} transitions identiques à l’aperçu`, q.length > 80 && !far.length, far.join(', '))
  // Un son à fortes crêtes : la sonie demandée doit être atteinte derrière le limiteur, sans dépasser 0 dB une fois compressé.
  const mp4 = path.join(dir, 'film.mp4'); await w.evaluate(() => window.cc.dispatch('open_timeline', { timeline: 'essai' })); await w.evaluate(o => window.native.call('export.start', window.cc.get().project, { timeline: window.cc.tlOf().id, format: 'h264', quality: 'moyenne', loudness: -14, out: o }, {}), mp4)
  const lu = spawnSync(FF, ['-hide_banner', '-nostats', '-i', mp4, '-vn', '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-'], { encoding: 'utf8' }).stderr, I = +lu.match(/I:\s+(-?[\d.]+)/)[1], pk = +lu.match(/Peak:\s+(-?[\d.]+)/)[1]
  ok('export : sonie atteinte, crêtes sous 0 dB', Math.abs(I + 14) <= 0.5 && pk < 0, `${I} LUFS, crête ${pk} dB`)
} finally { await app.close(); fs.rmSync(dir, { recursive: true, force: true }) }
process.exit(bad ? 1 : 0)
