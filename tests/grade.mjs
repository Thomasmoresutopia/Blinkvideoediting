// Étalonnage : chaque outil comparé à sa formule, en flottants, sans passer par des images à 8 bits.
import { page } from './lib.mjs'
const { b, p } = await page(new URL('./grade.page.ts', import.meta.url).pathname); let bad = 0
const ok = (n, c, x) => { console.log(c ? 'ok  ' : 'NON ', n, JSON.stringify(x)); if (!c) bad++ }, ev = f => p.evaluate(f => window[f](), f), near = (a, b, e) => Math.abs(a - b) <= e
let r = await ev('neutral'); ok('réglages neutres : image intacte', r.un < 2e-5 && r.vingt < 1e-5 && r.aller < 3e-5, r)
r = await ev('zones'); ok('zones d’exposition', r.croissant && ['noir', 'sombre', 'ombre', 'clair', 'haut', 'speculaire'].every(z => r[z][0] < 0.01 && r[z][1] < 2e-4), r)
r = await ev('log'); ok('roues logarithmiques', r < 5e-4, r)
r = await ev('joins'); ok('nœuds parallèles, calques et extérieurs', r.parallele < 5e-4 && r.calque < 2e-3 && r.exterieur < 1e-3, r)
r = await ev('warp'); ok('maillage de couleur', near(r.teinte, 0, 0.012) && near(r.saturation, 0, 0.02) && near(r.lumiere, 0, 0.01) && r.autre < 1e-3 && r.protegee < 0.01 && r.gris < 1e-5, r)
r = await ev('key'); ok('sélections', r.points[0] > 0.99 && r.points[1] < 0.01 && r.points[2] < 0.01 && r.retire[0] > 0.99 && r.retire[1] < 0.01 && r.rgb[0] < 0.01 && r.rgb[1] > 0.99 && r.lum[0] > 0.9 && r.lum[1] > 0.9 && r.lum[2] < 0.1 && r.grandir[0] > 0.95 && r.grandir[1] < 0.05, r); ok('grain : sélection pleine', r.sale[0] < 0.9 && r.propre[0] > 0.98 && r.propre[1] < 0.01, { sale: r.sale, propre: r.propre })
r = await ev('detail'); ok('détail des tons moyens', r.plus > r.sans * 1.15 && r.moins < r.sans * 0.85 && r.aplat < 1e-4, r)
r = await ev('tap'); ok('pipette : couleur reçue par le nœud', near(r[0][0], 0.4, 1e-4) && near(r[0][2], 0.7, 1e-4) && near(r[1][1], 0.2, 1e-4), r)
await b.close(); console.log(bad ? `${bad} échec(s)` : 'Tout passe'); process.exit(bad ? 1 : 0)
