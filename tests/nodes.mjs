import { page } from './lib.mjs'
const { b, p } = await page('tests/nodes.page.ts'); let bad = 0; const ok = (n, c, x = '') => { console.log(c ? 'ok  ' : 'ECHEC', n, x); if (!c) bad++ }
const J = JSON.stringify, run = (k, ...a) => p.evaluate(([k, a]) => window[k](...a), [k, a])
{ const r = await run('every'); ok(`${r.n} nœuds calculés (${r.own} propres au compositing)`, !r.bad.length, r.bad.join('\n')) }
{ const r = await run('stale'); ok('texture recyclée sous un masque', !r.erreur && Object.values(r.coins).every(v => v === 0), J(r)) }
{ const r = await run('merges'), w = r.filter(x => x.e > (x.op === 'divide' ? 1e-2 : 2e-4)); ok(`${r.length} fusions, ${r.filter(x => x.seen).length} comparées à la formule`, !w.length, J(w)) }
{ const r = await run('chain'); ok('huit rotations réunies en un seul rééchantillonnage', r.reunies < 0.002 && r.separees > r.reunies * 10, J(r)); ok('position après rotation et déplacement', Math.hypot(r.centre[0] - r.attendu[0], r.centre[1] - r.attendu[1]) < 0.3) }
{ const r = await run('reduce'); ok('réduction à 10 % sans crénelage', r.hi - r.lo < 0.02 && Math.abs(r.hi - r.moyenne) < 0.02, J(r)) }
{ const r = await run('time'); ok('nœuds de temps', ['decalage', 'figee', 'moyenne', 'mediane', 'anime'].every(k => r[k] < 2e-4) && r.images === 5, J(r)) }
{ const r = await run('cache'); ok('mémoire : image exacte, amont relu pendant un réglage', r.ecart < 1e-6 && r.reglage[5] < r.reglage[0] / 2 && r.vivantes === 0, J(r)) }
{ const r = await run('roto'); ok('rotoscopie de Bézier', Math.abs(r.aire - 1) < 0.002 && r.bord < 0.01 && r.adouciGauche > 0.99 && r.adouciDroite < 0.9 && r.flouMouvement > 6, J(r)) }
{ const r = await run('key'); ok('incrustation par différence d’écran', r.alpha < 0.012 && r.couleur < 0.01 && r.ecran < 0.03, J(r)) }
{ const r = await run('wide'); ok('sujet plus large que le remplissage', r.trou > 0.99 && r.noir > 0.1 && r.magenta < 0.001, J(r)) }
{ const r = await run('blur'); ok('flou large exact', r.every(([, x, e]) => x < 0.004 && e < 1e-4), J(r)) }
{ const r = await run('below'); ok('pistes du dessous à leur place', r < 0.03, r) }
{ const r = await run('broken'); ok('graphes incomplets ou bouclés', r.every(x => x === 'ok'), J(r)) }
await b.close(); process.exit(bad ? 1 : 0)
