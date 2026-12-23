// Ordres instantanés : compris sur la machine, sans passer par l'agent. Seulement quand la phrase entière est un ordre simple.
import { cancelAgent } from '../agent/session'
import { attempt, current, dispatch, get, jump, play, redo, seek, set, tlOf, undo, undoTurn } from '../app/store'
import { duration, fpsOf } from '../core/util'
const nz = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/\b(s il te plait|stp|merci|alors|ok|bon|euh|allez|vas y|maintenant)\b/g, ' ').replace(/\s+/g, ' ').trim()
const N: Record<string, number> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, quinze: 15, vingt: 20, trente: 30 }
const num = (s?: string) => s ? N[s] ?? (parseInt(s) || 1) : 1
const R: [RegExp, string, (m: RegExpMatchArray) => void][] = [
  [/^(stop|stoppe|pause|arrete(( toi)| la lecture| tout)?|attends|halte)$/, 'Arrêt', () => { play(false); if (get().agent.state === 'busy') cancelAgent() }],
  [/^(play|lecture|lis|joue|lance( la lecture)?|demarre|fais voir|montre moi|on regarde|relance)$/, 'Lecture', () => play(true)],
  [/^(rejoue|depuis le debut|joue depuis le debut|reprends (au|depuis le) debut)$/, 'Lecture depuis le début', () => { seek(0); play(true) }],
  [/^(annule|annuler|defais|reviens en arriere|control z)( ca| tout ca| la derniere (action|chose|modification))?$/, 'Annulé', () => { const s = get(), l = s.past[s.past.length - 1]; if (l?.turn) undoTurn(l.turn); else undo() }],
  [/^(retablis|refais|remets)( ca| le)?$/, 'Rétabli', () => { redo() }],
  [/^coupe( ici| la| le plan)?$/, 'Coupé', () => { attempt(() => dispatch('split', { at: get().playhead, clips: get().selection.length ? get().selection : undefined }, { by: 'voice' })) }],
  [/^(supprime|efface|enleve|vire)( le| ca| ce plan| le plan| cette sequence| la selection)?$/, 'Supprimé', () => { const c = get().selection.length ? get().selection : current() ? [current()!.id] : []; attempt(() => dispatch('delete_clips', { clips: c, ripple: true }, { by: 'voice' })) }],
  [/^(va |retourne |reviens )?(au )?debut$/, 'Début', () => seek(0)], [/^(va |retourne )?(a )?(la )?fin$/, 'Fin', () => seek(duration(tlOf()) - 1)],
  [/^((va )?(au )?plan )?(suivant|d apres)|^prochain plan$/, 'Plan suivant', () => jump(1)], [/^((va )?(au )?plan )?(precedent|d avant)$/, 'Plan précédent', () => jump(-1)],
  [/^(avance|recule)( de)? (\w+) (images?|secondes?)$/, 'Déplacement', m => seek(get().playhead + (m[1] === 'avance' ? 1 : -1) * num(m[3]) * (m[4].startsWith('s') ? Math.round(fpsOf(tlOf())) : 1))],
  [/^(montre )?(l )?avant apres$/, 'Avant / après', () => set(s => ({ compare: s.compare ? null : { mode: 'grade', split: 0.5 } }))],
  [/^(ouvre |va (sur|dans|a) )?(la page |l )?(montage|etalonnage|effets?|son|livraison)$/, 'Page', m => set({ page: (m[4].startsWith('effet') ? 'effets' : m[4]) as any })],
  [/^(plein ecran)$/, 'Plein écran', () => { document.querySelector('.viewer')?.requestFullscreen() }], [/^selectionne (tout|ce plan|le plan)$/, 'Sélection', m => set({ selection: m[1] === 'tout' ? Object.keys(tlOf().clips) : current() ? [current()!.id] : [] })],
]
export function reflex(text: string): string | null { const s = nz(text); if (!s || s.split(' ').length > 8) return null; for (const [r, l, f] of R) { const m = s.match(r); if (m && m[0].length === s.length) { f(m); return l } } return null }
