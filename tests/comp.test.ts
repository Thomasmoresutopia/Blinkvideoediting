import { afterAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import yazl from 'yazl'
import { compKey, shapeOf, valueOf, varsOf, type CompSpec } from '../src/comp/types'
vi.mock('electron', () => ({ BrowserWindow: class {}, session: {}, net: {} }))
const { unzip } = await import('../electron/motion')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-comp-')); afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
const page = `<html data-composition-variables='[{"id":"fond","type":"color","default":"#112233","marque":"primaire"},{"id":"mot","default":"l&#39;été"}]'><main data-composition-id="a" data-width="1080" data-height="1920" data-duration="4.5"></main>`, files = { 'index.html': page }
const spec = (x: Partial<CompSpec> = {}): CompSpec => ({ files, width: 1080, height: 1920, fps: 25, duration: 4.5, ...x })
describe('compositions', () => {
  it('lit les réglages et la forme écrits dans la page', () => { const v = varsOf(files); expect(v.map(x => [x.id, x.type, x.label, x.default])).toEqual([['fond', 'color', 'fond', '#112233'], ['mot', 'string', 'mot', "l'été"]]); expect(shapeOf(files)).toMatchObject({ width: 1080, height: 1920, duration: 4.5 }) })
  it('la charte remplace la valeur par défaut, jamais un réglage de l’utilisateur', () => { const [v] = varsOf(files), b: any = { name: 'x', colors: { primaire: '#abcdef' }, fonts: {} }; expect(valueOf(v, { files, duration: 1 } as any, b)).toBe('#abcdef'); expect(valueOf(v, { files, duration: 1, vars: { fond: '#000000' } } as any, b)).toBe('#000000'); expect(valueOf(v, { files, duration: 1 } as any)).toBe('#112233') })
  it('la clé change avec tout ce qui change l’image, et la charte ne compte que si elle sert', () => {
    const k = compKey(spec()), b: any = { name: 'x', colors: { primaire: '#abcdef' }, fonts: {} }; for (const x of [{ vars: { mot: 'b' } }, { width: 1082 }, { fps: 30 }, { duration: 4 }, { brand: b }, { files: { 'index.html': page + ' ' } }]) expect(compKey(spec(x))).not.toBe(k)
    const plain = { 'index.html': '<main data-composition-id="a">' }; expect(compKey(spec({ files: plain, brand: b }))).toBe(compKey(spec({ files: plain })))
  })
})
const zip = (name: string, l: [string, string, number?][]) => new Promise<string>(ok => { const z = new yazl.ZipFile(), f = path.join(dir, name); for (const [n, s, mode] of l) z.addBuffer(Buffer.from(s), n, { mode: mode ?? 0o100644 }); z.end(); z.outputStream.pipe(fs.createWriteStream(f)).on('close', () => ok(f)) })
describe('archives', () => {
  it('s’ouvrent avec leurs dossiers', async () => { const f = await zip('a.zip', [['x/é.txt', 'bon']]); await unzip(f, path.join(dir, 'a')); expect(fs.readFileSync(path.join(dir, 'a/x/é.txt'), 'utf8')).toBe('bon') })
  it('ne sortent jamais de leur dossier', async () => { const f = await zip('b.zip', [['xx/xx/mal.txt', 'mal']]); fs.writeFileSync(f, Buffer.from(fs.readFileSync(f).toString('latin1').replaceAll('xx/xx/mal.txt', '../../mal.txt'), 'latin1')); await expect(unzip(f, path.join(dir, 'b/c'))).rejects.toThrow(); expect(fs.existsSync(path.join(dir, 'mal.txt'))).toBe(false) })
  it('refusent les liens', async () => { const f = await zip('c.zip', [['lien', '/etc/passwd', 0o120777]]); await expect(unzip(f, path.join(dir, 'c'))).rejects.toThrow(/lien/) })
})
