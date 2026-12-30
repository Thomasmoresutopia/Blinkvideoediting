import { page } from './lib.mjs'
const { b, p } = await page('tests/space3d.page.ts'); let bad = 0; const ok = (n, c, x = '') => { console.log(c ? 'ok  ' : 'ECHEC', n, x); if (!c) bad++ }, J = JSON.stringify, near = (a, b, t) => Math.abs(a - b) <= t
const run = async k => { try { return await p.evaluate(k => window[k](), k) } catch (e) { return { erreur: e.message.slice(0, 600) } } }
{ const r = await run('identity'); ok('une image à l’origine ressort telle quelle', r.moyen < 0.002 && r.max < 0.03, J(r)) }
{ const r = await run('places'); ok('objets à la place que donne la géométrie', r.n > 8 && r.max < 0.35, J(r)) }
{ const r = await run('light'); ok('lumière', near(r.face, 1, 0.005) && near(r.biais / r.face, 0.5, 0.03) && near(r.lampe2 / r.lampe1, 0.25, 0.01) && near(r.projecteur, 1, 0.01) && near(r.hautes, 1, 0.01), J(r)) }
{ const r = await run('shadow'); ok('ombre à sa place, bord doux', r.net?.bords.length >= 2 && near(r.net.bords[0], -2.5, 0.03) && near(r.net.bords[1], -1.5, 0.03) && r.net.lo < 0.02 && r.doux.largeur > r.net.largeur * 3, J(r)) }
{ const r = await run('blurs'); ok('profondeur de champ et flou de bougé', near(r.flou?.[0] / r.attendu, 1, 0.06) && near(r.flou?.[1] / r.attendu, 1, 0.06) && near(r.trainee / r.chemin, 1, 0.05), J(r)) }
{ const r = await run('layers'); ok('transparences superposées', r < 0.003, J(r)) }
{ const r = await run('relief'); ok('logo en volume', near(r.logo, r.attendu, 0.02), J(r)) }
{ const r = await run('shared'); ok('contexte partagé avec le moteur 2D', r.plan < 1e-6 && r.scene < 1e-6 && !r.gl, J(r)) }
{ const r = await run('projection'); ok('décor projeté depuis la caméra', r < 0.01, J(r)) }
await b.close(); process.exit(bad ? 1 : 0)
