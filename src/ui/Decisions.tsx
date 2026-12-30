// Décisions : ce que l'agent propose, ce que cela change vraiment, et la mémoire des choix faits.
import { useMemo, useState } from 'react'
import { accept, freedom, mem, needsOf, preview, refresh, refuse, revert, stale } from '../app/proposals'
import { attempt, get, seek, set, toast, useStore } from '../app/store'
import { budget, usage } from '../app/usage'
import { KINDS, type Check, type Proposal } from '../core/film'
import type { Ref } from '../core/impact'
import { active, tc } from '../core/util'
import { dismiss, mute, watching } from '../app/watch'
import { FAMILIES, grouped } from '../core/verify'
import { call } from '../app/native'
import { fmt, IconBtn, Toggle } from './kit'
import { X } from 'lucide-react'

const LEVEL = { bloquant: 'Bloquant', important: 'Important', suggestion: 'Suggestion', artistique: 'Artistique' }
const usd = (v: number) => `${fmt(v)} $`
const when = (t: number) => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
/** Accepte, et dit pourquoi si le montage a changé entre-temps. */
export const yes = (id: string, steps?: string[]) => attempt(() => { set({ ghost: null }); const r = accept(id, { steps }); toast(r.applied ? 'Proposition appliquée' : 'Le montage a changé : relisez les conséquences, puis acceptez à nouveau', !r.applied); return r })
export const no = (id: string, why?: string) => attempt(() => { set({ ghost: null }); refuse(id, { why: why?.trim() || undefined }); toast('Proposition refusée') })
export function look(id: string) { return attempt(() => { const x = mem().proposals?.find(p => p.id === id); if (x && stale(x)) refresh(id); if (x && get().project.active !== x.timeline) toast('Aperçu d’une autre timeline'); preview(id); const a = x?.impact, r = [...(a?.added ?? []), ...(a?.trimmed ?? []), ...(a?.moved ?? [])].filter(r => r.at !== undefined).sort((p, q) => p.at! - q.at!)[0]; if (r) seek(r.at!) }) }
const Checks = ({ l }: { l: Check[] }) => <ul className="checks">{l.map((c, i) => <li key={i} className={c.level}><b>{LEVEL[c.level]}</b>{c.at !== undefined ? <button type="button" className="txt" onClick={() => seek(c.at!)}>{c.text}</button> : <span>{c.text}</span>}</li>)}</ul>
const GROUPS: [keyof NonNullable<Proposal['impact']>, string][] = [['held', 'Plans protégés touchés'], ['words', 'Mots coupés'], ['removed', 'Plans retirés'], ['trimmed', 'Plans recoupés'], ['added', 'Plans ajoutés'], ['moved', 'Plans déplacés'], ['restyled', 'Plans réglés autrement'], ['tracking', 'Suivis qui ne couvrent plus leur plan'], ['compositions', 'Compositions à recalculer'], ['gaps', 'Trous d’image'], ['nests', 'Montages qui contiennent celui-ci'], ['deliveries', 'Exports devenus anciens']]

