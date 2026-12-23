import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
export default defineConfig({ base: './', plugins: [react()], build: { outDir: 'dist', target: 'chrome140', chunkSizeWarningLimit: 4000, modulePreload: false }, optimizeDeps: { exclude: ['electron'] } })
