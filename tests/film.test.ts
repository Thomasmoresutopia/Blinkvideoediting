// Finition : sous-montages, vitesse variable, console, groupes et versions d'étalonnage, sous-titres importés.
import { describe, expect, it } from 'vitest'
import { mixdown, nestKey, pcmSpec, RATE } from '../src/audio/graph'
import { COMMANDS, newProject } from '../src/core/commands'
import { fullGrade } from '../src/core/grades'
import { mediaIn } from '../src/core/nest'
import { invariants } from '../src/core/ops'
import { advance, clipEnd, clipsOn, duration, frameOf, srcSpan, srcTime } from '../src/core/util'
import { compare } from '../src/core/compare'
import { readSubtitles } from '../src/core/subtitles'
import { fillIn } from '../src/core/tokens'
import { warp } from '../electron/warp'
void mixdown

const setup = () => {
  const p = newProject('t'), base = { path: '', codec: 'h264', bitDepth: 8, space: 'rec709' as const, size: 0, status: 'ready' as const }
  p.media.v = { ...base, id: 'v', name: 'Interview.mov', kind: 'video', duration: 20, width: 1920, height: 1080, fps: 25, hasAudio: true }
  p.media.w = { ...base, id: 'w', name: 'Lac.mov', kind: 'video', duration: 8, width: 1920, height: 1080, fps: 25, hasAudio: false }
  p.media.m = { ...base, id: 'm', name: 'Musique.wav', kind: 'audio', duration: 60, width: 0, height: 0, fps: 0, hasAudio: true }
  const run = (name: string, a: any = {}, selection: string[] = []) => { const c = COMMANDS.get(name)!; return c.run({ p, tl: p.timelines[p.active], by: 'agent', playhead: 0, selection }, c.args.parse(a)) }, tl = () => p.timelines[p.active], ok = () => { for (const t of Object.values(p.timelines)) expect(invariants(p, t)).toEqual([]) }
  return { p, run, tl, ok, on: (n: string) => clipsOn(tl(), tl().tracks.find(t => t.name === n)!.id) }
}
const three = () => { const s = setup(); s.run('add_clips', { clips: [{ media: 'v', in: 0, out: 2 }, { media: 'v', in: 4, out: 6 }, { media: 'v', in: 8, out: 10 }] }); return s }

