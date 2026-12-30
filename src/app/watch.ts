// Veille : relit le montage quand il change, sans rien envoyer ni rien modifier. Chaque famille de remarques se coupe.
import type { Check } from '../core/film'
import { FAMILIES, fresh, keyOf, verify } from '../core/verify'
import { film, mem, useJudge } from './proposals'
import { get, set, useStore } from './store'

let timer: ReturnType<typeof setTimeout> | undefined, cost = 0
export const watching = () => get().settings.watch !== false
/** Remarques de l'instant, sans celles que l'utilisateur a écartées. */
export function remarks(id?: string): Check[] { const gone = new Set(mem().dismissed ?? []); return verify(get().project, id ?? get().project.active).filter(c => !gone.has(keyOf(c))) }
function look() { if (!watching()) { if (get().remarks.length) set({ remarks: [] }); return } if (get().playing) { timer = setTimeout(look, 1500); return } const t = performance.now(), l = remarks(); cost = performance.now() - t; const a = JSON.stringify(l); if (a !== JSON.stringify(get().remarks)) set({ remarks: l }) }
/** Un long métrage coûte plus cher à relire : la pause s'allonge avec le temps mesuré, pour ne jamais gêner le montage. */
const later = () => { clearTimeout(timer); timer = setTimeout(look, Math.max(700, Math.min(8000, cost * 25))) }
export const lastCost = () => cost
export function startWatch() { useJudge((after, id, _i, before) => fresh(verify(before, id), verify(after, id)).filter(c => c.level !== 'artistique').slice(0, 20)); useStore.subscribe((s, o) => { if (s.project !== o.project || s.settings.watch !== o.settings.watch) later() }); later() }
export const mute = (kind: string, off = true) => { film(m => { const q = new Set(m.quiet ?? []); if (off) q.add(kind); else q.delete(kind); m.quiet = [...q] }) }
export const dismiss = (c: Check) => film(m => { m.dismissed = [...new Set([...(m.dismissed ?? []), keyOf(c)])].slice(-300) })
export { FAMILIES }
