import { describe, expect, it } from 'vitest'
import { newProject } from '../src/core/commands'
import { active } from '../src/core/util'
import { edgePull, fitTo, hold, least, places, reveal, whole, zoomAt } from '../src/core/view'

describe('vue de la timeline', () => {
  const W = 1000, D = 10000
  it('garde sous le pointeur l’image qu’on zoome', () => { const v = { x0: 2000, z: 1 }, n = zoomAt(v, 2, 400, W, D); expect(n.z).toBe(2); expect((2400 - n.x0) * n.z).toBeCloseTo(400) })
  it('ne dézoome pas au-delà du film et ne le perd pas de vue', () => { let v = { x0: 9000, z: 1 }; for (let i = 0; i < 40; i++) v = zoomAt(v, 0.5, 500, W, D); expect(v.z).toBe(least(W, D)); expect(v.x0).toBe(hold(v.x0, v.z, W, D)); expect(hold(1e9, 1, W, D)).toBe(D - 500); expect(hold(-5, 1, W, D)).toBe(0) })
  it('cadre un passage en entier', () => { const v = fitTo(4000, 4200, W, D); expect(v.x0).toBeLessThan(4000); expect((4200 - v.x0) * v.z).toBeLessThan(W); expect(200 * v.z).toBeCloseTo(800) })
  it('ne bouge que si l’image sort de la vue', () => {
    const v = { x0: 1000, z: 1 }; expect(reveal(v, 1500, W)).toBeNull(); expect(reveal(v, 1000, W)).toBeNull()
    expect(reveal(v, 2001, W)).toBeCloseTo(1851); expect(reveal(v, 999, W)).toBeCloseTo(149); expect(reveal(v, 8000, W)).toBe(7500)
  })
  it('tire la vue au bord, seulement vers lui', () => { expect(edgePull(5, W, 20)).toBe(0); expect(edgePull(5, W, -20)).toBeLessThan(0); expect(edgePull(W + 40, W, 20)).toBe(28); expect(edgePull(500, W, 20)).toBe(0) })
  it('tient un film entier, même vide', () => { expect(whole(W, 0)).toBe(4); expect(D * whole(W, D)).toBeCloseTo(W - 60) })
})
describe('aller à un endroit', () => {
  const p = newProject('Essai'), tl = active(p), v = tl.tracks[0].id, C = (id: string, name: string, start: number, x = {}) => { tl.clips[id] = { id, kind: 'media', track: v, name, start, dur: 50, in: 0, ...x } as any }
  C('a', 'Plage au matin', 0); C('b', 'Entretien Léa', 50); C('c', 'Plage le soir', 100); C('t', 'Titre', 150, { kind: 'title', title: { text: 'La mer\nmonte' } }); tl.markers.push({ id: 'm2', t: 120, text: 'Fin' }, { id: 'm1', t: 60, text: 'Léa rit' })
  const go = (q: string) => places(tl, q)
  it('lit un numéro de plan', () => { for (const q of ['2', 'plan 2', 'Plan 2', 'au plan 2', 'n°2']) expect(go(q)[0]).toMatchObject({ kind: 'plan', clip: 'b', n: 2, at: 50 }); expect(go('99')).toEqual([]) })
  it('lit un temps, borné au film', () => { for (const q of ['0:02', '2s', '2 s', '00:00:02:00', '00:00:02']) expect(go(q)[0], q).toMatchObject({ kind: 'temps', at: 50 }); expect(go('1 min 20')[0].at).toBe(200); expect(go('0:01:05')[0].kind).toBe('temps') })
  it('cherche sans accents ni ordre', () => { expect(go('lea').map(x => x.at)).toEqual([60, 50]); expect(go('soir plage').map(x => x.clip)).toEqual(['c']); expect(go('mer monte')[0]).toMatchObject({ kind: 'titre', at: 150 }); expect(go('zèbre')).toEqual([]) })
  it('liste repères puis plans, dans l’ordre', () => { expect(go('').map(x => x.at)).toEqual([60, 120, 0, 50, 100]); expect(places(tl, '', 2)).toHaveLength(2) })
})
