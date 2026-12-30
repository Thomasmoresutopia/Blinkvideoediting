// Lecture prudente d'un projet : ancienne version, champ absent, plan sans piste. Ce qui se répare est réparé et dit ; ce qui vient d'une version plus récente est refusé.
import { invariants } from './ops'
import type { Project, Timeline } from './types'
import { clipEnd, speedOf, toSec } from './util'

export interface Healed { project: Project; notes: string[] }
const obj = (x: any) => !!x && typeof x === 'object' && !Array.isArray(x), fin = (x: any) => typeof x === 'number' && Number.isFinite(x), some = (n: number, one: string, many: string) => n > 1 ? `${n} ${many}` : `${n} ${one}`
export function heal(raw: any): Healed {
  if (!obj(raw) || !obj(raw.timelines)) throw new Error('Ce fichier n’est pas un projet Contrechamp.')
  if (raw.v !== 1) throw new Error(raw.v > 1 ? 'Ce projet vient d’une version plus récente de Contrechamp. Mettez l’application à jour pour l’ouvrir.' : 'Ce fichier n’est pas un projet Contrechamp.')
  const p = raw as Project, notes: string[] = []
  for (const k of ['media', 'mattes', 'trackers', 'shaders'] as const) if (!obj(p[k])) (p as any)[k] = {}
  if (!Array.isArray(p.looks)) p.looks = []; if (typeof p.name !== 'string' || !p.name) p.name = 'Sans titre'; if (typeof p.id !== 'string' || !/^[\w-]{1,80}$/.test(p.id)) p.id = 'p' + Date.now().toString(36)
  for (const [i, t] of Object.entries(p.timelines)) if (!obj(t) || !Array.isArray(t.tracks) || !obj(t.clips)) { delete p.timelines[i]; notes.push('Une timeline illisible a été écartée.') } else fix(p, t, notes)
  const l = Object.keys(p.timelines); if (!l.length) throw new Error('Ce projet ne contient plus aucune timeline lisible.'); if (!p.timelines[p.active]) { p.active = l[0]; notes.push('La timeline ouverte n’existait plus : une autre a été ouverte.') }
  for (const t of Object.values(p.timelines)) for (const x of invariants(p, t)) if (notes.length < 12 && !x.startsWith('Hors source')) notes.push(`${t.name} : ${x}`)
  return { project: p, notes }
}
function fix(p: Project, t: Timeline, notes: string[]) {
  if (!Array.isArray(t.markers)) t.markers = []; if (!Array.isArray(t.fps) || !(t.fps[0] > 0) || !(t.fps[1] > 0)) { t.fps = [25, 1]; notes.push(`${t.name} : cadence illisible, ramenée à 25 images par seconde.`) }
  const tr = new Set(t.tracks.map(x => x.id)); let lost = 0, orphan = 0
  for (const [i, c] of Object.entries(t.clips)) {
    if (!obj(c) || !tr.has(c.track) || !fin(c.start) || !fin(c.dur) || c.dur < 1 || !fin(c.in)) { delete t.clips[i]; lost++; continue } if (c.id !== i) c.id = i
    if (c.media && !p.media[c.media] || c.nest && !p.timelines[c.nest]) { delete t.clips[i]; orphan++ }
  }
  // Deux plans qui se chevauchent : le premier garde sa place, le second commence après lui.
  let over = 0; for (const k of tr) { const l = Object.values(t.clips).filter(c => c.track === k).sort((a, b) => a.start - b.start); for (let i = 1; i < l.length; i++) { const e = clipEnd(l[i - 1]); if (l[i].start < e) { const d = e - l[i].start; over++; if (d >= l[i].dur) { delete t.clips[l[i].id]; l.splice(i--, 1) } else { l[i].start += d; l[i].dur -= d; if (l[i].media && speedOf(l[i]) > 0) l[i].in += toSec(t, d) * speedOf(l[i]) } } } }
  if (lost) notes.push(`${t.name} : ${some(lost, 'plan illisible écarté', 'plans illisibles écartés')}.`); if (orphan) notes.push(`${t.name} : ${some(orphan, 'plan sans source écarté', 'plans sans source écartés')}.`); if (over) notes.push(`${t.name} : ${some(over, 'chevauchement corrigé', 'chevauchements corrigés')}.`)
}
