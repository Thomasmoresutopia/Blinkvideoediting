import { watchReading } from '../app/reading'
import { watchAnalysis } from '../app/analysis'
import { Redo2, Search, Settings2, Undo2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { detectAgents, registerTools, startAgent } from '../agent/session'
import { call, native, type Job } from '../app/native'
import { closing, shelter, useSafe, watchBackups } from '../app/backup'
import { startMissions } from '../app/missions'
import { startWatch } from '../app/watch'
import { conform, CUTS, said } from '../app/conform'
import { attempt, commit, current, dirty, dispatch, finder, get, importPaths, jump, jumpMark, load, open, play, redo, save, seek, set, tlOf, toast, undo, updateMedia, useStore, useUI, type Page } from '../app/store'
import { pageBy, showSelection, toggleAll, zoomBy } from '../app/view'
import { newProject } from '../core/commands'
import type { Media } from '../core/types'
import { clipEnd, fpsOf, lastFrame as duration } from '../core/util'
import { silenceReply } from '../voice/speech'
import { talk, wakeUp } from '../voice/mic'
import { Boards, FilmSide } from './Film'
import { Decisions } from './Decisions'
import { Dialogs } from './Dialogs'
import { Finder } from './Finder'
import { GradeDeck, Scopes } from './Grade'
import { GoTo } from './GoTo'
import { GraphDeck } from './Graph'
import { IconBtn, MOD, useMenu } from './kit'
import { openPack } from '../agent/motion-tools'
import { bring, openAll, sendAll } from './Motion'
import { Side } from './Side'
import { Talk } from './Talk'
import { Timeline } from './Timeline'
import { Viewer } from './Viewer'
import { Help, Numbers, Rec } from './Voice'

const PAGES: [Page, string][] = [['montage', 'Montage'], ['etalonnage', 'Étalonnage'], ['effets', 'Effets'], ['composition', 'Composition'], ['son', 'Son'], ['livraison', 'Livraison']]
const SPACES = [['film', 'Mon film'], ['studio', 'Studio'], ['decisions', 'Décisions']] as const
let booted = false
async function boot() {
  if (booted) return; booted = true
  watchAnalysis()
  watchReading()
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing || e.repeat) return
    const {voice, settings, agent} = get()
    if (!voice.speechPending && !(settings.speak && agent.state === 'busy' && !voice.replyMuted)) return
    e.preventDefault()
    e.stopImmediatePropagation()
    silenceReply()
  }, true)
  useStore.subscribe((s, old) => {
    if (old.settings.speak && !s.settings.speak) silenceReply()
  })
  native.on.job((j: Job) => { set(s => { const jobs = { ...s.jobs, [j.id]: j }; for (const k of Object.keys(jobs).slice(0, -40)) if (jobs[k].state !== 'run') delete jobs[k]; return { jobs } }) }); native.on.media((id: string, x: Partial<Media>) => updateMedia(id, x)); native.on.notice((t: string) => toast(t, true)); native.on.open((f: string) => attempt(() => open(f)))
  native.on.library((x: any) => set({ library: x })); useStore.subscribe((s, o) => { if (s.playing !== o.playing) call('playing', s.playing).catch(() => {}) })
  native.on.closing(() => void closing(native.closed, native.hold))
  await registerTools(); const b = await call('boot'); set({ boot: b, settings: b.settings, agent: { ...get().agent, id: b.settings.agent } }); call('library.status').then(x => set({ library: x })).catch(() => {}); if (b.open) await attempt(() => open(b.open)); else { const r = await call('project.recover'); if (r && Object.keys(r.project.media).length) { if (r.file) load(r); else { (set as any)({ recover: r }); set({ dialog: 'recover' }) } } }
  const l = await detectAgents(); if (b.settings.agent && l.some(a => a.id === b.settings.agent && a.path)) startAgent(b.settings.agent); else { const f = l.filter(a => a.path); if (f.length === 1) startAgent(f[0].id) } if (!b.mute) void wakeUp()
  watchBackups(); startWatch(); startMissions()
}
let shuttle = 0
function keys(e: KeyboardEvent) {
  const t = e.target as HTMLElement; if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !get().dialog) { e.preventDefault(); finder(); return } if (/INPUT|TEXTAREA|SELECT/.test(t.tagName) && !(t as HTMLInputElement).type?.match(/range|checkbox/) || get().dialog) return; const s = get(), tl = tlOf(s), k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey, stop = () => { e.preventDefault(); e.stopPropagation() }
  if (mod) { if (k === 'z') { stop(); e.shiftKey ? redo() : undo() } else if (k === 'y') { stop(); redo() } else if (k === 's') { stop(); attempt(async () => { if (await save(e.shiftKey)) toast('Projet enregistré') }) } else if (k === 'o') { stop(); attempt(() => open()) } else if (k === 'i') { stop(); attempt(async () => { const f = await call<string[]>('dialog.import'); if (f.length) await importPaths(f) }) } else if (k === 'a') { stop(); set({ selection: Object.keys(tl.clips) }) } else if (k === 'd') { stop(); attempt(() => { const c = s.selection.map(i => tl.clips[i]).filter(c => c?.media); if (c.length) dispatch('add_clips', { clips: c.filter((x, i) => !x.link || c.findIndex(y => y.link === x.link) === i).map(x => ({ media: x.media!, in: x.in, duration: x.dur, at: Math.max(...c.map(clipEnd)) })), mode: 'insert' }) }) } return }
  const f = Math.round(fpsOf(tl)), D = () => s.selection.length ? s.selection : undefined
  switch (k) {
    case ' ': stop(); play(); break; case 'v': if (!e.repeat) { stop(); talk(true) } break; case 'arrowleft': stop(); seek(s.playhead - (e.shiftKey ? f : 1)); break; case 'arrowright': stop(); seek(s.playhead + (e.shiftKey ? f : 1)); break; case 'arrowup': stop(); e.shiftKey ? jumpMark(-1) : jump(-1); break; case 'arrowdown': stop(); e.shiftKey ? jumpMark(1) : jump(1); break; case 'pageup': stop(); pageBy(-1); break; case 'pagedown': stop(); pageBy(1); break; case 'home': seek(0); break; case 'end': seek(duration(tl)); break
    case 'l': play(true); break; case 'k': play(false); break; case 'j': play(false); shuttle = f; seek(s.playhead - shuttle); break; case 'i': set({ inOut: [s.playhead, Math.max(s.playhead + 1, s.inOut?.[1] ?? duration(tl))] }); break; case 'o': set({ inOut: [Math.min(s.inOut?.[0] ?? 0, s.playhead), s.playhead + 1] }); break; case 'x': set({ inOut: null }); break
    case 's': attempt(() => dispatch('split', { at: s.playhead, clips: D() })); break; case 'a': set({ tool: 'select' }); break; case 'b': set({ tool: 'blade' }); break; case 'n': set({ snap: !s.snap }); break; case 'c': set({ compare: s.compare ? null : { mode: 'grade', split: 0.5 } }); break; case 't': set({ overlay: s.overlay === 'transform' ? 'none' : 'transform' }); break; case 'f': document.fullscreenElement ? document.exitFullscreen() : document.querySelector('.viewer')?.requestFullscreen(); break
    case 'g': stop(); set({ goto: true }); break; case 'z': e.shiftKey ? showSelection() : toggleAll(); break; case '+': case '=': zoomBy(1.4); break; case '-': zoomBy(1 / 1.4); break
    case 'm': attempt(() => dispatch('add_markers', { markers: [{ at: s.playhead, text: 'Repère' }] })); break; case 'q': case 'w': { const c = current(s); if (c) attempt(() => { commit([['trim', { clip: c.id, edge: k === 'q' ? 'start' : 'end', to: s.playhead, mode: 'ripple' }]], { label: k === 'q' ? 'Rogner le début' : 'Rogner la fin' }); if (k === 'q') seek(c.start) }); break }
    case 'delete': case 'backspace': stop(); if (s.page === 'composition') break; if (s.selection.length) attempt(() => dispatch('delete_clips', { ripple: !e.shiftKey })); else if (s.inOut) attempt(() => { dispatch('delete_ranges', { ranges: [s.inOut] }); set({ inOut: null }) }); break; case 'escape': set({ selection: [], overlay: 'none', tool: 'select', compare: null, picks: [], ghost: null }); break
    default: if (/^[1-6]$/.test(k)) set({ page: PAGES[+k - 1][0], space: 'studio', overlay: 'none' })
  }
}
export function App() {
  const s = useUI('project', 'saved', 'past', 'future', 'page', 'jobs', 'finder', 'toast', 'settings', 'boot', 'space'), todo = useStore(s => s.project.film?.proposals?.filter(p => p.state === 'ouverte').length ?? 0), [over, setOver] = useState(false), menu = useMenu(); useEffect(() => { boot(); const up = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'v') talk(false) }, bl = () => talk(false); addEventListener('keydown', keys); addEventListener('keyup', up); addEventListener('blur', bl); return () => { removeEventListener('keydown', keys); removeEventListener('keyup', up); removeEventListener('blur', bl) } }, [])
  useEffect(() => { if (!s.toast) return; const t = setTimeout(() => { if (get().toast === s.toast) set({ toast: null }) }, s.toast.bad ? 7000 : 2600); return () => clearTimeout(t) }, [s.toast]); const prep = Object.values(s.jobs).filter(j => j.state === 'run'), safe = useSafe(), neu = () => attempt(async () => { await shelter(); load({ project: newProject('Sans titre'), file: null }) })
  const files = (e: React.MouseEvent) => { const r = e.currentTarget.getBoundingClientRect(); menu.open({ clientX: r.left, clientY: r.bottom + 4 }, [{ label: 'Nouveau projet', onClick: neu }, { label: 'Ouvrir', hint: `${MOD} O`, onClick: () => attempt(() => open()) }, { label: 'Enregistrer', hint: `${MOD} S`, onClick: () => attempt(() => save()) }, { label: 'Enregistrer sous', onClick: () => attempt(() => save(true)) }, { label: 'Versions', onClick: () => set({ dialog: 'versions' }) }, { label: 'Récupérer un projet', onClick: () => set({ dialog: 'copies' }) }, { sep: true, label: '' }, { label: 'Exporter le projet complet', onClick: sendAll }, { label: 'Ouvrir un projet complet', onClick: openAll }, ...((s.settings.recent ?? []) as string[]).slice(0, 6).flatMap((f, i) => [...(i ? [] : [{ sep: true, label: '' }]), { label: f.split(/[\\/]/).pop()!.replace(/\.contrechamp$/, ''), onClick: () => { attempt(() => open(f)) } }])]) }
  return <div className={`app ${s.space === 'studio' ? s.page : s.space} ${s.boot?.platform ?? ''}`} onDragEnter={e => { if (e.dataTransfer.types.includes('Files')) setOver(true) }} onDragOver={e => e.preventDefault()} onDrop={async e => { e.preventDefault(); setOver(false); if ((e.target as HTMLElement).closest('.tl-cv')) return; const p = [...e.dataTransfer.files].map(f => native.pathOf(f)).filter(Boolean); const pr = p.find(x => /\.contrechamp$/i.test(x)); const zip = p.find(x => /\.contrechamp\.zip$/i.test(x)), web = p.filter(x => /\.(zip|html?)$/i.test(x)); if (pr) attempt(() => open(pr)); else if (zip) attempt(() => openPack(zip)); else if (web.length) attempt(async () => { for (const f of web) await bring(f); const l = p.filter(x => !web.includes(x)); if (l.length) await importPaths(l) }); else if (p.some(x => CUTS.test(x))) attempt(async () => { const l = p.filter(x => !CUTS.test(x)); if (l.length) await importPaths(l); for (const f of p.filter(x => CUTS.test(x))) toast(said(await conform(f))) }); else if (p.length) attempt(() => importPaths(p)) }}>
    <header className="top"><button type="button" className="proj" onClick={files} aria-haspopup="menu"><b>{s.project.name}</b>{s.project !== s.saved && <i aria-label="Modifications non enregistrées" />}</button>{safe.error && <button type="button" className="unsafe" title={safe.error} onClick={() => attempt(() => save(true))}>Copies de secours arrêtées</button>}<IconBtn icon={Undo2} label={s.past.length ? `Annuler : ${s.past[s.past.length - 1].label}` : 'Annuler'} hint={`${MOD} Z`} disabled={!s.past.length} onClick={() => undo()} /><IconBtn icon={Redo2} label={s.future.length ? `Rétablir : ${s.future[0].label}` : 'Rétablir'} disabled={!s.future.length} onClick={() => redo()} /><span className="grow" />
      <nav className="spaces" aria-label="Espaces">{SPACES.map(([p, l]) => <button type="button" key={p} aria-current={p === s.space ? 'page' : undefined} className={p === s.space ? 'on' : ''} onClick={() => set({ space: p })}>{l}{p === 'decisions' && todo > 0 && <b className="count">{todo}</b>}</button>)}</nav>{s.space === 'studio' && <nav aria-label="Pages">{PAGES.map(([p, l], i) => <button type="button" key={p} aria-current={p === s.page ? 'page' : undefined} className={p === s.page ? 'on' : ''} title={`${l}  (${i + 1})`} onClick={() => set({ page: p, overlay: 'none' })}>{l}</button>)}</nav>}<span className="grow" />{prep.length > 0 && <span className="prep" title={prep.map(j => `${j.label} ${j.message}`).join('\n')}><i style={{ width: `${prep.reduce((a, j) => a + j.progress, 0) / prep.length * 100}%` }} />{prep.length > 1 ? `${prep.length} tâches` : prep[0].label}</span>}<IconBtn icon={Search} label="Rechercher un fichier" hint={`${MOD} F`} on={s.finder.open} onClick={() => s.finder.open ? set({ finder: { open: false, n: s.finder.n } }) : finder()} /><IconBtn icon={Settings2} label="Réglages" onClick={() => set({ dialog: 'settings' })} /></header>
    <Talk /><Viewer />{s.space === 'film' ? <FilmSide /> : s.space === 'decisions' ? <Decisions /> : s.page === 'etalonnage' ? <Scopes /> : <Side />}{s.finder.open && <Finder />}{s.space === 'film' ? <Boards /> : s.space !== 'studio' ? <Timeline /> : s.page === 'etalonnage' ? <GradeDeck /> : s.page === 'composition' ? <GraphDeck /> : <Timeline />}<Dialogs />{menu.node}<GoTo /><Numbers /><Help /><Rec />{over && <div className="over" onDragLeave={() => setOver(false)}><p>Déposez pour importer</p></div>}{s.toast && <div className={`toast ${s.toast.bad ? 'bad' : ''}`} role={s.toast.bad ? 'alert' : 'status'}>{s.toast.text}</div>}</div>
}
