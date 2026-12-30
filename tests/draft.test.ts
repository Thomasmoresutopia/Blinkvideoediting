import { expect, it } from 'vitest'
import { boardSeconds, driftOf, layout, pullBoard, resolveBoard, statsOf } from '../src/core/assemble'
import { newProject, newTimeline } from '../src/core/commands'
import { dialogue, draft, interviewers, linkScenes, phrases, readScript, variant } from '../src/core/draft'
import type { Media, Project } from '../src/core/types'

// Entretien écrit pour l'essai : une intervieweuse, un témoin, deux rushes, et trois plans d'illustration.
const A: [string, string][] = [['v1', 'Comment êtes-vous arrivé dans cet atelier ?'], ['v2', 'Je suis entré ici à seize ans, avec la peur de ma vie.'], ['v2', 'Mon père disait que le bois ne pardonne jamais.'], ['v2', 'Euh, donc voilà, euh, on a commencé.'], ['v1', 'Et votre premier violon ?'], ['v2', 'Le premier violon, je l’ai raté, et j’ai pleuré toute la nuit.'], ['v2', 'Le deuxième, je l’ai offert à ma fille.'], ['v2', 'Elle joue encore avec, elle n’a jamais voulu le changer.']]
const B: [string, string][] = [['v1', 'Pourquoi fermer maintenant ?'], ['v2', 'Parce que mes mains tremblent, et qu’un violon mérite des mains qui ne tremblent pas.'], ['v2', 'J’ai aimé ce métier plus que tout.'], ['v2', 'La lumière du matin sur les copeaux, c’est cela que je vais perdre.'], ['v2', 'On vendra les outils en mars.']]
const talk = (id: string, l: [string, string][]): Media => { let t = 0.5; const turns: any = { v1: [], v2: [] }, segments = l.map(([v, s]) => { const at = t, words = s.split(' ').map(w => { const x = { w: ' ' + w, t: +t.toFixed(3), d: 0.28 }; t += 0.34; return x }); turns[v].push({ t: at, d: t - at }); const seg = { t: at, d: t - at, text: s, words }; t += 0.5; return seg }); return { id, name: id + '.mp4', kind: 'video', path: '/x/' + id, duration: t + 1, width: 1920, height: 1080, fps: 25, hasAudio: true, codec: 'h264', bitDepth: 8, space: 'rec709', size: 1, status: 'ready', transcript: { lang: 'fr', segments } as any, voices: Object.entries(turns).map(([k, v]) => ({ id: k, turns: v, seconds: 5, print: [] })) } as any }
const shot = (id: string): Media => ({ id, name: id + '.mp4', kind: 'video', path: '/x/' + id, duration: 12, width: 1920, height: 1080, fps: 25, hasAudio: false, codec: 'h264', bitDepth: 8, space: 'rec709', size: 1, status: 'ready' }) as any
const film = (): Project => { const p = newProject('Essai'); for (const m of [talk('a', A), talk('b', B), shot('mains'), shot('rue'), shot('copeaux')]) p.media[m.id] = m; p.film = { people: [{ id: 'q', name: 'Voix 1', voices: ['a/v1', 'b/v1'], by: 'suppose' }, { id: 'l', name: 'Le luthier', voices: ['a/v2', 'b/v2'], by: 'dit' }], cards: { a: [{ from: 0, to: 30, v: 1, faces: { v: 1, by: 'mesure' } }], b: [{ from: 0, to: 20, v: 1, faces: { v: 1, by: 'mesure' } }], ...Object.fromEntries(['mains', 'rue', 'copeaux'].map(i => [i, [{ from: 0, to: 12, v: 1, sharp: 0.3, steady: 0.9, luma: 0.4, faces: { v: 0, by: 'mesure' as const } }]])) } }; return p }

