// Récupère le FFmpeg de la machine visée : node build/ffmpeg.mjs win32-x64 (par défaut, la machine courante).
import fs from 'node:fs'; import zlib from 'node:zlib'; import { execFileSync } from 'node:child_process'
const t = process.argv[2] ?? `${process.platform}-${process.arch}`, dir = `build/ffmpeg/${t}`, out = `${dir}/ffmpeg${t.startsWith('win32') ? '.exe' : ''}`
if (!fs.existsSync(out)) { fs.mkdirSync(dir, { recursive: true }); execFileSync('curl', ['-fsSL', '-o', out + '.gz', `https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-${t}.gz`], { stdio: 'inherit' }); fs.writeFileSync(out, zlib.gunzipSync(fs.readFileSync(out + '.gz')), { mode: 0o755 }); fs.rmSync(out + '.gz') }
console.log(out, (fs.statSync(out).size / 1e6).toFixed(0) + ' Mo')
