// Agents de l'utilisateur, pilotés par le protocole ouvert ACP (Agent Client Protocol).
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable, Writable } from 'node:stream'
import * as acp from '@agentclientprotocol/sdk'

export interface AgentDef { id: string; label: string; bin: string[]; args: string[]; adapter?: 'claude' | 'codex'; install: string; url: string }
export const AGENTS: AgentDef[] = [
  { id: 'claude', label: 'Claude Code', bin: ['claude'], args: [], adapter: 'claude', install: 'npm install -g @anthropic-ai/claude-code', url: 'https://claude.com/claude-code' },
  { id: 'codex', label: 'Codex', bin: ['codex'], args: [], adapter: 'codex', install: 'npm install -g @openai/codex', url: 'https://developers.openai.com/codex' },
  { id: 'opencode', label: 'OpenCode', bin: ['opencode'], args: ['acp'], install: 'npm install -g opencode-ai', url: 'https://opencode.ai' },
  { id: 'gemini', label: 'Gemini CLI', bin: ['gemini'], args: ['--acp'], install: 'npm install -g @google/gemini-cli', url: 'https://geminicli.com' },
  { id: 'hermes', label: 'Hermes Agent', bin: ['hermes'], args: ['acp'], install: '', url: 'https://hermes-agent.nousresearch.com' },
  { id: 'goose', label: 'Goose', bin: ['goose'], args: ['acp'], install: '', url: 'https://block.github.io/goose' },
  { id: 'cursor', label: 'Cursor', bin: ['cursor-agent'], args: ['acp'], install: '', url: 'https://cursor.com/cli' },
  { id: 'copilot', label: 'GitHub Copilot', bin: ['copilot'], args: ['--acp'], install: 'npm install -g @github/copilot', url: 'https://github.com/features/copilot/cli' },
  { id: 'qwen', label: 'Qwen Code', bin: ['qwen'], args: ['--acp'], install: 'npm install -g @qwen-code/qwen-code', url: 'https://github.com/QwenLM/qwen-code' },
  { id: 'kimi', label: 'Kimi CLI', bin: ['kimi'], args: ['acp'], install: '', url: 'https://github.com/MoonshotAI/kimi-cli' },
  { id: 'vibe', label: 'Mistral Vibe', bin: ['vibe-acp'], args: [], install: '', url: 'https://github.com/mistralai/mistral-vibe' },
]
let PATHS: string | undefined
/** Une application graphique n'hérite pas du PATH du terminal : on le demande au shell de l'utilisateur. */
export async function userPath(): Promise<string> {
  if (PATHS) return PATHS
  let p = process.env.PATH ?? ''
  if (process.platform !== 'win32') await new Promise<void>(ok => { const c = execFile(process.env.SHELL || '/bin/zsh', ['-ilc', 'printf "__P__%s__P__" "$PATH"'], { timeout: 6000 }, (_, out) => { const m = out?.match(/__P__(.*)__P__/s); if (m) p = m[1]; ok() }); c.stdin?.end() })
  const h = os.homedir(), extra = process.platform === 'win32' ? [path.join(h, 'AppData/Roaming/npm'), path.join(h, '.local/bin')] : [path.join(h, '.local/bin'), path.join(h, '.opencode/bin'), path.join(h, '.bun/bin'), path.join(h, '.claude/local'), '/opt/homebrew/bin', '/usr/local/bin']
  return PATHS = [...new Set([...p.split(path.delimiter), ...extra])].filter(Boolean).join(path.delimiter)
}
export async function which(bins: string[]): Promise<string | undefined> {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : ['']
  for (const b of bins) { if (path.isAbsolute(b) && fs.existsSync(b)) return b; for (const d of (await userPath()).split(path.delimiter)) for (const e of exts) { const f = path.join(d, b + e); try { if (fs.statSync(f).isFile()) { if (process.platform !== 'win32') fs.accessSync(f, fs.constants.X_OK); return f } } catch { /* absent */ } } }
}
export async function detect(custom?: string) { const o = await Promise.all(AGENTS.map(async a => ({ id: a.id, label: a.label, install: a.install, url: a.url, path: await which(a.bin) }))); return custom ? [...o, { id: 'custom', label: 'Commande personnalisée', install: '', url: '', path: custom }] : o }

