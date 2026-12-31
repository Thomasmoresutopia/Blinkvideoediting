// Récupère le FFmpeg de la machine visée : node build/ffmpeg.mjs win32-x64 (par défaut, la machine courante).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib'; import { execFileSync } from 'node:child_process'
const t = process.argv[2] ?? `${process.platform}-${process.arch}`, dir = `build/ffmpeg/${t}`, out = `${dir}/ffmpeg${t.startsWith('win32') ? '.exe' : ''}`, mark = `${dir}/origine.txt`
// Sous Linux, une version qui sait parler aux puces vidéo (VA-API, NVENC) : celle de ffmpeg-static ne le sait pas.
const LINUX = { 'linux-x64': 'linux64', 'linux-arm64': 'linuxarm64' }[t], from = LINUX ? `https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n8.1-latest-${LINUX}-gpl-8.1.tar.xz` : `https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-${t}.gz`
if (!fs.existsSync(out) || LINUX && !fs.existsSync(mark)) {
  fs.mkdirSync(dir, { recursive: true }); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-')), f = path.join(tmp, 'f'); execFileSync('curl', ['-fsSL', '-o', f, from], { stdio: 'inherit' })
  if (LINUX) { execFileSync('tar', ['xJf', f, '-C', tmp, '--strip-components=2', '--wildcards', '*/bin/ffmpeg']); fs.copyFileSync(path.join(tmp, 'ffmpeg'), out); fs.chmodSync(out, 0o755) } else fs.writeFileSync(out, zlib.gunzipSync(fs.readFileSync(f)), { mode: 0o755 })
  fs.rmSync(tmp, { recursive: true }); if (LINUX) fs.writeFileSync(mark, from + '\n')
}
console.log(out, (fs.statSync(out).size / 1e6).toFixed(0) + ' Mo')
