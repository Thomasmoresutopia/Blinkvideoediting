// Tire d'une copie du dépôt OpenMotion (Apache-2.0) les guides de style et l'index du catalogue fournis avec Contrechamp.
// Usage : node build/openmotion.mjs <copie du dépôt> <numéro de commit>
import fs from 'node:fs'; import path from 'node:path'
const [src, commit] = process.argv.slice(2), out = 'modeles/openmotion', S = path.join(src, 'library/skills'), C = path.join(src, 'library/templates/catalog'); fs.mkdirSync(out, { recursive: true })
const styles = fs.readdirSync(S).filter(d => fs.existsSync(path.join(S, d, 'SKILL.md'))).sort().map(d => {
  const t = fs.readFileSync(path.join(S, d, 'SKILL.md'), 'utf8'), [, head, body] = t.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/), doc = head.match(/description:\s*(?:>-?\s*)?([\s\S]*?)(?=\n\w+:|$)/)[1].replace(/\s+/g, ' ').replace(/^OpenMotion — /, '').trim()
  // Les phrases qui décrivent les outils d'OpenMotion n'ont pas de sens ici ; le reste est repris tel quel.
  const text = body.split('\n').map(l => l.replace(/Build the video as a native OpenMotion [^\n]*?(?=Treat palette|$)/, '').replace(/For missing images, voice or music, first discover [^\n]*?(?=Never invent|$)/, '')).filter(l => !/^\*\*Status:\*\*/.test(l))
    .join('\n').replace(/`?openmotion_media_use`?/g, 'list_ai_models').replace(/`?openmotion_(assets_use|\w*generate\w*)`?/g, 'ai_generate').replace(/\n{3,}/g, '\n\n').trim()
  return { id: d.replace(/^openmotion-/, ''), name: body.match(/^# (?:OpenMotion · )?(.+)$/m)?.[1] ?? d, doc, text }
})
const s = (v, n) => String(v ?? '').replace(/\s+/g, ' ').slice(0, n), guides = fs.readdirSync(C).filter(d => fs.existsSync(path.join(C, d, 'template.json'))).sort().map(d => {
  const t = JSON.parse(fs.readFileSync(path.join(C, d, 'template.json'), 'utf8')), e = t.entry, f = t.locales?.fr?.original ?? e.original, o = e.original, base = path.join(C, d, 'source'), has = p => fs.existsSync(path.join(base, p))
  return { id: d, name: s(f.templateName, 90), brand: e.brand || undefined, summary: s(f.summary, 260), style: s(f.styleDescription, 200), use: s(f.promotionalUseCases, 80), kind: s(f.visualPresentation, 80), seconds: Math.round(+o.durationSeconds || 0) || undefined, size: e.width ? `${e.width}x${e.height}` : undefined, source: o.sourceUrl || undefined, guide: has('motion.md') || undefined, ...(has('index.html') ? { files: e.files.map(x => x.path).filter(has) } : {}) }
})
fs.writeFileSync(path.join(out, 'styles.json'), JSON.stringify(styles, null, 0)); fs.writeFileSync(path.join(out, 'catalogue.json'), JSON.stringify({ commit, guides }, null, 0)); fs.copyFileSync(path.join(src, 'LICENSE'), path.join(out, 'LICENSE'))
fs.writeFileSync(path.join(out, 'NOTICE.md'), `# OpenMotion\n\nstyles.json et catalogue.json viennent de https://github.com/nexu-io/openmotion, commit ${commit}, sous licence Apache 2.0 (voir LICENSE).\n\nModifications faites pour Contrechamp : les consignes propres aux outils d'OpenMotion sont retirées des guides de style ; le catalogue est réduit à un index, les guides eux-mêmes sont lus dans le dépôt d'origine à la demande.\n`)
console.log(styles.length, 'styles,', guides.length, 'guides')
