import { useReading } from './app/reading'
import { startAgent } from './agent/session'
import * as proposals from './app/proposals'
import { TRANSITIONS } from './engine/transitions'
import { openPack } from './agent/motion-tools'
import { createRoot } from 'react-dom/client'
import * as store from './app/store'
import { player } from './app/player'
import { App } from './ui/App'
import './ui/style.css'
import { controls } from './voice/controls'
import { frame, heard } from './voice/mic'
import { isSpeaking, say } from './voice/speech'
createRoot(document.getElementById('root')!).render(<App />)
// Prise de mesure pour les essais automatiques.
import { exportFile, TOOLS } from './agent/tools'
Object.assign(window, { cc: { ...store, startAgent, reading: useReading, prop: proposals, voice: { heard, frame, controls, say, isSpeaking }, openPack, exportFile, tool: async (n: string, a: any = {}) => { const t = TOOLS.get(n)!; return JSON.parse(JSON.stringify(await t.run(t.args.parse(a), { see: () => {}, file: () => {}, ask: async () => false }) ?? null)) }, transitions: () => TRANSITIONS.map(t => t.id), get player() { return player } } })
