import { expect, it } from 'vitest'
import { findModel, models, readyIn, CLOUD } from '../src/core/catalog'
import { PRESETS } from '../src/core/presets'
import { refreshed } from '../src/core/refresh'
import { apiRoot, checkProvider, checkUrl, fillBody, findResults, routerMedia, type Provider } from '../src/core/providers'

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
it('chaque fournisseur prérempli est accepté tel quel', () => {
  for (const { group, ...x } of PRESETS) expect(() => checkProvider(P(x)), x.label).not.toThrow()
  expect(new Set(PRESETS.map(x => x.url)).size).toBe(PRESETS.length)
})
it('les listes d’OpenRouter donnent des modèles avec leurs durées, leurs voix et leur prix', () => {
  const l = routerMedia([{ id: 'a/img' }], [{ id: 'a/vid', supported_durations: [-1, 8, 4], supported_aspect_ratios: ['16:9'] }, { id: 'a/upscale', supported_durations: null }], [{ id: 'a/tts', output_modalities: [{ supported_parameters: { voice: { type: 'enum', values: ['Zephyr'] } } }] }], [{ id: 'g/lyria-4', pricing: { request: '0.1' } }, { id: 'o/gpt-audio', pricing: {} }])
  expect(l.map(m => m.name)).toEqual(['a/img', 'a/vid', 'a/tts', 'g/lyria-4']); expect(l[2].voices).toEqual(['Zephyr']); expect(l[3].usd).toBe(0.1)
  const p = checkProvider(P({ url: 'https://openrouter.ai/api/v1', models: l })), v = findModel('own:p1:video:a/vid', [], [p])!, z = findModel('own:p1:music:g/lyria-4', [], [p])!
  expect([v.min, v.max, v.length!(5, {}), v.length!(30, {})]).toEqual([4, 8, 4, 8]); expect(v.aspects).toEqual(['16:9']); expect(z.min).toBeUndefined(); expect(z.price(0, {})).toBe(0.1)
})
it('la mise à jour suit la liste sans retirer de modèle choisi', () => {
  const p = checkProvider(P({ url: 'https://openrouter.ai/api/v1', models: [{ name: 'a/vid', kind: 'video', durations: [4] }, { name: 'a/old', kind: 'video' }, { name: 'a/img', kind: 'image', usd: 0.2 }, { name: 'zik', kind: 'music', recipe: { path: '/m', body: '{}' } }] }))
  const r = refreshed(p, { names: [], media: [{ name: 'a/vid', kind: 'video', durations: [6, 10] }, { name: 'a/img', kind: 'image' }] })
  expect(r.gone).toEqual(['a/old']); expect(r.provider.models.map(m => m.name)).toEqual(['a/vid', 'a/old', 'a/img', 'zik']); expect(r.provider.models[0].durations).toEqual([6, 10]); expect(r.provider.models[2].usd).toBe(0.2)
  expect(refreshed(p, { names: [], media: [] }).gone).toEqual([])
  const a = checkProvider(P({ url: 'https://api.anthropic.com/v1', chat: ['vieux'] })); expect(refreshed(a, { names: ['neuf'], media: [] }).provider.chat).toEqual(['neuf']); expect(refreshed({ ...a, url: 'https://ailleurs.example' }, { names: ['neuf'], media: [] }).provider.chat).toEqual(['vieux'])
})
