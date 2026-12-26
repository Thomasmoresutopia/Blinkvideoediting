import { TRANSITIONS } from './engine/transitions'
import { openPack } from './agent/motion-tools'
import { createRoot } from 'react-dom/client'
import * as store from './app/store'
import { player } from './app/player'
import { App } from './ui/App'
import './ui/style.css'
createRoot(document.getElementById('root')!).render(<App />)
// Prise de mesure pour les essais automatiques.
Object.assign(window, { cc: { ...store, openPack, transitions: () => TRANSITIONS.map(t => t.id), get player() { return player } } })
