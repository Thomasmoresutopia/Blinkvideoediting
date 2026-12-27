// Couches de la voix : un numéro sur tout ce qui se touche, et des exemples d'ordres.
import { useEffect, useRef, useState } from 'react'
import { tlOf, useStore } from '../app/store'
import { fpsOf } from '../core/util'
import { finish } from '../voice/record'
import { controls, show, type Control } from '../voice/controls'
import { HELP } from '../voice/grammar'
/** La couche passe devant les fenêtres modales : on la rouvre quand l'une d'elles apparaît. */
function useFront(on: boolean, key: unknown) { const r = useRef<HTMLDivElement>(null); useEffect(() => { const e = r.current; if (!e || !on) return; if (e.matches(':popover-open')) e.hidePopover(); e.showPopover() }, [on, key]); return r }
export function Numbers() {
  const on = useStore(s => s.numbers), [l, setL] = useState<Control[]>([]), sig = useRef(''), dlg = useStore(s => s.dialog), front = useFront(on, dlg + ':' + l.length)
  useEffect(() => {
    if (!on) { show([]); setL([]); sig.current = ''; return } const go = () => { const c = controls(), k = c.map(x => `${x.name}${x.x | 0},${x.y | 0}`).join(); if (k !== sig.current) { sig.current = k; show(c); setL(c) } }
    go(); const t = setInterval(go, 350); return () => clearInterval(t)
  }, [on])
  return on ? <div className="numeros" popover="manual" ref={front} aria-hidden>{l.map(c => <b key={c.n} className={c.kind} style={{ left: Math.max(0, Math.min(innerWidth - 24, c.x - 9)), top: Math.max(0, Math.min(innerHeight - 16, c.y - 8)) }}>{c.n}</b>)}</div> : null
}
export function Help() {
  const on = useStore(s => s.help), dlg = useStore(s => s.dialog), front = useFront(on, dlg); if (!on) return null
  return <div className="aide" popover="manual" ref={front} role="dialog" aria-label="Exemples d’ordres"><header><h2>Dites « Contrechamp », puis par exemple</h2><button type="button" className="txt" onClick={() => useStore.setState({ help: false })}>Fermer</button></header><div>{HELP.map(([t, x]) => <section key={t}><h3>{t}</h3><ul>{x.map(s => <li key={s}>{s}</li>)}</ul></section>)}</div><p>Après une réponse, la conversation reste ouverte quinze secondes : inutile de redire mon nom. Dites « ferme » pour cacher cette page.</p></div>
}

/** Prise de voix : le décompte, le texte à lire, le niveau du micro. */
export function Rec() {
  const r = useStore(s => s.rec), f = useStore(s => s.rec ? s.playhead : 0), fps = useStore(s => fpsOf(tlOf(s))); if (!r) return null
  return <div className={`rec ${r.state}`} role="status"><p>{r.state === 'compte' ? 'Préparez-vous' : 'On enregistre'}{r.state === 'prise' && f > r.from && <span className="tcode"> {((f - r.from) / fps).toFixed(1).replace('.', ',')} s</span>}</p>{r.text && <blockquote>{r.text}</blockquote>}<meter min={0} max={1} value={Math.min(1, Math.sqrt(r.level))} high={0.95} aria-label="Niveau du micro" /><div><span>Dites « stop » pour finir</span><button type="button" onClick={() => finish()}>Arrêter la prise</button></div></div>
}
