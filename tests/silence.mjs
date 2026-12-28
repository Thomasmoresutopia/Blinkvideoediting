import { open } from './mcp.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const home = fs.mkdtempSync(path.join(os.tmpdir(),'cc-silence-'))
fs.writeFileSync(path.join(home,'reglages.json'),JSON.stringify({
  agent:'custom',customAgent:'node '+path.resolve('tests/fake-agent.mjs')+' --http',speak:true,handsFree:false
}))
const {app,w,c,T}=await open({home})
try {
  await w.waitForFunction(()=>window.cc.get().agent.state==='ready')
  await w.evaluate(()=>{
    window.readAloud=[]
    speechSynthesis.getVoices=()=>[{lang:'fr',localService:true}]
    Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class {constructor(text){this.text=text}}})
    speechSynthesis.speak=u=>window.readAloud.push(u.text)
    speechSynthesis.cancel=()=>{window.stopped=true}
  })
  for(const action of ['button','escape','voice','mcp']){
    await w.evaluate(()=>{window.readAloud=[];window.stopped=false})
    const input=w.getByLabel('Demande à l’agent')
    await input.fill('narration')
    await input.press('Enter')
    await w.waitForFunction(()=>window.readAloud.length>0,null,{timeout:10000})
    if(action==='button') await w.getByRole('button',{name:/Couper la voix/}).click()
    if(action==='escape') await w.keyboard.press('Escape')
    if(action==='voice') await w.evaluate(()=>window.cc.voice.heard('Silence',true))
    if(action==='mcp') await T('silence_reply')
    await w.waitForFunction(()=>window.cc.get().agent.state==='ready')
    const result=await w.evaluate(()=>({
      stopped:window.stopped,read:window.readAloud,active:window.cc.voice.isSpeaking(),
      text:window.cc.get().turns.filter(t=>t.ask==='narration').at(-1).items.map(i=>i.text).join('')
    }))
    assert.ok(result.stopped)
    assert.equal(result.active,false)
    assert.deepEqual(result.read,['Première phrase.'])
    assert.match(result.text,/Fin du texte/)
    console.log('OK',action)
  }
} finally { await c.close(); await app.close() }
