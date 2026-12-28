import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {expect,test} from 'vitest'
import {configure,describe} from '../electron/ffmpeg'
import {boundaries,extract,slices} from '../electron/gemini'

test('un insert de 500 ms entre deux plans longs reçoit sa propre image',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cc-cut-'))
  try {
    configure('ffmpeg',dir)
    const file=path.join(dir,'insert.mp4')
    execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','color=black:s=640x360:r=20:d=12',
      '-vf',"negate=enable='gte(t,4)*lt(t,4.5)'",'-c:v','libx264',file])
    const m=await describe(file,'insert'),signal=new AbortController().signal
    const cuts=await boundaries(m,signal)
    expect(cuts).toEqual([0,4,4.5,12])
    const samples=slices(m,0,false,cuts)
    expect(samples.every(x=>x.end-x.start<=3)).toBe(true)
    const short=samples.find(x=>x.start===4)!
    expect(short.end).toBe(4.5)
    const jpeg=await extract(m,short.start,short.end,false,signal,640)
    const pixels=execFileSync('ffmpeg',['-loglevel','error','-i','pipe:0','-pix_fmt','gray','-f','rawvideo','-'],{input:Buffer.from(jpeg.inline_data.data,'base64')})
    expect(pixels.length).toBe(640*360)
    expect(pixels[100]).toBeGreaterThan(220)
  } finally {fs.rmSync(dir,{recursive:true,force:true})}
},30000)
