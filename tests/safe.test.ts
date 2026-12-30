// Sauvegardes : écriture d'un seul tenant, copies échelonnées, projet abîmé rouvert depuis sa copie saine, projet bancal remis d'aplomb.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { diskError, readProject, thin, Vault, writeSafe } from '../electron/safe'
import { COMMANDS, newProject } from '../src/core/commands'
import { heal } from '../src/core/heal'
import type { Project } from '../src/core/types'

let d = ''; beforeEach(() => { d = fs.mkdtempSync(path.join(os.tmpdir(), 'ccs-')) }); afterEach(() => fs.rmSync(d, { recursive: true, force: true }))
const film = (n = 2): Project => { const p = newProject('Film'); p.media.m = { id: 'm', name: 'a.mov', kind: 'video', path: '/a.mov', duration: 60, width: 1920, height: 1080, fps: 25, hasAudio: true, codec: 'h264', bitDepth: 8, space: 'rec709', size: 0, status: 'ready' }; const c = COMMANDS.get('add_clips')!; c.run({ p, tl: p.timelines[p.active], by: 'user', playhead: 0, selection: [] }, c.args.parse({ clips: Array.from({ length: n }, (_, i) => ({ media: 'm', in: i, out: i + 1 })) })); return p }

describe('écriture', () => {
  it('ne laisse ni fichier à moitié écrit ni reste, même à plusieurs', async () => {
    const f = path.join(d, 'x.contrechamp'); await Promise.all(Array.from({ length: 20 }, (_, i) => writeSafe(f, JSON.stringify({ i, x: 'é'.repeat(50000) })))); expect(JSON.parse(fs.readFileSync(f, 'utf8')).i).toBe(19); expect(fs.readdirSync(d)).toEqual(['x.contrechamp'])
  })
  it('garde l’ancien fichier et dit la panne quand le disque refuse', async () => {
    await expect(writeSafe(path.join(d, 'absent', 'x'), 'a')).rejects.toThrow(/n’existe plus/); expect(diskError({ code: 'ENOSPC' }, '/a/film.contrechamp').message).toMatch(/disque est plein/)
  })
})
describe('copies de secours', () => {
  it('s’échelonnent : minute, heure, jour', () => { const now = 1e12, M = 60e3, at = Array.from({ length: 60 * 24 * 40 }, (_, i) => now - i * M), k = thin(at, now); expect(k.has(now)).toBe(true); expect(k.size).toBeGreaterThan(55); expect(k.size).toBeLessThan(70); expect(Math.min(...k)).toBeGreaterThan(now - 31 * 24 * 60 * M) })
  it('une copie par minute, pas une par écriture', async () => { const v = new Vault(d), p = film(); for (let i = 0; i < 5; i++) await v.keep({ ...p, name: 'F' + i }, null, 1e12 + i * 8000); expect(fs.readdirSync(path.join(d, p.id)).length).toBe(1); await v.keep({ ...p, name: 'F9' }, null, 1e12 + 70e3); expect((await v.list(p.id)).map(c => c.name)).toEqual(['F9', 'F9', 'F0']); expect((await v.projects())[0]).toMatchObject({ name: 'F9', media: 1, clips: 4 }) })
  it('refuse un identifiant qui sortirait du dossier', () => { const v = new Vault(d); expect(() => v.where('../x')).toThrow(); expect(() => v.where('p/../../x')).toThrow() })
})
describe('lecture', () => {
  it('rouvre la dernière copie saine d’un fichier tronqué, sans y toucher', async () => {
    const v = new Vault(d), p = film(3), f = path.join(d, 'film', 'mon.contrechamp'); fs.mkdirSync(path.dirname(f)); await writeSafe(f, JSON.stringify(p)); await v.keep(p, f); const bad = JSON.stringify(p).slice(0, 700); fs.writeFileSync(f, bad)
    const r = await readProject(f, v); expect(r.rescued?.at).toBeGreaterThan(0); expect(Object.keys(r.project.timelines[p.active].clips).length).toBe(6); expect(fs.readFileSync(f, 'utf8')).toBe(bad)
  })
  it('le dit quand aucune copie n’existe', async () => { const f = path.join(d, 'x.contrechamp'); fs.writeFileSync(f, ''); await expect(readProject(f, new Vault(d))).rejects.toThrow(/fichier vide.*aucune copie/) })
})
describe('remise d’aplomb', () => {
  it('ne change rien à un projet sain', () => { const p = film(3), s = JSON.stringify(p), r = heal(JSON.parse(s)); expect(r.notes).toEqual([]); expect(JSON.stringify(r.project)).toBe(s) })
  it('écarte l’illisible, corrige les chevauchements et le dit', () => {
    const p: any = JSON.parse(JSON.stringify(film(3))), t = p.timelines[p.active], v = Object.values<any>(t.clips).filter(c => c.track === t.tracks[0].id); v[1].start -= 10; v[2].dur = null; t.clips.z = { id: 'z', kind: 'media', name: 'z', media: 'parti', track: t.tracks[0].id, start: 900, dur: 5, in: 0 }; delete p.looks; p.active = 'rien'
    const r = heal(p); expect(r.notes.join(' ')).toMatch(/1 plan illisible.*1 plan sans source.*1 chevauchement/); expect(r.project.active).toBe(t.id); expect(t.clips[v[1].id].in).toBeCloseTo(1.4)
  })
  it('refuse un projet venu d’une version plus récente', () => { expect(() => heal({ v: 2, timelines: {} })).toThrow(/plus récente/); expect(() => heal([])).toThrow(/pas un projet/) })
})
