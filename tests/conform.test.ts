import { describe, expect, it } from 'vitest'
import { COMMANDS, newProject } from '../src/core/commands'
import { fileTime, findMedia, fromEdl, readConform, type Conform } from '../src/core/conform'
import { toEdl, toFcpxml, toOtio } from '../src/core/interchange'
import type { Project } from '../src/core/types'
import { active, clipEnd, clipsOn } from '../src/core/util'

const film = (tc?: number) => {
  const p = newProject('Film'), base = { codec: 'h264', bitDepth: 8, space: 'rec709' as const, size: 1, status: 'ready' as const, fps: 25, hasAudio: true }
  p.media.v = { ...base, id: 'v', name: 'A001_C003.mov', kind: 'video', path: '/r/jour 1/A001_C003.mov', duration: 40, width: 1920, height: 1080, tc }; p.media.w = { ...base, id: 'w', name: 'B002_C010.mov', kind: 'video', path: '/r/B002_C010.mov', duration: 60, width: 1920, height: 1080 }; p.media.m = { ...base, id: 'm', name: 'Musique.wav', kind: 'audio', path: '/r/Musique.wav', duration: 90, width: 0, height: 0, fps: 0 }
  const run = (n: string, a: any) => { const c = COMMANDS.get(n)!; return c.run({ p, tl: active(p), by: 'agent', playhead: 0, selection: [] }, c.args.parse(a)) }
  run('add_clips', { clips: [{ media: 'v', in: 1, out: 5 }, { media: 'w', in: 10, out: 18 }, { media: 'v', in: 20, out: 24 }] }); run('add_clips', { clips: [{ media: 'm', in: 3, out: 15, at: 10, track: 'A2' }] }); run('add_clips', { clips: [{ media: 'w', in: 30, out: 32, at: 60, track: 'V2', video_only: true }] })
  const v = () => clipsOn(active(p), active(p).tracks[0].id); run('set_speed', { clips: [v()[1].id], speed: 2 }); run('set_transition', { clips: [v()[2].id], type: 'dissolve', duration: 12 }); run('add_markers', { markers: [{ at: 40, text: 'Scène 2' }] }); return { p, run }
}
/** Rejoue le chemin complet : fichier lu, rushes reliés, timeline refaite. */
const back = (p: Project, c: Conform) => {
  const f = (n: number) => n * c.fps[1] / c.fps[0], lanes = c.lanes.filter(l => l.pieces.length).map(l => ({ kind: l.kind, name: l.name, clips: l.pieces.map(({ src, title, in: i, ...r }) => { const s = src ? c.sources[src] : undefined, m = s && findMedia(s, Object.values(p.media)); if (s) expect(m, s.name).toBeTruthy(); const t = s && fileTime(i, f(r.dur) * Math.abs(r.speed), s, m); if (s) expect(t).not.toBeNull(); return { ...r, in: t ?? 0, ...(m ? { media: m.id } : {}), ...(title !== undefined ? { title } : {}) } }) }))
  const k = COMMANDS.get('build_timeline')!; k.run({ p, tl: active(p), by: 'agent', playhead: 0, selection: [] }, k.args.parse({ name: c.name, fps: c.fps, width: c.width ?? 1920, height: c.height ?? 1080, lanes, markers: c.markers })); return active(p)
}
const sig = (p: Project, kind = 'video') => active(p).tracks.filter(t => t.kind === kind).flatMap((t, i) => clipsOn(active(p), t.id).map(c => [i, c.media, c.start, clipEnd(c), +c.in.toFixed(2), c.speed ?? 1, c.tin?.dur ?? 0]))
describe('reprendre un montage', () => {
  for (const tc of [undefined, 36003.2]) for (const [n, out] of [['OTIO', toOtio], ['FCPXML', toFcpxml]] as const) it(`${n} : aller et retour à l’image près${tc ? ', avec timecode' : ''}`, () => {
    const { p } = film(tc), want = sig(p).map(x => n === 'FCPXML' || n === 'OTIO' ? x.slice(0, 6) : x), snd = sig(p, 'audio').map(x => x.slice(1, 6)).sort(), c = readConform(out(p, active(p)), 'x', [25, 1]); expect(c.fps).toEqual([25, 1]); back(p, c)
    expect(sig(p).map(x => x.slice(0, 6))).toEqual(want); expect(sig(p, 'audio').map(x => x.slice(1, 6)).sort()).toEqual(snd); expect(active(p).markers.map(m => [m.t, m.text])).toEqual([[40, 'Scène 2']]); expect(Object.values(active(p).clips).filter(c => c.link)).toHaveLength(6)
  })
  for (const tc of [undefined, 36003.2]) it(`EDL : coupes, vitesse et fondu reviennent${tc ? ', avec timecode' : ''}`, () => {
    const { p } = film(tc), want = sig(p).filter(x => x[0] === 0), c = readConform(toEdl(p, active(p)), 'x.edl', [25, 1]); back(p, c); expect(sig(p)).toEqual(want)
  })
  it('EDL d’une autre machine : heure de départ, bobines, son, fondu au noir', () => {
    const c = fromEdl(`TITLE: BOBINE 1\r\nFCM: NON-DROP FRAME\r\n\r\n001  A001C003 V     C        10:00:04:05 10:00:08:05 01:00:00:00 01:00:04:00\r\n* FROM CLIP NAME: A001_C003.mov\r\n001  A001C003 A     C        10:00:04:05 10:00:08:05 01:00:00:00 01:00:04:00\r\n002  BL       V     C        00:00:00:00 00:00:00:00 01:00:04:00 01:00:04:00\r\n002  B002C010 V     D    024 00:00:12:00 00:00:14:00 01:00:04:00 01:00:06:00\r\n* TO CLIP NAME: B002_C010.mov\r\n`, [25, 1])
    expect(c.name).toBe('BOBINE 1'); const v = c.lanes.find(l => l.kind === 'video')!.pieces; expect(v.map(p => [p.start, p.dur, +p.in.toFixed(2), p.tin?.dur])).toEqual([[0, 100, 36004.2, undefined], [100, 50, 12, 24]]); expect(c.lanes.find(l => l.kind === 'audio')!.pieces).toHaveLength(1)
  })
  it('XML de Premiere : fondu, vitesse, son en double, rush déclaré une seule fois', () => {
    const file = `<file id="f1"><name>A001_C003.mov</name><pathurl>file://localhost/r/jour%201/A001_C003.mov</pathurl><rate><timebase>24</timebase><ntsc>TRUE</ntsc></rate><duration>960</duration><timecode><rate><timebase>24</timebase><ntsc>TRUE</ntsc></rate><string>01:00:00:00</string><frame>86400</frame></timecode><media><video/><audio/></media></file>`, r = '<rate><timebase>24</timebase><ntsc>TRUE</ntsc></rate>', item = (id: string, s: number, e: number, i: number, o: number, f: string, x = '') => `<clipitem id="${id}"><name>A001</name><enabled>TRUE</enabled>${r}<start>${s}</start><end>${e}</end><in>${i}</in><out>${o}</out>${f}${x}</clipitem>`, tr = `<transitionitem><start>90</start><end>110</end><alignment>center</alignment>${r}<effect><name>Cross Dissolve</name></effect></transitionitem>`
    const au = `<track>${item('a1', 0, 100, 24, 124, '<file id="f1"/>')}</track>`, c = readConform(`<?xml version="1.0"?>\n<!DOCTYPE xmeml>\n<xmeml version="4"><sequence id="s"><name>Scène &amp; fin</name>${r}<media><video><format><samplecharacteristics><width>1998</width><height>1080</height></samplecharacteristics></format><track>${item('1', 0, -1, 24, 134, file)}${tr}${item('2', -1, 200, 290, 400, '<file id="f1"/>', '<filter><effect><effectid>timeremap</effectid><parameter><parameterid>speed</parameterid><value>50</value></parameter></effect></filter>')}</track></video><audio>${au}${au}</audio></media><marker><name>Fin</name><in>199</in></marker></sequence></xmeml>`, 'x.xml', [25, 1])
    expect(c).toMatchObject({ name: 'Scène & fin', fps: [24000, 1001], width: 1998, height: 1080 }); expect(Object.values(c.sources)[0].path).toBe('/r/jour 1/A001_C003.mov'); const [a, b] = c.lanes[0].pieces; expect([a.start, a.dur, b.start, b.dur, b.tin?.dur, b.speed]).toEqual([0, 100, 100, 100, 20, 0.5]); expect(a.in).toBeCloseTo(3603.6 + 24 * 1001 / 24000, 3); expect(c.lanes.filter(l => l.kind === 'audio')).toHaveLength(1); expect(c.markers).toEqual([{ t: 199, text: 'Fin' }])
  })
  it('FCPXML de Final Cut : plan accroché, synchronisé, titre, fondu et rush déclaré dans media-rep', () => {
    const c = readConform(`<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE fcpxml><fcpxml version="1.11"><resources><format id="r1" name="FFVideoFormat1080p24" frameDuration="100/2400s" width="1920" height="1080"/><asset id="r2" name="A" start="3600s" duration="100s" hasVideo="1" hasAudio="1" format="r1"><media-rep kind="original-media" src="file:///r/A.mov"/></asset><asset id="r3" name="M" start="0s" duration="200s" hasAudio="1"><media-rep src="file:///r/M.wav"/></asset></resources><library><event><project name="Court"><sequence format="r1" duration="20s"><spine><asset-clip ref="r2" offset="0s" name="A" start="3610s" duration="5s"><asset-clip ref="r3" lane="-1" offset="3611s" name="M" start="2s" duration="8s"/><title lane="1" offset="3612s" duration="2s" name="T"><text><text-style ref="t">Il était</text-style></text></title></asset-clip><transition name="Cross Dissolve" offset="108/24s" duration="1s"/><sync-clip offset="5s" name="S" duration="4s" start="10s"><spine><asset-clip ref="r2" offset="0s" start="3650s" duration="30s"/></spine></sync-clip></spine></sequence></project></event></library></fcpxml>`, 'x.fcpxml', [25, 1])
    expect(c.fps).toEqual([24, 1]); const v = c.lanes.filter(l => l.kind === 'video'), a = c.lanes.filter(l => l.kind === 'audio'); expect(v[0].pieces.map(p => [p.start, p.dur, p.in, p.tin?.dur])).toEqual([[0, 120, 3610, undefined], [120, 96, 3660, 24]]); expect(v[1].pieces[0]).toMatchObject({ title: 'Il était', start: 48, dur: 48 }); expect(a[1].pieces[0]).toMatchObject({ start: 24, dur: 192, in: 2 })
  })
  it('temps de source : le timecode du fichier, sinon l’heure ronde, sinon rien', () => {
    const s = { path: 'a', name: 'a' }, m = { duration: 30, tc: 36000 } as any; expect(fileTime(36010, 5, s, m)).toBeCloseTo(10); expect(fileTime(3605, 5, s, { duration: 30 } as any)).toBeCloseTo(5); expect(fileTime(99, 5, s, { duration: 30 } as any)).toBeNull()
  })
})
