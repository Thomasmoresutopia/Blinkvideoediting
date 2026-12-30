import { expect, it } from 'vitest'
import { Tongue } from '../electron/speech'
const P = (o: Record<string, number>) => new Map(Object.entries(o))
it('décide vite quand la langue est claire, attend quand elle ne l’est pas', () => {
  const a = new Tongue(); expect(a.due).toBe(true); a.hear(P({ fr: 0.99, en: 0.01 })); a.tick(); expect([a.now, a.due]).toEqual(['fr', false])
  const b = new Tongue(); b.hear(P({ en: 0.5, fr: 0.45 })); b.tick(); expect(b.due).toBe(true); b.hear(P({ fr: 0.9, en: 0.1 })); expect(b.now).toBe('fr')
})
it('un rush peut changer de langue, un doute ne suffit pas', () => {
  const a = new Tongue(), wait = () => { for (let i = 0; i < 12; i++) a.tick() }; a.hear(P({ fr: 0.99 })); wait(); expect(a.due).toBe(true); a.hear(P({ en: 0.6, fr: 0.4 })); expect([a.now, a.due]).toEqual(['fr', false]); wait(); a.hear(P({ en: 0.97, fr: 0.03 })); expect([a.now, a.due]).toEqual(['en', false])
})