it('écarte les questions, garde des phrases entières et respecte la durée', () => {
  const p = film(), tl = newTimeline('x'), l = phrases(p); expect(l).toHaveLength(13); expect([...interviewers(l)]).toEqual(['q'])
  const b = draft(p, tl, { style: 'documentaire', person: 'le luthier', target: 24 }), items = resolveBoard(p, tl, b); expect(items.every(i => !i.issue)).toBe(true); expect(boardSeconds(tl, items)).toBeLessThan(26); expect(boardSeconds(tl, items)).toBeGreaterThan(16)
  const said = b.lines.filter(x => x.quote).map(x => x.quote!).join(' '), all = [...A, ...B].map(x => x[1]); expect(said).not.toMatch(/\?/); for (const s of all) if (said.includes(s.slice(0, 14))) expect(said).toContain(s); expect(said).not.toContain('euh')
})
it('ouvre sur la réplique demandée et le dit', () => { const p = film(), b = draft(p, newTimeline('x'), { style: 'documentaire', person: 'Le luthier', open: 'J’ai aimé ce métier plus que tout', target: 24 }); expect(b.lines[0].quote).toContain('J’ai aimé ce métier'); expect(b.lines[0].why).toContain('ouverture demandée') })
it('une personne ou une réplique inconnue se dit', () => { const p = film(); expect(() => draft(p, newTimeline('x'), { style: 'courte', person: 'Rosa' })).toThrow('Personne inconnue'); expect(draft(p, newTimeline('x'), { style: 'courte', open: 'le train est parti sans nous hier soir' }).doubts!.join()).toContain('Introuvable') })
it('variantes : la courte retire des phrases entières, le verrou traverse tout', () => {
  const p = film(), tl = newTimeline('x'), b = draft(p, tl, { style: 'documentaire', person: 'Le luthier', target: 30 }), last = b.lines.filter(l => l.quote).at(-1)!; last.lock = true
  for (const s of ['courte', 'dynamique', 'contemplative', 'dramatique'] as const) { const v = variant(p, tl, b, s), q = v.lines.filter(l => l.quote); expect(q.some(l => l.id === last.id), s).toBe(true); for (const l of q) expect(b.lines.some(x => x.quote === l.quote), s).toBe(true); expect(v.of).toBe(b.id) }
  const S = (x: typeof b) => boardSeconds(tl, resolveBoard(p, tl, x)); expect(S(variant(p, tl, b, 'courte'))).toBeLessThan(S(b) * 0.7); expect(variant(p, tl, b, 'contemplative').lines.filter(l => !l.quote).length).toBeGreaterThan(1)
})
it('pose les plans et les images de coupe, puis voit ce qui a bougé à la main', async () => {
  const { COMMANDS } = await import('../src/core/commands'), p = film(), tl0 = p.timelines[p.active], b = draft(p, tl0, { style: 'documentaire', person: 'Le luthier', target: 40 }); p.film!.boards = [b]
  const c: any = { p, tl: tl0, selection: [], playhead: 0, by: 'user' }, cmd = COMMANDS.get('build_board')!, r: any = cmd.run(c, cmd.args.parse({ board: b.id })), tl = p.timelines[r.timeline]; expect(p.active).toBe(tl.id); expect(b.timeline).toBe(tl.id); const L = layout(p, tl, b); expect(L.clips.some(x => x.cover)).toBe(true); expect(driftOf(p, b)).toEqual([])
  const V1 = Object.values(tl.clips).filter(x => x.track === tl.tracks.find(t => t.kind === 'video' && t.name === 'V1')!.id).sort((x, y) => x.start - y.start); for (let i = 1; i < V1.length; i++) expect(V1[i].start).toBe(V1[i - 1].start + V1[i - 1].dur); expect(statsOf(p, tl).people[0].name).toBe('Le luthier')
  const gone = V1.find(x => b.lines.find(l => l.id === x.line)?.quote)!; for (const x of Object.values(tl.clips)) if (x.line === gone.line) delete tl.clips[x.id]; expect(driftOf(p, b).map(d => d.kind)).toEqual(['retire']); expect(pullBoard(p, b).lines).toHaveLength(b.lines.length - 1); b.lines.find(l => l.id === gone.line)!.lock = true; expect(pullBoard(p, b).kept).toEqual([gone.line])
})
it('lit un scénario, ses scènes et ses répliques, et retrouve les rushes', () => {
  const s = readScript('INT. ATELIER - JOUR\n\nLe luthier range ses outils.\n\nLE LUTHIER\n(bas)\nMon père disait que le bois ne pardonne jamais.\n\nEXT. RUE - NUIT\n\nLE LUTHIER : J’ai aimé ce métier plus que tout.\n'); expect(s.map(x => x.name)).toEqual(['INT. ATELIER - JOUR', 'EXT. RUE - NUIT']); expect(s[0]).toMatchObject({ place: 'ATELIER', people: ['LE LUTHIER'] }); expect(dialogue(s[0].text)[0].text).toBe('Mon père disait que le bois ne pardonne jamais.'); expect(linkScenes(film(), s)).toEqual([{ media: ['a'], found: 1, total: 1 }, { media: ['b'], found: 1, total: 1 }])
  const p = film(); p.film!.scenes = s.map((x, i) => ({ id: 's' + i, name: x.name, text: x.text, media: [], by: 'dit' as const })).reverse(); const b = draft(p, newTimeline('x'), { style: 'scenario' }); expect(b.lines.map(l => l.quote)).toEqual(['J’ai aimé ce métier plus que tout.', 'Mon père disait que le bois ne pardonne jamais.'])
})
it('ne modifie jamais les rushes', () => { const p = film(), before = JSON.stringify(p.media); draft(p, newTimeline('x'), { style: 'dramatique' }); expect(JSON.stringify(p.media)).toBe(before) })
it('depuis un scénario, les prises non choisies restent proposées avec leur raison', () => {
  const p = film(); p.media.c = talk('c', [['v2', 'Mon père disait que le bois ne pardonne jamais.']]); p.film!.scenes = [{ id: 's', name: 'INT. ATELIER', text: 'LE LUTHIER : Mon père disait que le bois ne pardonne jamais.', media: ['a', 'c'], by: 'dit' as const }]
  const b = draft(p, newTimeline('x'), { style: 'scenario' }), l = b.lines[0]; expect(b.lines).toHaveLength(1); expect(l.rejected).toHaveLength(1); expect(new Set([l.media, l.rejected![0].media])).toEqual(new Set(['a', 'c'])); expect(l.rejected![0].why).toContain('même texte')
})
it('à texte égal, la prise au son propre passe devant, quel que soit l’ordre des rushes', () => {
  // Le fond est discret dans une prise, presque aussi fort que la voix dans l'autre.
  const wave = (floor: number) => Uint8Array.from({ length: 4000 }, (_, i) => i % 10 < 6 ? 200 : floor), clean = wave(6), noisy = wave(110)
  for (const good of ['a', 'c']) {
    const p = film(); p.media.c = talk('c', [['v2', 'Mon père disait que le bois ne pardonne jamais.']]); p.film!.scenes = [{ id: 's', name: 'INT. ATELIER', text: 'LE LUTHIER : Mon père disait que le bois ne pardonne jamais.', media: ['a', 'c'], by: 'dit' as const }]
    const ask = { style: 'scenario' as const, peaks: (m: { id: string }) => m.id === good ? clean : noisy }, l = draft(p, newTimeline('x'), ask).lines[0]; expect(l.media).toBe(good); expect(l.why).toMatch(/dB entre la voix et le fond/); expect(l.rejected![0].why).toContain('son moins propre')
    p.media.c.transcript = { ...p.media.c.transcript!, segments: p.media.c.transcript!.segments.map(s => ({ ...s, words: s.words.filter(w => !/bois|pardonne/.test(w.w)) })) }; expect(draft(p, newTimeline('x'), { ...ask, peaks: (m: { id: string }) => m.id === 'c' ? clean : noisy }).lines[0].media).toBe('a') // un texte incomplet ne gagne jamais sur un son propre
  }
})
it('une seconde version cherche d’autres passages, en gardant l’ouverture demandée', () => {
  const p = film(), tl = newTimeline('x'), open = 'J’ai aimé ce métier plus que tout', a = draft(p, tl, { style: 'documentaire', person: 'Le luthier', open, target: 16 }), I = (b: typeof a) => resolveBoard(p, tl, b).filter(i => i.line.quote), avoid = I(a).map(i => ({ media: i.media!, from: i.start / 24, to: (i.start + i.frames) / 24 }))
  const same = draft(p, tl, { style: 'documentaire', person: 'Le luthier', open, target: 16 }), b = draft(p, tl, { style: 'documentaire', person: 'Le luthier', open, target: 16, avoid }), Q = (x: typeof a) => x.lines.filter(l => l.quote).map(l => l.quote); expect(Q(same)).toEqual(Q(a)); expect(Q(b)[0]).toContain(open); expect(Q(b)).not.toEqual(Q(a))
})
