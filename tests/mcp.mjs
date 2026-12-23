// Application réelle + client MCP extérieur : exactement ce que voit un agent.
import fs from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { launch } from './app.mjs'
export async function open(o) {
  const x = await launch(o), { url, token } = JSON.parse(fs.readFileSync(x.home + '/mcp.json', 'utf8')), c = new Client({ name: 'essai', version: '1' })
  await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } })); const images = []
  const T = async (name, args = {}) => { const t = Date.now(), r = await c.callTool({ name, arguments: args }, undefined, { timeout: 600000 }), text = r.content.filter(q => q.type === 'text').map(q => q.text).join('\n'); images.push(...r.content.filter(q => q.type === 'image')); T.ms = Date.now() - t; if (r.isError) throw new Error(`${name} : ${text}`); try { return JSON.parse(text) } catch { return text } }
  T.images = images; return { ...x, c, T }
}
