import { expect, it } from 'vitest'
import { failure, fillGraph, makes, outputsOf, readGraph, refusal, slotsOf, stepped } from '../src/core/comfy'
import { findModel, quote } from '../src/core/catalog'
import { checkProvider, type Provider } from '../src/core/providers'

/** Retouche vidéo façon VACE : plan, masque vidéo, image de référence, consigne et contre-consigne. */
export const EDIT = {
  1: { class_type: 'VHS_LoadVideo', inputs: { video: 'a.mp4', force_rate: 0, frame_load_cap: 0 }, _meta: { title: 'Load Video' } },
  2: { class_type: 'VHS_LoadVideo', inputs: { video: 'm.mp4', force_rate: 0 }, _meta: { title: 'Load Video' } },
  3: { class_type: 'ImageToMask', inputs: { image: ['2', 0], channel: 'red' } },
  4: { class_type: 'LoadImage', inputs: { image: 'ref.png' } },
  5: { class_type: 'CLIPTextEncode', inputs: { text: 'blurry', clip: ['9', 0] } },
  6: { class_type: 'CLIPTextEncode', inputs: { text: 'a red car', clip: ['9', 0] } },
  7: { class_type: 'WanVaceToVideo', inputs: { positive: ['6', 0], negative: ['5', 0], control_video: ['1', 0], control_masks: ['3', 0], reference_image: ['4', 0], width: 832, height: 480, length: 81 } },
  8: { class_type: 'KSampler', inputs: { seed: 7, positive: ['7', 0], negative: ['7', 1], latent_image: ['7', 2], steps: 20 } },
  9: { class_type: 'CLIPLoader', inputs: { clip_name: 'umt5.safetensors' } },
  10: { class_type: 'VHS_VideoCombine', inputs: { images: ['8', 0], frame_rate: 16, filename_prefix: 'x' } },
}
const P = (graph: any, name = 'Retouche', kind: 'video' | 'image' = 'video'): Provider => checkProvider({ id: 'c1', label: 'ComfyUI', url: 'http://127.0.0.1:8188', comfy: true, agent: true, chat: [], models: [{ name, kind, comfy: { graph, slots: { images: [], seeds: [] } } }] })

