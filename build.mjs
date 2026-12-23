import esbuild from 'esbuild'; import fs from 'node:fs'
const base = { bundle: true, platform: 'node', target: 'node22', logLevel: 'error', sourcemap: false, minify: false }
const ext = ['electron', 'onnxruntime-node']
fs.rmSync('dist-electron', { recursive: true, force: true })
await Promise.all([
  esbuild.build({ ...base, entryPoints: { main: 'electron/main.ts', preload: 'electron/preload.ts', worker: 'electron/worker.ts', library: 'electron/library-worker.ts', bridge: 'electron/bridge.ts', export: 'electron/export-page.ts' }, format: 'cjs', outdir: 'dist-electron', outExtension: { '.js': '.cjs' }, external: ext, alias: { sharp: './electron/stubs/sharp.cjs' } }),
  // Adaptateurs ACP officiels, regroupés en un fichier ; ils lancent le Claude Code ou le Codex déjà installé par l'utilisateur.
  ...['claude-agent-acp', 'codex-acp'].map(n => esbuild.build({ ...base, entryPoints: { [n.split('-')[0]]: `node_modules/@agentclientprotocol/${n}/dist/index.js` }, format: 'esm', outdir: 'dist-electron/adapters', outExtension: { '.js': '.mjs' }, banner: { js: "import{createRequire as __cr}from'node:module';import{fileURLToPath as __fu}from'node:url';import{dirname as __dn}from'node:path';const require=__cr(import.meta.url),__filename=__fu(import.meta.url),__dirname=__dn(__filename);" } })),
])
if (fs.existsSync('dist')) fs.copyFileSync('build/icon.png', 'dist/icon.png')
