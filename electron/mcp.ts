// Serveur MCP local : les mêmes outils pour l'agent intégré et pour n'importe quel client MCP externe.
import http from 'node:http'
import crypto from 'node:crypto'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

export interface ToolDef { name: string; description: string; inputSchema: any; readOnly?: boolean; /** Donné d'emblée aux petits contextes. */ core?: boolean }
export type ToolResult = { content: any[]; isError?: boolean }
export class Mcp {
  tools: ToolDef[] = []; port = 0; /** L'agent intégré reçoit la boîte courte : les autres outils se trouvent par recherche. */ short = false;  token = crypto.randomBytes(24).toString('hex'); private srv?: http.Server
  constructor(private call: (name: string, args: any, source: string, signal: AbortSignal) => Promise<ToolResult>, private guide: () => string) {}
  /** Outils annoncés à ce client. La recherche d'outils ne sert à rien à qui les a tous. */
  listed(source: string) { return this.short && source === 'agent' ? this.tools.filter(t => t.core) : this.tools.filter(t => !['find_tools', 'call_tool'].includes(t.name)) }
  private make(source: string) {
    const s = new Server({ name: 'contrechamp', version: '3.0.0' }, { capabilities: { tools: {} }, instructions: this.guide() })
    s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: this.listed(source).map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: false } })) }))
    s.setRequestHandler(CallToolRequestSchema, async (r, x) => (await this.call(r.params.name, r.params.arguments ?? {}, source, x.signal)) as any)
    return s
  }
  async start(prefer = 47821) {
    this.srv = http.createServer(async (q, r) => {
      const host = (q.headers.host ?? '').replace(/:\d+$/, ''), u = new URL(q.url ?? '/', 'http://x')
      // Local uniquement : pas de rebinding DNS, pas de page web, et un jeton obligatoire.
      const tok = (q.headers.authorization ?? '').replace(/^Bearer /, '')
      const good = tok.length === this.token.length && crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(this.token))
      if (!['127.0.0.1', 'localhost'].includes(host) || q.headers.origin || !good) { r.writeHead(401).end('Non autorisé'); return }
      if (u.pathname !== '/mcp') { r.writeHead(404).end(); return }
      if (q.method !== 'POST') { r.writeHead(405).end(); return }
      try {
        const s = this.make(u.searchParams.get('source') ?? 'externe'), t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined }); r.on('close', () => { t.close(); s.close() })
        await s.connect(t as any); await t.handleRequest(q, r)
      } catch (e: any) { if (!r.headersSent) r.writeHead(500).end(String(e?.message)) }
    })
    this.srv.requestTimeout = 0; this.srv.timeout = 0; /* cinq secondes par défaut : un agent qui réfléchit retombait parfois sur une connexion en train de se fermer */ this.srv.keepAliveTimeout = 600000
    const listen = (p: number) => new Promise<void>((ok, no) => { this.srv!.once('error', no); this.srv!.listen(p, '127.0.0.1', () => { this.srv!.off('error', no); ok() }) })
    await listen(prefer).catch(() => listen(0)); this.port = (this.srv.address() as any).port
  }
  url(source = 'externe') { return `http://127.0.0.1:${this.port}/mcp?source=${source}` }
  stop() { this.srv?.close(); this.srv?.closeAllConnections() }
}
