// Faux serveurs de modèles : mêmes réponses HTTP qu'Ollama et qu'un serveur compatible OpenAI, pour éprouver la boucle locale sans poids ni carte graphique.
import http from 'node:http'
const read = q => new Promise(r => { let b = ''; q.on('data', d => b += d); q.on('end', () => r(b ? JSON.parse(b) : {})) })
/** `brain(messages)` rend { text } ou { calls: [{ name, args }] }. */
export async function ollama(brain, { port = 11434, models = [{ name: 'essai:7b', tools: true, vision: true }, { name: 'sansoutils:1b', tools: false }] } = {}) {
  const seen = [], s = http.createServer(async (q, r) => {
    const J = (o, c = 200) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)) }, b = await read(q)
    if (q.url === '/api/version') return J({ version: '0.99' }); if (q.url === '/api/tags') return J({ models: models.map(m => ({ name: m.name, details: { parameter_size: '7B' } })) })
    if (q.url === '/api/show') { const m = models.find(m => m.name === b.model); return J({ capabilities: ['completion', ...(m.tools ? ['tools'] : []), ...(m.vision ? ['vision'] : [])], model_info: { 'essai.context_length': 65536 } }) }
    if (q.url === '/api/chat') { seen.push(b); const a = await brain(b.messages, b); r.writeHead(200, { 'content-type': 'application/x-ndjson' }); const L = o => r.write(JSON.stringify(o) + '\n'); for (const w of (a.text ?? '').match(/\S+\s*/g) ?? []) L({ message: { role: 'assistant', content: w }, done: false }); if (a.calls) L({ message: { role: 'assistant', content: '', tool_calls: a.calls.map(c => ({ function: { name: c.name, arguments: c.args ?? {} } })) }, done: false }); L({ done: true, prompt_eval_count: 900, eval_count: 100 }); return r.end() } J({}, 404)
  }); await new Promise((ok, no) => s.once('error', no).listen(port, '127.0.0.1', ok)); return { seen, models, close: () => s.close() }
}
export async function openai(brain, { port = 1234, key } = {}) {
  const seen = [], s = http.createServer(async (q, r) => {
    const J = (o, c = 200) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)) }, b = await read(q); if (key && q.headers.authorization !== `Bearer ${key}`) return J({ error: { message: 'non' } }, 401)
    if (q.url === '/api/v0/models') return J({ data: [{ id: 'local-14b', type: 'llm', max_context_length: 131072, loaded_context_length: 60000, capabilities: ['tool_use'] }] }); if (q.url === '/v1/models') return J({ data: [{ id: 'local-14b' }] })
    if (q.url === '/v1/chat/completions') { seen.push(b); const a = await brain(b.messages, b); r.writeHead(200, { 'content-type': 'text/event-stream' }); const D = o => r.write(`data: ${JSON.stringify(o)}\n\n`); for (const w of (a.text ?? '').match(/\S+\s*/g) ?? []) D({ choices: [{ delta: { content: w } }] })
      // Les arguments arrivent en morceaux, comme chez les vrais serveurs.
      ;(a.calls ?? []).forEach((c, i) => { const t = JSON.stringify(c.args ?? {}); D({ choices: [{ delta: { tool_calls: [{ index: i, id: `x${i}`, type: 'function', function: { name: c.name, arguments: '' } }] } }] }); for (let k = 0; k < t.length; k += 9) D({ choices: [{ delta: { tool_calls: [{ index: i, function: { arguments: t.slice(k, k + 9) } }] } }] }) }); D({ choices: [], usage: { total_tokens: 1000 } }); r.write('data: [DONE]\n\n'); return r.end() } J({}, 404)
  }); await new Promise((ok, no) => s.once('error', no).listen(port, '127.0.0.1', ok)); return { seen, close: () => s.close() }
}