/** Carte courte dans la conversation. */
export function PropCard({ x }: { x: Proposal }) {
  const ghost = useStore(s => s.ghost?.id === x.id); return <div className="prop" data-humain role="group" aria-label={`Proposition : ${x.title}`}><h4>Proposition</h4><p><b>{x.title}</b></p>{x.why && <p>{x.why}</p>}<ul>{(x.impact?.lines ?? []).slice(0, 5).map(l => <li key={l}>{l}</li>)}</ul><div><button type="button" className="pri" onClick={() => yes(x.id)}>Accepter</button><button type="button" className={ghost ? 'on' : ''} onClick={() => ghost ? set({ ghost: null }) : look(x.id)}>{ghost ? 'Fermer l’aperçu' : 'Aperçu'}</button><button type="button" onClick={() => set({ space: 'decisions' })}>Détail</button><button type="button" onClick={() => no(x.id)}>Refuser</button></div></div>
}
function Card({ x }: { x: Proposal }) {
  const ghost = useStore(s => s.ghost?.id === x.id), project = useStore(s => s.project), old = useMemo(() => stale(x, project), [x, project]), [off, setOff] = useState<Set<string>>(new Set()), [why, setWhy] = useState(''), [ask, setAsk] = useState(false), tl = project.timelines[x.timeline] ?? active(project)
  const keep = x.steps.filter(s => !off.has(s.id)), all = keep.length === x.steps.length, part = useMemo(() => { if (all || !keep.length) return x; try { return refresh(x.id, keep.map(s => s.id)) } catch (e: any) { return { ...x, impact: { ...x.impact!, lines: [e.message] } } } }, [off, x, project])
  // Retirer une étape retire aussi celles qui en dépendent ; en remettre une remet ce dont elle a besoin.
  const flip = (id: string) => { const n = new Set(off), go = (i: string, out: boolean): void => { if (out) { n.add(i); x.steps.filter(s => !n.has(s.id) && needsOf(s, x.steps).includes(i)).forEach(s => go(s.id, true)) } else { n.delete(i); needsOf(x.steps.find(s => s.id === i)!, x.steps).filter(k => n.has(k)).forEach(k => go(k, false)) } }; go(id, !off.has(id)); setOff(n) }
  return <article className="pcard" data-humain aria-label={`Proposition : ${x.title}`}><header><h3>{x.title}</h3><small>{x.by === 'agent' ? 'Agent' : 'Vous'}, {when(x.at)} · {tl.name}</small></header>{x.why && <p className="why">{x.why}</p>}{x.note && <p className="note">{x.note}</p>}{old && <p className="note">Le montage a changé depuis. Les conséquences seront recalculées avant d’appliquer.</p>}
    {x.steps.length > 1 && <ol className="psteps">{x.steps.map(s => <li key={s.id} className={off.has(s.id) ? 'off' : ''}><label><input type="checkbox" checked={!off.has(s.id)} onChange={() => flip(s.id)} /><span><b>{s.label}</b>{s.why && <small>{s.why}</small>}</span></label></li>)}</ol>}
    <h4>Ce que cela change{all ? '' : `, avec ${keep.length} étape${keep.length > 1 ? 's' : ''} sur ${x.steps.length}`}</h4>{part.impact?.lines.length ? <ul className="cons">{part.impact.lines.map(l => <li key={l}>{l}</li>)}</ul> : <p className="dim">Rien.</p>}
    <details><summary>Plans concernés</summary>{GROUPS.map(([k, l]) => { const r = (part.impact?.[k] ?? []) as Ref[]; return r.length ? <div key={k} className="refs"><b>{l}</b>{r.slice(0, 14).map((q, i) => <button type="button" className="txt" key={i} onClick={() => { if (q.at !== undefined) seek(q.at) }}>{q.plan ? `${q.plan}  ` : ''}{q.name}{q.note ? `, ${q.note}` : ''}{q.at !== undefined ? <small>{tc(tl, q.at)}</small> : null}</button>)}{r.length > 14 && <small>et {r.length - 14} autres</small>}</div> : null })}</details>
    {!!part.checks?.length && <><h4>Contrôle du résultat</h4><Checks l={part.checks} /></>}{!!x.doubts?.length && <><h4>Ce qui reste douteux</h4><ul className="cons">{x.doubts.map(d => <li key={d}>{d}</li>)}</ul></>}
    {ask ? <div className="rowf"><input autoFocus value={why} aria-label="Raison du refus" placeholder="Raison, si vous voulez que l’agent en tienne compte" onChange={e => setWhy(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') no(x.id, why); if (e.key === 'Escape') setAsk(false) }} /><button type="button" className="btn" onClick={() => no(x.id, why)}>Refuser</button></div>
      : <footer><button type="button" className="btn pri" disabled={!keep.length} onClick={() => yes(x.id, all ? undefined : keep.map(s => s.id))}>{all ? 'Accepter' : 'Accepter ces étapes'}</button><button type="button" className={`btn ${ghost ? 'on' : ''}`} onClick={() => ghost ? set({ ghost: null }) : look(x.id)}>{ghost ? 'Fermer l’aperçu' : 'Aperçu'}</button><button type="button" className="btn" onClick={() => setAsk(true)}>Refuser</button></footer>}
  </article>
}
/** Ce que la veille a remarqué. Rien n'est corrigé sans demande ; chaque remarque et chaque famille s'écarte. */
function Watch() {
  const l = useStore(s => s.remarks), off = useStore(s => s.project.film?.quiet) ?? [], on = useStore(() => watching()), G = grouped(l), [all, more] = useState(false); let left = all ? 999 : 12
  return <><h2>Remarques sur le montage</h2>{!on ? <p className="none">La veille est arrêtée.</p> : l.length ? <ul className="checks">{G.flatMap(g => g.items).map((c, i) => left-- > 0 ? <li key={i} className={c.level}><b>{LEVEL[c.level]}</b>{c.at !== undefined ? <button type="button" className="txt" onClick={() => { seek(c.at!); if (c.clip) set({ selection: [c.clip] }) }}>{c.text}</button> : <span>{c.text}</span>}<IconBtn icon={X} size={13} label="Écarter cette remarque" onClick={() => dismiss(c)} /></li> : null)}</ul> : <p className="none">Rien à signaler.</p>}{l.length > 12 && !all && <button type="button" className="txt" onClick={() => more(true)}>Voir les {l.length} remarques</button>}
    <details className="wset"><summary>Ce qui est surveillé</summary><Toggle label="Surveiller le montage pendant que je travaille" on={on} onChange={v => attempt(async () => set({ settings: await call('settings.set', { watch: v }) }))} />{on && FAMILIES.map(f => <div key={f.id} title={f.doc}><Toggle label={f.label} on={!off.includes(f.id)} onChange={v => mute(f.id, !v)} /></div>)}</details></>
}
export function Decisions() {
  const m = useStore(s => s.project.film), past = useStore(s => s.past), f = useStore(s => s.settings.freedom) ?? freedom(), [q, setQ] = useState(''), open = (m?.proposals ?? []).filter(p => p.state === 'ouverte').reverse(), done = (m?.proposals ?? []).filter(p => p.state === 'appliquee' || p.state === 'partielle').reverse().slice(0, 12), log = [...(m?.decisions ?? [])].reverse().filter(d => !q || `${d.what} ${d.why ?? ''} ${KINDS[d.kind]}`.toLowerCase().includes(q.toLowerCase())), u = usage(), b = budget(), used = u.calls > 0 || u.tokens > 0
  return <aside className="side dec" aria-label="Décisions"><div className="pane">
    <h2>À décider</h2>{open.length ? open.map(x => <Card key={x.id} x={x} />) : <p className="none">{f === 'direct' ? 'L’agent applique ses modifications sans attendre. Chacune s’annule en un geste.' : 'Rien n’attend votre accord. Demandez un montage à l’agent : il vous montrera ce qu’il change avant de le faire.'}</p>}
    <Watch />
    {done.length > 0 && <><h2>Appliquées</h2><ul className="plain">{done.map(x => { const live = past.some(e => e.prop === x.id); return <li key={x.id}><span><b>{x.title}</b><small>{when(x.done?.at ?? x.at)}{x.state === 'partielle' ? ', en partie' : ''}</small></span>{live && <button type="button" className="btn" onClick={() => attempt(() => { const r = revert(x.id); toast(r.also.length ? `Annulée, avec ${r.also.length} geste${r.also.length > 1 ? 's' : ''} fait${r.also.length > 1 ? 's' : ''} depuis` : 'Annulée') })}>Annuler</button>}</li> })}</ul></>}
    {(m?.decisions?.length ?? 0) > 0 && <><h2>Journal</h2><input type="search" value={q} aria-label="Chercher dans le journal" placeholder="Chercher dans le journal" onChange={e => setQ(e.target.value)} onKeyDown={e => e.stopPropagation()} /><ul className="journal">{log.slice(0, 80).map(d => <li key={d.id} className={d.by}><i>{KINDS[d.kind]}</i><span>{d.what}{d.why && <small>{d.why}</small>}</span><time>{when(d.at)}</time></li>)}</ul></>}
    {used && <><h2>Consommation de l’IA</h2><dl className="keys">{([['Jetons', u.tokens.toLocaleString('fr-FR')], ['Dépense annoncée', usd(u.usd)], ['Dépense estimée', usd(u.estimated)], ['Temps de calcul', `${Math.round(u.seconds / 60)} min`], ['Médias envoyés', `${fmt(u.sentBytes / 1e6, 1)} Mo`], ['Évité grâce aux réserves', usd(u.saved)], ['Budget restant', b.left === null ? 'sans limite' : usd(b.left)]]).map(([a, v]) => <div key={a}><dt>{a}</dt><dd>{v}</dd></div>)}</dl></>}
  </div></aside>
}
/** Ordres vocaux : ils agissent sur la proposition ouverte, sans passer par l'agent. */
export const voiceDecide = {
  yes: () => { const x = [...(mem().proposals ?? [])].reverse().find(p => p.state === 'ouverte'); if (!x) return null; set({ ghost: null }); const r = accept(x.id); return r.applied ? { text: `Accepté : ${x.title}`, say: 'C’est fait.' } : { text: 'Le montage a changé', say: `Le montage a changé depuis. ${r.impact?.lines.slice(0, 2).join('. ')}. Dites « accepte » pour confirmer.`, bad: true } },
  no: () => { const x = [...(mem().proposals ?? [])].reverse().find(p => p.state === 'ouverte'); if (!x) return null; set({ ghost: null }); refuse(x.id); return { text: `Refusé : ${x.title}`, say: 'D’accord, je n’y touche pas.' } },
  see: () => { const x = [...(mem().proposals ?? [])].reverse().find(p => p.state === 'ouverte'); if (!x) return { text: 'Aucune proposition en attente', bad: true }; look(x.id); return { text: `Aperçu : ${x.title}`, say: `${x.title}. ${(x.impact?.lines ?? []).slice(0, 3).join('. ')}.` } },
}
