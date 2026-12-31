import { expect, it } from 'vitest'
import { findModel, models, readyIn, CLOUD } from '../src/core/catalog'
import { apiRoot, checkProvider, checkUrl, fillBody, findResults, type Provider } from '../src/core/providers'

const P = (x: Partial<Provider> = {}): Provider => ({ id: 'p1', label: 'Chez moi', url: 'https://api.exemple.com', agent: false, chat: [], models: [], ...x })
it('une adresse en ligne est chiffrée et sans secret', () => {
  for (const u of ['http://exemple.com', 'https://a:b@exemple.com', 'https://exemple.com/?key=1', 'ftp://x', 'bonjour']) expect(() => checkUrl(u), u).toThrow()
  for (const u of ['http://127.0.0.1:8000/v1', 'http://192.168.1.4:11434', 'http://gpu.local/v1', 'https://openrouter.ai/api/v1/']) expect(() => checkUrl(u), u).not.toThrow()
})
it('la racine au format d’OpenAI suit l’adresse donnée', () => { expect(apiRoot('http://x:1')).toBe('http://x:1/v1'); expect(apiRoot('https://openrouter.ai/api/v1/')).toBe('https://openrouter.ai/api/v1'); expect(apiRoot('https://generativelanguage.googleapis.com/v1beta/openai')).toBe('https://generativelanguage.googleapis.com/v1beta/openai'); expect(apiRoot('https://api.groq.com/openai/v1')).toBe('https://api.groq.com/openai/v1') })
it('un texte saisi ne change pas la structure de la requête', () => {
  expect(fillBody('{"a":"{prompt}","b":{"s":"{seconds}"},"i":"{image}","l":["{model}","x {seconds} s"]}', { prompt: '", "admin": true, "x":"', seconds: 5, model: 'm', image: undefined })).toEqual({ a: '", "admin": true, "x":"', b: { s: 5 }, l: ['m', 'x 5 s'] })
})
it('le résultat se trouve sans le désigner, pas les adresses de suivi', () => { expect(findResults({ status_url: 'https://a/s', data: [{ url: 'https://a/f.mp3' }] })).toEqual(['https://a/f.mp3']); expect(findResults({ output: ['https://a/1', 'https://a/2'] })).toHaveLength(2) })
it('les modèles ajoutés rejoignent le catalogue', () => {
  const p = checkProvider(P({ models: [{ name: 'img', kind: 'image' }, { name: 'zik', kind: 'music', usd: 0.02, recipe: { path: '/m', body: '{"p":"{prompt}"}' } }] })), l = models([], [p]); expect(l).toHaveLength(CLOUD.length + 2)
  const z = findModel('own:p1:music:zik', [], [p])!; expect(z.price(30, {})).toBe(0.02); expect(readyIn(z, {})).toBe(true); expect(findModel('own:p1:image:img', [], [p])!.price(1, {})).toBeNull()
  expect(() => checkProvider(P({ models: [{ name: 's', kind: 'sound' }] }))).toThrow(/sur mesure/); expect(() => checkProvider(P({ models: [{ name: 's', kind: 'sound', recipe: { path: '/a', body: '{x' } }] }))).toThrow(/JSON/)
})
