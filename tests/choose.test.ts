import { describe, expect, it } from 'vitest'
import { advise, adviceByBoard, boardOf, byQuality, cheaper, priceNote, rankOf, rankText } from '../src/core/choose'
import { CLOUD, findModel, models, quote } from '../src/core/catalog'
import { checkProvider, routerMedia } from '../src/core/providers'

const at = (id: string) => findModel(id)!, ids = (...l: string[]) => l.map(at)
const price = (s: number) => (m: any) => quote(m, {}, s)
const router = (media: any[]) => checkProvider({ id: 'or', label: 'OpenRouter', url: 'https://openrouter.ai/api/v1', agent: false, chat: [], models: media })

describe('choix de l’outil', () => {
  it('classe chaque tâche sur son propre tableau, sans rang inventé', () => {
    expect(boardOf(at('veo-3.1-generate-preview'))).toBe('texte-video'); expect(boardOf(at('veo-3.1-generate-preview'), { images: 1 })).toBe('image-video')
    expect(rankOf(at('veo-3.1-generate-preview'))?.rank).toBe(36); expect(rankOf(at('veo-3.1-fast-generate-preview'))?.rank).toBe(37); expect(rankOf(at('fal-ai/veo3.1'))?.rank).toBe(36)
    expect(rankOf(at('fal-ai/kling-video/v3/turbo/standard/text-to-video'))).toBeNull(); expect(rankOf(at('eleven:sound'))).toBeNull(); expect(rankText(at('eleven:sound'))).toBe('qualité non mesurée')
    expect(rankText(at('alibaba/happy-horse/video-edit'))).toMatch(/^12e sur 17 en retouche de vidéo \(Artificial Analysis, 2 janvier 2027\)$/)
    expect(byQuality(ids('fal-ai/wan-vace-14b/inpainting', 'alibaba/happy-horse/video-edit', 'fal-ai/kling-video/o3/pro/video-to-video/edit')).map(m => m.label)).toEqual(['Happy Horse 1.0', 'Kling O3 Pro', 'Wan VACE 14B'])
  })
  it('ne prend pas une variante pour une autre', () => {
    const p = router(routerMedia([], ['bytedance/seedance-2.0', 'bytedance/seedance-2.0-fast', 'minimax/hailuo-3', 'minimax/hailuo-3-max', 'tbc/mischief-2'].map(id => ({ id, supported_durations: [5] })))), r = models([], [p]).slice(CLOUD.length).map(m => rankOf(m)?.rank ?? null)
    expect(r).toEqual([18, null, 9, 13, null])
  })
  it('conseille le mieux classé, le bon rapport et le moins cher, avec la raison', () => {
    const a = advise(ids('veo-3.1-generate-preview', 'veo-3.1-lite-generate-preview', 'fal-ai/kling-video/v3/turbo/standard/text-to-video', 'bytedance/seedance-2.5/text-to-video'), price(8))
    expect(a.best?.model.label).toBe('Seedance 2.5'); expect(a.value).toBeUndefined(); expect(a.cheapest?.model.label).toBe('Veo 3.1 Lite (Google)'); expect(a.unmeasured).toBe(1); expect(a.cheapest!.why).toContain('38e sur 45')
    const b = advise(ids('veo-3.1-generate-preview', 'veo-3.1-fast-generate-preview'), price(8)); expect(b.value?.model.label).toBe('Veo 3.1 Fast (Google)'); expect(b.value!.why).toContain('10 points d’écart')
    expect(Object.keys(adviceByBoard(ids('eleven:music', 'eleven:voice', 'eleven:sound'), price(30)))).toEqual(['musique', 'voix'])
  })
  it('signale avant l’envoi un modèle moins cher et proche', () => {
    const m = at('veo-3.1-generate-preview'), other = cheaper(m, quote(m, {}, 8), ids('veo-3.1-generate-preview', 'veo-3.1-fast-generate-preview', 'fal-ai/kling-video/v3/turbo/standard/text-to-video'), price(8))
    expect(other?.model.label).toBe('Veo 3.1 Fast (Google)'); expect(other!.why).toContain('10 points')
    expect(cheaper(at('eleven:sound'), 1, ids('eleven:music'), price(8))).toBeNull()
  })
  it('dit d’où vient le prix, ou qu’il est inconnu', () => {
    const v = at('veo-3.1-generate-preview'); expect(priceNote(v, { seconds: 8 }, 3.2)).toBe('Environ 3.20 $ (0.40 $ par seconde, 8 s), tarif public relevé par Contrechamp le 31 décembre 2026. La facture du fournisseur fait foi.')
    expect(priceNote(at('fal-ai/kling-video/o3/standard/video-to-video/edit'), { seconds: 5 }, null)).toMatch(/^Prix inconnu/)
    const p = router(routerMedia([], [{ id: 'google/veo-3.1-fast', supported_durations: [4, 8], pricing_skus: { duration_seconds_with_audio: '0.12', duration_seconds_with_audio_4k: '0.30', duration_seconds_without_audio_720p: '0.08' } }, { id: 'x-ai/grok-imagine-video', supported_durations: [5], pricing_skus: { cents_per_video_output_second_720p: '7', cents_per_image_input: '0.2' } }, { id: 'bytedance/seedance-2.0', supported_durations: [5], pricing_skus: { video_tokens: '0.000007' } }])), l = models([], [p]).slice(CLOUD.length)
    expect(l.map(m => quote(m, {}, 8))).toEqual([2.4, 0.35000000000000003, null]); expect(priceNote(l[0], { seconds: 8 }, 2.4)).toContain('Au plus 2.40 $')
  })
})
