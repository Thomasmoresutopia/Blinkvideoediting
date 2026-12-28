import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import * as F from '../electron/ffmpeg'
import { previewFrames, fullAnalysis } from '../electron/survey'
import type { Media } from '../src/core/types'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-survey-test-'))
const file = path.join(dir,'source.mp4')
let m: Media
beforeAll(async () => {
  F.configure('ffmpeg',dir)
  execFileSync('ffmpeg', ['-loglevel','error','-f','lavfi','-i','color=black:s=128x72:r=10',
    '-f','lavfi','-i','sine=frequency=640','-t','26','-vf',"negate=enable='gte(t,12)'",
    '-af',"volume=0:enable='between(t,4,6)'",'-c:v','libx264','-g','100','-c:a','aac',file])
  m = await F.describe(file,'m1')
},30000)
afterAll(() => fs.rmSync(dir,{recursive:true,force:true}))

test('survol avant la copie, accès espacés, longs groupes d’images et deux lecteurs', async () => {
  expect(m.status).toBe('pending')
  const [a,b] = await Promise.all([previewFrames(m,6), previewFrames(m,6)])
  expect(a).toEqual(b)
  expect(a).toHaveLength(6)
  a.forEach((f,i) => {
    expect(f.jpeg.startsWith('/9j/')).toBe(true)
    expect(Math.abs(f.t - (i+0.5)*m.duration/6)).toBeLessThan(1.2)
  })
  expect(a[0].jpeg).not.toEqual(a[5].jpeg)
  expect(m.analysis).toBeUndefined()
},30000)
test('récupération du cache corrompu et invalidation après modification de la source', async () => {
  const name = F.cached(file,'survey1-2','.json')
  fs.writeFileSync(name,'{')
  const a = await previewFrames(m,2)
  expect(a).toHaveLength(2)
  expect(JSON.parse(fs.readFileSync(name,'utf8'))).toEqual(a)
  fs.utimesSync(file,new Date(),new Date(Date.now()-10000))
  expect(F.cached(file,'survey1-2','.json')).not.toBe(name)
  expect(await previewFrames(m,2)).toEqual(a)
},30000)
test('analyse complète identique et réutilisée sans relire le flux', async () => {
  const a = await fullAnalysis(m,()=>{})
  expect(a).toEqual(await F.analyze(m,file))
  expect(a.scenes).toContain(12)
  expect(a.silences).toHaveLength(1)
  expect(await fullAnalysis({...m,proxy:'copie-inexistante.mp4'},()=>{})).toEqual(a)
},30000)
test('validation et interruption sans cache partiel', async () => {
  expect(()=>previewFrames(m,0)).toThrow()
  expect(()=>previewFrames({...m,kind:'audio'},1)).toThrow()
  const controller = new AbortController()
  controller.abort()
  await expect(previewFrames(m,4,controller.signal)).rejects.toThrow('Annulé')
  expect(fs.existsSync(F.cached(file,'survey1-4','.json'))).toBe(false)
})
