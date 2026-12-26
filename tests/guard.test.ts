import { describe, expect, it } from 'vitest'
import { doubt, type Seen } from '../electron/guard'
const long = 'Blender est une suite de création 3D libre et ouverte. '.repeat(30), page = (x: Partial<Seen> = {}): Seen => ({ status: 200, headers: {}, title: 'Blender', text: long, pictures: 12, marks: [], ...x }), kind = (x: Partial<Seen>) => doubt(page(x))?.kind
describe('charte : est-ce bien le site ?', () => {
  it('reconnaît les pages de contrôle', () => {
    expect(kind({ status: 403, title: 'Un instant…', text: 'www.blender.org Vérification de sécurité en cours', pictures: 1, headers: { 'cf-mitigated': 'challenge' } })).toBe('robot')
    expect(kind({ status: 403, title: 'Just a moment...', text: 'Verifying you are human. This may take a few seconds.' })).toBe('robot')
    expect(kind({ title: 'Un instant…', text: 'Vérification', pictures: 0 })).toBe('robot'); expect(kind({ status: 202, text: '', pictures: 0, headers: { 'x-amzn-waf-action': 'challenge' } })).toBe('robot')
    expect(kind({ status: 429, headers: { 'x-vercel-mitigated': 'challenge' } })).toBe('robot'); expect(kind({ status: 403, title: 'boutique.fr', text: '', marks: ['datadome'] })).toBe('robot'); expect(kind({ status: 200, title: 'Access to this page has been denied', text: 'Press & Hold to confirm you are a human' })).toBe('robot')
    expect(kind({ status: 403, title: 'Access Denied', text: 'You don’t have permission to access this server. Reference #18' })).toBe('robot')
  })
  it('laisse passer un vrai site, même avec un captcha dans un formulaire ou ces mots dans un article', () => {
    expect(kind({})).toBeUndefined(); expect(kind({ marks: ['captcha'] })).toBeUndefined(); expect(kind({ title: 'Un instant de grâce', text: 'Le film. Voir la bande-annonce' })).toBeUndefined(); expect(kind({ text: 'Security check : comment préparer un tournage. ' + long })).toBeUndefined()
    expect(kind({ text: 'Bientôt', pictures: 1 })).toBeUndefined(); expect(kind({ headers: { server: 'cloudflare', 'x-datadome': 'protected' } })).toBeUndefined()
  })
  it('signale les erreurs et les pages vides', () => { expect(kind({ status: 500 })).toBe('erreur'); expect(kind({ status: 404 })).toBe('absente'); expect(kind({ text: '', pictures: 0 })).toBe('vide') })
})
