import { createRoot } from 'react-dom/client'
import * as store from './app/store'
import { player } from './app/player'
import { App } from './ui/App'
import './ui/style.css'
createRoot(document.getElementById('root')!).render(<App />)
// Prise de mesure pour les essais automatiques.
Object.assign(window, { cc: { ...store, get player() { return player } } })
