// Modèles en ligne contre un faux fal.ai : fichiers envoyés, corps des requêtes, accord de l'utilisateur, erreurs.
import http from 'node:http'; import fs from 'node:fs'; import { open } from './mcp.mjs'
const clip = process.env.CONTRECHAMP_CLIPS.split(',')[0], log = [], files = new Map(); let bad = 0, mode = 'ok'; const ok = (n, c, x = '') => { console.log(c ? 'ok  ' : 'NON ', n, x); if (!c) bad++ }
const srv = http.createServer((q, r) => { const b = []; q.on('data', d => b.push(d)).on('end', () => {
  const body = Buffer.concat(b), J = (o, c = 200) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)) }, base = `http://127.0.0.1:${srv.address().port}`, u = q.url; log.push({ m: q.method, u, auth: q.headers.authorization, body: /json/.test(q.headers['content-type'] ?? '') ? JSON.parse(body.toString() || '{}') : body.length })
  if (/storage\/upload\/initiate/.test(u)) { const f = 'f' + files.size + '.' + (JSON.parse(body).file_name.split('.').pop()); files.set(f, null); return J({ upload_url: `https://up/${f}`, file_url: `https://cdn/${f}` }) }
  if (q.method === 'PUT') { files.set(u.split('/').pop().split('?')[0], body); return J({}) }
  if (mode === '401') return J({ detail: 'nope' }, 401)
  if (/\/requests\/[^/]+\/status/.test(u)) return J({ status: 'COMPLETED', request_id: 'r1' })
  if (/\/requests\//.test(u)) return mode === '422' ? J({ detail: [{ loc: ['body', 'prompt'], msg: 'trop court' }] }, 422) : J({ video: { url: `${base}/res.mp4`, file_name: 'res.mp4' } })
  if (u === '/res.mp4') { r.writeHead(200, { 'content-type': 'video/mp4' }); return r.end(fs.readFileSync(clip)) }
  if (/queue\.fal\.run/.test(u)) return J({ status: 'IN_QUEUE', request_id: 'r1' }); J({ detail: 'inconnu ' + u }, 404)
}) }); await new Promise(r => srv.listen(0, '127.0.0.1', r))
const { app, w, T } = await open({ env: { CONTRECHAMP_FAL: `http://127.0.0.1:${srv.address().port}` } }), wait = t => new Promise(r => setTimeout(r, t))
const m = await T('import_media', { paths: [clip] }), c = (await T('add_clips', { clips: [{ media: m.media[0].id, in: 0, out: 3.2 }] })).result.clips[0].id, gen = async (a, yes) => { let ask; const p = T('ai_generate', { model: 'fal-ai/kling-video/o3/pro/video-to-video/edit', prompt: 'Fais tomber la neige', clip: c, ...a }).then(r => ({ r }), e => ({ e: e.message })); let fini = false; p.then(() => { fini = true }); const x = await Promise.race([p, w.waitForSelector('.ask').then(async () => { if (fini) return p; ask = await w.textContent('.ask'); await w.click(`.ask >> text=${yes ? 'Accepter' : 'Refuser'}`); return p })]); return { ...x, ask } }
let x = await gen({}, true); ok('sans clé : refus clair, rien ne part', /clé/i.test(x.e ?? '') && !log.length, x.e)
await w.evaluate(async () => { const s = await window.native.call('settings.key', 'fal', 'cle-essai'); window.cc.set({ settings: s }) })
x = await gen({}, false); ok('l’utilisateur refuse : rien ne part', !log.length && /\$|€|prix/i.test(x.ask ?? ''), `${x.ask} → ${x.e ?? JSON.stringify(x.r)}`)
x = await gen({}, true); const sub = log.find(l => /queue/.test(l.u) && l.m === 'POST'); ok('accord : le plan part et le résultat revient', !x.e && !!sub, x.e ?? JSON.stringify(x.r)); ok('corps de la requête', /@Video1/.test(sub?.body.prompt) && /^https:\/\/cdn\/f0/.test(sub?.body.video_url) && sub.auth === 'Key cle-essai', JSON.stringify(sub?.body)); ok('un seul fichier envoyé, le passage du plan', files.size === 1 && [...files.values()][0]?.length > 1000)
const up = '/tmp/cc-envoi.mp4'; fs.writeFileSync(up, [...files.values()][0]); const tl = await T('get_timeline'); ok('le résultat est dans le projet', tl.media.length === 2, JSON.stringify(tl.media[1]))
mode = '401'; x = await gen({}, true); ok('clé refusée', /Clé fal\.ai refusée/.test(x.e), x.e); mode = '422'; x = await gen({}, true); ok('paramètre refusé', /trop court/.test(x.e), x.e)
const f = fs.readFileSync((await app.evaluate(({ app }) => app.getPath('userData'))) + '/reglages.json', 'utf8'); ok('la clé n’est jamais écrite en clair', !f.includes('cle-essai')); await app.close(); srv.close(); process.exit(bad ? 1 : 0)
