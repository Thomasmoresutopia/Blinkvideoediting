import { expect, it } from 'vitest'
import { COMMANDS, newProject } from '../src/core/commands'
import { creditRows, rollFrames, rollTop } from '../src/core/credits'
import { active, clipsOn } from '../src/core/util'

const T = '# La Cloche\n\n## Distribution\nLe gardien | Anna Morel\nLa voix | Paul Reno | Lise Dahan\n\nRéalisation | Rado\n\n\nFin'
const open = (H = 1080) => { const p = newProject('X'), run = (n: string, a: any) => { const c = COMMANDS.get(n)!, x = { p, tl: active(p), by: 'agent' as const, playhead: 0, selection: [] as string[] }; return c.run(x, c.args.parse(a)) as any }; active(p).height = H; return { p, run, all: () => active(p).tracks.flatMap(t => clipsOn(active(p), t.id)) } }
it('lit le texte : film, rubrique, deux colonnes, paragraphes', () => { const r = creditRows({ text: T }); expect(r.rows.map(x => x.kind)).toEqual(['film', 'gap', 'part', 'pair', 'pair', 'pair', 'gap', 'pair', 'gap', 'line']); expect(r.rows[5]).toMatchObject({ role: '', text: 'Lise Dahan' }) })
it('défile en pixels entiers, du bas jusqu’à la sortie, quelle que soit la taille', () => {
  for (const H of [858, 1080, 2160]) for (const duration of [undefined, '20s', '45s']) {
    const { run, all } = open(H), r = run('add_credits', { text: T, duration }), c = all()[0], y = Array.from({ length: c.dur }, (_, i) => rollTop(c.title!, H, i)), st = new Set(y.slice(1).map((v, i) => y[i] - v)); expect(st.size).toBe(1); expect([...st][0]).toBe(r.pixels_per_frame); expect(y[0]).toBe(H); const end = y.at(-1)! + creditRows(c.title!).height * H / 1080; expect(end).toBeGreaterThan(0); expect(end).toBeLessThanOrEqual(r.pixels_per_frame + 1); if (duration) expect(Math.abs(r.seconds / parseInt(duration) - 1)).toBeLessThan(0.3)
  }
})
it('arrêt sur le dernier paragraphe, coupe sans saut, texte modifié et durée qui suit', () => {
  const { p, run, all } = open(), r = run('add_credits', { text: T, hold: '2s' }), c = all()[0], n = c.dur, y = (i: number) => rollTop(c.title!, 1080, i); expect(y(n - 1)).toBe(y(n - 45)); expect(y(n - 60)).toBeGreaterThan(y(n - 1)); const { height, last } = creditRows(c.title!); expect(Math.abs(y(n - 1) + (last + height) / 2 - 540)).toBeLessThan(2)
  run('update_clips', { clips: [c.id], title: { text: T + '\n\n' + 'Merci\n'.repeat(10) } }); expect(c.dur).toBe(rollFrames(c.title!, 1080)); expect(c.dur).toBeGreaterThan(n); const at = 100, want = rollTop(c.title!, 1080, at + 7); run('split', { clips: [c.id], at }); const b = all().find(x => x.start === at)!; expect(rollTop(b.title!, 1080, 7)).toBe(want); void p; void r
})
it('cartons fixes à la suite, après le dernier plan', () => { const { run, all } = open(); run('add_title', { title: { text: 'x' }, at: 0, duration: 50 }); const r = run('add_credits', { text: T, style: 'cartons', duration: '12s' }); expect(r.cartons).toBe(4); const k = all().filter(c => c.title!.roll); expect(k.map(c => c.start)).toEqual([50, 125, 200, 275].map(x => Math.round(50 + (x - 50) * k[0].dur / 75))) })
