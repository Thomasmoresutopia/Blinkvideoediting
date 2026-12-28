// Une réplique doit être attestée dans la transcription. Ne jamais inventer
// de timecode, ni choisir une prise sur la seule ressemblance de deux phrases.
import type { Media, Project, Timeline, Transcript, Word } from './types'
import { fpsOf } from './util'
import { z } from 'zod'

export const Line = z.strictObject({
  quote: z.string().trim().min(1).max(1000).describe('Réplique exacte, sans nom de personnage.'),
  media: z.string().min(1).optional().describe('Identifiant du rush imposé. Sinon toutes les prises.'),
  near: z.number().nonnegative().optional().describe('Début source préféré, en secondes.'),
  why: z.string().trim().max(240).optional().describe('Rôle de cette réplique dans le montage.')
})
export const Script = z.strictObject({
  name: z.string().trim().min(1).max(120).default('Prémontage'),
  lines: z.array(Line).min(1).max(200),
  margin: z.number().min(0).max(1).default(0.12).describe('Respiration maximale par côté en secondes.'),
  target: z.number().positive().max(86400).optional().describe('Durée visée, en secondes.')
})
export type ScriptPlan = z.infer<typeof Script>
export type ScriptLine = z.infer<typeof Line>
export interface Take { media: string; from: number; to: number; start: number; frames: number; text: string }
export interface Match { line: ScriptLine; takes: Take[]; total: number }
export interface Draft { plan: ScriptPlan; agent?: boolean; choices?: Map<ScriptLine, string>; subtitles?: boolean; markers?: boolean }

// Conserver les limites des mots horodatés. « l'été » ne doit pas permettre
// d'extraire « été » seul quand le modèle n'a fourni qu'un temps.
const tokens = (s: string) => s.normalize('NFD').toLowerCase().replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? []
type Unit = { key: string; word: Word; first: boolean; last: boolean }
function index(t: Transcript) {
  const units: Unit[] = [], at = new Map<string, number[]>()
  for (const segment of t.segments) for (const word of segment.words) {
    const keys = tokens(word.w)
    keys.forEach((key, j) => {
      if (!j) {
        const positions = at.get(key) ?? []
        positions.push(units.length)
        at.set(key, positions)
      }
      units.push({ key, word, first: !j, last: j === keys.length - 1 })
    })
  }
  return { units, at }
}
const cache = new WeakMap<Transcript, ReturnType<typeof index>>()
function locate(m: Media, keys: string[], margin: number, fps: number, add: (t: Take) => void) {
  if (!m.transcript || m.status === 'error' || m.error || !m.hasAudio || !keys.length || !(m.duration > 0)) return
  const idx = cache.get(m.transcript) ?? index(m.transcript)
  cache.set(m.transcript, idx)
  const { units, at } = idx
  for (const i of at.get(keys[0]) ?? []) {
    const j = i + keys.length - 1
    if (!units[j]?.last || !keys.every((k, n) => units[i + n].key === k)) continue
    const a = units[i].word, b = units[j].word, from = a.t, to = b.t + b.d
    const words = units.slice(i, j + 1).filter(u => u.first).map(u => u.word)
    if (!words.every((w, n) => Number.isFinite(w.t + w.d) && w.d > 0 && w.t >= 0 &&
      (!n || w.t >= words[n - 1].t && w.t - words[n - 1].t - words[n - 1].d <= 2))) continue
    if (!(to > from && to <= m.duration + 0.001)) continue
    // Partager le silence avec le mot voisin, y compris si deux répliques se suivent.
    const prev = units[i - 1]?.word, next = units[j + 1]?.word
    const left = prev ? Math.max(0, (from - prev.t - prev.d) / 2) : from
    const right = next ? Math.max(0, (next.t - to) / 2) : m.duration - to
    const max = Math.floor(m.duration * fps + 1e-6)
    const end = Math.min(max, Math.ceil((to + Math.min(margin, right)) * fps - 1e-6))
    const start = Math.max(0, Math.min(end - 1, Math.floor((from - Math.min(margin, left)) * fps + 1e-6)))
    if (end <= start || from >= end / fps) continue
    add({ media: m.id, from, to, start, frames: end - start, text: words.map(w => w.w.trim()).join(' ') })
  }
}

export function matchScript(p: Project, tl: Timeline, plan: ScriptPlan): Match[] {
  const fps = fpsOf(tl), all = Object.values(p.media)
  return plan.lines.map(line => {
    const keys = tokens(line.quote), takes: Take[] = []
    let total = 0
    const distance = (t: Take) => line.near === undefined ? 0 : Math.abs(t.from - line.near)
    for (const m of all) if (!line.media || m.id === line.media) locate(m, keys, plan.margin, fps, t => {
      total++
      if (takes.length === 30 && distance(t) >= distance(takes[29])) return
      const k = takes.findIndex(x => distance(x) > distance(t))
      takes.splice(k < 0 ? takes.length : k, 0, t)
      if (takes.length > 30) takes.pop()
    })
    return { line, takes, total }
  })
}

// Contrôle partagé entre le dialogue et la commande. Refuser une reprise
// involontaire de la même parole, même si les deux extraits sont éloignés.
export function conflicts(takes: (Take | undefined)[]) {
  const bad = new Set<number>()
  takes.forEach((t, i) => {
    if (!t) { bad.add(i); return }
    for (let j = 0; j < i; j++) {
      const o = takes[j]
      if (o && o.media === t.media && Math.min(t.to, o.to) - Math.max(t.from, o.from) > 0.001) {
        bad.add(j); bad.add(i)
      }
    }
  })
  return bad
}
