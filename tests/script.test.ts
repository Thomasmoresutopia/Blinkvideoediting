import { describe, it, expect } from 'vitest'
import { produce } from 'immer'
import { COMMANDS, newProject } from '../src/core/commands'
import type { Media, Project, Word } from '../src/core/types'
import { active, duration, clipsOn } from '../src/core/util'
import { invariants, mediaClip } from '../src/core/ops'
import { Script, conflicts, matchScript } from '../src/core/script'
import { currentReview, pictureGaps, qualityReport, sourceIssues } from '../src/core/quality'

function setup() {
  const p = newProject('Traversées'), tl = active(p)
  for (const id of ['a','b']) {
    const words: Word[] = ["L'été", 'dernier,', 'je', 'suis', 'parti.', 'Enfin.'].map((w,i) =>
      ({ w, t: 1 + i * 0.5 + (id === 'b' ? 2 : 0), d: 0.3 }))
    p.media[id] = { id, name: id + '.mov', path: id, status: 'ready', hasAudio: true,
      width: 1920, height: 1080, kind: 'video', duration: 10, fps: 25, bitDepth: 8, size: 12, space: 'rec709',
      transcript: { language: 'fr', model: 'test', segments: [words.slice(0,2), words.slice(2)].map(ws =>
        ({ words: ws, t: ws[0].t, d: ws.length * 0.5, text: ws.map(w => w.w).join(' ') })) } } as Media
  }
  const find = (quote: string, near?: number) => matchScript(p, tl, Script.parse({ lines: [{ quote, near }] }))[0]
  return { p, tl, find }
}
const lines = [{ quote: 'Je suis parti', media: 'b', near: 4, why: 'Ouverture' }, { quote: 'L’été dernier', media: 'a', near: 1 }]
const assemble = (p: Project, opts = {}) => produce(p, d => {
  const cmd = COMMANDS.get('assemble_script')!
  cmd.run({ p: d, tl: active(d), by: 'user', selection: [], playhead: 0 }, cmd.args.parse({ lines, ...opts }))
})
describe('conducteur', () => {
  it('retrouve deux prises malgré la ponctuation, la casse et les accents, entre deux segments', () => {
    const { find } = setup()
    expect(find('L’ETE dernier je', 3).takes.map(t => [t.media,t.from,t.to])).toEqual([['b',3,4.3],['a',1,2.3]])
    expect(find('été dernier').total).toBe(0)
    expect(find('je parti').total).toBe(0)
    expect(find('...').total).toBe(0)
  })
  it('ne raccorde ni deux rushes ni une longue interruption', () => {
    const { p, find } = setup()
    for (const m of Object.values(p.media)) m.transcript!.segments[1].words[3].t = 9
    expect(find('parti enfin').total).toBe(0)
    expect(find("Enfin l'été").total).toBe(0)
  })
  it('respecte les limites de source et les marges entre les mots', () => {
    const { p, find } = setup()
    p.media.a.duration = 3.8
    expect(find('Enfin').takes[0]).toMatchObject({ start: 85, frames: 10 })
    expect(find('Je suis parti').takes[0]).toMatchObject({ start: 47, frames: 38 })
  })
  it('écarte les médias indisponibles et les horodatages invalides', () => {
    const { p, find } = setup()
    p.media.a.status = 'error'
    p.media.b.transcript!.segments[0].words[1].d = NaN
    expect(find('dernier').total).toBe(0)
  })
  it('évite les doubles emplois et autorise deux prises distinctes', () => {
    const { find } = setup()
    const a = find('je suis').takes, b = find('suis parti').takes
    expect([...conflicts([a[0], b[1], b[0]])]).toEqual([0,2])
    expect(conflicts([a[0], b[1]]).size).toBe(0)
  })
  it('refuse une prise périmée, une invention et une répétition sans créer de timeline', () => {
    const { p } = setup()
    expect(() => assemble(p,{ lines: [{ ...lines[0], near: 4.1 }] })).toThrow(/vérifier/)
    expect(() => assemble(p,{ lines: [{ ...lines[0], quote: 'jamais' }] })).toThrow(/vérifier/)
    expect(() => assemble(p,{ lines: [lines[0],lines[0]] })).toThrow(/mêmes mots/)
    expect(Object.keys(p.timelines)).toHaveLength(1)
  })
  it('assemble en une opération au format HDR et à cadence fractionnaire, avec repères et sous-titres', () => {
    const { p, tl } = setup()
    tl.output = 'pq'; tl.peak = 1200; tl.fps = [24000,1001]
    const after = assemble(p,{ subtitles:true }), t = active(after)
    expect(after.timelines[p.active]).toBe(tl)
    expect(t).toMatchObject({ output:'pq', peak:1200, fps:[24000,1001] })
    const v = clipsOn(t, t.tracks[0].id), a = clipsOn(t,t.tracks.find(track => track.name === 'A1')!.id)
    expect(v.map(x => x.media)).toEqual(['b','a'])
    expect(v.map(x => x.link)).toEqual(a.map(x => x.link))
    expect(v[0].dur).toBe(v[1].start)
    expect(t.markers.map(m => m.t)).toEqual([0,v[1].start])
    expect(t.markers[0].text).toContain('Ouverture')
    expect(duration(t)).toBe(v[0].dur+v[1].dur)
    expect(Object.values(t.clips).filter(x=>x.title)).toHaveLength(2)
    expect(invariants(after,t)).toEqual([])
  })
  it('garde le texte caméra quand le son de la perche ne porte aucune transcription', () => {
    const { p } = setup()
    p.media.mic = { ...p.media.a, kind:'audio', id:'mic', transcript:undefined }
    p.media.b.sync = { media:'mic', offset:0.1, by:'son' }
    const t = active(assemble(p,{ subtitles:true, markers:false }))
    expect(clipsOn(t,t.tracks.find(track => track.name === 'A1')!.id)[0].media).toBe('mic')
    expect(t.markers).toHaveLength(0)
    expect(Object.values(t.clips).map(x=>x.title?.text)).toContain('je suis parti.')
  })
  it('borne les demandes externes', () => {
    for (const x of [{lines:[]},{lines,margin:-1},{lines,target:Infinity},{lines,extra:true},{lines:Array(201).fill(lines[0])}])
      expect(Script.safeParse(x).success).toBe(false)
  })
})
describe('contrôle de livraison', () => {
  it('conserve le contrôle pendant la préparation sonore et détecte un changement de montage', () => {
    const { p } = setup()
    const pcm = produce(p,d=>{d.media.a.pcm = 'cache.f32'})
    expect(currentReview(p,pcm)).toBe(true)
    expect(currentReview(p,assemble(p))).toBe(false)
    expect(currentReview(p,produce(p,d=>{d.media.a.status='error'}))).toBe(false)
  })
  it('détecte le trou sous les sous-titres en tenant compte des superpositions', () => {
    const { p, tl } = setup()
    tl.tracks.push({ id:'s', kind:'video', name:'Sous-titres' })
    const a = mediaClip(p.media.a, tl.tracks[0].id, 0, 100, 0)
    const b = { ...a, start:101, dur:4 }, cover = { ...a, start:5, dur:5 }
    const sub = { ...a, track:'s', kind:'title' as const, dur:105 }
    tl.clips = { a,b,sub,cover }
    expect(pictureGaps(tl,[sub, b, cover, a])).toMatchObject([{ at:100, level:'grave' }])
    expect(pictureGaps(tl,[{...sub,track:'carton'}])).toEqual([])
  })
  it('signale une perche absente et produit un rapport avec timecode sans chemin privé', () => {
    const { p, tl } = setup()
    const a = mediaClip(p.media.a, tl.tracks[1].id, 25, 100, 0)
    tl.clips[a.id] = a
    p.media.a.error = 'Fichier introuvable'; p.media.a.path = '/secret/prive'
    const issues = sourceIssues(p,[a])
    expect(issues[0]).toMatchObject({level:'grave', at:25, clip:a.id})
    const report = qualityReport(p,tl,{issues})
    expect(report).toContain('00:00:01:00')
    expect(report).not.toContain('secret')
  })
})
