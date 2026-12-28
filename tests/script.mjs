// Essai de bout en bout. Deux rushes synthétiques, transcription déterministe,
// client MCP réel et validation depuis le dialogue de l'application.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { open } from './mcp.mjs'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-script-'))
const paths = ['Quai','Départ'].map((name,i) => {
  const file = path.join(home, name + '.mp4')
  execFileSync(process.env.CONTRECHAMP_FFMPEG || 'ffmpeg', ['-loglevel','error','-f','lavfi','-i',
    'testsrc2=s=320x180:r=25','-f','lavfi','-i','sine=frequency='+(i ? 800 : 400),'-t','5','-c:v','libx264','-c:a','aac',file])
  return file
})
const { app, w, c, T } = await open({ home, size: [1280, 800] })
try {
  const media = await w.evaluate(async paths => {
    const { media, errors } = await window.cc.importPaths(paths)
    if (errors.length) throw Error(errors.join(','))
    return media.map(m => m.id)
  }, paths)
  await w.waitForFunction(() => Object.values(window.cc.get().project.media).every(m => m.status === 'ready'))
  await w.evaluate(ids => window.cc.resource(p => {
    ids.forEach((id, i) => {
      const t = 0.4 + i * 0.3
      p.media[id].transcript = { language:'fr',model:'test',segments: ['La mer était calme.', 'On est partis.'].map((text,j) => ({
        text, t:t+2*j, d:1.6, words:text.split(' ').map((w,k) => ({ w:' '+w,t:t+2*j+k*0.4,d:0.35 }))
      })) }
    })
  }),media)
  const plan = { name:'Au large', target:4, lines:[
    { quote:'La mer était calme', why:'Installer le calme avant le départ' },
    { quote:'On est partis', why:'Terminer sur la décision' }
  ] }
  const state = () => w.evaluate(() => {
    const s = window.cc.get(), tl = window.cc.tlOf()
    return { name:tl.name, history:s.past.length, timelines:Object.keys(s.project.timelines).length,
      shots:Object.values(tl.clips).filter(x=>x.media).length, markers:tl.markers.length, dialog:s.dialog }
  })
  const dlg = w.getByRole('dialog',{name:'Conducteur'})
  const opener = w.getByRole('button', { name: /^Conducteur/ })
  await opener.click()
  await dlg.getByLabel('Répliques du scénario').fill('La mer était calme.\nUne invention')
  await dlg.getByText('Retrouver les prises').click()
  assert.equal(await dlg.getByRole('button',{name:'Créer la timeline'}).isDisabled(),true)
  await dlg.getByLabel('Retirer la réplique 2').click()
  assert.equal(await dlg.getByRole('button',{name:'Créer la timeline'}).isEnabled(),true)
  await dlg.getByText('Abandonner la proposition').click()
  const before = await state()
  const check = await T('propose_script',{...plan,dry_run:true})
  assert.equal(check.report[0].total,2)
  assert.equal((await T('propose_script',{lines:[{quote:'Une invention'}]})).proposed,false)
  assert.deepEqual(await state(),before)
  assert.equal((await T('propose_script',plan)).proposed,true)
  await dlg.waitFor()
  assert.equal((await state()).timelines,1)
  await dlg.getByLabel('Prise de la réplique 1').selectOption({index:1})
  await dlg.getByLabel('Sous-titres').check()
  await dlg.getByLabel('Descendre la réplique 1').click()
  await dlg.getByLabel('Monter la réplique 2').click()
  await dlg.getByRole('button',{name:'Fermer'}).click()
  await opener.click()
  assert.ok(await dlg.getByLabel('Sous-titres').isChecked())
  assert.ok((await dlg.getByLabel('Prise de la réplique 1').inputValue()).startsWith(media[1]+'/'))
  await dlg.getByLabel('Écouter la prise 1').click()
  await w.waitForFunction(()=>document.querySelector('.sc-rows [aria-pressed=true]'))
  await w.waitForFunction(()=>!document.querySelector('.sc-rows [aria-pressed=true]'))
  assert.equal(await dlg.getByRole('alert').count(),0)
  if (process.env.SHOT) await w.screenshot({path:process.env.SHOT})
  await dlg.getByRole('button',{name:'Créer la timeline'}).click()
  await dlg.waitFor({state:'hidden',timeout:4000})
  assert.deepEqual(await state(),{name:'Au large',history:before.history+1,timelines:2,shots:4,markers:2,dialog:null})
  assert.equal((await T('get_timeline')).tracks.find(t=>t.name==='V1').clips[0].media,media[1])
  const qc = await T('qc_check')
  assert.equal(qc.issues.some(x=>x.level==='grave'),false)
  const out = await T('export_video',{format:'h264',scale:0.25,path:path.join(home,'film.mp4'),loudness:null})
  assert.ok(fs.statSync(out.file).size > 1000)
  const decode = execFileSync(process.env.CONTRECHAMP_FFMPEG || 'ffmpeg', ['-loglevel','error','-i',out.file,'-map','0:v:0','-map','0:a:0','-progress','pipe:1','-f','null','-'], { encoding:'utf8' })
  const frames = await w.evaluate(() => Math.max(...Object.values(window.cc.tlOf().clips).map(c=>c.start+c.dur)))
  assert.equal(Number(Array.from(decode.matchAll(/^frame=(\d+)$/gm)).at(-1)?.[1]),frames)
  await w.evaluate(()=>window.cc.undo())
  assert.deepEqual(await state(),before)
  await w.evaluate(()=>window.cc.redo())
  assert.equal((await state()).shots,4)
  console.log('OK · MCP, deux prises, écoute, validation, contrôle, export H.264, annuler et rétablir')
} finally { await c.close(); await app.close() }
