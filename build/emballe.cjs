// Après l'empaquetage pour Linux : l'exécutable passe derrière un petit lanceur, seul moyen de choisir le pilote vidéo avant que la carte graphique ne soit ouverte.
const fs = require('node:fs'), path = require('node:path')
exports.default = async c => {
  if (c.electronPlatformName !== 'linux') return
  const n = c.packager.executableName, exe = path.join(c.appOutDir, n); if (fs.existsSync(exe + '.bin')) return
  fs.renameSync(exe, exe + '.bin'); fs.copyFileSync(path.join(__dirname, 'lanceur.sh'), exe); fs.chmodSync(exe, 0o755)
}
