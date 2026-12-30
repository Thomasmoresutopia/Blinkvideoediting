// Propositions : simulation sans effet, conséquences comptées, accord partiel cohérent, recalcul quand le montage a changé, plans protégés.
import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.stubGlobal('window', { native: { call: async () => null, on: {} } }); vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
const { get, set, dispatch, tlOf, undo, redo, commit } = await import('../src/app/store'), P = await import('../src/app/proposals'), { newProject } = await import('../src/core/commands'), { shots } = await import('../src/core/util'), { impact, signOf } = await import('../src/core/impact')
const words = (s: string, t = 0) => s.split(' ').map((w, i) => ({ t: t + i * 0.5, d: 0.45, w }))
beforeEach(() => {
  const p = newProject('Film'); for (const i of ['a', 'b']) p.media[i] = { id: i, name: i + '.mov', kind: 'video', path: `/${i}.mov`, duration: 60, width: 1920, height: 1080, fps: 25, hasAudio: true, codec: 'h264', bitDepth: 8, space: 'rec709', size: 0, status: 'ready', transcript: { language: 'fr', model: 'x', segments: [{ t: 0, d: 10, text: '', words: words('je suis né ici dans cette rue et je ne suis jamais parti de là alors') }] } } as any
  set({ project: p, saved: p, past: [], future: [], selection: [], playhead: 0, settings: {} }); dispatch('add_clips', { clips: Array.from({ length: 6 }, (_, i) => ({ media: i % 2 ? 'b' : 'a', in: i * 2, out: i * 2 + 2 })) })
})
const ids = () => shots(tlOf()).map(c => c.id)
describe('simulation', () => {
  it('compte les conséquences sans toucher au projet', () => {
    const p = get().project, n = get().past.length, [, b] = ids(), s = P.simulate([{ id: 'e1', label: 'Retirer', cmds: [['delete_clips', { clips: [b], ripple: true }]] }]); expect(get().project).toBe(p); expect(get().past.length).toBe(n)
    expect(s.impact.duration).toEqual({ before: 300, after: 250 }); expect(s.impact.removed.map(r => r.id)).toEqual([b]); expect(s.impact.moved.length).toBe(4); expect(s.impact.sound.moved).toBe(4); expect(s.impact.lines).toContain('Film raccourci de 2,0 s, soit 10,0 s'); expect(s.impact.lines).toContain('1 plan retiré')
  })
  it('rien ne change : aucune conséquence', () => { const p = get().project; expect(impact(p, p).lines).toEqual([]) })
  it('voit sous-titres, repères, transitions et mots coupés', () => {
    dispatch('add_markers', { markers: [{ at: 260, text: 'fin' }] }); const [a, b] = ids(); dispatch('set_transition', { clips: [b], edge: 'in', type: 'dissolve', duration: 8 }); const s = P.simulate([{ id: 'e', label: 'x', cmds: [['trim', { clip: a, edge: 'end', to: 32, mode: 'ripple' }], ['set_transition', { clips: [b], type: 'none' }]] }]); expect(s.impact.markers.shifted).toBe(1); expect(s.impact.transitions.removed).toBeGreaterThan(0); expect(s.impact.words.map(w => w.note)).toEqual(['né'])
  })
})
describe('proposition', () => {
  const two = () => { const [a, b] = ids(); return P.propose({ title: 'Resserrer', why: 'rythme', steps: [{ id: 'titre', label: 'Titre', cmds: [['add_title', { title: { text: 'Un' }, at: 0, duration: 20 }]] }, { id: 'place', label: 'Déplacer le titre', cmds: [['move_clips', { clips: ['@titre.id'], to: 30 }]] }, { id: 'coupe', label: 'Retirer deux plans', cmds: [['delete_clips', { clips: [a, b], ripple: true }]] }] }) }
  it('s’applique en une étape, s’annule en une étape, et la décision reste', () => {
    const x = two(), before = get().project.timelines, n = get().past.length; expect(x.impact!.removed.length).toBe(2); const r = P.accept(x.id); expect(r.applied).toBe(true); expect(get().past.length).toBe(n + 1); expect(ids().length).toBe(4); undo(); expect(get().project.timelines).toEqual(before); expect(get().project.film!.decisions!.map(d => d.kind)).toEqual(['applique', 'annule']); expect(P.find(x.id).state).toBe('ouverte'); redo(); expect(P.find(x.id).state).toBe('appliquee'); expect(ids().length).toBe(4)
  })
  it('accepte une partie avec ce dont elle dépend', () => { const x = two(), r = P.accept(x.id, { steps: ['place'] }); expect(r.steps).toEqual(['titre', 'place']); expect(ids().length).toBe(6); expect(P.find(x.id).state).toBe('partielle') })
  it('le montage a changé : recalcule et redemande', () => { const x = two(); dispatch('delete_clips', { clips: [ids()[5]], ripple: true }); expect(P.stale(P.find(x.id))).toBe(true); const r = P.accept(x.id); expect(r).toMatchObject({ applied: false, changed: true }); expect(ids().length).toBe(5); expect(P.accept(x.id).applied).toBe(true); expect(ids().length).toBe(3) })
  it('le plan visé a disparu : l’étape fautive est nommée', () => { const x = two(); dispatch('delete_clips', { clips: [ids()[0]], ripple: true }); expect(() => P.accept(x.id)).toThrow(/Retirer deux plans.*introuvable/) })
  it('refuse et s’en souvient', () => { const x = two(); P.refuse(x.id, { why: 'trop rapide' }); expect(() => P.accept(x.id)).toThrow(/déjà refusée/); expect(get().project.film!.decisions!.at(-1)).toMatchObject({ kind: 'refuse', why: 'trop rapide' }) })
  it('se modifie avant d’être acceptée', () => { const x = two(), y = P.reviseStep(x.id, 'coupe', null); expect(y.steps.length).toBe(2); expect(y.impact!.removed.length).toBe(0) })
  it('revient en arrière, et dit ce qu’il annule avec', () => { const x = two(); P.accept(x.id); dispatch('add_markers', { markers: [{ at: 1, text: 'x' }] }); expect(P.revert(x.id).also).toEqual([expect.any(String)]); expect(ids().length).toBe(6); expect(P.find(x.id).state).toBe('ouverte') })
  it('demande l’accord pour une grande coupe seulement', () => { const p = get().project, big = P.simulate([{ id: 'e', label: '', cmds: [['delete_clips', { clips: ids().slice(0, 3), ripple: true }]] }]).impact, small = P.simulate([{ id: 'e', label: '', cmds: [['delete_clips', { clips: ids().slice(0, 1), ripple: true }]] }]).impact; expect(P.mustAsk(big, p, p.active)).toMatch(/retire 3 plans sur 6/); expect(P.mustAsk(small, p, p.active)).toBeNull(); set({ settings: { freedom: 'direct' } }); expect(P.mustAsk(big, p, p.active)).toBeNull() })
})
describe('plan protégé', () => {
  it('l’agent peut le déplacer, pas le couper, le régler ni lever la protection', () => {
    const [a, b] = ids(); dispatch('protect_clips', { clips: [b] }); dispatch('delete_clips', { clips: [a], ripple: true }, { by: 'agent' }); expect(ids()[0]).toBe(b)
    expect(() => dispatch('trim', { clip: b, edge: 'end', to: 20, mode: 'ripple' }, { by: 'agent' })).toThrow(/protégé/); expect(() => dispatch('delete_clips', { clips: [b], ripple: true }, { by: 'agent' })).toThrow(/protégé/); expect(() => dispatch('grade', { clips: [b], set: { exposure: 1 } }, { by: 'agent' })).toThrow(/protégé/); expect(() => dispatch('protect_clips', { clips: [b], on: false }, { by: 'agent' })).toThrow(/Seul l’utilisateur/)
    expect(() => commit([['delete_timeline', { timeline: tlOf().id }]], { by: 'agent' })).toThrow(); dispatch('trim', { clip: b, edge: 'end', to: 20, mode: 'ripple' }); expect(tlOf().clips[b].dur).toBe(20)
  })
})
describe('livraison', () => { it('un export devient ancien dès que l’image change, pas pour un repère', () => { const p = get().project; P.film(m => { m.deliveries = [{ id: 'x', at: 0, file: '/f.mp4', format: 'h264', timeline: p.active, name: 'f.mp4', sign: signOf(p, p.timelines[p.active]) }] }); expect(P.simulate([{ id: 'e', label: '', cmds: [['add_markers', { markers: [{ at: 1, text: 'x' }] }]] }]).impact.deliveries.length).toBe(0); expect(P.simulate([{ id: 'e', label: '', cmds: [['delete_clips', { clips: [ids()[0]] }]] }]).impact.lines).toContain('1 export devenu ancien') }) })
