// Fin de film : file d'attente des exports, copie de travail, aller et retour des trucages, comparaison de deux montages, sous-titres.
import { FolderOpen, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { enqueue, loadSubtitles, returnVfx, runQueue, sendVfx, splitJobs, stopQueue, type QueueItem } from '../agent/film-tools'
import { exportFile } from '../agent/tools'
import { call } from '../app/native'
import { attempt, dispatch, get, seek, set, toast, useUI } from '../app/store'
import { compare, type Change } from '../core/compare'
import { active, fpsOf, tc } from '../core/util'
import { fmt, IconBtn, Section, Select, Toggle } from './kit'

const s2 = (n: number) => n > 1 ? 's' : '', STATE: Record<QueueItem['state'], string> = { attente: 'En attente', encours: 'En cours', fini: 'Terminé', erreur: 'Échec' }

/** opts : les réglages de la page, demandés au moment d'ajouter. */
export function Queue({ opts, ext, name }: { opts: () => any; ext: [string, string]; name: string }) {
  const s = useUI('queue', 'jobs'), wait = s.queue.filter(q => q.state === 'attente').length, on = s.queue.some(q => q.state === 'encours'), job = Object.values(s.jobs).filter(j => j.state === 'run' && j.label.startsWith('Export')).pop()
  const add = () => attempt(async () => { const path = await call<string>('dialog.save', `${name}.${ext[0]}`, ...ext); if (path) enqueue({ ...opts(), path, label: path.split(/[\\/]/).pop() }) }), split = (by: 'plan' | 'marqueur') => attempt(async () => { const path = await call<string>('dialog.folder', 'Dossier des fichiers'); if (path) { const l = splitJobs(by, { ...opts(), from: undefined, to: undefined, path }); toast(`${l.length} export${s2(l.length)} en file`) } })
  return <Section title="File d’attente" open={!!s.queue.length} right={s.queue.length > 0 && !on ? <button type="button" className="txt" onClick={() => set({ queue: [] })}>Vider</button> : undefined}><div className="lib"><button type="button" onClick={add}>Ajouter ces réglages</button><button type="button" onClick={() => split('plan')}>Un fichier par plan</button><button type="button" onClick={() => split('marqueur')}>Un fichier par marqueur</button></div>
    {s.queue.length > 0 && <ol className="queue">{s.queue.map(q => <li key={q.id} className={q.state}><div><b>{q.label}</b><small>{q.state === 'encours' && job ? `${Math.round(job.progress * 100)} %` : q.error ?? STATE[q.state]}</small></div>{q.state === 'fini' && <IconBtn size={14} icon={FolderOpen} label="Ouvrir le dossier" onClick={() => call('media.reveal', q.result.file)} />}{q.state !== 'encours' && <IconBtn size={14} icon={Trash2} label="Retirer de la file" onClick={() => set(x => ({ queue: x.queue.filter(k => k.id !== q.id) }))} />}</li>)}</ol>}
    {on ? <button type="button" className="btn" onClick={() => { stopQueue(); if (job) void call('jobs.cancel', job.id) }}>Arrêter la file</button> : wait > 0 && <button type="button" className="btn pri" onClick={() => attempt(async () => { await runQueue(exportFile); const l = get().queue, bad = l.filter(q => q.state === 'erreur').length; toast(bad ? `${bad} export${s2(bad)} en échec, voir la file` : 'File d’exports terminée') })}>Lancer {wait} export{s2(wait)}</button>}</Section>
}
export function BurnIn() { const tl = active(useUI('project').project), on = tl.tracks.some(t => t.name === 'Repères'); return <Toggle label="Incruster timecode et numéro de plan" on={on} onChange={v => attempt(() => dispatch('burn_in', { on: v }, { select: false }))} /> }

export function Vfx() {
  const s = useUI('project', 'selection'), tl = active(s.project), out = Object.values(tl.clips).filter(c => c.vfx).sort((a, b) => a.start - b.start), [fmtId, setF] = useState('exr'), [busy, setBusy] = useState(''), sel = s.selection.filter(i => { const c = tl.clips[i]; return c?.media && s.project.media[c.media]?.kind === 'video' && tl.tracks.find(t => t.id === c.track)?.kind === 'video' })
  const go = (label: string, f: () => Promise<void>) => { setBusy(label); void attempt(f).finally(() => setBusy('')) }
  return <Section title="Trucages extérieurs" open={!!out.length}><p className="hint">Envoie les plans tels que tournés, avec douze images de marge et une feuille de route. Au retour, la dernière version prend la place du rush.</p>
    <Select label="Format" value={fmtId} options={[{ value: 'exr', label: 'EXR, lumière linéaire' }, { value: 'dpx', label: 'DPX' }, { value: 'tiff', label: 'TIFF 16 bits' }]} onChange={setF} /><div className="rowf"><button type="button" className="btn" disabled={!sel.length || !!busy} title={sel.length ? '' : 'Sélectionnez des plans filmés'} onClick={() => go('envoi', async () => { const dir = await call<string>('dialog.folder', 'Dossier des trucages'); if (!dir) return; const r = await sendVfx({ clips: sel, dir, format: fmtId }); toast(`${r.shots.length} plan${s2(r.shots.length)} envoyé${s2(r.shots.length)}`); void call('media.reveal', r.sheet) })}>{busy === 'envoi' ? 'Envoi…' : sel.length ? `Envoyer ${sel.length} plan${s2(sel.length)}` : 'Envoyer la sélection'}</button><button type="button" className="btn" disabled={!out.length || !!busy} onClick={() => go('retour', async () => { const r = await returnVfx({}), n = r.returned.filter(x => x.media).length; toast(n ? `${n} plan${s2(n)} remonté${s2(n)}` : r.waiting.length ? `Rien de nouveau, ${r.waiting.length} plan${s2(r.waiting.length)} attendu${s2(r.waiting.length)}` : 'Tout est à jour') })}>{busy === 'retour' ? 'Recherche…' : 'Remonter les retours'}</button></div>
    {out.length > 0 && <ol className="queue">{out.map(c => { const back = c.media !== c.vfx!.media; return <li key={c.id} className={back ? 'fini' : 'attente'}><button type="button" onClick={() => { set({ selection: [c.id] }); seek(c.start) }}><b>{c.vfx!.name}</b><small>{back ? s.project.media[c.media!]?.name ?? 'Revenu' : 'Attendu'}</small></button></li> })}</ol>}</Section>
}

export function Compare() {
  const p = useUI('project').project, tl = active(p), others = Object.values(p.timelines).filter(t => t.id !== tl.id), [a, setA] = useState(''), [r, setR] = useState<{ changes: Change[]; shift: number; same: number; of: string } | null>(null); if (!others.length) return null
  const from = others.find(t => t.id === a) ?? others[0]
  return <Section title="Comparer deux versions" open={false}><Select label="Ancienne version" value={from.id} options={others.map(t => ({ value: t.id, label: t.name }))} onChange={v => { setA(v); setR(null) }} /><button type="button" className="btn" onClick={() => setR({ ...compare(p, from, tl), of: from.name })}>Comparer avec {tl.name}</button>
    {r && <><p className="hint">{r.changes.length ? `${r.changes.length} changement${s2(r.changes.length)}, ${r.same} plan${s2(r.same)} identique${s2(r.same)}` : 'Aucun changement'}{r.shift ? `, durée ${r.shift > 0 ? '+' : '−'}${fmt(Math.abs(r.shift) / fpsOf(tl), 2)} s` : ''}.</p><ol className="queue">{r.changes.slice(0, 200).map((c, i) => <li key={i} className={c.what === 'retiré' ? 'erreur' : 'attente'}><button type="button" onClick={() => { if (c.clip && tl.clips[c.clip]) set({ selection: [c.clip] }); seek(c.f) }}><b>{c.name}</b><small>{tc(tl, c.f)}, {c.what}{c.detail ? `, ${c.detail}` : ''}</small></button></li>)}</ol></>}</Section>
}
export function Subtitles() { return <button type="button" className="btn" onClick={() => attempt(async () => { const f = await call<string>('dialog.subtitles'); if (!f) return; await loadSubtitles(f); toast('Sous-titres posés sur leur piste') })}>Importer des sous-titres</button> }
