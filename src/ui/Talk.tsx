// La conversation : ce qu'on demande, ce que l'agent voit, ce qu'il change, et de quoi revenir en arrière.
import { ArrowUp, AudioLines, VolumeX, ChevronDown, Mic, Redo2, Square, Undo2 } from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import { ask, cancelAgent, startAgent } from '../agent/session'
import { call } from '../app/native'
import { attempt, get, redoTurn, set, turnEntries, undoTurn, useStore, useUI, type Ask, type Item, type Turn } from '../app/store'
import { active, lastFrame as duration } from '../core/util'
import { handsFree, talk } from '../voice/mic'
import { hush, silenceReply } from '../voice/speech'
import { pause, resume, stop } from '../app/missions'
import { clickRedo, clickUndo, isUndone, later, redoable, undoable } from '../app/orders'
import { PropCard } from './Decisions'
import { Dialog, IconBtn, Select } from './kit'

const IDEAS: Record<string, string[]> = {
  vide: ['Importe le dossier de mon tournage et décris-moi les rushes', 'Quels plans sont flous ou mal exposés ?', 'Monte un premier bout à bout de deux minutes'],
  montage: ['Enlève les silences et les hésitations', 'Propose un conducteur de 60 secondes avec les répliques les plus fortes', 'Ajoute des sous-titres sobres'],
  etalonnage: ['Équilibre tous les plans et raccorde-les', 'Donne-lui un look de fin de journée, sans exagérer', 'Assombris le ciel sans toucher aux visages'],
  composition: ['Incruste ce plan devant un autre décor', 'Efface le micro qui dépasse', 'Accorde la lumière du personnage au fond'],
  effets: ['Passe le titre derrière le personnage', 'Efface la personne au fond', 'Remplace l’écran du téléphone par cette vidéo'],
  son: ['Baisse la musique quand quelqu’un parle', 'Nettoie le souffle sur la voix', 'Mets le mixage au niveau du web'],
  livraison: ['Contrôle tout puis exporte en H.264', 'Fais une version verticale de trente secondes', 'Prépare un fichier pour DaVinci Resolve'],
}
export const Talk = memo(function Talk() {
  const s = useUI('turns', 'asks', 'agent', 'page'), free = useStore(s => !!s.settings.handsFree), some = useStore(s => !!duration(active(s.project)) || Object.keys(s.project.media).length > 0), end = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null), stick = useRef(true), last = s.turns[s.turns.length - 1], a = s.agent, name = a.list.find(x => x.id === a.id)?.label
  const wait = useStore(s => s.project.film?.proposals)?.filter(p => p.state === 'ouverte')
  useEffect(() => { if (stick.current) end.current?.scrollIntoView({ block: 'end' }) }, [s.turns, s.asks, wait?.length])
  const ideas = IDEAS[some ? s.page : 'vide']
  return <aside className="talk" aria-label="Conversation avec l’agent">
    <header><button type="button" className={`who ${a.state}`} onClick={() => set({ dialog: 'agent' })}><i aria-hidden />{a.state === 'off' && !a.id ? 'Choisir un agent' : <>{name ?? 'Agent'}<small>{{ off: 'en veille', starting: 'démarre…', ready: 'prêt', busy: 'au travail', error: 'arrêté' }[a.state]}</small></>}<ChevronDown size={14} /></button>{a.options.filter(o => o.category === 'model' || /model/i.test(o.id)).slice(0, 1).map(o => <Select key={o.id} hide label="Modèle" value={o.value} options={o.options.map((x: any) => ({ value: x.value, label: x.name }))} onChange={v => call('agent.option', o.id, v)} />)}</header>
    <div className="turns" ref={box} onScroll={e => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60 }}>
      {!s.turns.length && <div className="hello"><h1>Dites ce que vous voulez voir.</h1><p>{free ? <>Dites <b>« Contrechamp »</b>, puis votre demande.</> : <>Maintenez <kbd>V</kbd> et parlez.</>} L’agent monte, étalonne et truque sous vos yeux. Tout s’annule.</p><ul>{ideas.map(i => <li key={i}><button type="button" onClick={() => ask(i)}>{i}</button></li>)}</ul></div>}
      {s.turns.map(t => <TurnView key={t.id} t={t} last={t === last} />)}{a.state === 'error' && <div className="err"><p>{a.error}</p><button type="button" onClick={() => startAgent(a.id)}>Relancer</button></div>}{wait?.slice(-3).map(x => <PropCard key={x.id} x={x} />)}{s.asks.map(q => <AskView key={q.id} q={q} />)}<MissionCard /><div ref={end} />
    </div><VoiceBar ideas={s.turns.length ? ideas : []} />
  </aside>
})
function Md({ t }: { t: string }) { return <>{t.trim().split(/\n{2,}/).map((p, i) => /^\s*[-*] /.test(p) ? <ul key={i}>{p.split(/\n/).map((l, j) => <li key={j}>{inl(l.replace(/^\s*[-*] /, ''))}</li>)}</ul> : <p key={i}>{inl(p.replace(/^#+ /, ''))}</p>)}</> }
const inl = (s: string) => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((x, i) => x.startsWith('**') ? <strong key={i}>{x.slice(2, -2)}</strong> : x.startsWith('`') ? <code key={i}>{x.slice(1, -1)}</code> : x)
function TurnView({ t, last }: { t: Turn; last: boolean }) {
  const [img, setImg] = useState<string | null>(null), cmp = useStore(s => s.compare), past = useStore(s => s.past), e = turnEntries(t.id), n = t.items.reduce((k, i) => k + (i.type === 'change' ? i.n : 0), 0); void past
  // Les gestes d'une même nature se replient ; les images et les phrases restent visibles.
  const groups: (Item | Item[])[] = []; for (const i of t.items) { if (i.type === 'thought') continue; const small = i.type === 'change' || i.type === 'tool'; const l = groups[groups.length - 1], z: any = Array.isArray(l) ? l[l.length - 1] : null; if (small && z?.type === 'tool' && i.type === 'tool' && z.status === 'done' && z.label === i.label) (l as Item[])[(l as Item[]).length - 1] = { ...i, n: (z.n ?? 1) + 1 } as any; else if (small && Array.isArray(l)) l.push(i); else groups.push(small ? [i] : i) }
  return <article className={`turn ${t.status}`}><h3 className={t.by}>{t.voice && <Mic size={13} aria-label="Dicté" />}{t.ask}</h3>{t.plan && t.status === 'run' && <ol className="plan">{t.plan.map((p, i) => <li key={i} className={p.status}>{p.content}</li>)}</ol>}
    {groups.map((g, i) => Array.isArray(g) ? <Steps key={i} items={g} live={t.status === 'run' && i === groups.length - 1} /> : g.type === 'text' ? <div key={i} className="say"><Md t={g.text} /></div> : g.type === 'see' ? <button type="button" key={i} className="see" onClick={() => setImg(g.img)} aria-label={`Agrandir : ${g.label}`}><img src={`data:image/jpeg;base64,${g.img}`} alt={g.label} /><span>{g.label}</span></button> : g.type === 'file' ? <button type="button" key={i} className="filec" onClick={() => call('media.reveal', g.path)}><b>{g.label}</b><small>Ouvrir le dossier</small></button> : g.type === 'error' ? <p key={i} className="err">{g.text}</p> : null)}
    {t.status === 'run' && !t.items.some(i => i.type === 'tool' && i.status === 'run') && <p className="wait"><i /><i /><i /></p>}{t.status === 'queued' && <p className="dim">En attente</p>}{t.status === 'stopped' && <p className="dim">Interrompu</p>}
    {n > 0 && t.status !== 'run' && <footer>{t.status === 'undone' ? <><span className="dim">Annulé</span><button type="button" onClick={() => redoTurn(t.id)}>Rétablir</button></> : e.own > 0 && <><button type="button" className={cmp?.turn === t.id ? 'on' : ''} onClick={() => set({ compare: cmp?.turn === t.id ? null : { mode: 'turn', split: 0.5, turn: t.id } })}>Avant / après</button><button type="button" onClick={() => undoTurn(t.id)} title={e.later ? `Annule aussi ${e.later} geste(s) fait(s) depuis. Rétablir reste possible.` : 'Annule tous les gestes de ce tour'}>{e.later ? 'Revenir avant ce tour' : 'Annuler ce tour'}</button></>}</footer>}
    {img && <Dialog wide title="Ce que l’agent a vu" onClose={() => setImg(null)}><img className="big" src={`data:image/jpeg;base64,${img}`} alt="" /></Dialog>}{void last}
  </article>
}
function Steps({ items, live }: { items: Item[]; live: boolean }) { const [open, setOpen] = useState(false), ls = items as any[], show = open || ls.length <= 4 ? ls : ls.slice(-3); return <ul className="steps">{show.length < ls.length && <li><button type="button" onClick={() => setOpen(true)}>{ls.length - show.length} gestes de plus</button></li>}{show.map((i, k) => <li key={k} className={i.type === 'change' ? 'chg' : `tl-${i.status}`} title={i.detail}>{i.label}{i.n > 1 && <b> ×{i.n}</b>}{i.status === 'error' && <small>{String(i.detail ?? '').slice(0, 140)}</small>}{live && i.status === 'run' && <JobBar />}</li>)}</ul> }
function JobBar() { const j = Object.values(useStore(s => s.jobs)).filter(j => j.state === 'run' && !j.label.startsWith('Préparation')).pop(); return j ? <span className="jb"><i style={{ width: `${j.progress * 100}%` }} /><small>{j.message || j.label}</small></span> : null }
/** Travail long en cours : ses étapes, et de quoi l'arrêter ou le reprendre. */
function MissionCard() {
  const m = useStore(s => s.project.film?.missions?.findLast(x => x.state === 'encours' || x.state === 'pause')), busy = useStore(s => s.agent.state === 'busy'); if (!m) return null; const n = m.steps.filter(s => s.state === 'fait' || s.state === 'passe').length
  return <div className="mission" role="group" aria-label={`Mission : ${m.ask}`}><h4>{m.state === 'pause' ? 'En pause' : 'Travail en cours'}<span>{n} sur {m.steps.length}</span></h4><p>{m.ask}</p><ol>{m.steps.map(s => <li key={s.id} className={s.state} title={s.note}>{s.label}{s.state === 'echec' && s.note ? <small>{s.note}</small> : null}</li>)}</ol>{m.why && <p className="dim">{m.why}</p>}<div data-humain>{m.state === 'pause' ? <button type="button" className="pri" onClick={() => attempt(() => { resume(m.id, 'user'); ask('Reprends la mission en cours là où elle s’est arrêtée. Commence par mission status.') })}>Reprendre</button> : busy ? <button type="button" onClick={() => { pause(m.id, 'Mise en pause par vous'); cancelAgent() }}>Mettre en pause</button> : <button type="button" className="pri" onClick={() => ask('Continue la mission en cours.')}>Continuer</button>}<button type="button" onClick={() => { stop(m.id); if (busy) cancelAgent() }}>Arrêter</button></div></div>
}
function AskView({ q }: { q: Ask }) { return <div className={`ask ${q.kind}`} data-humain role="alertdialog" aria-label={q.title}><h4>{q.kind === 'permission' ? 'L’agent demande une permission' : q.kind === 'consent' ? 'Votre accord' : 'Génération payante'}</h4><p><b>{q.title}</b></p>{q.detail && <pre>{q.detail}</pre>}<div>{q.options.map(o => <button type="button" key={o.id} className={o.kind.startsWith('allow') ? 'pri' : ''} onClick={() => q.answer?.(o.id)}>{o.name}</button>)}{q.kind === 'permission' && !q.options.some(o => o.kind.startsWith('reject')) && <button type="button" onClick={() => q.answer?.(null)}>Refuser</button>}</div></div> }
/** Le dernier ordre dit à voix haute, et de quoi le défaire d'un geste s'il était une erreur. */
function LastOrder() {
  const l = useStore(s => s.voice.last), o = useStore(s => s.orders.find(o => o.id === s.voice.last?.order)); useUI('past', 'future', 'turns', 'queue'); if (!l?.act) return null
  const off = !!o && isUndone(o), can = undoable(o), back = !can && redoable(o), n = can ? later(o!).length : 0
  return <div className="lasto"><span title={l.text}>« {l.text.replace(/[.!]$/, '')} »</span><small>{off && o.text !== l.act ? 'Annulé' : l.act}</small>
    {can && <button type="button" onClick={() => clickUndo(o!.id)} title={n ? `Annule aussi ${n} geste${n > 1 ? 's' : ''} fait${n > 1 ? 's' : ''} depuis. Rétablir reste possible.` : 'Dites « annule la dernière commande », ou cliquez'}><Undo2 size={13} />{n ? 'Revenir avant cet ordre' : 'Annuler cet ordre'}</button>}
    {back && <button type="button" onClick={() => clickRedo(o!.id)}><Redo2 size={13} />Rétablir</button>}</div>
}
/** Ce que l'oreille attend, en trois mots. */
function useEar() {
  const v = useStore(s => s.voice), jobs = useStore(s => s.jobs), st = useStore(s => s.settings), dl = Object.values(jobs).find(j => j.state === 'run' && j.label === 'Écoute de vos ordres'), free = !!st.handsFree, lang = st.call === 'tout'
  const line = v.error ? v.error : dl ? `Préparation de l’écoute, ${Math.round(dl.progress * 100)} %` : v.ears === 'wait' ? 'Préparation de l’écoute' : v.state === 'hear' ? 'Je vous écoute' : v.state === 'think' ? 'Je transcris' : v.state === 'listen' ? (v.open || lang ? 'Parlez, je vous écoute' : 'Dites « Contrechamp »') : free ? 'Le micro est fermé' : 'Maintenez V pour parler'
  return { v, free, dl, line }
}
function VoiceBar({ ideas }: { ideas: string[] }) {
  const speechEnabled = useStore(s => !!s.settings.speak)
  const [t, setT] = useState(''), { v, free, dl, line } = useEar(), busy = useStore(s => s.agent.state === 'busy'), ta = useRef<HTMLTextAreaElement>(null), lv = useRef<number[]>(new Array(40).fill(0)), [, tick] = useState(0); useEffect(() => { lv.current = [...lv.current.slice(1), v.level]; tick(n => n + 1) }, [v.level])
  useEffect(() => { const e = ta.current!; e.style.height = '0'; e.style.height = Math.min(140, e.scrollHeight) + 'px' }, [t]); const send = () => { if (t.trim()) { hush(); ask(t); setT('') } }
  return <div className={`vbar ${v.state} ${v.open ? 'open' : ''}`}>{!t && ideas.length > 0 && !v.partial && !busy && <div className="hints">{ideas.slice(0, 2).map(i => <button type="button" key={i} onClick={() => { setT(i); ta.current?.focus() }}>{i}</button>)}</div>}
    {(v.speechPending || (busy && speechEnabled && !v.replyMuted)) &&
      <button type="button" className="btn mute-reply" onClick={silenceReply} title="Couper la voix pour cette réponse (Échap)">
        <VolumeX size={15}/>Couper la voix <kbd>Échap</kbd>
      </button>}
    <div className="hear" aria-live="polite">{v.partial ? <b>{v.partial}</b> : v.saying ? <i>{v.saying}</i> : null}</div>{!v.partial && <LastOrder />}
    <div className="wave" aria-hidden>{lv.current.map((l, i) => <i key={i} style={{ transform: `scaleY(${0.06 + Math.min(1, l) * 0.94})` }} />)}</div>
    <div className="line"><button type="button" className="mic" aria-label="Maintenir pour parler" title="Maintenir pour parler  (V)" onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); talk(true) }} onPointerUp={() => talk(false)} onPointerCancel={() => talk(false)}><Mic size={20} /></button>
      <textarea ref={ta} rows={1} value={t} aria-label="Demande à l’agent" placeholder="Ou écrivez votre demande" onChange={e => setT(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } if (e.key === 'Escape') e.currentTarget.blur() }} />
      {busy && !t ? <IconBtn icon={Square} label="Arrêter l’agent" onClick={() => { cancelAgent(); hush() }} className="stop" /> : <IconBtn icon={ArrowUp} label="Envoyer" onClick={send} disabled={!t.trim()} className="send" />}</div>
    <div className="opts"><button type="button" className={free ? 'on' : ''} aria-pressed={free} onClick={() => handsFree(!get().settings.handsFree)}><AudioLines size={13} />Mains libres</button><span>{v.error ? <em>{line}</em> : line}</span><button type="button" aria-label="Aide de la voix" onClick={() => set({ help: true })}>Aide</button></div>{dl && <span className="dl" aria-hidden><i style={{ width: `${dl.progress * 100}%` }} /></span>}</div>
}
