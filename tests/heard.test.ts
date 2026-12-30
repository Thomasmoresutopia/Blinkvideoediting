import { expect, it } from 'vitest'
import { newProject } from '../src/core/commands'
import { heard, sameWord } from '../src/core/takes'
const film = (l: string[]) => { const p = newProject('x'); p.media.e = { id: 'e', name: 'e.mp4', kind: 'video', transcript: { lang: 'fr', segments: l.map((text, i) => ({ t: i * 5, d: 4, text, words: [] })) } } as any; return p }
const L = ['Je me souviens d’un facteur qui apportait des journaux quand la mer le permettait.', 'Le jour où l’amère a emporté la passerelle, j’ai compris que je ne quitterais jamais ce phare.', 'Mon père disait que le bois ne pardonne jamais.', 'On se lève avec la marée, pas avec le soleil.', 'Il fallait graisser les engrenages avant l’arrivée du bateau.']
it('compare des mots, pas des bouts de mots', () => { expect(sameWord('jour', 'journaux')).toBe(0); expect(sameWord('mer', 'permettait')).toBe(0); expect(sameWord('passerelle', 'passerelles')).toBeGreaterThan(0.9); expect(sameWord('emporte', 'emportee')).toBeGreaterThan(0.9); expect(sameWord('engrenage', 'engrenages')).toBeGreaterThan(0.9) })
it('retrouve la phrase malgré une transcription imparfaite', () => { const r = heard(film(L), 'le jour où la mer a emporté la passerelle'); expect(r[0].text).toContain('passerelle'); expect(r.some(h => /facteur/.test(h.text))).toBe(false) })
it('un mot de la demande jamais prononcé n’empêche pas de trouver', () => { expect(heard(film(L), 'Trouve quand elle parle de son père')[0].text).toContain('père'); expect(heard(film(L), 'volcan islandais')).toEqual([]) })
