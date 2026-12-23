// Transcription : ce que le modèle invente sur la musique ne doit pas arriver dans les sous-titres.
import { expect, test } from 'vitest'
import { unloop, voiced } from '../electron/speech'
const W = (t: string, at = 0) => t.split(' ').map((w, i) => ({ w: ' ' + w, t: at + i * 0.3, d: 0.25 }))
test('une boucle est réduite à un mot, une vraie répétition est gardée', () => { expect(unloop(W(Array(20).fill('Huh?').join(' ')))).toHaveLength(1); expect(unloop(W('No, no, no, no, Frank, wait, wait, wait.'))).toHaveLength(8) })
test('une phrase sans voix est écartée, une phrase en partie couverte est gardée entière', () => { const v = new Float32Array(100); expect(voiced(W('Thank you very much'), v, 0)).toBe(false); v.fill(0.9, 0, 14); expect(voiced(W('Oh, come on'), v, 0)).toBe(true); expect(voiced(W('Oh, come on'), null, 0)).toBe(true) })
