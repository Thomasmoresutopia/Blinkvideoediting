// Le bouton joint la planche au premier tour ACP. Aucun service externe.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { open } from './mcp.mjs'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-survey-'))
fs.writeFileSync(path.join(home, 'reglages.json'), JSON.stringify({
  agent:'custom', customAgent:'node ' + path.resolve(import.meta.dirname, 'fake-agent.mjs') + ' --http'
}))
const paths = ['Port', 'Départ'].map((name,i) => {
  const file = path.join(home, name + '.mp4')
  execFileSync(process.env.CONTRECHAMP_FFMPEG || 'ffmpeg', ['-loglevel','error','-f','lavfi','-i',
    'testsrc2=s=320x180:r=25','-f','lavfi','-i','sine=frequency='+(i ? 800 : 400),'-t','5',
    '-vf',"negate=enable='gte(t,2)'",'-c:v','libx264','-c:a','aac',file])
  return file
})
const { app, w, c, T } = await open({ home, size:[1280,800] })
try {
  await w.waitForFunction(() => window.cc.get().agent.state === 'ready', null, {timeout:20000})
  const ids = await w.evaluate(async paths => (await window.cc.importPaths(paths)).media.map(m => m.id), paths)
  assert.equal(ids.length,2)
  const button = w.getByRole('button',{name:/Analyse rapide/})
  assert.match(await button.innerText(),/2 vidéos/i)
  await button.click()
  await w.waitForFunction(() => window.cc.get().turns.some(t => !['run','queued'].includes(t.status)))
  const turn = await w.evaluate(() => window.cc.get().turns[0].items.map(i => [i.type,i.text]))
  assert.equal(turn.filter(i => i[0] === 'see').length,1,JSON.stringify(turn))
  assert.ok(turn.some(i => i[1] === 'PLANCHE_OK'),JSON.stringify(turn))
  assert.ok(!turn.some(i => i[0] === 'tool'))
  assert.ok(await w.evaluate(() => Object.values(window.cc.get().project.media).every(m => !m.analysis && !m.transcript)))
  console.log('OK · une planche ACP dès le premier tour, aucun outil ni transcription')
  const result = await T('survey_media',{media:ids})
  assert.deepEqual(result.samples.map(r=>r.media),ids)
  assert.ok(result.samples.every(r=>r.samples_s.length === 6))
  assert.equal(T.images.length,1)
  assert.ok(T.images[0].data.startsWith('/9j/'))
  await assert.rejects(T('survey_media',{media:['absent']}))
  await assert.rejects(T('survey_media',{media:Array(13).fill(ids[0])}))
  console.log('OK · planche MCP, deux vidéos, douze positions et garde-fous')
  const detail = await T('analyze_media',{media:ids[0]})
  assert.ok(detail.scenes.includes(2))
  assert.deepEqual(detail.silences,[])
  assert.deepEqual(await T('analyze_media',{media:ids[0]}),detail)
  assert.equal(await w.evaluate(() => Object.keys(window.cc.tlOf().clips).length),0)
  console.log('OK · coupe à 2 s, mesures audio, réutilisation et timeline intacte')
} finally { await c.close(); await app.close() }
