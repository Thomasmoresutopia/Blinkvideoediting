#!/usr/bin/env node
// Agent factice : parle ACP à la main (sans la bibliothèque de l'application) et utilise les outils MCP qu'on lui donne.
import readline from 'node:readline'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
const HTTP = process.argv.includes('--http'), out = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n'), wait = t => new Promise(r => setTimeout(r, t)); let mcp, n = 0, stop = false; const waits = new Map()
const up = update => out({ method: 'session/update', params: { sessionId: 's1', update } }), say = async t => { for (const w of t.match(/\S+\s*/g)) { up({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: w } }); await wait(15) } }, req = (method, params) => new Promise(r => { const id = 'a' + ++n; waits.set(id, r); out({ id, method, params }) })
const T = async (name, a = {}) => { const id = 't' + ++n; up({ sessionUpdate: 'tool_call', toolCallId: id, title: `mcp__contrechamp__${name}`, status: 'in_progress', rawInput: a }); const r = await mcp.callTool({ name, arguments: a }); up({ sessionUpdate: 'tool_call_update', toolCallId: id, status: r.isError ? 'failed' : 'completed' }); const t = r.content.find(c => c.type === 'text')?.text ?? ''; if (r.isError) throw new Error(t); try { return JSON.parse(t) } catch { return t } }
const steps = {
  async 'Monte le départ du bateau'(ctx) {
    if (!ctx.includes('départ du bateau à 2 s')) throw Error('Description absente du contexte')
    const notes = await T('video_notes')
    const hit = notes.passages.find(p => p.description.includes('départ du bateau à 2 s'))
    await T('add_clips',{clips:[{media:hit.media,in:hit.from+2,out:hit.from+4}]})
    await say('Départ monté.')
  },
  // Rien n'est relu : le résumé joint à la demande suffit pour poser le bon passage.
  async 'Pose la phrase où elle parle du registre'(ctx) {
    const known = ctx.split('ce que l’application sait du projet')[1] ?? '', l = known.split('\n').find(x => /registre/i.test(x)), id = l?.split(' ')[0], hit = l && [...l.matchAll(/\[([\d.]+)-([\d.]+)\][^«]*« ([^»]*)»/g)].find(m => /registre/i.test(m[3])); if (!hit) throw Error('Résumé du projet absent du contexte')
    if (known.split('\n').findIndex(x => /registre/i.test(x)) > 4) throw Error('Le rush utile ne passe pas devant'); await T('add_clips', { clips: [{ media: id, in: +hit[1], out: +hit[2] }] }); await say('Phrase posée.')
  },
  async narration() { await say('Première phrase. '); await wait(1600); await say('La suite arrive. Fin du texte.') },
  async 'Analyse cette vidéo'() {
    const tools = await mcp.listTools()
    if (!tools.tools.some(t => t.name === 'understand_video')) throw Error('Outil absent')
    const {media} = await T('get_timeline')
    const result = await T('understand_video', {media:media[0].id, from_s:1, to_s:5})
    await say(result.description ?? 'PLANCHE_VISUELLE')
  },
  async montage(ctx) {
    up({ sessionUpdate: 'plan', entries: [{ content: 'Regarder les rushes', status: 'in_progress', priority: 'high' }, { content: 'Monter et raccorder', status: 'pending', priority: 'high' }] }); await say('Je regarde les rushes. ')
    const g = await T('get_timeline'); for (const m of g.media) await T('contact_sheet', { media: m.id, count: 4 }); const r = await T('add_clips', { clips: g.media.map(m => ({ media: m.id, in: 1, out: 3 })) }), v = r.result.clips.filter(c => c.track === 'V1').map(c => c.id)
    await T('match_color', { clips: v.slice(1), reference: v[0] }); await T('look', { at: '3s' }); up({ sessionUpdate: 'plan', entries: [{ content: 'Regarder les rushes', status: 'completed', priority: 'high' }, { content: 'Monter et raccorder', status: 'completed', priority: 'high' }] }); await say(`Trois plans montés et raccordés sur le premier. ${/tête de lecture/.test(ctx) ? '' : 'CONTEXTE ABSENT'}`)
  },
  async permission() { const r = await req('session/request_permission', { sessionId: 's1', toolCall: { toolCallId: 'p1', title: 'rm -rf /tmp/essai', kind: 'execute', rawInput: { command: 'rm -rf /tmp/essai' } }, options: [{ optionId: 'oui', name: 'Autoriser une fois', kind: 'allow_once' }, { optionId: 'non', name: 'Refuser', kind: 'reject_once' }] }); await say('Réponse reçue : ' + JSON.stringify(r.outcome)) },
  // Un film demandé en une phrase : l'agent s'arrête au milieu, l'application le relance, il finit.
  async 'Réalise un film de vingt secondes sur ces entretiens'(ctx) {
    if (!/mémoire du film[^]*Un luthier/.test(ctx)) throw Error('Mémoire absente du contexte'); const m = await T('mission', { action: 'start', ask: 'Un film de vingt secondes', steps: ['Lire l’intention et les rushes', 'Écrire deux versions', 'Monter et contrôler'] }); await T('get_project_context'); await T('mission', { action: 'step', id: m.id, step: '1', state: 'fait', text: 'Deux entretiens transcrits' }); await say('J’ai lu les rushes, j’écris les versions.')
  },
  async 'Continue la mission'(ctx) {
    const st = (await T('mission', {})).current; if (st.steps[1].state !== 'encours') throw Error('Étape perdue'); const r = await T('propose_rough_cut', { styles: ['documentaire', 'dynamique'], target: 20 }); await T('mission', { action: 'step', step: '2', state: 'fait', text: r.boards.map(b => b.name).join(', ') }); const a = await T('story_board', { action: 'build', board: r.boards[0].id }), b = await T('story_board', { action: 'build', board: r.boards[1].id }), v = await T('verify_timeline'), c = await T('compare_variants', { versions: [r.boards[0].id, r.boards[1].id], look: false }); await T('mission', { action: 'step', step: '3', state: 'fait', text: `${v.checks.length} remarques` }); await T('mission', { action: 'finish', text: `Deux versions, ${a.seconds} s et ${b.seconds} s.` }); await say(`Deux versions prêtes : ${c.versions.map(x => x.name).join(' et ')}. Rien de bloquant : ${v.ok}.`)
  },
  // Une phrase dictée commence par une majuscule : voir orders.mjs.
  async 'Montage-voix'() { const g = await T('get_timeline'); for (let i = 0; i < 40 && !stop; i++) { await T('add_clips', { clips: [{ media: g.media[0].id, in: 1, out: 2 }] }); await wait(120) } },
  async 'Efface-moi-ça-toi-même'() { const r = await T('undo', { voice_order: true }); await say(`Annulé : ${r.order}, ${r.did}.`) },
  async Long() { await steps.long() },
  async long() { for (let i = 0; i < 200 && !stop; i++) { await say('Je travaille. '); await wait(100) } },
}
readline.createInterface({ input: process.stdin }).on('line', async l => {
  const m = JSON.parse(l); if (!m.method) { waits.get(m.id)?.(m.result); return } const ok = result => out({ id: m.id, result })
  if (m.method === 'initialize') ok({ protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true }, mcpCapabilities: { http: HTTP } }, authMethods: [] })
  else if (m.method === 'session/new') { const s = m.params.mcpServers[0]; mcp = new Client({ name: 'factice', version: '1' }); await mcp.connect(s.type === 'http' ? new StreamableHTTPClientTransport(new URL(s.url), { requestInit: { headers: Object.fromEntries(s.headers.map(h => [h.name, h.value])) } }) : new StdioClientTransport({ command: s.command, args: s.args, env: { ...process.env, ...Object.fromEntries(s.env.map(e => [e.name, e.value])) } })); ok({ sessionId: 's1' }) }
  else if (m.method === 'session/prompt') { stop = false; const t = m.params.prompt.map(p => p.text ?? '').join('\n'), ask = t.split('</contexte>').pop().trim(); try { if (/compte/.test(ask)) return out({ id: m.id, error: { code: -32000, message: 'Authentication required' } }); if (ask.startsWith('Analyse rapide des vidéos indiquées.')) {
    const images = m.params.prompt.filter(p => p.type === 'image')
    await say(images.length === 1 && images[0].mimeType === 'image/jpeg' && images[0].data.startsWith('/9j/') && ask.includes('samples_s') ? 'PLANCHE_OK' : 'PLANCHE_ABSENTE')
  } else await (steps[ask] ?? Object.entries(steps).find(([k]) => k.length > 12 && ask.startsWith(k))?.[1] ?? (() => say('Entendu : ' + ask)))(t); ok({ stopReason: stop ? 'cancelled' : 'end_turn' }) } catch (e) { await say('Échec : ' + e.message); ok({ stopReason: 'end_turn' }) } }
  else if (m.method === 'session/cancel') stop = true
  else if (m.id !== undefined) out({ id: m.id, error: { code: -32601, message: 'inconnu' } })
})
