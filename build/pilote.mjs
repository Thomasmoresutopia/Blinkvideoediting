// Pilote vidéo complet d'Intel pour Linux (licence MIT), embarqué dans l'application : celui de Fedora est livré sans H.264 ni H.265. Il ne sert que si la machine n'a pas mieux, voir build/lanceur.sh.
import crypto from 'node:crypto'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process'
const U = 'http://archive.ubuntu.com/ubuntu/pool', PACKS = [
  ['multiverse/i/intel-media-driver-non-free/intel-media-va-driver-non-free_24.1.0+ds1-1_amd64.deb', '69b244049ff76f24738c8b00d09d9eda84582fe654f78a7c232191088ba6da6d', 'usr/lib/x86_64-linux-gnu/dri/iHD_drv_video.so', 'iHD_drv_video.so'],
  ['universe/i/intel-gmmlib/libigdgmm12_22.3.17+ds1-1ubuntu1_amd64.deb', 'ede6847818c659ecbbf5263fcc3363a8fa72749f9f8ab3194a1d88d4dff71c44', 'usr/lib/x86_64-linux-gnu/libigdgmm.so.12', 'libigdgmm.so.12'],
]
const dir = 'build/pilote/linux-x64'; fs.mkdirSync(dir, { recursive: true })
for (const [url, sum, from, to] of PACKS) {
  const out = path.join(dir, to); if (fs.existsSync(out)) continue; const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pilote-')), deb = path.join(tmp, 'p.deb')
  try {
    execFileSync('curl', ['-fsSL', '-o', deb, `${U}/${url}`], { stdio: 'inherit' }); const got = crypto.createHash('sha256').update(fs.readFileSync(deb)).digest('hex'); if (got !== sum) throw new Error(`Empreinte inattendue pour ${url} : ${got}`)
    execFileSync('dpkg-deb', ['-x', deb, path.join(tmp, 'x')]); fs.copyFileSync(fs.realpathSync(path.join(tmp, 'x', from)), out)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
console.log(dir, fs.readdirSync(dir).map(f => `${f} ${(fs.statSync(path.join(dir, f)).size / 1e6).toFixed(1)} Mo`).join(', '))
