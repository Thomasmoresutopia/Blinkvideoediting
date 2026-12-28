import { open } from './mcp.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
const home=fs.mkdtempSync(path.join(os.tmpdir(),'cc-auto-'))
fs.writeFileSync(path.join(home,'reglages.json'),JSON.stringify({
  agent:'custom',customAgent:'node '+path.resolve('tests/fake-agent.mjs')+' --http',handsFree:false
}))
const {app,w,c,T}=await open({home})
try {
  await app.evaluate(()=>{
    globalThis.count=0
    globalThis.fetch=async (url,options)=>{
      if(!url.endsWith('gemini-3.5-flash-lite:generateContent')||options.headers['x-goog-api-key']!=='test-only') throw Error('API inattendue')
      const body=JSON.parse(options.body)
      if(body.contents[0].parts[0].videoMetadata.fps!==1 || body.generationConfig.mediaResolution!=='MEDIA_RESOLUTION_LOW') throw Error('Profil inattendu')
      const text=++globalThis.count===2?'départ du bateau à 2 s':'Un quai vide'
      return {ok:true,json:async()=>({candidates:[{content:{parts:[{text}]}}]})}
    }
  })
  const add=async (name,duration)=>{
    const file=path.join(home,name+'.mp4')
    execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=s=160x90:r=25','-t',String(duration),'-c:v','libx264',file])
    return w.evaluate(async f=>(await window.cc.importPaths([f])).media[0].id,file)
  }
  const first=await add('Départ',125)
  const pane=w.locator('.gem')
  await pane.locator('summary').first().click()
  await pane.locator('input[type=password]').fill('test-only')
  await pane.getByText('Enregistrer la clé').click()
  assert.equal(await app.evaluate(()=>globalThis.count),0)
  await pane.getByText('Analyser automatiquement les vidéos du projet').click()
  await w.getByText('Accepter et envoyer').click()
  await pane.getByText(/Analyse terminée/).waitFor({timeout:30000})
  assert.equal((await T('video_notes')).total,2)
  await add('Quai',5)
  await w.waitForFunction(()=>Object.values(window.cc.get().jobs).filter(j=>j.label==='Analyse automatique Gemini' && j.state==='done').length===3)
  assert.equal((await T('video_notes')).total,3)
  await w.getByLabel('Demande à l’agent').fill('Monte le départ du bateau')
  await w.keyboard.press('Enter')
  await w.waitForFunction(()=>window.cc.get().turns.some(t=>t.ask==='Monte le départ du bateau'&&t.status==='done'))
  const clips=await w.evaluate(()=>Object.values(window.cc.tlOf().clips))
  assert.equal(clips.length,1)
  assert.equal(clips[0].media,first)
  assert.equal(clips[0].in,122)
  assert.equal(clips[0].dur,50)
  assert.equal(await app.evaluate(()=>globalThis.count),3)
  await w.evaluate(()=>window.cc.undo())
  assert.equal(await w.evaluate(()=>Object.keys(window.cc.tlOf().clips).length),0)
  await T('auto_video',{mode:'off'})
  console.log('OK · automatique, nouvel import, repère absolu 122–124 s, montage et annulation')
} finally {await c.close(); await app.close()}