export type AgentEvent = { type: 'text' | 'thought'; text: string } | { type: 'tool'; id: string; title?: string; name?: string; status?: string; detail?: string } | { type: 'plan'; entries: { content: string; status: string }[] } | { type: 'mode'; options: any[] } | { type: 'usage'; used: number; size: number; /** Coût cumulé de la session, en dollars, dit par l'agent. */ cost?: number; /** Jetons de cet échange, dits par le serveur local. */ tokens?: number; seconds?: number } | { type: 'exit'; error?: string }
export interface Ask { title: string; detail: string; options: { id: string; name: string; kind: string }[] }
interface Opts { id: string; custom?: string; cwd: string; adapters: string; /** Prépare l'adaptateur de Claude Code et rend son fichier. */ claude: () => Promise<string>; node: string; mcp: { url: string; token: string; bridge: string }; onEvent: (e: AgentEvent) => void; onAsk: (a: Ask) => Promise<string | null>; log: (s: string) => void }
export class AgentLink {
  private c?: ChildProcess; private conn?: any; private session = ''; private err = ''; options: any[] = []; caps: any; private stopped = false
  constructor(private o: Opts) {}
  async start() {
    const def = AGENTS.find(a => a.id === this.o.id), PATH = await userPath(), env: NodeJS.ProcessEnv = { ...process.env, PATH }; delete env.ELECTRON_RUN_AS_NODE
    let cmd: string, args: string[]
    if (this.o.id === 'custom') { const p = this.o.custom!.match(/"[^"]*"|\S+/g)!.map(s => s.replace(/^"|"$/g, '')); cmd = (await which([p[0]])) ?? p[0]; args = p.slice(1) }
    else {
      const bin = await which(def!.bin); if (!bin) throw new Error(`${def!.label} n'est pas installé sur cette machine.${def!.install ? ` Dans un terminal : ${def!.install}` : ` Voir ${def!.url}`}`)
      if (def!.adapter) { cmd = this.o.node; args = [def!.adapter === 'claude' ? await this.o.claude() : path.join(this.o.adapters, def!.adapter + '.mjs')]; env.ELECTRON_RUN_AS_NODE = '1'; env[def!.adapter === 'claude' ? 'CLAUDE_CODE_EXECUTABLE' : 'CODEX_PATH'] = bin } else { cmd = bin; args = def!.args }
    }
    const win = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd)
    this.c = spawn(win ? `"${cmd}"` : cmd, args, { cwd: this.o.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: win })
    this.c.stderr!.on('data', d => { this.err = (this.err + d).slice(-3000); this.o.log(String(d)) })
    const died = new Promise<never>((_, no) => { this.c!.once('error', e => no(new Error(`Impossible de lancer l'agent : ${e.message}`))); this.c!.once('exit', c => no(new Error(`L'agent s'est arrêté (code ${c}). ${this.tail()}`))) }); died.catch(e => { if (!this.stopped) this.o.onEvent({ type: 'exit', error: e.message }) })
    const app = acp.client({ name: 'Contrechamp' })
      .onNotification(acp.methods.client.session.update, (c: any) => this.update((c.params ?? c).update))
      .onRequest(acp.methods.client.session.requestPermission, async (c: any) => {
        const p = c.params ?? c, t = p.toolCall ?? {}, ours = /contrechamp/i.test([t.name, t.title, t._meta && JSON.stringify(t._meta)].join(' ')), pick = (k: string[]) => p.options.find((o: any) => k.includes(o.kind))
        // Les outils du montage sont annulables et déjà bornés par l'application ; tout le reste demande l'accord de l'utilisateur.
        if (ours) { const o = pick(['allow_always', 'allow_once']); if (o) return { outcome: { outcome: 'selected', optionId: o.optionId } } }
        const id = await this.o.onAsk({ title: t.title ?? t.name ?? 'Action', detail: t.rawInput ? JSON.stringify(t.rawInput, null, 1).slice(0, 1500) : '', options: p.options.map((o: any) => ({ id: o.optionId, name: o.name, kind: o.kind })) })
        return { outcome: id ? { outcome: 'selected', optionId: id } : { outcome: 'cancelled' } }
      }).onRequest('*', () => { throw acp.RequestError.methodNotFound('') })
    this.conn = app.connect(acp.ndJsonStream(Writable.toWeb(this.c.stdin!) as any, Readable.toWeb(this.c.stdout!) as any)); const ctx = this.ctx()
    const init: any = await Promise.race([died, ctx.request(acp.methods.agent.initialize, { protocolVersion: acp.PROTOCOL_VERSION, clientInfo: { name: 'contrechamp', title: 'Contrechamp', version: '1.0.0' }, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } })]); this.caps = init.agentCapabilities
    const headers = [{ name: 'Authorization', value: `Bearer ${this.o.mcp.token}` }], mcp = init.agentCapabilities?.mcpCapabilities?.http ? { type: 'http', name: 'contrechamp', url: this.o.mcp.url, headers } : { name: 'contrechamp', command: this.o.node, args: [this.o.mcp.bridge], env: [{ name: 'ELECTRON_RUN_AS_NODE', value: '1' }, { name: 'CONTRECHAMP_URL', value: this.o.mcp.url }, { name: 'CONTRECHAMP_TOKEN', value: this.o.mcp.token }] }
    const open = () => ctx.request(acp.methods.agent.session.new, { cwd: this.o.cwd, mcpServers: [mcp as any] }); let s: any
    try { s = await Promise.race([died, open()]) } catch (e: any) {
      if (e?.code !== -32000 && !/auth/i.test(String(e?.message))) throw new Error(this.explain(e))
      const m = init.authMethods?.find((m: any) => !m.type || m.type === 'agent'); if (!m) throw new Error(this.login())
      await Promise.race([died, ctx.request(acp.methods.agent.authenticate, { methodId: m.id })]); s = await Promise.race([died, open()])
    }
    this.session = s.sessionId; this.options = this.normalize(s); this.o.onEvent({ type: 'mode', options: this.options }); return { options: this.options, images: !!init.agentCapabilities?.promptCapabilities?.image }
  }
  private ctx(): acp.ClientContext { return this.conn.agent ?? this.conn.context ?? this.conn }
  private normalize(s: any) { return (s.configOptions ?? []).filter((o: any) => o.type === 'select' || o.options).map((o: any) => ({ id: o.id, name: o.name, category: o.category, value: o.currentValue, options: (o.options ?? []).flatMap((x: any) => x.options ?? [x]).map((x: any) => ({ value: x.value, name: x.name })) })) }
  private login() { const a = AGENTS.find(a => a.id === this.o.id); return `${a?.label ?? 'L’agent'} n’est pas connecté à un compte. Ouvrez un terminal, lancez ${a ? `« ${a.bin[0]} »` : 'sa commande'} une fois pour vous identifier, puis renvoyez votre demande.` }
  private tail() { return this.err.trim().split('\n').slice(-2).join(' ').slice(0, 300) }
  private explain(e: any) { if (e?.code === -32000 || /authenticat|not signed in|unauthori[sz]ed|\b401\b/i.test(String(e?.message))) return this.login(); return [e?.message, typeof e?.data === 'string' ? e.data : e?.data?.details, this.tail()].filter(Boolean).join(' · ') }
  private update(u: any) {
    const E = this.o.onEvent, txt = (c: any) => c?.type === 'text' ? c.text : ''
    if (u.sessionUpdate === 'agent_message_chunk') E({ type: 'text', text: txt(u.content) }); else if (u.sessionUpdate === 'agent_thought_chunk') E({ type: 'thought', text: txt(u.content) })
    else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') E({ type: 'tool', id: u.toolCallId, title: u.title ?? undefined, name: u.name ?? undefined, status: u.status ?? undefined, detail: u.rawInput ? JSON.stringify(u.rawInput).slice(0, 600) : undefined })
    else if (u.sessionUpdate === 'plan') E({ type: 'plan', entries: u.entries }); else if (u.sessionUpdate === 'config_option_update') { this.options = this.normalize(u); E({ type: 'mode', options: this.options }) }
    else if (u.sessionUpdate === 'usage_update') E({ type: 'usage', used: u.used, size: u.size, cost: u.cost?.amount })
  }
  async prompt(blocks: any[]): Promise<string> { try { const r: any = await this.ctx().request(acp.methods.agent.session.prompt, { sessionId: this.session, prompt: blocks }); return r.stopReason } catch (e) { throw new Error(this.explain(e)) } }
  cancel() { this.ctx().notify(acp.methods.agent.session.cancel, { sessionId: this.session }).catch(() => {}) }
  async setOption(configId: string, value: string) { const r: any = await this.ctx().request(acp.methods.agent.session.setConfigOption, { sessionId: this.session, configId, value } as any); this.options = this.normalize(r); this.o.onEvent({ type: 'mode', options: this.options }) }
  stop() { this.stopped = true; try { this.conn?.close?.() } catch { /* déjà fermé */ } this.c?.kill(); this.c = undefined }
}
