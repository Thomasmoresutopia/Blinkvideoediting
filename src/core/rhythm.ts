// Les temps d'une musique, ramenés à la timeline, et les coupes qui s'y calent.
import { z } from 'zod'
import type { Kit } from './commands-film'
import * as ops from './ops'
import type { Clip, Project, Rhythm, Timeline } from './types'
import { clipEnd, parseTime, srcTime } from './util'

export type Every = 'temps' | 'deux-temps' | 'mesure' | 'accent'
export const EVERY = ['temps', 'deux-temps', 'mesure', 'accent'] as const
/** Instants de la musique, en secondes du fichier. */
export function pulses(r: Rhythm, every: Every = 'temps') { if (every === 'accent') return r.hits; if (every === 'temps') return r.beats; const b = new Set(r.bars); if (every === 'mesure') return r.beats.filter((_, i) => b.has(i)); const p = (r.bars[0] ?? 0) % 2; return r.beats.filter((_, i) => i % 2 === p) }
/** Les mêmes instants en images de la timeline, pour un plan qui porte la musique : sa coupe et sa vitesse sont suivies. */
export function pulsesOn(tl: Timeline, c: Clip, r: Rhythm, every: Every = 'temps') {
  const o: number[] = [], l = pulses(r, every); if (!l.length) return o; const back = srcTime(tl, c, c.dur) < srcTime(tl, c, 0), T = (f: number) => srcTime(tl, c, f), a = Math.min(T(0), T(c.dur)), b = Math.max(T(0), T(c.dur))
  for (const t of l) { if (t < a - 1e-6 || t >= b) continue; let lo = 0, hi = c.dur; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (T(m) < t !== back) lo = m; else hi = m } o.push(c.start + Math.round(lo)) } return [...new Set(o)].sort((x, y) => x - y)
}
/** Plans qui portent une musique dont les temps sont connus. */
export const musicOf = (p: Project, tl: Timeline) => Object.values(tl.clips).filter(c => c.media && p.media[c.media]?.rhythm?.beats.length && tl.tracks.find(t => t.id === c.track)?.kind === 'audio' && c.on !== false).sort((a, b) => a.start - b.start)
export const beatFrames = (p: Project, tl: Timeline, every: Every = 'temps') => [...new Set(musicOf(p, tl).flatMap(c => pulsesOn(tl, c, p.media[c.media!].rhythm!, every)))].sort((a, b) => a - b)

export function rhythmCommands({ cmd, Time }: Kit) {
  cmd('cut_on_beats', 'Caler les coupes sur la musique', 'Déplace chaque coupe de l’image jusqu’au temps de musique le plus proche, sans changer la durée du film ni l’ordre des plans. every : temps, deux-temps, mesure ou accent. reach : déplacement permis, en images. Les coupes sans temps à portée, ou sans matière dans les rushes, restent en place et sont comptées. find_beats d’abord.', { every: z.enum(EVERY).default('temps'), reach: z.number().int().min(1).max(250).optional(), from: Time.optional(), to: Time.optional(), clips: z.array(z.string()).optional().describe('Seulement les coupes à l’entrée de ces plans') }, (c, a) => {
    const beats = beatFrames(c.p, c.tl, a.every); if (!beats.length) ops.err('Aucun temps connu dans la musique du montage : lance d’abord find_beats sur la musique posée.'); const gap = beats.length > 1 ? [...beats.slice(1).map((b, i) => b - beats[i])].sort((x, y) => x - y)[(beats.length - 1) >> 1] : 12, reach = a.reach ?? Math.max(1, Math.round(gap / 2)), lo = a.from === undefined ? 1 : parseTime(c.tl, a.from), hi = a.to === undefined ? Infinity : parseTime(c.tl, a.to), only = a.clips && new Set(a.clips)
    let moved = 0, already = 0, stuck = 0, far = 0; const used = new Set<number>(), tracks = new Set(c.tl.tracks.filter(t => t.kind === 'video' && !t.lock).map(t => t.id)), l = Object.values(c.tl.clips).filter(x => tracks.has(x.track) && x.start >= lo && x.start < hi && (!only || only.has(x.id)) && x.kind === 'media' && Object.values(c.tl.clips).some(q => q.track === x.track && q.kind === 'media' && clipEnd(q) === x.start)).sort((x, y) => x.start - y.start).map(x => x.id)
    for (const id of l) { const x = c.tl.clips[id], near = beats.filter(b => !used.has(b)).reduce((m, b) => Math.abs(b - x.start) < Math.abs(m - x.start) ? b : m, Infinity), d = near - x.start; if (Math.abs(d) > reach) { far++; continue } used.add(near); if (!d) { already++; continue } const r = ops.trimClip(c.p, c.tl, id, 'start', d, 'roll'); if (r === d) moved++; else { if (r) ops.trimClip(c.p, c.tl, id, 'start', -r, 'roll'); used.delete(near); stuck++ } }
    if (!moved && !already) ops.err(`Aucune coupe calée : ${far} trop loin d’un temps, ${stuck} sans matière dans les rushes.`); return { cuts: l.length, moved, already, too_far: far, no_handles: stuck, reach, bpm: musicOf(c.p, c.tl).map(q => c.p.media[q.media!].rhythm!.bpm) }
  })
}
