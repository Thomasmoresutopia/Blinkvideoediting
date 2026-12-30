// À qui parle-t-on, et de quoi ? Décide du sort d'une phrase entendue. Aucun effet ici : ces règles s'essaient seules.
import { answer, called, corrects, empty, match, type Hit } from './grammar'
export interface Scene {
  /** Touche ou bouton tenu : la phrase s'adresse forcément à l'application. */ held: boolean
  /** Réglage « répondre à toute phrase ». */ always: boolean
  /** La conversation est restée ouverte après le dernier échange. */ open: boolean
  playing: boolean; busy: boolean; speaking: boolean; /** Prise de voix en cours : tout ce qui se dit est du texte, sauf « stop ». */ recording?: boolean
  /** Question posée à voix haute, en attente d'une réponse. */ asking: 'permission' | 'spend' | 'consent' | null
  /** Ce que la voix de l'application vient de dire : son écho dans le micro n'est pas un ordre. */ said?: string
}
export type Act = { do: 'none' } | { do: 'wake' } | { do: 'order'; hit: Hit; text: string } | { do: 'answer'; yes?: boolean; pick?: number } | { do: 'correct' | 'ask'; text: string } | { do: 'unaddressed'; text: string }
const URGENT = new Set(['stop', 'hush', 'sleep', 'unfull']), words = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]{3,}/g) ?? []
export function echo(text: string, said?: string) { if (!said) return false; const w = words(text), v = new Set(words(said)); return w.length >= 2 && w.filter(x => v.has(x)).length / w.length >= 0.7 }
export function decide(text: string, s: Scene): Act {
  if (s.recording) return /(?:^|[\s.!?…,])(?:stop|coupez|terminé|fin de (?:la )?prise|(?:contre-?champ|contrechamp)[ ,.]+(?:stop|arrête|coupe))[ .!…]*$/i.test(text) ? { do: 'order', hit: { id: 'stop', m: ['stop'] as any }, text: 'stop' } : { do: 'none' }
  const c = called(text, s.playing), stop = s.playing && !c.on ? text.match(/(?:^|[.!?…,] *)((?:stop|pause|arrête)(?: toi| tout)?)[ .!…]*$/i)?.[1] : undefined; if (stop) c.rest = stop; const hit = c.rest ? match(c.rest) : null
  if (!c.on && !s.held && s.speaking && echo(text, s.said)) return { do: 'none' }
  // Pendant la lecture, les personnages du film parlent aussi : seuls l'appel et l'arrêt comptent.
  const me = s.held || c.on || !s.playing && (s.always || s.open); if (!c.rest) return c.on ? { do: 'wake' } : { do: 'none' }
  // Un accord engage : il faut être sûr qu'il nous est adressé, et que ce n'est pas notre propre voix qui revient.
  if (s.asking && (me || !s.playing)) { const a = answer(c.rest); if (a === 'yes' && (!me || !s.held && !c.on && s.speaking && echo('oui oui', s.said))) return { do: 'unaddressed', text: c.rest }; if (a === 'yes') return { do: 'answer', yes: true }; if (a === 'no') return { do: 'answer', yes: false }; if (typeof a === 'number' && me && s.asking === 'permission') return { do: 'answer', pick: a } }
  if (hit && (me || URGENT.has(hit.id) && (s.playing || s.busy || s.speaking))) return { do: 'order', hit, text: c.rest }
  if (!me) return { do: 'unaddressed', text: c.rest }
  if (!s.held && !c.on && empty(c.rest)) return { do: 'none' }
  if (/^\W*\p{L}{1,3}\W*$/u.test(c.rest)) return c.on ? { do: 'wake' } : { do: 'none' } // une syllabe perdue n'est pas une demande
  if (s.busy && corrects(c.rest)) return { do: 'correct', text: c.rest }
  return { do: 'ask', text: c.rest }
}
