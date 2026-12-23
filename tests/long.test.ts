// À l'échelle d'un long métrage : 3 000 plans sur des centaines de rushes.
import { describe, expect, it } from 'vitest'
import { COMMANDS, newProject } from '../src/core/commands'
import { invariants } from '../src/core/ops'
import { clipEnd, clipsOn, duration, lane, lastFrame, rankAt } from '../src/core/util'

const film = (n: number) => {
  const p = newProject('long'); for (let i = 0; i < 300; i++) p.media['m' + i] = { id: 'm' + i, name: `rush ${i}.mov`, kind: 'video', path: `/r/${i}.mov`, duration: 60, width: 1920, height: 1080, fps: 25, hasAudio: true, codec: 'h264', bitDepth: 8, space: 'rec709', size: 0, status: 'ready' }
  const run = (name: string, a: any) => { const c = COMMANDS.get(name)!; return c.run({ p, tl: p.timelines[p.active], by: 'agent', playhead: 0, selection: [] }, c.args.parse(a)) }
  run('add_clips', { clips: Array.from({ length: n }, (_, i) => ({ media: 'm' + i * 7 % 300, in: i % 50, out: i % 50 + 2 })) }); return { p, run, tl: () => p.timelines[p.active] }
}
describe('long métrage', () => {
  it('monte 3 000 plans et reste cohérent après des coupes', () => {
    const { p, run, tl } = film(3000); expect(duration(tl())).toBe(150000)
    for (let i = 0; i < 40; i++) run('split', { at: 1000 + i * 3500 + 11 }); run('delete_ranges', { ranges: [[5000, 5050], [90000, 90100]] }); expect(duration(tl())).toBe(149850); expect(invariants(p, tl())).toEqual([])
  }, 30000)
  it('retrouve le plan d’une image sans parcourir la piste', () => {
    const { tl } = film(500), t = tl(), id = t.tracks[0].id, l = lane(t, id); expect(l).toEqual(clipsOn(t, id)); expect(lastFrame(t)).toBe(duration(t))
    for (const f of [0, 1, 49, 50, 12345, 24999]) { const c = l[rankAt(l, f)]; expect(f >= c.start && f < clipEnd(c)).toBe(true) } expect(lane(t, id)).toBe(l)
  })
})
