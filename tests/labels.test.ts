import { describe, expect, it } from 'vitest'
import { LABELS, labelsOf, together } from '../src/core/labels'

const score = (x: Record<string, number>) => LABELS.map(l => l.usual + (x[l.label] ?? 0))
describe('étiquettes', () => {
  it('une image ordinaire ne reçoit rien', () => { expect(labelsOf(score({}))).toEqual([]); expect(labelsOf(score({ bateau: 0.03, pont: 0.04 }))).toEqual([]) })
  it('garde le meilleur mot de chaque famille, et lui seul', () => { const l = labelsOf(score({ port: 0.07, pont: 0.06, bateau: 0.075 })); expect(l.map(x => x.v)).toEqual(['bateau', 'port']) })
  it('écarte ce qui est loin derrière le meilleur', () => { expect(labelsOf(score({ mouton: 0.1, campagne: 0.055 })).map(x => x.v)).toEqual(['mouton']) })
  it('reste une supposition, même très nette', () => { expect(labelsOf(score({ mouton: 0.4 }))[0].sure).toBeLessThanOrEqual(0.9) })
  it('chaque étiquette a sa phrase et son ordinaire', () => { for (const l of LABELS) { expect(l.say.length).toBeGreaterThan(4); expect(l.usual).toBeGreaterThan(0); expect(l.usual).toBeLessThan(0.1) } expect(new Set(LABELS.map(l => l.say)).size).toBe(LABELS.length) })
  it('réunit les images d’un passage', () => { expect(together([[{ v: 'pont', sure: 0.5 }], [{ v: 'pont', sure: 0.7 }, { v: 'rue', sure: 0.4 }]])).toEqual([{ v: 'pont', sure: 0.7 }, { v: 'rue', sure: 0.4 }]) })
})
