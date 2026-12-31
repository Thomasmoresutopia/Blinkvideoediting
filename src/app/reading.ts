// Lecture de fond : dès l'import, quand la machine est libre, chaque rush est lu, transcrit et reconnu. L'agent connaît ainsi le projet avant la première demande.
import { create } from 'zustand'
import type { Media } from '../core/types'
import { cardsFor, hearVoices, understand } from './cards'
import { call, callUntil } from './native'
import { get, resource, unmarked, useStore } from './store'
import { transcribe } from './transcripts'

type Step = 'images' | 'paroles' | 'voix' | 'contenu' | 'son' | 'musique'
interface Can { speech: boolean; voices: boolean; content: boolean; battery: boolean; room: boolean }
export const useReading = create<{ /** Ce qui se lit en ce moment. */ now?: { media: string; step: Step }; left: number; why?: string }>(() => ({ left: 0 }))
const tell = useReading.setState, WORD: Record<Step, string> = { images: 'les images', paroles: 'les paroles', voix: 'les voix', contenu: 'le contenu des images', son: 'le son', musique: 'la musique' }
/** Rien ne démarre seul pendant les essais automatiques, sauf si le réglage le demande en toutes lettres. */
export const readingOn = () => { const s = get(); return s.settings.reading !== 'non' && (!s.boot?.mute || s.settings.reading === 'oui') }
export const readingText = () => { const r = useReading.getState(), m = r.now && get().project.media[r.now.media]; return m ? `Lit ${WORD[r.now!.step]} de ${m.name}${r.left > 1 ? `, encore ${r.left - 1} étape${r.left > 2 ? 's' : ''}` : ''}` : r.why ?? '' }
/** Étapes déjà tentées sans succès : un fichier illisible ne revient pas en boucle. */
const failed = new Set<string>()
const music = (m: Media) => m.kind === 'audio' && m.duration >= 20 && m.transcript && m.transcript.segments.reduce((s, x) => s + x.d, 0) < m.duration * 0.15
/** Ce qui reste à lire : d'abord les images de tous les rushes, puis la parole, puis le reste. Les rushes choisis ou montés passent devant. */
export function todo(can: Can): { m: Media; step: Step }[] {
  const s = get(), tl = s.project.timelines[s.project.active], on = new Set(Object.values(tl.clips).map(c => c.media)), first = (m: Media) => s.mediaSel.includes(m.id) ? 0 : on.has(m.id) ? 1 : 2, l = Object.values(s.project.media).filter(m => !m.comp && m.status === 'ready').sort((a, b) => first(a) - first(b)), heavy = !can.battery
  const all = (step: Step, ok: (m: Media) => unknown) => l.filter(ok).map(m => ({ m, step }))
  return [
    ...all('images', m => m.kind !== 'audio' && !cardsFor(m.id)), ...all('son', m => m.kind === 'audio' && !m.analysis),
    ...(heavy && can.speech ? all('paroles', m => m.hasAudio && !m.transcript && !(m.analysis?.loudness && m.analysis.loudness.integrated < -60)) : []), ...(heavy && can.voices ? all('voix', m => m.hasAudio && m.transcript?.segments.length && !m.voices) : []),
    ...(heavy && can.content ? all('contenu', m => m.kind !== 'audio' && cardsFor(m.id)?.some(c => !c.seen)) : []), ...all('musique', m => music(m) && !m.rhythm)
  ].filter(x => !failed.has(get().project.id + x.m.id + x.step))
}
async function one(m: Media, step: Step, signal: AbortSignal) {
  if (step === 'images' || step === 'contenu') { const [r] = await understand([m.id], { content: step === 'contenu', quiet: true }, signal); if (r?.error) throw new Error(r.error); return }
  if (step === 'paroles') { await transcribe(m.id, undefined, false, signal, true); return } if (step === 'voix') { await hearVoices(m, signal, true); return }
  if (step === 'musique') { const { findBeats } = await import('./rhythm'); await findBeats(m.id, false, signal, true); return }
  const a = await callUntil(signal, 'media.analyze', m); unmarked(() => resource(p => { if (p.media[m.id]?.path === m.path) p.media[m.id].analysis = a }))
}
let busy = false, again: any, stop: AbortController | undefined, project = ''
/** Un travail demandé par quelqu'un passe toujours avant. */
const taken = () => { const s = get(); return s.playing || s.agent.state === 'busy' || Object.values(s.jobs).some(j => j.state === 'run') }
async function go() {
  if (busy) return; busy = true; let did = false
  try {
    while (readingOn()) {
      const can = await call<Can>('reading.can').catch(() => null); if (!can) break; if (!can.room) { tell({ now: undefined, left: 0, why: 'Lecture des rushes en pause : le disque est presque plein.' }); return }
      const l = todo(can); if (!l.length) { if (can.battery && todo({ ...can, battery: false }).length) { tell({ now: undefined, left: 0, why: 'La suite de la lecture (paroles, contenu) attend le secteur.' }); plan(60000); return } break } if (taken()) { tell({ now: undefined, left: l.length }); plan(1500); return }
      const { m, step } = l[0], c = stop = new AbortController(), id = get().project.id; tell({ now: { media: m.id, step }, left: l.length, why: undefined }); did = true
      try { await one(get().project.media[m.id] ?? m, step, c.signal) } catch { if (!c.signal.aborted) failed.add(id + m.id + step) } finally { stop = undefined }
      if (!c.signal.aborted && todo(can).some(x => x.m.id === m.id && x.step === step)) failed.add(id + m.id + step)
    }
    tell({ now: undefined, left: 0, why: undefined })
  } finally { busy = false; if (did && !useReading.getState().left) void call('reading.rest').catch(() => {}) }
}
const plan = (ms = 800) => { clearTimeout(again); again = setTimeout(() => void go(), ms) }
/** Suit les imports, l'ouverture d'un projet et le réglage. */
export function watchReading() {
  project = get().project.id; plan(2500)
  useStore.subscribe((s, o) => {
    if (s.project.id !== project) { project = s.project.id; stop?.abort(); plan() } if (s.settings.reading !== o.settings.reading) { if (!readingOn()) stop?.abort(); plan() }
    if (s.project.media !== o.project.media || s.agent.state !== o.agent.state || s.playing !== o.playing) plan(useReading.getState().left ? 1500 : 800)
  })
}
