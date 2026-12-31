import { describe, expect, it } from 'vitest'
import { CLOUD, custom, fill, findModel, kindOf, models, quote, readSchema, viaOf, type Custom } from '../src/core/catalog'
const M = (id: string) => findModel(id)!
describe('modèles en ligne', () => {
  it('chaque famille se crée avec un compte direct ou fal.ai', () => { for (const k of ['video', 'image', 'sound', 'music', 'voice']) expect(CLOUD.some(m => kindOf(m) === k), k).toBe(true); expect(new Set(CLOUD.map(m => m.id)).size).toBe(CLOUD.length); expect(new Set(CLOUD.map(m => m.label)).size).toBe(CLOUD.length) })
  it('le prix annoncé est celui de la durée envoyée', () => {
    const v = M('fal-ai/veo3.1'); expect(quote(v, {}, 5)).toBeCloseTo(3.2); expect(v.build(fill(v, { prompt: 'x' }, 5)).duration).toBe('8s')
    const s = M('bytedance/seedance-2.0/image-to-video'), q = fill(s, { prompt: 'x', images: ['a'] }, 6.4); expect(s.build(q)).toMatchObject({ duration: '6', resolution: '1080p' }); expect(quote(s, {}, 6.4)).toBeCloseTo(6 * 0.682)
    const g = M('veo-3.1-fast-generate-preview'); expect(quote(g, { resolution: '720p' }, 5.4)).toBeCloseTo(0.6); expect(quote(g, { resolution: '1080p' }, 4)).toBeCloseTo(0.96); expect(g.build(fill(g, { prompt: 'x', resolution: '1080P' }, 4)).parameters).toEqual({ aspectRatio: '16:9', resolution: '1080p', durationSeconds: 8 })
    expect(quote(M('elevenlabs/music/v2.5'), {}, 61)).toBeCloseTo(1.2); expect(quote(M('eleven:voice'), { prompt: 'a'.repeat(500) })).toBeCloseTo(0.04)
  })
  it('chaque modèle qui crée a un prix, dans chaque définition', () => { for (const m of CLOUD.filter(kindOf)) for (const r of m.res ?? [undefined]) expect(quote(m, { resolution: r, prompt: 'abc' }), `${m.label} ${r}`).toBeGreaterThan(0) })
  it('une définition inconnue est refusée avant l’envoi', () => expect(() => fill(M('veo-3.1-lite-generate-preview'), { resolution: '4k' })).toThrow(/720p, 1080p/))
})
describe('modèle ajouté par son nom', () => {
  const doc = { components: { schemas: { dur: { type: 'string', enum: ['5', '10'] }, In: { type: 'object', required: ['prompt', 'image_url'], properties: { prompt: { type: 'string' }, image_url: { anyOf: [{ type: 'string' }, { type: 'null' }] }, tail_image_url: { type: 'string' }, duration: { allOf: [{ $ref: '#/components/schemas/dur' }], default: '5' }, aspect_ratio: { enum: ['1:1', '16:9'], default: '16:9' }, seed: { type: 'integer' } } } } } }
  const c = (x: Partial<Custom> = {}): Custom => ({ id: 'fal:a/b', via: 'fal', label: 'B', kind: 'video', fields: readSchema(doc, { $ref: '#/components/schemas/In' }), usd: { price: 0.1, unit: 'seconds' }, ...x })
  it('reconnaît texte, images, durée et format', () => { const m = custom(c()), q = fill(m, { prompt: 'x', images: ['i', 'j'] }, 8); expect(m).toMatchObject({ needs: ['text', 'image'], images: 2, aspects: ['16:9', '1:1'], min: 5, max: 10 }); expect(viaOf(m)).toBe('fal'); expect(m.build(q)).toEqual({ prompt: 'x', image_url: 'i', tail_image_url: 'j', duration: '10' }); expect(quote(m, {}, 8)).toBeCloseTo(1) })
  it('un tarif illisible reste inconnu', () => { for (const unit of ['compute seconds', 'GPU-second', 'megapixels']) expect(quote(custom(c({ usd: { price: 1, unit } })))).toBeNull(); expect(quote(custom(c({ usd: undefined })))).toBeNull() })
  it('durée en millisecondes, et réglage obligatoire inconnu', () => {
    const m = custom(c({ kind: 'music', fields: readSchema({}, { properties: { prompt: {}, music_length_ms: { type: 'integer', minimum: 3000, maximum: 60000 } } }) })); expect(m.build(fill(m, { prompt: 'x' }, 12))).toEqual({ prompt: 'x', music_length_ms: 12000 }); expect([m.min, m.max]).toEqual([3, 60])
    expect(() => readSchema({}, { required: ['prompt', 'lyrics'], properties: { prompt: {}, lyrics: {} } })).toThrow(/lyrics/); expect(() => readSchema({}, { properties: { video: {} } })).toThrow(/texte/)
  })
  it('se trouve par son nom', () => { expect(findModel('b', [c()])?.id).toBe('fal:a/b'); expect(models([c()]).length).toBe(CLOUD.length + 1) })
})
