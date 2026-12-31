import { expect, test } from 'vitest'
import { paced, wish } from '../src/core/ask'
import { soundWord, tuneful, tuneWords } from '../src/core/sounds'
const now = new Date(2026, 11, 31, 14), d = (y: number, m: number, j = 1) => new Date(y, m, j).getTime(), w = (q: string) => wish(q, now)
test('une demande combinée devient des filtres, le reste décrit la scène', () => {
  expect(w('vidéos verticales de la mer cet été de plus de dix secondes')).toMatchObject({ text: 'mer', kind: ['video'], shape: 'vertical', min_duration: 10, after: d(2026, 5), before: d(2026, 8) })
  expect(w('interview de Zoé en juillet 2025 en 4K')).toMatchObject({ text: 'interview de Zoé', min_height: 2000, after: d(2025, 6), before: d(2025, 7) })
  expect(w('trouve-moi une vidéo où on voit un vélo rouge')).toMatchObject({ text: 'un vélo rouge', kind: ['video'] }); expect(w('rushes tournés hier')).toMatchObject({ text: '', after: d(2026, 11, 30), before: d(2026, 11, 31) })
  expect(w('photos de moins de 3 min')).toMatchObject({ max_duration: 180, kind: ['image'] })
})
test('un mot de la scène n’est jamais pris pour un filtre', () => { for (const q of ['un homme prend une photo', 'portrait de femme', 'un mur vertical de briques', 'coucher de soleil', 'IMG_2041', 'film super 8', 'chien qui court', '"le jour où" -papa']) { const r = w(q); expect(r.said, q).toEqual([]); expect(r.text).toBe(q) } })
test('musique : allure, ambiance et nombre de battements', () => {
  expect(w('techno à 128 bpm')).toMatchObject({ text: 'techno', music: true, bpm: [125, 131] }); expect(w('morceau entre 90 et 100 bpm triste')).toMatchObject({ bpm: [90, 100], kind: ['audio'], music: true }); expect(w('musique calme au piano')).toMatchObject({ force: 'calme', music: true }); expect(w('jazz rapide et énergique')).toMatchObject({ pace: 'rapide', force: 'fort' }); expect(w('coup de feu').music).toBeUndefined()
  expect(paced(120, [118, 124])).toBe(1); expect(paced(60, [118, 124])).toBeCloseTo(0.7); expect(paced(90, [118, 124])).toBe(0)
})
test('mots de musique traduits un à un, bruitages laissés à leur vocabulaire', () => { expect(tuneWords('piano triste et lent')).toBe('sad slow piano'); expect(tuneWords('musique angoissante pour un film d’horreur')).toBe('tense dark cinematic horror'); expect(tuneWords('piano sans batterie')).toBeUndefined(); expect(tuneWords('chien qui aboie')).toBeUndefined(); expect(tuneful('voix de femme mélancolique')).toBe(true); expect(tuneful('chien qui aboie')).toBe(false); expect(soundWord('pluie')).toBe('rain'); expect(tuneful('pluie calme')).toBe(false) })