describe('sous-montages', () => {
  it('réunit des plans à leur place, image et son, puis les rend', () => {
    const { p, run, tl, ok, on } = three(), v = on('V1'), r = run('create_compound', { clips: [v[0].id, v[1].id], name: 'Ouverture' }); ok()
    expect(on('V1').map(c => [c.kind, c.start, c.dur])).toEqual([['nest', 0, 100], ['media', 100, 50]]); expect(on('A1').map(c => [c.kind, c.start, c.dur])).toEqual([['nest', 0, 100], ['media', 100, 50]]); expect(duration(tl())).toBe(150)
    expect(Object.keys(p.timelines[r.timeline].clips)).toHaveLength(4); expect(mediaIn(p, tl())).toEqual(['v'])
    run('break_compound', { clip: on('V1')[0].id }); ok(); expect(on('V1').map(c => [c.kind, c.start, c.dur, c.in])).toEqual([['media', 0, 50, 0], ['media', 50, 50, 4], ['media', 100, 50, 8]]); expect(on('A1')).toHaveLength(3)
  })
  it('se coupe et se défait avec ses bords', () => {
    const { run, ok, on } = three(), v = on('V1'); run('create_compound', { clips: [v[0].id, v[1].id] }); run('trim', { clip: on('V1')[0].id, edge: 'start', delta: 20, mode: 'ripple' }); run('trim', { clip: on('V1')[0].id, edge: 'end', delta: -10, mode: 'ripple' }); ok(); expect(on('V1')[0].dur).toBe(70)
    run('break_compound', { clip: on('V1')[0].id }); ok(); expect(on('V1').slice(0, 2).map(c => [c.start, c.dur, c.in])).toEqual([[0, 30, 0.8], [30, 40, 4]])
  })
  it('ne tourne jamais en rond et ne perd pas un montage posé ailleurs', () => {
    const { p, run, tl, on } = three(), main = tl().id, r = run('create_compound', { clips: [on('V1')[0].id], name: 'Scène' }); run('open_timeline', { timeline: r.timeline }); expect(() => run('nest_timeline', { timeline: main })).toThrow(/en rond/); expect(() => run('delete_timeline', { timeline: r.timeline })).toThrow(/posé dans/)
    run('open_timeline', { timeline: main }); expect(Object.keys(p.timelines)).toHaveLength(2)
  })
  it('garde à part les réglages des pistes emportées', () => {
    const { p, run, tl, ok, on } = three(); run('add_clips', { clips: [{ media: 'm', out: 2, at: 0, track: 'A2' }] }); run('update_track', { track: 'A2', gain: -12 }); const r = run('create_compound', { clips: [on('V1')[0].id, on('A2')[0].id] }); ok()
    const n = p.timelines[r.timeline]; expect(n.tracks.find(t => t.name === 'A2')!.gain).toBe(-12); expect(tl().tracks.find(t => t.name === 'A1')!.gain).toBeUndefined(); expect(on('A1')[0].kind).toBe('nest')
  })
  it('son : la clé suit ce qui s’entend', () => { const { p, run, on } = three(), r = run('create_compound', { clips: [on('V1')[0].id] }), k = nestKey(p, r.timeline); const a = Object.values(p.timelines[r.timeline].clips).find(c => p.timelines[r.timeline].tracks.find(t => t.id === c.track)!.kind === 'audio')!; p.timelines[r.timeline].clips = { ...p.timelines[r.timeline].clips, [a.id]: { ...a, audio: { gain: -6 } } }; expect(nestKey(p, r.timeline)).not.toBe(k); expect(pcmSpec(p, on('A1')[0]).key).toContain('nest') })
})
describe('vitesse variable', () => {
  it('garde le passage, change la durée et recale la suite', () => {
    const { run, tl, ok, on } = three(), id = on('V1')[1].id; run('set_ramp', { clip: id, preset: 'impact' }); ok(); const c = tl().clips[id]
    expect(srcSpan(tl(), c)).toBeCloseTo(2, 1); expect(c.in).toBe(4); expect(on('V1')[2].start).toBe(clipEnd(c)); expect(on('A1')[1].dur).toBe(c.dur)
    for (const f of [3, 17, c.dur >> 1]) expect(frameOf(tl(), c, srcTime(tl(), c, f))).toBeCloseTo(f, 3)
  })
  it('se coupe sans saut dans le rush, et s’efface avec une vitesse constante', () => {
    const { run, tl, ok, on } = three(), id = on('V1')[0].id; run('set_ramp', { clip: id, keys: [{ t: 0, v: 1 }, { t: 40, v: 0.25 }], keep_duration: true }); const c = tl().clips[id], t = c.in + advance(tl(), c, 30); run('split', { clips: [id], at: 30 }); ok(); const r = on('V1')[1]; expect(r.start).toBe(30); expect(r.in).toBeCloseTo(t, 4); expect(srcTime(tl(), r, 5)).toBeGreaterThan(t)
    run('set_speed', { clips: [id], speed: 1 }); expect(tl().clips[id].ramp).toBeUndefined(); ok()
  })
  it('étire le son sans changer sa hauteur', () => {
    const f = 440, src = (at: number, n: number) => { const o = new Float32Array(n * 2); for (let i = 0; i < n; i++) o[i * 2] = o[i * 2 + 1] = Math.sin(2 * Math.PI * f * (at + i) / RATE) * 0.5; return o }, o = warp(src, { in: 0, fps: 25, v: Array.from({ length: 50 }, (_, i) => 1 - i / 50 * 0.5) }), N = o.length / 2; expect(N).toBe(96000)
    let z = 0; for (let i = 9600; i < N - 9600; i++) if (o[i * 2 - 2] < 0 && o[i * 2] >= 0) z++; expect(z / ((N - 19200) / RATE)).toBeGreaterThan(425); expect(z / ((N - 19200) / RATE)).toBeLessThan(455)
  })
})
describe('montage précis', () => {
  it('quatre points : le passage remplit l’espace', () => { const { run, ok, on, tl } = three(); run('add_clips', { clips: [{ media: 'w', in: 1, out: 3, at: 50, until: 100 }], mode: 'overwrite' }); ok(); const c = on('V1')[1]; expect([c.start, c.dur, c.speed ?? 1]).toEqual([50, 50, 1]); run('add_clips', { clips: [{ media: 'w', in: 1, out: 3, at: 50, until: 75 }], mode: 'overwrite' }); const d = on('V1').find(x => x.start === 50)!; expect([d.dur, d.speed]).toEqual([25, 2]); expect(duration(tl())).toBe(150) })
  it('fait glisser un plan entre ses voisins', () => { const { run, ok, on } = three(), id = on('V1')[1].id; const r = run('slide', { clip: id, delta: 10 }); ok(); expect(r.applied).toBe(10); expect(on('V1').map(c => [c.start, c.dur, c.in])).toEqual([[0, 60, 0], [60, 50, 4], [110, 40, 8.4]]) })
  it('colle les réglages choisis', () => { const { run, on } = three(), [a, b, c] = on('V1').map(x => x.id); run('update_clips', { clips: [a], transform: { scale: 1.2 } }); run('grade', { clips: [a], new_node: 'Look', set: { exposure: 0.5 } }); run('copy_attributes', { from: a, to: [b, c], what: ['cadre'] }); expect(on('V1')[1].tf?.scale).toBe(1.2); expect(on('V1')[1].grade).toBeUndefined(); run('copy_attributes', { from: a, to: [c] }); expect(on('V1')[2].grade!.nodes[0].exposure).toBe(0.5); expect(on('V1')[2].grade!.nodes[0].id).not.toBe(on('V1')[0].grade!.nodes[0].id) })
  it('pose des sous-titres importés sans chevauchement', () => { const { run, ok, on } = three(); const r = run('import_subtitles', { items: [{ from: 0.5, to: 2.2, text: 'Un' }, { from: 2, to: 3, text: 'Deux\nlignes' }] }); ok(); expect(r.subtitles).toBe(2); expect(on('Sous-titres').map(c => [c.start, clipEnd(c), c.title!.text])).toEqual([[13, 50, 'Un'], [50, 75, 'Deux\nlignes']]) })
})
describe('console', () => {
  it('traite un plan, une piste, un bus et la sortie', () => {
    const { run, tl, on } = three(); run('add_audio_fx', { target: on('V1')[0].id, type: 'compresseur', params: { seuil: -30 } }); expect(on('A1')[0].audio!.fx![0]).toMatchObject({ type: 'compresseur', on: true, params: { seuil: -30 } })
    run('add_audio_fx', { target: 'piste:A1', preset: 'voix' }); expect(tl().tracks.find(t => t.name === 'A1')!.fx!.length).toBeGreaterThan(2); run('add_bus', { name: 'Église', preset: 'eglise', sends: [{ track: 'A1', gain: -9 }] }); expect(tl().buses![0].fx![0].params.melange).toBe(1); expect(tl().tracks.find(t => t.name === 'A1')!.sends).toEqual([{ bus: tl().buses![0].id, gain: -9 }])
    run('add_audio_fx', { target: 'sortie', type: 'limiteur' }); run('update_audio_fx', { target: 'sortie', effect: 'limiteur', params: { plafond: -3 } }); expect(tl().master!.fx![0].params.plafond).toBe(-3); expect(() => run('add_audio_fx', { target: 'piste:A1', type: 'eq', params: { nimporte: 1 } })).toThrow(/Réglages/); expect(() => run('add_audio_fx', { target: 'bus:Rien', type: 'eq' })).toThrow(/Église/)
    run('update_bus', { bus: 'église', remove: true }); expect(tl().buses).toEqual([]); expect(tl().tracks.find(t => t.name === 'A1')!.sends).toEqual([])
  })
  it('automatise un volume sans changer ce qui précède', () => { const { run, tl } = three(); run('update_track', { track: 'A1', gain: -3 }); run('automate', { target: 'piste:A1', keys: [{ t: 50, v: -3 }, { t: 75, v: -20 }], add: true }); expect(tl().tracks.find(t => t.name === 'A1')!.gain).toEqual({ k: [{ t: 49, v: -3 }, { t: 50, v: -3 }, { t: 75, v: -20 }] }); run('automate', { target: 'piste:A1', keys: [] }); expect(tl().tracks.find(t => t.name === 'A1')!.gain).toBe(-3) })
})
describe('étalonnage de scène', () => {
  it('un nœud de groupe s’applique à tous ses plans, avant et après', () => {
    const { run, tl, on } = three(), [a, b] = on('V1').map(c => c.id); run('grade', { clips: [a], new_node: 'Plan', set: { exposure: 0.2 } }); run('group_clips', { clips: [a, b], group: 'Cuisine' }); run('grade', { clips: [a], new_node: 'Caméra', where: 'groupe-avant', set: { temp: 10 } }); run('grade', { clips: [b], new_node: 'Look', where: 'groupe-apres', set: { contrast: 1.2 } })
    expect(fullGrade(tl(), tl().clips[a])!.nodes.map(n => n.name)).toEqual(['Caméra', 'Plan', 'Look']); expect(fullGrade(tl(), tl().clips[b])!.nodes.map(n => n.name)).toEqual(['Caméra', 'Look']); const g = tl().groups![0].after!.nodes[0].id; run('grade', { clips: [a], node: g, set: { contrast: 1.4 } }); expect(tl().groups![0].after!.nodes[0].contrast).toBe(1.4); expect(tl().clips[a].grade!.nodes).toHaveLength(1)
    expect(() => run('grade', { clips: [on('V1')[2].id], new_node: 'X', where: 'groupe-avant', set: {} })).toThrow(/aucun groupe/); run('group_clips', { clips: [a, b], group: null }); expect(tl().groups).toHaveLength(1); run('group_clips', { group: 'cuisine', delete: true }); expect(tl().groups).toEqual([])
  })
  it('garde et reprend des versions', () => { const { run, tl, on } = three(), a = on('V1')[0].id; run('grade', { clips: [a], new_node: 'P', set: { exposure: 1 } }); run('grade_version', { clips: [a], save: 'Chaud' }); run('grade', { clips: [a], node: 'P', set: { exposure: -1 } }); run('grade_version', { clips: [a], save: 'Froid' }); run('grade_version', { clips: [a], use: 'chaud' }); expect(tl().clips[a].grade!.nodes[0].exposure).toBe(1); run('grade', { clips: [a], node: 'P', set: { exposure: 0 } }); expect(tl().clips[a].versions![0].grade.nodes[0].exposure).toBe(1); expect(() => run('grade_version', { clips: [a], use: 'Neige' })).toThrow(/Chaud, Froid/) })
})
describe('sous-titres écrits', () => {
  it('lit SRT, VTT et ASS', () => {
    expect(readSubtitles('\ufeff1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Bonjour</i>\r\ntoi\r\n\r\n2\r\n00:01:00,000 --> 00:01:01,000\r\nFin\r\n')).toEqual([{ from: 1, to: 2.5, text: 'Bonjour\ntoi' }, { from: 60, to: 61, text: 'Fin' }])
    expect(readSubtitles('WEBVTT\n\nNOTE x\n\nintro\n00:01.000 --> 00:02.000 align:start\nA &amp; B\n\n00:03.000 --> 00:04.000\nC')).toEqual([{ from: 1, to: 2, text: 'A & B' }, { from: 3, to: 4, text: 'C' }])
    expect(readSubtitles('[Script Info]\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.20,Default,,0,0,0,,{\\an8}Oui, bien\\Nsûr\n')).toEqual([{ from: 1, to: 2.2, text: 'Oui, bien\nsûr' }])
  })
  it('lit des blocs collés sans ligne vide', () => { expect(readSubtitles('1\n00:00:01,000 --> 00:00:02,000\nUn\n2\n00:00:03,000 --> 00:00:04,000\nDeux')).toEqual([{ from: 1, to: 2, text: 'Un' }, { from: 3, to: 4, text: 'Deux' }]) })
})
describe('comparaison', () => {
  it('voit une insertion sans accuser les plans qu’elle pousse', () => { const { p, run, tl, on } = three(), a = tl().id; run('duplicate_timeline', { name: 'V2' }); run('add_clips', { clips: [{ media: 'w', in: 0, out: 1, at: 50, video_only: true }], mode: 'insert' }); run('trim', { clip: on('V1')[0].id, edge: 'start', delta: 5, mode: 'ripple' }); run('grade', { clips: [on('V1')[3].id], new_node: 'X', set: { exposure: 1 } })
    const r = compare(p, p.timelines[a], tl()), v = r.changes.filter(c => c.track === 'V1'); expect(v.map(c => [c.what, c.name, c.detail])).toEqual([['recoupé', 'Interview', 'entrée +5 im.'], ['ajouté', 'Lac', '1.0 s'], ['remanié', 'Interview', 'étalonnage']]); expect(r.shift).toBe(20) })
  it('voit un plan passé devant l’autre', () => { const { p, run, tl, on } = three(), a = tl().id; run('duplicate_timeline', { name: 'V2' }); const id = on('V1')[2].id; for (const c of Object.values(tl().clips)) { const k = tl().clips[id], l = c.link === k.link; if (l) c.start = 0; else c.start += 50 } const r = compare(p, p.timelines[a], tl()); expect(r.changes.filter(c => c.track === 'V1').map(c => [c.what, c.detail])).toEqual([['déplacé', 'était à 00:00:04:00']]) })
})
describe('repères', () => { it('disent le plan et le timecode du moment', () => { const { p, run, tl } = three(); p.media.v.tc = 3600; run('burn_in', {}); const t = Object.values(tl().clips).find(c => c.name === 'Repères')!; expect(t.dur).toBe(150); expect(fillIn(p, tl(), 60, t.title!.text)).toBe('00:00:02:10     plan 002     Interview.mov  01:00:04:10'); run('burn_in', { on: false }); expect(tl().tracks.some(x => x.name === 'Repères')).toBe(false) }) })
