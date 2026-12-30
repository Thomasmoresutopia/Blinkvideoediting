// Mesures de l'application réelle, reproductibles : node tests/bench/measure.mjs [sortie.json]
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { open } from '../mcp.mjs'
const H = fs.mkdtempSync(path.join(os.tmpdir(), 'ccb-')), t0 = Date.now(), { app, w, c, T } = await open({ home: H, env: { HOME: H } }), out = { machine: `${os.cpus()[0].model}, ${os.cpus().length} cœurs, ${Math.round(os.totalmem() / 2 ** 30)} Go, sans carte graphique`, date: new Date().toISOString().slice(0, 10) }
out.demarrage_ms = Date.now() - t0
const l = await c.listTools(), txt = JSON.stringify(l.tools); out.outils = l.tools.length; out.outils_caracteres = txt.length; out.outils_jetons_estimes = Math.round(txt.length / 3.6)
const film = n => w.evaluate(n => {
  const { get, set, dispatch, tlOf } = window.cc, p = JSON.parse(JSON.stringify(get().project)); for (let i = 0; i < 300; i++) p.media['m' + i] = { id: 'm' + i, name: `rush ${i}.mov`, kind: 'video', path: `/r/${i}.mov`, duration: 60, width: 1920, height: 1080, fps: 25, hasAudio: true, codec: 'h264', bitDepth: 8, space: 'rec709', size: 0, status: 'error', error: 'essai' }
  for (const t of Object.values(p.timelines)) t.clips = {}; set({ project: p, past: [], future: [] }); const m = f => { const a = performance.now(); f(); return +(performance.now() - a).toFixed(1) }, med = a => a.sort((x, y) => x - y)[a.length >> 1], r = {}
  r.pose_ms = m(() => dispatch('add_clips', { clips: Array.from({ length: n }, (_, i) => ({ media: 'm' + i * 7 % 300, in: i % 50, out: i % 50 + 2 })) }))
  r.coupe_ms = med(Array.from({ length: 21 }, (_, i) => m(() => dispatch('split', { at: Math.floor(n * (i + 1) / 23) * 50 + 11 })))); r.annule_ms = med(Array.from({ length: 21 }, () => m(() => window.cc.undo?.()))); r.json_mo = +(JSON.stringify(get().project).length / 1e6).toFixed(2); r.serialise_ms = m(() => JSON.stringify(get().project)); return r
}, n)
for (const n of [100, 500, 3000]) out[`plans_${n}`] = await film(n)
const st = [1, 2, 3, 4, 5].map(() => 0); for (let i = 0; i < 5; i++) st[i] = await w.evaluate(async () => { const a = performance.now(); await window.native.call('project.autosave', window.cc.get().project); return performance.now() - a }); out.sauvegarde_3000_plans_ms = +st.sort((a, b) => a - b)[2].toFixed(1)
{ const a = Date.now(), r = await c.callTool({ name: 'get_timeline', arguments: {} }); out.get_timeline_3000 = { ms: Date.now() - a, caracteres: r.content.map(x => x.text ?? '').join('').length } }
out.memoire_mo = Math.round((await app.evaluate(({ app }) => app.getAppMetrics().reduce((s, m) => s + m.memory.workingSetSize, 0))) / 1024)
await app.close(); fs.rmSync(H, { recursive: true, force: true }); const f = process.argv[2]; if (f) fs.writeFileSync(f, JSON.stringify(out, null, 2) + '\n'); console.log(JSON.stringify(out, null, 2))
