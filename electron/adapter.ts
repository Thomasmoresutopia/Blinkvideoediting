// L'adaptateur de Claude Code s'appuie sur le SDK d'Anthropic, gratuit mais pas libre : il n'est donc pas livré avec Contrechamp. Qui choisit Claude Code le reçoit d'Anthropic (dépôt npm), une fois, à une version figée dont l'empreinte est vérifiée.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'

/** Fichiers d'une archive npm, sans leur dossier « package/ ». Un nom qui voudrait sortir du dossier est refusé. */
export function untar(tgz: Uint8Array): [string, Uint8Array][] {
  const b = gunzipSync(tgz), out: [string, Uint8Array][] = [], str = (o: number, n: number) => { const s = b.subarray(o, o + n), e = s.indexOf(0); return s.subarray(0, e < 0 ? n : e).toString() }; let long = ''
  for (let o = 0; o + 512 <= b.length && b[o];) { const size = parseInt(str(o + 124, 12).trim() || '0', 8), kind = String.fromCharCode(b[o + 156]), body = b.subarray(o + 512, o + 512 + size), pre = str(o + 345, 155), name = long || (pre ? pre + '/' : '') + str(o, 100); o += 512 + Math.ceil(size / 512) * 512
    if (kind === 'x') { long = body.toString().match(/\d+ path=([^\n]+)\n/)?.[1] ?? ''; continue } if (kind === 'L') { long = body.toString().replace(/\0.*$/s, ''); continue } long = ''; if (kind !== '0' && kind !== '\0') continue
    const f = name.split('/').slice(1).join('/'); if (!f || f.split('/').includes('..') || path.isAbsolute(f) || f.includes('\\')) throw new Error('Archive inattendue.'); out.push([f, body]) } return out
}
const info = (from: string, home: string) => { const i = JSON.parse(fs.readFileSync(path.join(from, 'sdk.json'), 'utf8')) as { sdk: { version: string; url: string; integrity: string }; shims: Record<string, Record<string, string>>; build: string }, dir = path.join(home, `claude-${i.sdk.version}-${i.build}`); return { ...i, dir, main: path.join(dir, 'claude.mjs') } }
export const claudeReady = (from: string, home: string) => fs.existsSync(info(from, home).main)
/** Prépare l'adaptateur et rend le fichier à lancer. `from` : la partie libre, livrée avec l'application. */
export async function claudeAdapter(from: string, home: string, onP: (f: number, m?: string) => void = () => {}): Promise<string> {
  const { sdk, shims, dir, main } = info(from, home); if (fs.existsSync(main)) return main
  onP(0.05, `Adaptateur de Claude Code, chez Anthropic`); const r = await fetch(sdk.url).catch(() => null); if (!r?.ok) throw new Error('L’adaptateur de Claude Code n’a pas pu être téléchargé chez Anthropic. Vérifiez la connexion, ou choisissez un autre agent.')
  const tgz = new Uint8Array(await r.arrayBuffer()), [algo, sum] = sdk.integrity.split(/-(.*)/s); if (createHash(algo).update(tgz).digest('base64') !== sum) throw new Error('L’adaptateur de Claude Code reçu n’est pas celui attendu : il n’a pas été installé.')
  const tmp = `${dir}.${process.pid}.part`; fs.rmSync(tmp, { recursive: true, force: true }); const put = (f: string, d: Uint8Array | string) => { const p = path.join(tmp, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, d) }
  for (const [f, d] of untar(tgz)) put(`node_modules/@anthropic-ai/claude-agent-sdk/${f}`, d); onP(0.8)
  for (const f of fs.readdirSync(from)) if (f !== 'claude.mjs') put(f, fs.readFileSync(path.join(from, f)))
  // Les bibliothèques libres que le SDK attend à côté de lui sont celles de l'application.
  for (const [name, ex] of Object.entries(shims)) { put(`node_modules/${name}/package.json`, JSON.stringify({ name, version: '0.0.0', type: 'module', exports: Object.fromEntries(Object.entries(ex).map(([k, v]) => [k, `./${v}`])) })); for (const f of Object.values(ex)) put(`node_modules/${name}/${f}`, `export * from '${'../'.repeat(name.split('/').length + 1)}${f}'\n`) }
  put('claude.mjs', fs.readFileSync(path.join(from, 'claude.mjs'))); fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir)
  for (const d of fs.readdirSync(home)) if (d.startsWith('claude-') && d !== path.basename(dir)) fs.rmSync(path.join(home, d), { recursive: true, force: true }); onP(1); return main
}
