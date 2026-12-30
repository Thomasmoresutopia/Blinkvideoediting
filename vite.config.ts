import fs from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
/** Note les paquets réellement embarqués dans l'interface : build.mjs en rassemble les licences. */
const used: Plugin = { name: 'paquets', apply: 'build', closeBundle() { fs.mkdirSync('.cache', { recursive: true }); fs.writeFileSync('.cache/paquets.json', JSON.stringify([...new Set([...this.getModuleIds()].map(i => i.match(/.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]).filter(Boolean))])) } }
export default defineConfig({ base: './', plugins: [react(), used], build: { outDir: 'dist', target: 'chrome140', chunkSizeWarningLimit: 4000, modulePreload: false }, optimizeDeps: { exclude: ['electron'] } })
