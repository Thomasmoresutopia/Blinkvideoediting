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
      const part=body.contents[0].parts[0]
      if(!part.inlineData.data || body.generationConfig.maxOutputTokens!==1024) throw Error('Profil inattendu')
      if(part.inlineData.mimeType==='video/mp4' && part.videoMetadata.fps!==(globalThis.count===0 ? 0.5 : 1)) throw Error('Cadence inattendue')
      globalThis.count++
      const text=part.inlineData.mimeType==='image/jpeg'?'Phare rouge':part.inlineData.mimeType==='audio/mpeg'?'Mouettes au loin':globalThis.count===2?'départ du bateau à 2 s':'Un quai vide'
      return {ok:true,json:async()=>({candidates:[{content:{parts:[{text}]}}]})}
    }
  })
  const add=async (name,duration)=>{
    const file=path.join(home,name+'.mp4')
    execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=s=160x90:r=25','-t',String(duration),'-c:v','libx264',file])
    return w.evaluate(async f=>(await window.cc.importPaths([f])).media[0].id,file)
  }
  const first=await add('Départ',185)
  const pane=w.locator('.gem')
  await pane.locator('summary').first().click()
  await pane.locator('input[type=password]').fill('test-only')
  await pane.getByText('Enregistrer la clé').click()
  assert.equal(await app.evaluate(()=>globalThis.count),0)
  await pane.locator('input[type=checkbox]').check()
  await pane.getByText('Analyser automatiquement les médias du projet').click()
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
  assert.equal(clips[0].in,182)
  assert.equal(clips[0].dur,50)
  assert.equal(await app.evaluate(()=>globalThis.count),3)
  await w.evaluate(()=>window.cc.undo())
  assert.equal(await w.evaluate(()=>Object.keys(window.cc.tlOf().clips).length),0)
  const photo=path.join(home,'photo.jpg'), sound=path.join(home,'ambiance.wav')
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','color=red:s=640x360','-frames:v','1',photo])
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','sine=f=430','-t','4',sound])
  await w.evaluate(async paths=>{await window.cc.importPaths(paths)},[photo,sound])
  await w.waitForFunction(()=>Object.values(window.cc.get().jobs).filter(j=>j.label==='Analyse automatique Gemini' && j.state==='done').length===5)
  assert.equal((await T('video_notes',{query:'phare'})).passages[0].kind,'image')
  assert.equal((await T('video_notes',{query:'mouettes'})).passages[0].kind,'audio')
  assert.equal(await app.evaluate(()=>globalThis.count),5)
  await T('auto_video',{mode:'off'})
  console.log('OK · photo et audio séparé, deux recherches sans appel supplémentaire')
  console.log('OK · automatique, nouvel import, repère absolu 182–184 s, montage et annulation')
} finally {await c.close(); await app.close()}
