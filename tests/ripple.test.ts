// Décaler la suite d'un film sans rien désynchroniser : cas précis, puis opérations au hasard.
import { describe, expect, it } from 'vitest'
import { COMMANDS, newProject } from '../src/core/commands'
import { drift, invariants } from '../src/core/ops'
import { clipEnd, clipsOn, duration, speedOf } from '../src/core/util'

const setup = (n = 4) => {
  const p = newProject('t'), base = { path: '', codec: 'h264', bitDepth: 8, space: 'rec709' as const, size: 0, status: 'ready' as const, width: 1920, height: 1080, fps: 25, hasAudio: true, kind: 'video' as const, duration: 12 }
  for (let i = 0; i < 5; i++) p.media['m' + i] = { ...base, id: 'm' + i, name: `m${i}.mov` }
  p.media.z = { ...base, id: 'z', name: 'z.wav', kind: 'audio', width: 0, height: 0, fps: 0, duration: 600 }
  const tl = () => p.timelines[p.active], run = (name: string, a: any = {}) => { const c = COMMANDS.get(name)!; return c.run({ p, tl: tl(), by: 'agent', playhead: 0, selection: [] }, c.args.parse(a)) }
  const on = (t: string) => clipsOn(tl(), tl().tracks.find(x => x.name === t)!.id), at = (t: string) => on(t).map(c => [c.start, clipEnd(c)])
  run('add_clips', { clips: Array.from({ length: n }, (_, i) => ({ media: 'm' + i % 5, in: 2, out: 6 })) }); run('add_track', { kind: 'video' }); return { p, tl, run, on, at }
}
const title = (run: any, at: number, duration = 20) => run('add_title', { title: { text: 'T' }, at, duration, track: 'V2' })

