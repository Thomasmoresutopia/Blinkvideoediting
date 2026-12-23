import { afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { near, search } from '../electron/relink'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-relier-')), put = (f: string, n: number) => { const p = path.join(dir, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, 'x'.repeat(n)); return p }
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
describe('rushes déplacés', () => {
  put('Film/rushes/J1/A001.mov', 10); put('Film/rushes/J2/A001.mov', 20); put('Film/sons/voix.wav', 5)
  const lost = [{ id: 'a', path: 'D:\\Tournage\\rushes\\J1\\A001.mov', size: 10 }, { id: 'b', path: 'D:\\Tournage\\rushes\\J2\\A001.mov', size: 20 }, { id: 'c', path: 'E:\\ailleurs\\voix.wav', size: 5 }, { id: 'd', path: 'D:\\Tournage\\rushes\\J1\\A002.mov', size: 10 }]
  it('le dossier du film déplacé en entier se retrouve sans rien demander, même venu de Windows', () => { expect([...near(lost, [path.join(dir, 'Film')])]).toEqual([['a', path.join(dir, 'Film/rushes/J1/A001.mov')], ['b', path.join(dir, 'Film/rushes/J2/A001.mov')]]) })
  it('un dossier rebattu se retrouve par le nom et la taille, un faux jumeau est refusé', async () => {
    put('Vrac/2/x/a001.MOV', 20); put('Vrac/1/A001.mov', 10); put('Vrac/voix.wav', 6); const r = await search(lost, path.join(dir, 'Vrac'))
    expect(Object.fromEntries(r.found)).toEqual({ a: path.join(dir, 'Vrac/1/A001.mov'), b: path.join(dir, 'Vrac/2/x/a001.MOV') }); expect(r.other).toBe(1)
  })
  it('à nom et taille égaux, le chemin le plus proche de l’ancien l’emporte', async () => { put('Copies/J9/B.mov', 7); put('Copies/J3/B.mov', 7); expect((await search([{ id: 'b', path: '/v/J3/B.mov', size: 7 }], path.join(dir, 'Copies'))).found.get('b')).toBe(path.join(dir, 'Copies/J3/B.mov')) })
})