it('les entrées d’un workflow de retouche sont reconnues sans aide', () => {
  const s = slotsOf(readGraph(EDIT)); expect(s).toEqual({ prompt: ['6', 'text'], video: ['1', 'video'], mask: ['2', 'video'], images: [['4', 'image']], seeds: [['8', 'seed']], frames: ['7', 'length'], fps: ['10', 'frame_rate'] }); expect(makes(readGraph(EDIT))).toBe('video')
})
it('le titre d’un nœud l’emporte', () => {
  const g: any = structuredClone(EDIT); g[5]._meta = { title: 'Consigne' }; g[6]._meta = { title: 'Negative' }; g[1]._meta = { title: 'Masque' }; g[2]._meta = { title: 'Plan' }; const s = slotsOf(readGraph(g)); expect(s.prompt).toEqual(['5', 'text']); expect(s.video).toEqual(['2', 'video']); expect(s.mask).toEqual(['1', 'video'])
  const two: any = { 1: { class_type: 'LoadImage', inputs: { image: 'fin.png' } }, 2: { class_type: 'LoadImage', inputs: { image: 'debut.png' } }, 3: { class_type: 'WanFirstLastFrameToVideo', inputs: { start_image: ['2', 0], end_image: ['1', 0], length: 49 } }, 4: { class_type: 'SaveVideo', inputs: { video: ['3', 0] } } }; expect(slotsOf(readGraph(two)).images).toEqual([['2', 'image'], ['1', 'image']])
})
it('remplir ne touche que les entrées, et couvre tout le plan', () => {
  const graph = readGraph(EDIT), slots = slotsOf(graph), g = fillGraph({ graph, slots }, { prompt: 'x", "y', video: 'v.mp4', mask: 'k.mp4', images: ['r.png'], seed: 5, frames: 90, fps: 24 })
  expect([g[1].inputs.video, g[2].inputs.video, g[4].inputs.image, g[6].inputs.text, g[5].inputs.text, g[8].inputs.seed, g[7].inputs.length, g[10].inputs.frame_rate]).toEqual(['v.mp4', 'k.mp4', 'r.png', 'x", "y', 'blurry', 5, 97, 24]); expect(graph[1].inputs.video).toBe('a.mp4'); expect(g[8].inputs.steps).toBe(20)
  expect([stepped(90, 33), stepped(90, 21), stepped(90, 30), stepped(81, 81)]).toEqual([97, 93, 90, 81])
  const slow: any = structuredClone(EDIT); slow[1].inputs.force_rate = 16; expect(slotsOf(readGraph(slow)).fps).toBeUndefined()
})
it('un fichier de l’éditeur, ou autre chose, est refusé avec le remède', () => { expect(() => readGraph({ nodes: [], links: [] })).toThrow(/Exporter \(API\)/); for (const x of [null, [], {}, { a: 1 }, 'x']) expect(() => readGraph(x)).toThrow(/format API/); expect(Object.keys(readGraph({ prompt: EDIT }))).toHaveLength(10) })
it('les sorties, les refus et les pannes se lisent', () => {
  const h = { outputs: { 10: { gifs: [{ filename: 'x.mp4', subfolder: '', type: 'output' }] }, 11: { images: [{ filename: 'p.png', subfolder: 'a', type: 'temp' }] } } }; expect(outputsOf(h, 'video')).toEqual([{ filename: 'x.mp4', subfolder: '', type: 'output' }]); expect(outputsOf(h, 'image')[0].filename).toBe('p.png'); expect(outputsOf({}, 'video')).toEqual([])
  expect(refusal({ node_errors: { 9: { errors: [{ message: 'Value not in list', details: 'clip_name' }] } } }, readGraph(EDIT))).toBe('CLIPLoader : Value not in list, clip_name')
  expect(failure({ status: { status_str: 'error', messages: [['execution_start', {}], ['execution_error', { node_type: 'KSampler', exception_message: 'Out of memory' }]] } })).toBe('KSampler : Out of memory'); expect(failure({ status: { status_str: 'success' } })).toBeNull()
})
it('un workflow devient un modèle du catalogue, gratuit sur cet ordinateur', () => {
  const p = P(EDIT), m = findModel('own:c1:video:Retouche', [], [p])!; expect(m.task).toBe('inpaint'); expect(m.needs).toEqual(['video', 'mask', 'text']); expect(m.images).toBe(1); expect(quote(m)).toBe(0); expect(p.agent).toBe(false); expect(m.doc).toMatch(/le plan, son détourage, une image, la consigne/)
  expect(quote(findModel('own:c1:video:Retouche', [], [{ ...p, url: 'https://gpu.exemple.com' }])!)).toBeNull(); expect(() => checkProvider({ ...p, models: [{ name: 'x', kind: 'video' }] })).toThrow(/workflows/)
})
it('SwitchX compte ses images comme Beeble les facture', () => {
  const m = findModel('beeble:switchx')!; expect(quote(m, { fps: 24 }, 5)).toBeCloseTo(0.4); expect(quote(m, { fps: 24, resolution: '1080p' }, 10)).toBeCloseTo(2.4)
  expect(m.build({ video: 'beeble://v', mask: 'beeble://m', images: ['beeble://i'], prompt: 'night', resolution: '1080p' })).toEqual({ generation_type: 'video', source_uri: 'beeble://v', alpha_uri: 'beeble://m', alpha_mode: 'custom', reference_image_uri: 'beeble://i', prompt: 'night', max_resolution: 1080 }); expect(m.build({ video: 'v', keep_scene: true }).alpha_mode).toBe('fill'); expect(m.build({ video: 'v' }).alpha_mode).toBe('auto')
})
