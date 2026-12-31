import { describe, expect, it } from 'vitest'
import { newProject } from '../src/core/commands'
import { cutText, digest, repeats, rowsOf, rowText } from '../src/core/digest'
import type { Card } from '../src/core/cards'
import type { Media, Project } from '../src/core/types'

const seg = (t: number, text: string) => { const w = text.split(' '); return { t, d: w.length * 0.4, text, words: w.map((x, i) => ({ t: t + i * 0.4, d: 0.35, w: ' ' + x })) } }
const media = (id: string, x: Partial<Media> = {}): Media => ({ id, name: `${id}.mp4`, kind: 'video', path: `/r/${id}.mp4`, duration: 60, width: 1920, height: 1080, fps: 25, hasAudio: true, codec: 'h264', bitDepth: 8, space: 'rec709', size: 1, status: 'ready', ...x })
const card = (from: number, to: number, x: Partial<Card> = {}): Card => ({ from, to, v: 9, size: { v: 'gros-plan', by: 'mesure', sure: 0.9 }, move: { v: 'fixe', by: 'mesure' }, faces: { v: 1, by: 'mesure' }, sharp: 0.3, steady: 0.9, ...x })
const talk = (...l: [number, string][]) => ({ language: 'fr', model: 'small', segments: l.map(([t, s]) => seg(t, s)) })
function film(): Project {
  const p = newProject('Essai'); p.media = {
    a: media('a', { transcript: talk([3, 'Mon grand-père réparait les violons dans cet atelier'], [12, 'Oui voilà c’est ça']), voices: [{ id: 'A', seconds: 22, print: [], turns: [{ t: 0, d: 30 }] }] }),
    b: media('b', { transcript: talk([5, 'Mon grand-père réparait les violons dans cet atelier'], [20, 'La tempête a emporté le phare en novembre']) }),
    c: media('c', { hasAudio: false }), d: media('d', { analysis: { loudness: { integrated: -45, range: 3, peak: -20 } } }), e: media('e', { kind: 'audio', transcript: talk(), rhythm: { bpm: 96, beats: [], bars: [], meter: 4, sure: 1, sections: [], hits: [] } })
  }
  p.film = { people: [{ id: 'p1', name: 'Rosa', voices: ['a/A'], by: 'dit' }], cards: { a: [card(0, 60)], b: [card(0, 60, { sharp: 0.02 })], c: [card(0, 8, { seen: [{ v: 'bateau', sure: 0.7 }] }), card(8, 60, { seen: [{ v: 'pont', sure: 0.6 }, { v: 'arme', sure: 0.36 }] })] } }
  const t = p.timelines[p.active], v = t.tracks.find(x => x.kind === 'video')!; t.clips.k1 = { id: 'k1', kind: 'media', name: 'a', media: 'a', track: v.id, start: 0, dur: Math.round(4 * t.fps[0] / t.fps[1]), in: 3 } as any; return p
}
describe('résumé du projet', () => {
  it('dit ce qui est vu, dit, monté, et par qui', () => { const r = rowsOf(film()), a = r.find(x => x.id === 'a')!; expect(a.used).toEqual([[3, 7]]); expect(a.quotes![0]).toMatchObject({ in: 3, by: 'Rosa' }); expect(rowText(a)).toMatch(/gros plan.*Rosa 22 s.*« Mon grand-père.*déjà monté : 3-7/); expect(rowText(r.find(x => x.id === 'c')!)).toMatch(/semble montrer : bateau \(0-8\), pont \(8-60\).*pas monté/) })
  it('une étiquette peu sûre n’est pas dite', () => { expect(digest(film())).not.toMatch(/arme/) })
  it('ce qui n’est pas lu est dit comme tel', () => { const d = rowsOf(film()).find(x => x.id === 'd')!; expect(d.unread).toEqual(['images', 'paroles']); expect(rowText(d)).toMatch(/pas encore lu : images, paroles/); expect(rowText(d)).not.toMatch(/sans parole/); expect(d.defects).toEqual(['son très faible']) })
  it('range les rushes selon la demande', () => { expect(rowsOf(film(), { ask: 'le phare et la tempête' })[0].id).toBe('b'); expect(rowsOf(film(), { ask: 'un plan de bateau' })[0].id).toBe('c'); expect(rowsOf(film(), { ask: 'ce que raconte Rosa' })[0].id).toBe('a'); expect(rowsOf(film(), { selected: ['d'] })[0].id).toBe('d') })
  it('la phrase qui répond à la demande est citée, avec ses bornes', () => { const b = rowsOf(film(), { ask: 'la tempête', quotes: 1 })[0]; expect(b.quotes).toHaveLength(1); expect(b.quotes![0]).toMatchObject({ in: 20, text: 'La tempête a emporté le phare en novembre' }) })
  it('trouve les répliques en plusieurs prises', () => { const r = repeats(film()); expect(r).toHaveLength(1); expect(r[0].takes.map(t => t.media)).toEqual(['a', 'b']) })
  it('signale flou, tempo, et résume le montage', () => { const p = film(); expect(rowsOf(p).find(x => x.id === 'b')!.defects).toContain('image douce ou floue'); expect(rowText(rowsOf(p).find(x => x.id === 'e')!)).toMatch(/96 temps par minute/); expect(cutText(p)).toMatch(/1 plan, 4 s/) })
  it('un projet vide ne dit rien, un projet immense reste court et rapide', () => {
    expect(digest(newProject('Vide'))).toBe(''); const p = newProject('Grand'), W = 'atelier violon tempête phare bateau maison grand-mère cuisine route voiture forêt musique silence matin enfant lumière travail machine papier fenêtre'.split(' ')
    p.film = { cards: {} }; for (let i = 0; i < 600; i++) { p.media['m' + i] = media('m' + i, { transcript: talk(...Array.from({ length: 40 }, (_, k): [number, string] => [k * 5, Array.from({ length: 9 }, (_, n) => W[(i * 7 + k * 3 + n * (1 + (i + k) % 5)) % W.length]).join(' ')])) }); p.film.cards!['m' + i] = Array.from({ length: 12 }, (_, k) => card(k * 5, k * 5 + 5)) }
    // La première fois lit tout ; ensuite, chaque demande ne paie que son propre tri.
    const time = (ask: string) => { const t = performance.now(), d = digest(p, { ask }); return { d, ms: performance.now() - t } }, a = time('monte la tempête au phare'), b = time('le bateau et la maison'); console.log('600 rushes, 24 000 phrases :', Math.round(a.ms), 'puis', Math.round(b.ms), 'ms'); expect(a.d.length).toBeLessThan(3900); expect(a.d).toMatch(/et \d+ autres/); expect(b.ms).toBeLessThan(1000)
  })
})
