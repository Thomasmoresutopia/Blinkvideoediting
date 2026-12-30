// Copies de secours : faites en silence tant que tout va bien, signalées clairement dès qu'une écriture échoue.
import { create } from 'zustand'
import type { Project } from '../core/types'
import { call } from './native'
import { dirty, get, load, set, tlOf, toast, useStore } from './store'

export interface Copy { id: string; at: number; name: string; clips: number; media: number; bytes: number; file?: string }
/** Dernière copie faite, ou panne en cours. */
export const useSafe = create<{ at: number; error: string }>(() => ({ at: 0, error: '' }))
const filled = (p: Project) => Object.keys(p.media).length > 0 || Object.values(p.timelines).some(t => Object.keys(t.clips).length > 0)
let last: Project | null = null, busy = false, again = false, /** Durée de la dernière copie, en ms. */ took = 0
/** Met le projet ouvert à l'abri. Une panne reste affichée jusqu'à la première copie réussie. */
export async function backup(force = false): Promise<boolean> {
  const s = get(); if (!force && s.project === last || !filled(s.project)) return !useSafe.getState().error
  if (busy) { again = true; return !useSafe.getState().error } busy = true
  try { const t = performance.now(), r = await call<{ at: number }>('project.autosave', s.project, s.file ?? undefined); took = performance.now() - t; last = s.project; if (useSafe.getState().error) toast('Les copies de secours fonctionnent de nouveau.'); useSafe.setState({ at: r.at, error: '' }); return true }
  catch (e: any) { if (!useSafe.getState().error) toast(e.message, true); useSafe.setState({ error: e.message }); return false }
  finally { busy = false; if (again) { again = false; void backup() } }
}
/** Avant de quitter un projet pour un autre : rien ne se perd, même jamais enregistré. */
export async function shelter() { const s = get(); if (!dirty(s) || !filled(s.project)) return; const name = s.project.name; if (!await backup(true)) throw new Error(`${useSafe.getState().error} Le projet ouvert reste à l’écran.`); toast(`« ${name} » est gardé dans Récupérer un projet.`) }
/** Une copie part deux secondes après le premier geste non gardé, même si le travail continue. Un très gros projet espace ses copies pour ne jamais gêner la main. */
export const watchBackups = () => { let t = 0, seen = get().project; const soon = () => { if (t) return; t = window.setTimeout(async () => { t = 0; await backup() }, Math.max(2000, took * 20)) }; useStore.subscribe(s => { if (s.project !== seen) { seen = s.project; soon() } }); return setInterval(() => { void backup() }, 8000) }
export const kept = () => call<Copy[]>('project.kept')
export const copiesOf = (id = get().project.id) => call<Copy[]>('project.copies', id)
/** Rouvre une copie. Elle n'a pas de fichier : l'enregistrer demande un nom, l'original n'est jamais écrasé. */
export async function reopen(id: string) { await shelter(); const r = await call<any>('project.copy', id); load(r); set({ saved: null }); return { project: r.project.name, clips: Object.keys(tlOf().clips).length, notes: r.notes as string[], missing: r.missing?.length ?? 0 } }
/** Fermeture : enregistre, et ne ferme jamais sur un échec sans la décision de l'utilisateur. */
export async function closing(done: () => void, hold: () => void) {
  for (let first = true; ; first = false) {
    const s = get(); let why = ''; if (filled(s.project)) try { if (s.file && dirty(s)) { await call('project.save', s.project, s.file); set({ saved: s.project }) } else { await call('project.autosave', s.project, s.file ?? undefined) } } catch (e: any) { why = e.message }
    if (!why) return done(); if (first) hold(); const n = await call<number>('dialog.unsaved', why); if (n === 1) return; if (n === 2) return done()
  }
}
