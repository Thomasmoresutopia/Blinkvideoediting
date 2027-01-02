import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { CLOUD, creditsOf, findModel } from '../src/core/catalog'
import { areas, touching } from '../src/core/keep'
import { trickModels, trickOf, TRICKS, trickSay } from '../src/core/tricks'

it('chaque trucage courant a une consigne, et trouve un modèle chez Higgsfield', () => {
  const H = CLOUD.filter(m => m.via === 'higgsfield'); for (const t of TRICKS) { const s = trickSay(t, 'a red lantern'); expect(s).toContain(t.id === 'nuit' ? 'night' : 'a red lantern'); expect(s).toContain('Same framing'); expect(trickModels(t, H, { seconds: 5 })[0]?.id, t.id).toMatch(/^higgsfield:/) } expect(TRICKS[0].id).toBe('fond'); expect(trickModels(trickOf('fond')!, CLOUD, { seconds: 5 }).map(m => m.id)).toContain('beeble:switchx'); expect(trickModels(trickOf('fond')!, H, { seconds: 5 }).map(m => m.id)).not.toContain('higgsfield:relight')
  expect(new Set(TRICKS.map(t => t.id)).size).toBe(TRICKS.length); expect(() => trickSay(trickOf('ciel')!, ' ')).toThrow('Décris'); expect(trickSay(trickOf('nuit')!, '')).toContain('moonlight')
})
it('le modèle proposé accepte la durée, le détourage et l’image', () => {
  const ids = (t: string, o: any) => trickModels(trickOf(t)!, CLOUD, o).map(m => m.id)
  expect(ids('remplacer', { seconds: 20 })).not.toContain('wan:videoedit'); expect(ids('remplacer', { seconds: 5 })).not.toContain('higgsfield:swap'); expect(ids('remplacer', { seconds: 5, images: 1 })).toContain('higgsfield:swap'); expect(ids('remplacer', { seconds: 5, images: 1 })).not.toContain('higgsfield:edit')
  expect(ids('effacer', { seconds: 4 })).not.toContain('bria/bria_video_eraser/erase/mask'); expect(ids('effacer', { seconds: 4, matte: true })).toContain('bria/bria_video_eraser/erase/mask'); expect(ids('ciel', { seconds: 4 })).not.toContain('fal-ai/void-video-inpainting')
})
it('le plafond en crédits suit le devis relevé', () => { expect(creditsOf(findModel('higgsfield:magi')!, {}, 4.08)).toBeGreaterThanOrEqual(10.2); expect(creditsOf(findModel('higgsfield:magi')!, {}, 2)).toBe(10); expect(creditsOf(findModel('fal-ai/void-video-inpainting')!, {}, 2)).toBeNull() })
it('un remplaçant plus grand que le détourage est gardé entier, un changement voisin est refusé', () => {
  const w = 40, h = 20, m = new Float32Array(w * h), seed = new Float32Array(w * h); for (let y = 4; y < 12; y++) for (let x = 4; x < 12; x++) m[y * w + x] = 1; for (let y = 12; y < 18; y++) for (let x = 28; x < 36; x++) m[y * w + x] = 1; for (let y = 5; y < 9; y++) for (let x = 5; x < 9; x++) seed[y * w + x] = 1
  const t = touching(m, seed, w, h, 6); expect(t.reduce((a, b) => a + b)).toBe(64); expect(t[14 * w + 30]).toBe(0); expect(touching(m, seed, w, h, 1).reduce((a, b) => a + b)).toBeLessThan(64)
  expect(areas(m, w, h).map(a => a.where)).toEqual(['à gauche', 'en bas à droite'])
})
it('le guide parle du menu de trucages', () => expect(readFileSync(new URL('../electron/guide.ts', import.meta.url), 'utf8')).toContain('make_vfx'))
