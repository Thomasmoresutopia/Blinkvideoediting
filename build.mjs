import path from 'node:path'
import esbuild from 'esbuild'; import fs from 'node:fs'
const base = { bundle: true, platform: 'node', target: 'node22', logLevel: 'error', sourcemap: false, minify: false }
const ext = ['electron', 'onnxruntime-node']
fs.rmSync('dist-electron', { recursive: true, force: true })
await Promise.all([
  esbuild.build({ ...base, entryPoints: { main: 'electron/main.ts', preload: 'electron/preload.ts', worker: 'electron/worker.ts', library: 'electron/library-worker.ts', voice: 'electron/voice-worker.ts', bridge: 'electron/bridge.ts', export: 'electron/export-page.ts' }, format: 'cjs', outdir: 'dist-electron', outExtension: { '.js': '.cjs' }, external: ext, alias: { sharp: './electron/stubs/sharp.cjs' } }),
  // Injecté dans les compositions animées, avec les bibliothèques qu'elles peuvent demander.
  esbuild.build({ bundle: true, platform: 'browser', target: 'chrome140', logLevel: 'error', entryPoints: { 'comp-page': 'electron/comp-page.ts' }, format: 'iife', outdir: 'dist-electron' }),
  // Adaptateurs ACP officiels, regroupés en un fichier ; ils lancent le Claude Code ou le Codex déjà installé par l'utilisateur.
  ...['claude-agent-acp', 'codex-acp'].map(n => esbuild.build({ ...base, entryPoints: { [n.split('-')[0]]: `node_modules/@agentclientprotocol/${n}/dist/index.js` }, format: 'esm', outdir: 'dist-electron/adapters', outExtension: { '.js': '.mjs' }, banner: { js: "import{createRequire as __cr}from'node:module';import{fileURLToPath as __fu}from'node:url';import{dirname as __dn}from'node:path';const require=__cr(import.meta.url),__filename=__fu(import.meta.url),__dirname=__dn(__filename);" } })),
])
// L'oreille : deux modules WebAssembly et leur licence.
fs.cpSync('electron/tinyasr', 'dist-electron/tinyasr', { recursive: true })
if (fs.existsSync('dist')) fs.copyFileSync('build/icon.png', 'dist/icon.png')
// Ce que les compositions animées peuvent demander sous /lib/ : une bibliothèque d'animation, nos aides et des polices libres.
fs.cpSync('modeles', 'dist-electron/modeles', { recursive: true, filter: f => !f.includes('modeles/lib') && !f.includes('modeles\\lib') }); fs.cpSync('modeles/lib', 'dist-electron/lib', { recursive: true })
fs.copyFileSync('node_modules/animejs/dist/bundles/anime.umd.min.js', 'dist-electron/lib/anime.js'); fs.copyFileSync('node_modules/animejs/dist/bundles/anime.esm.min.js', 'dist-electron/lib/anime.esm.js')
const RANGE = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF', faces = []
for (const [family, pack, italic] of [['Archivo', '@fontsource-variable/archivo', 1], ['Inter', '@fontsource-variable/inter', 1], ['Bricolage Grotesque', '@fontsource-variable/bricolage-grotesque'], ['Space Grotesk', '@fontsource-variable/space-grotesk'], ['Fraunces', '@fontsource-variable/fraunces', 1], ['JetBrains Mono', '@fontsource-variable/jetbrains-mono'], ['Instrument Serif', '@fontsource/instrument-serif', 1], ['Anton', '@fontsource/anton']]) for (const style of italic ? ['normal', 'italic'] : ['normal']) for (const set of ['latin-ext', 'latin']) {
  const w = pack.includes('variable') ? 'wght' : '400', f = `${pack.split('/')[1]}-${set}-${w}-${style}.woff2`; fs.copyFileSync(`node_modules/${pack}/files/${f}`, `dist-electron/lib/${f}`)
  faces.push(`@font-face{font-family:"${family}";src:url(/lib/${f}) format("woff2");font-weight:${w === '400' ? '400' : '100 900'};font-style:${style};font-display:block${set === 'latin-ext' ? `;unicode-range:${RANGE}` : ''}}`)
}
fs.writeFileSync('dist-electron/lib/LICENCES.txt', ['animejs/LICENSE.md', ...['archivo', 'inter', 'bricolage-grotesque', 'space-grotesk', 'fraunces', 'jetbrains-mono'].map(f => `@fontsource-variable/${f}/LICENSE`), '@fontsource/instrument-serif/LICENSE', '@fontsource/anton/LICENSE'].map(f => `===== ${path.dirname(f)}\n${fs.readFileSync('node_modules/' + f, 'utf8')}`).join('\n\n'))
// L'ordre compte : la police latine complète passe après, et l'emporte sur les caractères communs.
fs.writeFileSync('dist-electron/lib/polices.css', faces.join('\n'))
