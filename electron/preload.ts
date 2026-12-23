import { contextBridge, ipcRenderer, webUtils } from 'electron'
const on = (ch: string) => (f: (...a: any[]) => void) => { const h = (_: any, ...a: any[]) => f(...a); ipcRenderer.on(ch, h); return () => { ipcRenderer.off(ch, h) } }
contextBridge.exposeInMainWorld('native', {
  call: async (name: string, ...a: any[]) => { const r = await ipcRenderer.invoke('api', name, ...a); if ('error' in r) throw new Error(r.error); return r.ok },
  pathOf: (f: File) => webUtils.getPathForFile(f), closed: () => ipcRenderer.send('closed'),
  on: { job: on('job'), media: on('media'), tool: on('tool'), toolAbort: on('tool:abort'), agent: on('agent'), ask: on('agent:ask'), open: on('open'), closing: on('closing'), library: on('library'), notice: on('notice') },
})
