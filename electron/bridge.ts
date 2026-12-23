// Passerelle stdio → HTTP pour les agents qui ne savent parler qu'à un serveur MCP local en ligne de commande.
import readline from 'node:readline'
const url = process.env.CONTRECHAMP_URL!, tok = process.env.CONTRECHAMP_TOKEN!
let open = 0, ended = false; const done = () => { if (ended && !open) process.exit(0) }
readline.createInterface({ input: process.stdin }).on('line', async l => {
  if (!l.trim()) return; let m: any; try { m = JSON.parse(l) } catch { return } open++
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${tok}` }, body: l }), t = await r.text()
    if (r.headers.get('content-type')?.includes('event-stream')) { for (const e of t.split(/\r?\n\r?\n/)) { const d = e.split(/\r?\n/).filter(x => x.startsWith('data:')).map(x => x.slice(5).trim()).join(''); if (d) process.stdout.write(d + '\n') } } else if (r.ok && t.trim()) process.stdout.write(t.trim() + '\n'); else if (!r.ok && m.id !== undefined) throw new Error(`HTTP ${r.status}`)
  } catch (e: any) { if (m.id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: `Contrechamp est injoignable : ${e.message}` } }) + '\n') } finally { open--; done() }
}).on('close', () => { ended = true; done() })
