import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
const online = vi.fn(); vi.mock('electron', () => ({ net: { fetch: (...a: any[]) => online(...a) } }))
import { modelsFetch, received } from '../electron/fetch-models'

const D = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-modeles-')), R = 'a'.repeat(40), f = path.join(D, 'org/modele', R, 'onnx'); fs.mkdirSync(f, { recursive: true }); fs.writeFileSync(f + '/x.onnx', 'octets'); fs.writeFileSync(path.join(D, 'org/modele', R, 'tokenizer_config.json'), '{"a":1}')
const U = (rev: string, n: string, repo = 'org/modele') => `https://huggingface.co/${repo}/resolve/${rev}/${n}`
it('un modèle déjà reçu se retrouve, à sa version ou à la version « main » demandée par la bibliothèque', () => {
  expect(received(U(R, 'onnx/x.onnx'), [D])).toBe(f + '/x.onnx'); expect(received(U('main', 'tokenizer_config.json'), ['/absent', D])).toContain('tokenizer_config.json')
  expect(received(U('b'.repeat(40), 'onnx/x.onnx'), [D])).toBeUndefined(); expect(received(U('main', 'autre.json'), [D])).toBeUndefined(); expect(received(U('main', '../../../../etc/passwd'), [D])).toBeUndefined(); expect(received('https://exemple.fr/a', [D])).toBeUndefined()
})
it('sans réseau : le disque répond, et un modèle absent le dit clairement', async () => {
  const old = globalThis.fetch; globalThis.fetch = (async () => { throw new TypeError('fetch failed') }) as any; online.mockRejectedValue(new Error('net::ERR_INTERNET_DISCONNECTED')); modelsFetch(() => [D])
  try { const r = await fetch(U('main', 'tokenizer_config.json')); expect(await r.json()).toEqual({ a: 1 }); expect(r.headers.get('content-length')).toBe('7'); expect(online).not.toHaveBeenCalled(); await expect(fetch(U('main', 'absent.bin'))).rejects.toThrow('pas encore sur votre machine'); await expect(fetch('https://exemple.fr/a')).rejects.toThrow('fetch failed') } finally { globalThis.fetch = old }
})
