import { contextBridge, ipcRenderer, webUtils } from 'electron'
const on = (ch: string) => (f: (...a: any[]) => void) => { const h = (_: any, ...a: any[]) => f(...a); ipcRenderer.on(ch, h); return () => { ipcRenderer.off(ch, h) } }
contextBridge.exposeInMainWorld('native', {
  call: async (name: string, ...a: any[]) => { const r = await ipcRenderer.invoke('api', name, ...a); if ('error' in r) throw new Error(r.error); return r.ok },
  pathOf: (f: File) => webUtils.getPathForFile(f), frame: (f: Float32Array) => ipcRenderer.send('voice:frame', new Uint8Array(f.buffer, f.byteOffset, f.byteLength)), closed: () => ipcRenderer.send('closed'), hold: () => ipcRenderer.send('closing:hold'),
  on: { job: on('job'), media: on('media'), tool: on('tool'), toolAbort: on('tool:abort'), agent: on('agent'), ask: on('agent:ask'), open: on('open'), closing: on('closing'), library: on('library'), voice: on('voice'), notice: on('notice') },
})