describe('décaler la suite', () => {
  it('retirer un sous-titre ne bouge ni le film ni les autres sous-titres', () => {
    const { run, at, on } = setup(); for (const x of [10, 110, 210, 310]) title(run, x); run('delete_clips', { clips: [on('V2')[0].id], ripple: true })
    expect(at('V2')).toEqual([[110, 130], [210, 230], [310, 330]]); expect(at('V1')).toEqual([[0, 100], [100, 200], [200, 300], [300, 400]])
  })
  it('retirer un plan emporte ses titres, garde la musique qui le traverse, et avance tout le reste d’autant', () => {
    const { run, at, on } = setup(); for (const x of [10, 110, 210, 310]) title(run, x); run('add_clips', { clips: [{ media: 'z', out: 10, at: 0, track: 'A2' }, { media: 'z', in: 50, out: 54, at: 300, track: 'A2' }] })
    const r = run('delete_clips', { clips: [on('V1')[1].id], ripple: true }); expect(r.also_removed).toHaveLength(1)
    expect(at('V1')).toEqual([[0, 100], [100, 200], [200, 300]]); expect(at('A1')).toEqual(at('V1')); expect(at('V2')).toEqual([[10, 30], [110, 130], [210, 230]]); expect(at('A2')).toEqual([[0, 200], [200, 300]])
  })
  it('rogner en ripple garde le décalage d’une coupe en J et le calage des titres', () => {
    const { run, at, on, tl } = setup(); title(run, 250); run('split_edit', { clip: on('V1')[1].id, type: 'J', frames: 10 }); expect(at('A1')[1]).toEqual([90, 200])
    run('trim', { clip: on('V1')[0].id, edge: 'end', delta: -30, mode: 'ripple' }); expect(at('V1')[1]).toEqual([70, 170]); expect(at('A1').slice(0, 2)).toEqual([[0, 60], [60, 170]]); expect(at('V2')).toEqual([[220, 240]]); expect(drift(tl())).toEqual([])
    run('trim', { clip: on('V1')[1].id, edge: 'start', delta: 20, mode: 'ripple' }); expect(at('V1')[1]).toEqual([70, 150]); expect(at('A1')[1]).toEqual([60, 150]); expect(drift(tl())).toEqual([])
  })
  it('insérer un plan à une coupe en J ne sépare pas le son de son image', () => {
    const { run, at, on, tl } = setup(); run('split_edit', { clip: on('V1')[1].id, type: 'J', frames: 10 }); run('add_clips', { clips: [{ media: 'm4', in: 0, out: 2, at: 100 }], mode: 'insert' })
    expect(at('V1').slice(0, 3)).toEqual([[0, 100], [100, 150], [150, 250]]); expect(at('A1').slice(0, 3)).toEqual([[0, 90], [100, 150], [150, 250]]); expect(drift(tl())).toEqual([])
  })
  it('déplacer un plan dans le récit emporte son titre', () => {
    const { run, at, on } = setup(); title(run, 110); const id = on('V1')[1].id; run('move_clips', { clips: [id], to: 400, mode: 'insert' })
    expect(on('V1')[3].id).toBe(id); expect(at('V1')).toEqual([[0, 100], [100, 200], [200, 300], [300, 400]]); expect(at('V2')).toEqual([[310, 330]])
  })
  it('changer la vitesse d’un plan décale aussi les titres qui suivent', () => {
    const { run, at, on, tl } = setup(); title(run, 210); run('set_speed', { clips: [on('V1')[0].id], speed: 2 }); expect(at('V1')[1]).toEqual([50, 150]); expect(at('A1')).toEqual(at('V1')); expect(at('V2')).toEqual([[160, 180]]); expect(drift(tl())).toEqual([])
  })
  describe('raccourcir un plan garde son fondu', () => {
    const fade = { type: 'dissolve', duration: 20 }, faded = () => { const x = setup(); x.run('set_transition', { clips: [x.on('V1')[1].id], ...fade }); return x }
    it('en retirant son début', () => { const { run, on, at } = faded(); run('delete_ranges', { ranges: [[100, 125]] }); expect(at('V1').slice(0, 2)).toEqual([[0, 100], [100, 175]]); expect(on('V1')[1].tin).toMatchObject({ type: 'dissolve', dur: 20 }) })
    it('en retirant la fin du plan d’avant et son début', () => { const { run, on } = faded(); run('delete_ranges', { ranges: [[90, 125]] }); expect(on('V1')[1].tin).toMatchObject({ dur: 20 }) })
    it('en coupant puis en jetant le premier morceau, même en deux fois', () => { const { run, on } = faded(); run('split', { at: 110 }); run('split', { at: 125 }); const [, a, b] = on('V1'); run('delete_clips', { clips: [a.id, b.id], ripple: true }); expect(on('V1')[1]).toMatchObject({ start: 100, dur: 75, tin: { dur: 20 } }) })
    it('en retirant la fin du film, le fondu de sortie reste', () => { const { run, on } = faded(); run('set_transition', { clips: [on('V1')[3].id], ...fade, edge: 'out' }); run('delete_ranges', { ranges: [[380, 400]] }); expect(on('V1')[3]).toMatchObject({ dur: 80, tout: { dur: 20 } }) })
    it('mais il ne dépasse jamais ce qui reste du plan', () => { const { run, on } = faded(); run('delete_ranges', { ranges: [[100, 190]] }); expect(on('V1')[1]).toMatchObject({ dur: 10, tin: { dur: 10 } }) })
    it('et un passage pris au milieu laisse une coupe franche', () => { const { run, on } = faded(); run('delete_ranges', { ranges: [[130, 150]] }); expect(on('V1')[1].tin).toMatchObject({ dur: 20 }); expect(on('V1')[2].tin).toBeUndefined() })
    it('jeter le plan entier ne donne pas son fondu au suivant', () => { const { run, on } = faded(); run('delete_clips', { clips: [on('V1')[1].id], ripple: true }); expect(on('V1')[1].tin).toBeUndefined() })
    it('recouvrir le début d’un plan retire son fondu, le voisin a changé', () => { const { run, on } = faded(); run('add_clips', { clips: [{ media: 'm4', in: 0, out: 1, at: 100, track: 'V1', video_only: true }], mode: 'overwrite' }); expect(on('V1')[2].tin).toBeUndefined() })
  })
  it('un trou couvert par une autre piste n’en est pas un', () => {
    const { run, at, on } = setup(); run('delete_clips', { clips: [on('V1')[1].id] }); title(run, 100, 60); expect(run('close_gaps').closed).toBe(1); expect(at('V1')).toEqual([[0, 100], [160, 260], [260, 360]]); expect(at('V2')).toEqual([[100, 160]])
  })
  it('reste synchrone et sans chevauchement après des milliers d’opérations au hasard', () => {
    let done = 0
    for (let seed = 1; seed <= 500; seed++) {
      let s = seed * 7919; const R = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296, int = (a: number, b: number) => a + Math.floor(R() * (b - a + 1)), pick = <T,>(a: T[]) => a[int(0, a.length - 1)]
      const { p, tl, run, on } = setup(12); for (const c of on('V1')) title(run, c.start + 10); if (seed % 2) run('add_clips', { clips: [{ media: 'z', out: 30, at: 0, track: 'A2' }, { media: 'z', in: 100, out: 110, at: 800, track: 'A2' }] })
      const said: string[] = []
      for (let k = 0; k < 12; k++) {
        const cs = Object.values(tl().clips), D = duration(tl()); if (!cs.length) break; const c = pick(cs), mode = pick(['insert', 'overwrite'])
        const [name, a] = pick<[string, any]>([['delete_ranges', { ranges: [[int(0, D), int(0, D)].sort((x, y) => x - y)] }], ['delete_ranges', { ranges: [[c.start, clipEnd(c) + int(-5, 40)], [int(0, 100), int(100, 200)]] }], ['split', { at: int(1, D) }], ['split', { at: int(c.start, clipEnd(c)), clips: [c.id] }], ['split_edit', { clip: c.id, type: pick(['J', 'L']), frames: int(3, 30) }], ['trim', { clip: c.id, edge: pick(['start', 'end']), delta: int(-60, 60), mode: pick(['normal', 'ripple', 'roll']) }], ['delete_clips', { clips: [c.id], ripple: R() < 0.6 }], ['add_clips', { clips: [{ media: 'm' + int(0, 4), in: int(0, 5), out: int(6, 11), at: int(0, D), video_only: R() < 0.3 }], mode }], ['move_clips', { clips: [c.id], to: int(0, D), mode }], ['move_clips', { clips: [c.id, pick(cs).id], delta: int(-200, 200), mode }], ['set_speed', { clips: [c.id], speed: pick([0.5, 2, 1, 1.5, -1]), ripple: R() < 0.7 }], ['slip', { clip: c.id, delta: int(-40, 40) }], ['close_gaps', {}]])
        const before = structuredClone(tl()); said.push(`${name} ${JSON.stringify(a)}`)
        try { run(name, a) } catch (e: any) { if (e.name !== 'EditError') throw e; p.timelines[p.active] = before; continue } // refus : l'application annule tout
        done++; const bad = [...invariants(p, tl()), ...drift(tl()).map(d => `${d.clip.id} décalé de ${d.frames}`)]
        for (const v of Object.values(tl().clips)) for (const o of Object.values(tl().clips)) if (v.link && v.link === o.link && speedOf(v) !== speedOf(o)) bad.push('vitesses différentes')
        expect(bad, `graine ${seed} : ${said.join(' ; ')}`).toEqual([])
      }
    }
    expect(done).toBeGreaterThan(4000)
  }, 60000)
})
