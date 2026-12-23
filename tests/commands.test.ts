import { describe, expect, it } from 'vitest'
import { COMMANDS, newProject } from '../src/core/commands'
import { invariants } from '../src/core/ops'
import { at, clipsOn, duration, parseTime, tc } from '../src/core/util'
import type { Project } from '../src/core/types'

const setup = () => {
  const p = newProject('t'); const base = { path: '', codec: 'h264', bitDepth: 8, space: 'rec709' as const, size: 0, status: 'ready' as const }
  p.media.v = { ...base, id: 'v', name: 'Interview.mov', kind: 'video', duration: 20, width: 1920, height: 1080, fps: 25, hasAudio: true }
  p.media.w = { ...base, id: 'w', name: 'B-roll.mov', kind: 'video', duration: 8, width: 3840, height: 2160, fps: 50, hasAudio: false }
  p.media.m = { ...base, id: 'm', name: 'Musique.wav', kind: 'audio', duration: 60, width: 0, height: 0, fps: 0, hasAudio: true }
  const run = (name: string, a: any = {}) => { const c = COMMANDS.get(name)!; return c.run({ p, tl: p.timelines[p.active], by: 'agent', playhead: 0, selection: [] }, c.args.parse(a)) }
  return { p, run, tl: () => p.timelines[p.active] }
}
describe('montage', () => {
  it('pose bout à bout, image et son liés', () => {
    const { p, run, tl } = setup(); const r = run('add_clips', { clips: [{ media: 'v', in: 1, out: 3 }, { media: 'v', in: 5, out: 6 }] })
    expect(r.clips).toHaveLength(4); expect(duration(tl())).toBe(75); expect(invariants(p, tl())).toEqual([])
  })
  it('retire des passages sans toucher à la musique', () => {
    const { p, run, tl } = setup(); run('add_clips', { clips: [{ media: 'v', in: 0, out: 10 }] }); run('add_clips', { clips: [{ media: 'm', out: 10, at: 0, track: 'A2' }] })
    run('delete_ranges', { ranges: [[50, 75], ['4s', '5s']] })
    const v = clipsOn(tl(), tl().tracks[0].id); expect(v.map(c => [c.start, c.dur])).toEqual([[0, 50], [50, 25], [75, 125]]); expect(v[1].in).toBe(3)
    const mus = clipsOn(tl(), tl().tracks.find(t => t.name === 'A2')!.id); expect(mus).toHaveLength(1); expect(mus[0].dur).toBe(250); expect(invariants(p, tl())).toEqual([])
  })
  it('retire un passage qui contient des plans entiers sans décaler le son', () => {
    const { p, run, tl } = setup(); run('add_clips', { clips: [{ media: 'v', in: 0, out: 2 }, { media: 'v', in: 4, out: 6 }, { media: 'v', in: 8, out: 10 }, { media: 'v', in: 12, out: 14 }] }); run('delete_ranges', { ranges: [[40, 110]] })
    for (const t of ['V1', 'A1']) expect(clipsOn(tl(), tl().tracks.find(x => x.name === t)!.id).map(c => [c.start, c.dur, c.in])).toEqual([[0, 40, 0], [40, 40, 8.4], [80, 50, 12]]); expect(invariants(p, tl())).toEqual([])
  })
  it('coupe en J : le son précède l’image', () => {
    const { p, run, tl } = setup(); const r = run('add_clips', { clips: [{ media: 'v', in: 1, out: 3 }, { media: 'v', in: 5, out: 7 }] }); const s = run('split_edit', { clip: r.clips[2].id, type: 'J', frames: 10 })
    expect(s.applied).toBe(10); expect(tl().clips[r.clips[2].id].start).toBe(50); expect(tl().clips[s.sound].start).toBe(40); expect(invariants(p, tl())).toEqual([])
  })
  it('rogner en ripple décale la suite, roll non', () => {
    const { p, run, tl } = setup(); const r = run('add_clips', { clips: [{ media: 'v', in: 1, out: 3 }, { media: 'v', in: 5, out: 7 }] }), a = r.clips[0].id, b = r.clips[2].id
    run('trim', { clip: a, edge: 'end', delta: -10, mode: 'ripple' }); expect(tl().clips[b].start).toBe(40)
    run('trim', { clip: a, edge: 'end', delta: 5, mode: 'roll' }); expect(tl().clips[b].start).toBe(45); expect(tl().clips[b].in).toBeCloseTo(5.2); expect(duration(tl())).toBe(90)
    run('trim', { clip: b, edge: 'start', delta: 5, mode: 'ripple' }); expect(tl().clips[b].start).toBe(45); expect(duration(tl())).toBe(85); expect(invariants(p, tl())).toEqual([])
  })
  it('couper conserve les images clés et la vitesse inverse', () => {
    const { p, run, tl } = setup(); const r = run('add_clips', { clips: [{ media: 'w', in: 0, out: 4 }] }), id = r.clips[0].id
    run('set_keyframes', { clip: id, param: 'tf.scale', keys: [{ t: 0, v: 1, ease: 'linear' }, { t: 100, v: 2 }] }); run('set_speed', { clips: [id], speed: -1 }); const s = run('split', { at: 40 }); const c = tl().clips[s.right[0].id]
    expect(at(c.tf!.scale, 0, 1)).toBeCloseTo(1.4); expect(c.in).toBeCloseTo(0); expect(tl().clips[id].in).toBeCloseTo(2.4); expect(invariants(p, tl())).toEqual([])
  })
  it('refuse un effet ou un paramètre inconnu avec un message utile', () => {
    const { run } = setup(); const r = run('add_clips', { clips: [{ media: 'w' }] }); expect(() => run('add_effect', { clips: [r.clips[0].id], type: 'blur', params: { rayon: 3 } })).toThrow(/radius/)
  })
  it('redresse les valeurs approximatives et refuse les autres avant le rendu', () => {
    const { run, tl } = setup(); const id = run('add_clips', { clips: [{ media: 'w' }] }).clips[0].id, n = () => tl().clips[id].grade!.nodes[0] as any
    run('grade', { clips: [id], set: { lift: { r: -0.01, b: 0.02 }, gain: [0.1, 0, 0], exposure: '0.5', temp: [{ t: 10, v: 5 }, { t: 0, v: 1, ease: 'in' }] } })
    expect(n().lift).toEqual([-0.01, 0, 0.02, 0]); expect(n().gain).toEqual([0.1, 0, 0, 0]); expect(n().exposure).toBe(0.5); expect(n().temp).toEqual({ k: [{ t: 0, v: 1, e: 'in' }, { t: 10, v: 5 }] })
    for (const set of [{ lift: 'fort' }, { exposure: {} }, { curves: { m: [0, 1] } }, { temp: { k: [{ v: 1 }] } }, { mask: { shapes: [{ type: 'poly' }] } }]) expect(() => run('grade', { clips: [id], set })).toThrow()
    run('add_effect', { clips: [id], type: 'blur', params: { radius: '1e9' } }); expect(typeof (tl().clips[id].fx![0].params as any).radius).toBe('number'); expect(() => run('set_keyframes', { clip: id, param: 'fx.blur.radius', keys: [{ t: 0, v: 'x' }] })).toThrow(/nombre/)
  })
  it('coupe une voix off et laisse la musique', () => {
    const { run, tl } = setup(); run('add_clips', { clips: [{ media: 'w', in: 0, out: 6 }] }); const v = run('add_clips', { clips: [{ media: 'm', in: 0, out: 6, at: 0 }] }).clips[0].id, d = tl().clips[v].dur
    run('delete_ranges', { ranges: [[50, 100]] }); expect(tl().clips[v].dur).toBe(d)
    run('delete_ranges', { ranges: [[10, 40]], cut_media: ['m'] }); expect(Object.values(tl().clips).filter(c => c.media === 'm').reduce((s, c) => s + c.dur, 0)).toBe(d - 30)
  })
  it('crée la piste demandée si elle manque', () => { const { run, tl } = setup(); run('add_clips', { clips: [{ media: 'w', track: 'V3', at: 10, video_only: true }] }); expect(tl().tracks.filter(t => t.kind === 'video').map(t => t.name).sort()).toEqual(['V1', 'V2', 'V3']) })
  it('sous-titre à partir du texte', () => {
    const { p, run, tl } = setup(); p.media.v.transcript = { language: 'fr', model: 'x', segments: [{ t: 1, d: 3, text: 'Bonjour à tous. On commence.', words: [['Bonjour', 1], ['à', 1.5], ['tous.', 1.7], ['On', 3], ['commence.', 3.3]].map(([w, t]) => ({ w: w as string, t: t as number, d: 0.3 })) }] }
    run('add_clips', { clips: [{ media: 'v', in: 1, out: 5 }] }); expect(run('add_subtitles').subtitles).toBe(2); expect(Object.values(tl().clips).filter(c => c.title).map(c => c.title!.text)).toEqual(['Bonjour à tous.', 'On commence.'])
    run('add_title', { title: { text: 'Carton' }, at: 110, duration: 20 }); expect(tl().tracks.find(t => t.id === Object.values(tl().clips).find(c => c.title?.text === 'Carton')!.track)!.name).not.toBe('Sous-titres') // sinon il partirait dans le SRT
  })
  it('timecodes', () => { const { tl } = setup(); expect(parseTime(tl(), '00:00:04:12')).toBe(112); expect(tc(tl(), 112)).toBe('00:00:04:12'); expect(parseTime(tl(), '1:30')).toBe(2250) })
  it.each(Array.from({ length: 30 }, (_, i) => i * 977 + 42))('reste cohérent après 1000 opérations aléatoires (graine %i)', seed => {
    const { p, run, tl } = setup(); let s = seed; const R = (n: number) => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % n }
    let done = 0; for (let i = 0; i < 1000; i++) {
      const ids = Object.keys(tl().clips), id = ids[R(ids.length || 1)], q: [string, any][] = [
        ['add_clips', { clips: [{ media: ['v', 'w', 'm'][R(3)], in: R(5), out: 5 + R(3), ...(R(2) ? { at: R(500) } : {}) }], mode: R(2) ? 'insert' : 'overwrite' }], ['split', { at: R(600) }], ['trim', { clip: id, edge: R(2) ? 'start' : 'end', delta: R(80) - 40, mode: ['normal', 'ripple', 'roll'][R(3)] }],
        ['move_clips', { clips: [id], delta: R(200) - 100, track_delta: R(3) - 1, mode: R(2) ? 'insert' : 'overwrite' }], ['delete_clips', { clips: [id], ripple: !!R(2) }], ['delete_ranges', { ranges: [[R(400), R(600)], [R(400), R(600)]] }], ['set_speed', { clips: [id], speed: [0.5, 2, -1, 1.3][R(4)], ripple: !!R(2) }], ['slip', { clip: id, delta: R(60) - 30 }], ['close_gaps', {}], ['split_edit', { clip: id, type: R(2) ? 'J' : 'L', frames: 1 + R(20) }]]
      const [n, a] = q[R(q.length)], before = JSON.stringify(p); try { run(n, a); done++ } catch (e: any) { if (e.name !== 'ZodError' && e.name !== 'EditError') throw e; Object.assign(p, JSON.parse(before)) }
      const v = invariants(p, tl()); if (v.length) throw new Error(`#${i} ${n} ${JSON.stringify(a)} : ${v[0]}`)
      if (Object.keys(tl().clips).length > 60) tl().clips = {}
    }
    expect(done).toBeGreaterThan(400)
  })
})
