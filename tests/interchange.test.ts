import { describe, expect, it } from 'vitest'
import { COMMANDS, newProject } from '../src/core/commands'
import { toEdl, toFcpxml, toOtio, toSrt } from '../src/core/interchange'
import { active, clipsOn } from '../src/core/util'

const film = () => {
  const p = newProject('é & <film>'); p.media.v = { id: 'v', name: 'Plan 1.mov', kind: 'video', path: '/r/Plan 1.mov', duration: 40, width: 1920, height: 1080, fps: 25, hasAudio: true, codec: 'h264', bitDepth: 8, space: 'rec709', size: 0, status: 'ready' }
  const run = (name: string, a: any) => { const c = COMMANDS.get(name)!; return c.run({ p, tl: active(p), by: 'agent', playhead: 0, selection: [] }, c.args.parse(a)) }
  run('add_clips', { clips: [{ media: 'v', in: 1, out: 5 }, { media: 'v', in: 10, out: 18 }, { media: 'v', in: 20, out: 24 }] }); const V = () => clipsOn(active(p), active(p).tracks[0].id); run('set_speed', { clips: [V()[1].id], speed: 2 }); run('set_speed', { clips: [V()[2].id], speed: -1 })
  run('add_title', { title: { text: 'Un' }, at: 120, duration: 25 }); run('add_title', { title: { text: 'Deux' }, at: 230, duration: 25 }); run('add_markers', { markers: [{ at: 210, text: 'Acte 2' }] }); run('set_transition', { clips: [V()[1].id], type: 'dissolve', duration: 10 }); return p
}
const frames = (s: string) => { const [a, b] = s.slice(0, -1).split('/').map(Number); return Math.round(a / (b || 1) * 25) }
describe('échanges', () => {
  it('FCPXML : chaque élément retombe sur son image, même accroché à un plan accéléré ou à l’envers', () => {
    const p = film(), tl = active(p), x = toFcpxml(p, tl), got: number[][] = [], at = (t: string, k: string) => frames(new RegExp(` ${k}="([^"]+)"`).exec(t)![1])
    let base = { off: 0, start: 0 }, marks: number[] = []; for (const t of x.slice(x.indexOf('<spine>')).match(/<(asset-clip|title|gap|marker) [^>]+>/g)!) { if (t.startsWith('<marker')) { marks.push(base.off + at(t, 'start') - base.start); continue } const o = at(t, 'offset'); if (/ lane=/.test(t)) got.push([base.off + o - base.start, at(t, 'duration')]); else { base = { off: o, start: at(t, 'start') }; got.push([o, at(t, 'duration')]) } }
    const sort = (l: number[][]) => l.map(q => q.join('+')).sort(); expect(sort(got)).toEqual(sort(Object.values(tl.clips).map(c => [c.start, c.dur]))); expect(marks).toEqual([210])
  })
  it('EDL : un fondu s’écrit en deux lignes du même événement', () => { const p = film(), l = toEdl(p, active(p)).split('\r\n').filter(q => /^002 /.test(q)); expect(l).toHaveLength(2); expect(l[0]).toMatch(/ C         00:00:04:20 00:00:04:20 01:00:03:20 01:00:03:20$/); expect(l[1]).toMatch(/ D    010 00:00:09:15 00:00:18:00 01:00:03:20 01:00:08:00$/); expect(toEdl(p, active(p))).toMatch(/^001 .* 00:00:01:00 00:00:04:20 01:00:00:00 01:00:03:20\r$/m) })
  it('OTIO : pistes et repères au complet', () => { const p = film(), o = JSON.parse(toOtio(p, active(p))); expect(o.tracks.children.map((t: any) => t.name)).toEqual(active(p).tracks.map(t => t.name)); expect(o.tracks.markers[0].marked_range.start_time.value).toBe(210) })
  it('SRT : l’arrondi ne perd jamais une seconde, au-delà d’une heure et en 23,976', () => {
    const p = film(), tl = active(p); tl.fps = [24000, 1001]; tl.tracks.push({ id: 's', kind: 'video', name: 'Sous-titres' }); tl.clips = {}; for (let i = 0; i < 3000; i++) tl.clips['s' + i] = { id: 's' + i, kind: 'title', name: '', track: 's', start: i * 37, dur: 30, in: 0, title: { text: 'x' } as any }
    let worst = 0; for (const [i, m] of [...toSrt(tl).matchAll(/(\d\d):(\d\d):(\d\d),(\d{3}) -->/g)].entries()) worst = Math.max(worst, Math.abs(+m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000 - i * 37 * 1001 / 24000)); expect(worst).toBeLessThan(0.0011)
  })
})
