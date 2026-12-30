import { expect, it } from 'vitest'
import { parseAsk } from '../src/core/find'
it('lit les demandes de la feuille de route', () => {
  expect(parseAsk('gros plans où le personnage regarde à gauche')).toMatchObject({ size: ['gros-plan', 'tres-gros-plan'], look: 'gauche', faces: { min: 1 } }); expect(parseAsk('gros plans où le personnage regarde à gauche').text).toBeUndefined()
  expect(parseAsk('travelling avant dans une rue de nuit')).toMatchObject({ move: ['avant'], light: 'nuit', text: 'rue' })
  expect(parseAsk('plan de réaction silencieux de deux secondes')).toMatchObject({ reaction: true, silent: true, near: 2 })
  expect(parseAsk('un plan qui raccorde avec celui-ci')).toEqual({ match: true })
  expect(parseAsk('toutes les prises de « je n’irai pas là-bas »')).toEqual({ quote: 'je n’irai pas là-bas' })
  expect(parseAsk('montre-moi les plans avec une vue de ville et des toits').text).toBe('une vue de ville et des toits')
  expect(parseAsk('un cerveau').text).toBe('un cerveau')
})
