// « Aller à » : un numéro de plan, un nom, un repère ou un temps, au clavier.
import { useEffect, useMemo, useRef, useState } from 'react'
import { set, useStore } from '../app/store'
import { find, goTo } from '../app/view'
import { active, tc } from '../core/util'

export function GoTo() { return useStore(s => s.goto) ? <Box /> : null }
function Box() {
  const [q, setQ] = useState(''), [i, setI] = useState(0), box = useRef<HTMLDivElement>(null), tl = useStore(s => active(s.project)), l = useMemo(() => find(q), [q, tl]), close = () => set({ goto: false })
  useEffect(() => { const was = document.activeElement as HTMLElement | null, out = (e: Event) => { if (!box.current?.contains(e.target as Node)) close() }; box.current?.querySelector('input')?.focus(); addEventListener('pointerdown', out, true); return () => { removeEventListener('pointerdown', out, true); if (was?.isConnected && was !== document.body) was.focus() } }, [])
  useEffect(() => { box.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [i, l])
  const key = (e: React.KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Escape') close(); else if (e.key === 'Enter') { e.preventDefault(); if (l[i]) goTo(l[i]) } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setI(n => l.length ? (n + (e.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length : 0) } }
  return <div className="menu goto" ref={box} role="dialog" aria-label="Aller à" onKeyDown={key}><input aria-label="Plan, repère ou temps" placeholder="12, un nom, un repère, 1:20" value={q} onChange={e => { setQ(e.target.value); setI(0) }} role="combobox" aria-expanded="true" aria-controls="goto-liste" aria-activedescendant={l[i] ? `goto-${i}` : undefined} />
    <div className="goto-l" id="goto-liste" role="listbox" aria-label="Endroits du film">{l.map((p, n) => <button type="button" role="option" id={`goto-${n}`} aria-selected={n === i} tabIndex={-1} key={`${p.kind}${p.clip ?? p.at}${n}`} onPointerMove={() => setI(n)} onClick={() => goTo(p)}><small>{p.n ? `Plan ${p.n}` : p.kind[0].toUpperCase() + p.kind.slice(1)}</small><span>{p.label}</span><kbd>{tc(tl, p.at)}</kbd></button>)}{!l.length && <p className="none">{q ? 'Rien de ce nom dans ce montage.' : 'Ce montage est vide.'}</p>}</div></div>
}
