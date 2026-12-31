// Transcrire un rush : le même geste pour les boutons, pour l'agent et pour la lecture de fond.
import type { Transcript } from '../core/types'
import { callUntil } from './native'
import { get, resource, unmarked } from './store'

/** Une transcription dure des minutes : la redemander pendant le calcul attend la même au lieu d'en lancer une seconde. */
const hearing = new Map<string, Promise<Transcript>>(), bad = (m: string): never => { throw new Error(m) }
export async function transcribe(id: string, language?: string, force = false, signal?: AbortSignal, quiet = false): Promise<Transcript> {
  const k = JSON.stringify([get().project.id, id, language]), on = hearing.get(k)
  // La lecture de fond peut s'arrêter pour ses propres raisons ; celui qui attendait son résultat reprend alors le travail.
  if (on) try { return await on } catch (e: any) { if (signal?.aborted || !/Annulé/.test(e.message)) throw e; return transcribe(id, language, force, signal, quiet) }
  const t = hear(id, language, force, signal, quiet).finally(() => hearing.delete(k)); hearing.set(k, t); return t
}
async function hear(id: string, language: string | undefined, force: boolean, signal: AbortSignal | undefined, quiet: boolean): Promise<Transcript> {
  const project = get().project.id, m = get().project.media[id] ?? bad('Média absent.'); if (!m.hasAudio) bad(`${m.name} n’a pas de son.`); if (m.transcript && !force && (language ? m.transcript.language === language : m.transcript.language !== 'auto' /* avant la 3.0, la langue n'était pas reconnue et la parole pouvait revenir traduite */ || !m.transcript.segments.length)) return m.transcript
  const t = await callUntil<Transcript>(signal, 'ai.transcribe', m, language, force, quiet); (quiet ? unmarked : (f: () => void) => f())(() => resource(p => { if (p.id !== project || p.media[m.id]?.path !== m.path) bad('Le rush a changé pendant la transcription.'); p.media[m.id].transcript = t })); return t
}
