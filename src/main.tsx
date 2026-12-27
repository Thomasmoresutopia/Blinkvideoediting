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
Object.assign(window, { cc: { ...store, voice: { heard, frame, controls, say, isSpeaking }, openPack, transitions: () => TRANSITIONS.map(t => t.id), get player() { return player } } })
