import { launch } from './app.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
const {app,w,home}=await launch({size:[1280,800]})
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
  await pane.locator('summary').click()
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
  await pane.getByText('Description de test',{exact:true}).waitFor({timeout:15000})
  assert.equal((await calls()).at(-1),'video/mp4')
  await click('Comprendre le début du rush')
  await click('Analyser avec Gemini')
  await pane.getByText('Description de test',{exact:true}).waitFor({timeout:10000})
  assert.equal((await calls()).filter(x=>x==='video/mp4').length,1)
  await click('Retirer la clé')
  console.log('OK · confirmation, JPEG, MP3 opt-in, cache, requête texte et classement')
} catch(e) {console.error(await w.locator('.gem').textContent({timeout:1500}).catch(()=>''));throw e}
finally { await app.close() }
