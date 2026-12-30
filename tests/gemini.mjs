import { open } from './mcp.mjs'
import fs from 'node:fs'
import os from 'node:os'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
const home = fs.mkdtempSync(path.join(os.tmpdir(),'cc-gemini-'))
fs.writeFileSync(path.join(home,'reglages.json'), JSON.stringify({
  agent:'custom',customAgent:'node '+path.resolve(import.meta.dirname,'fake-agent.mjs')+' --http'
}))
const {app,w,c,T}=await open({home,size:[1280,800]})
try {
  await app.evaluate(()=>{
    globalThis.calls=[]
    globalThis.fetch=async (url,options)=>{
      if(url.endsWith('gemini-3.8-flash:generateContent')){
        const video=JSON.parse(options.body).contents[0].parts[0]
        if(video.inlineData.mimeType!=='video/mp4'||Buffer.from(video.inlineData.data,'base64').subarray(4,8).toString()!=='ftyp'||video.videoMetadata.fps!==4) throw Error('Vidéo invalide')
        globalThis.calls.push('video/mp4')
        return {ok:true,json:async()=>({candidates:[{content:{parts:[{text:'Description de test'}]}}]})}
      }
      if(url.endsWith('gemini-embedding-2:batchEmbedContents')){
        const requests=JSON.parse(options.body).requests
        if(options.headers['x-goog-api-key']!=='test-only'||requests.length>8) throw Error('Lot invalide')
        const embeddings=requests.map(r=>{
          const data=r.content.parts[0].inline_data
          if(!data.data.startsWith('/9j/')) throw Error('JPEG invalide')
          globalThis.calls.push(data.mime_type)
          return {values:[0,2]}
        })
        return {ok:true,json:async()=>({embeddings})}
      }
      if(!url.endsWith('gemini-embedding-2:embedContent')||options.headers['x-goog-api-key']!=='test-only') throw Error('API inattendue')
      const part=JSON.parse(options.body).content.parts[0]
      const kind=part.inline_data?.mime_type || 'text'
      if(kind==='image/jpeg'&&!part.inline_data.data.startsWith('/9j/')) throw Error('JPEG invalide')
      if(kind==='audio/mpeg'&&part.inline_data.data.length<10000) throw Error('MP3 invalide')
      globalThis.calls.push(kind)
      return {ok:true,json:async()=>({embedding:{values:kind==='audio/mpeg'?[1,0]:[0,2]}})}
    }
  })
  const file=path.join(home,'Plan.mp4')
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=s=320x180:r=24','-f','lavfi','-i','sine=f=430','-t','12','-c:v','libx264','-c:a','aac',file])
  await w.evaluate(async f=>{await window.cc.importPaths([f])},file)
  const pane=w.locator('.gem')
  await pane.locator('summary').first().click()
  await pane.locator('input[type=password]').fill('test-only')
  const click=name=>pane.getByRole('button',{name}).click({timeout:8000})
  const calls=()=>app.evaluate(()=>globalThis.calls)
  await click('Enregistrer la clé')
  assert.equal(await pane.getByLabel('Fréquence Gemini').inputValue(),'3')
  await pane.getByLabel('Fréquence Gemini').selectOption('10')
  await click('Indexer la sélection')
  assert.deepEqual(await calls(),[])
  await click('Envoyer à Google')
  await pane.getByText('2 envoi(s)').waitFor({timeout:10000})
  assert.deepEqual(await calls(),['image/jpeg','image/jpeg'])
  await pane.locator('input[type=checkbox]').check()
  await click('Indexer la sélection')
  await click('Envoyer à Google')
  await pane.getByText('1 envoi(s)').waitFor({timeout:10000})
  assert.deepEqual(await calls(),['image/jpeg','image/jpeg','audio/mpeg'])
  await pane.getByLabel('Description Gemini').fill('le port')
  await click('Rechercher via Google')
  await pane.locator('.gem-hit').first().waitFor({timeout:8000})
  assert.match(await pane.locator('.gem-hit').first().textContent(),/Image/)
  assert.equal(await pane.locator('.gem-hit').count(),3)
  assert.deepEqual(await calls(),['image/jpeg','image/jpeg','audio/mpeg','text'])
  await pane.getByLabel('Fréquence Gemini').selectOption('0')
  await click('Indexer la sélection')
  await pane.getByText('Envoyer à Google').waitFor({timeout:15000})
  assert.deepEqual(await calls(),['image/jpeg','image/jpeg','audio/mpeg','text'])
  assert.match(await pane.textContent(),/plans · \d+ images/)
  await click('Annuler')
  await click('Comprendre le début du rush')
  await click('Analyser avec Gemini')
  await pane.getByText('Description de test',{exact:true}).filter({visible:true}).waitFor({timeout:15000})
  assert.equal((await calls()).at(-1),'video/mp4')
  await click('Comprendre le début du rush')
  await click('Analyser avec Gemini')
  await pane.getByText('Description de test',{exact:true}).filter({visible:true}).waitFor({timeout:10000})
  assert.equal((await calls()).filter(x=>x==='video/mp4').length,1)
  await w.waitForFunction(()=>window.cc.get().agent.state==='ready')
  const ask = async () => {
    await w.getByLabel('Demande à l’agent').fill('Analyse cette vidéo')
    await w.getByLabel('Demande à l’agent').press('Enter')
  }
  const answer = async text => {
    await w.getByRole('alertdialog',{name:'Autoriser Gemini ?'}).getByText(text).click({timeout:15000})
  }
  const finish = async () => {
    await w.waitForFunction(()=>window.cc.get().agent.state==='ready' && window.cc.get().turns.at(-1)?.status==='done')
    return w.evaluate(()=>window.cc.get().turns.at(-1).items.filter(i=>i.type==='text').map(i=>i.text).join(''))
  }
  await ask()
  await answer('Refuser')
  assert.match(await finish(),/refusé/)
  assert.equal((await calls()).length,5)
  await ask()
  await answer('Accepter et envoyer')
  assert.match(await finish(),/Description de test/)
  assert.equal((await calls()).length,6)
  const search = T('search_video',{media:['Plan.mp4'],query:'port',step:10})
  await answer('Accepter et envoyer')
  assert.equal((await search).hits.length,2)
  await w.evaluate(()=>window.native.call('playing',true))
  const background = T('video_index',{action:'start',media:['Plan.mp4']})
  await answer('Accepter et envoyer')
  assert.equal((await background).background,true)
  const partial=T('search_video',{media:['Plan.mp4'],query:'port',step:10})
  await answer('Accepter et envoyer')
  assert.equal((await partial).hits.length,2)
  assert.equal((await T('video_index',{action:'status'})).state,'run')
  assert.equal((await calls()).length,8)
  await w.evaluate(()=>window.native.call('playing',false))
  await w.waitForFunction(()=>Object.values(window.cc.get().jobs).some(j=>j.label==='Gemini · Indexation' && j.state==='run')===false)
  assert.equal((await T('video_index',{action:'status'})).state,'done')
  assert.equal((await calls()).length,12)
  console.log('OK · indexation en tâche de fond, lecture prioritaire, recherche simultanée et reprise')
  await click('Retirer la clé')
  await T('understand_video',{media:'Plan.mp4',from_s:1,to_s:5})
  assert.equal(T.images.length,1)
  assert.equal((await calls()).length,12)
  console.log('OK · dialogue ACP, refus, analyse, recherche MCP et repli sans clé')
  console.log('OK · confirmation, JPEG, MP3 opt-in, cache, requête texte et classement')
} catch(e) {console.error(await w.locator('.gem').textContent({timeout:1500}).catch(()=>''));throw e}
finally { await c.close(); await app.close() }
