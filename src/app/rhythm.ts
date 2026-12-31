// Repérer les temps d'une musique : le même geste pour le menu et pour l'agent.
import { callUntil } from './native'
import { get, resource, unmarked } from './store'
import type { Rhythm } from '../core/types'

const asked = new Map<string, Promise<Rhythm>>()
export function findBeats(id: string, again = false, signal?: AbortSignal, quiet = false): Promise<Rhythm> {
  const m = get().project.media[id]; if (!m) return Promise.reject(new Error(`Média inconnu : ${id}.`)); if (!m.hasAudio) return Promise.reject(new Error(`${m.name} n’a pas de son.`)); if (m.rhythm && !again) return Promise.resolve(m.rhythm)
  const project = get().project.id, k = project + id, p = asked.get(k) ?? callUntil<Rhythm>(signal, 'audio.beats', m).then(r => { if (get().project.id === project) (quiet ? unmarked : (f: () => void) => f())(() => resource(p => { if (p.media[id]?.path === m.path) p.media[id].rhythm = r })); return r }).finally(() => asked.delete(k)); asked.set(k, p); return p
}
