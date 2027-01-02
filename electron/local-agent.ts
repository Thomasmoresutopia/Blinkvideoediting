// Agent intégré : la boucle de Contrechamp pour les modèles servis sur cette machine (Ollama, LM Studio, llama.cpp) ou par un serveur compatible OpenAI choisi par l'utilisateur.
// Même interface qu'un agent ACP, mêmes outils, mêmes accords. Le modèle choisi est le seul utilisé : s'il manque, l'agent s'arrête et le dit.
import type { AgentEvent } from './agents'
import type { ToolDef, ToolResult } from './mcp'
import { apiRoot, isLocal, isRouter } from '../src/core/providers'
export { isLocal }

export interface Server { id: string; label: string; url: string; kind: 'ollama' | 'openai'; key?: string; /** En-tête de la clé, autre qu'Authorization. */ header?: string; /** Modèles à proposer quand le serveur ne les liste pas. */ chat?: string[] }
export const LOCALS: Server[] = [
  { id: 'local:ollama', label: 'Ollama', url: 'http://127.0.0.1:11434', kind: 'ollama' }, { id: 'local:lmstudio', label: 'LM Studio', url: 'http://127.0.0.1:1234', kind: 'openai' }, { id: 'local:llamacpp', label: 'llama.cpp', url: 'http://127.0.0.1:8080', kind: 'openai' },
]
export interface Model { id: string; label: string; context?: number; /** Contexte réellement chargé par le serveur. */ loaded?: number; tools?: boolean; vision?: boolean; size?: string }
const base = (s: Server) => s.url.replace(/\/+$/, '').replace(/\/v1$/, ''), api = (s: Server) => apiRoot(s.url), head = (s: Server): Record<string, string> => ({ 'content-type': 'application/json', ...(s.key ? s.header ? { [s.header]: s.key } : { authorization: `Bearer ${s.key}` } : {}) })
async function json(s: Server, path: string, body?: any, ms = 4000): Promise<any> { const r = await fetch(path.startsWith('http') ? path : base(s) + path, { method: body ? 'POST' : 'GET', headers: head(s), body: body && JSON.stringify(body), signal: AbortSignal.timeout(ms), redirect: 'error' }); if (!r.ok) throw new Error(`${s.label} répond ${r.status}`); return r.json() }
/** Capacités annoncées par le serveur. Une capacité inconnue reste indéfinie : on ne la suppose pas. */
export async function models(s: Server, ms = 4000): Promise<Model[]> {
  if (s.kind === 'ollama') { const l = (await json(s, '/api/tags', undefined, ms)).models ?? []; return Promise.all(l.map(async (m: any) => { const i = await json(s, '/api/show', { model: m.name }, 3000).catch(() => null), k = Object.entries(i?.model_info ?? {}).find(([k]) => k.endsWith('.context_length')); return { id: m.name, label: m.name, context: k ? Number(k[1]) : undefined, tools: i?.capabilities ? i.capabilities.includes('tools') : undefined, vision: i?.capabilities ? i.capabilities.includes('vision') : undefined, size: m.details?.parameter_size } })) }
  const rich = await json(s, '/api/v0/models', undefined, 1500).catch(() => null); if (Array.isArray(rich?.data)) return rich.data.filter((m: any) => m.type !== 'embeddings').map((m: any) => ({ id: m.id, label: m.id, context: m.max_context_length, loaded: m.loaded_context_length, tools: m.capabilities ? m.capabilities.includes('tool_use') : undefined, vision: m.type ? m.type === 'vlm' : undefined }))
  if (s.chat?.length) return s.chat.map(id => ({ id, label: id }))
  const l = (await json(s, api(s) + '/models', undefined, ms)).data ?? [], p = await json(s, '/props', undefined, 1500).catch(() => null); return l.map((m: any) => ({ id: m.id, label: String(m.id).split('/').pop()!.replace(/\.gguf$/, '') + (isRouter(s.url) ? perMillion(m.pricing) : ''), tools: m.supported_parameters ? m.supported_parameters.includes('tools') : undefined, context: m.context_length ?? m.meta?.n_ctx_train, loaded: p?.default_generation_settings?.n_ctx, vision: p?.modalities ? !!p.modalities.vision : m.architecture?.input_modalities ? m.architecture.input_modalities.includes('image') : undefined }))
}
/** OpenRouter publie le prix de chaque modèle de langage, par jeton : on le dit par million, entrée puis sortie. */
const perMillion = (p: any) => { const [a, b] = [p?.prompt, p?.completion].map(v => v === undefined ? NaN : Number(v) * 1e6); return !(a >= 0 && b >= 0) ? '' : !a && !b ? ' · gratuit' : ` · ${+a.toFixed(2)} $ / ${+b.toFixed(2)} $ par million` }
export async function reachable(s: Server) { if (s.chat?.length) return true; try { const r = await fetch(s.kind === 'ollama' ? base(s) + '/api/version' : api(s) + '/models', { headers: head(s), signal: AbortSignal.timeout(isLocal(s.url) ? 500 : 5000), redirect: 'error' }); return r.ok } catch { return false } }

interface Msg { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; images?: string[]; calls?: { id: string; name: string; args: any }[]; id?: string; name?: string }
interface Opts { server: Server; model?: string; guide: string; tools: () => ToolDef[]; call: (name: string, args: any, signal: AbortSignal) => Promise<ToolResult>; onEvent: (e: AgentEvent) => void; /** Allers-retours au plus pour une demande. */ rounds?: number }
const rough = (m: Msg) => Math.ceil((m.content.length + JSON.stringify(m.calls ?? '').length) / 3.4) + (m.images?.length ?? 0) * 900
export class LocalAgent {
  options: any[] = []; private list: Model[] = []; private model = ''; private log: Msg[] = []; private ctl?: AbortController; private window = 8192
  constructor(private o: Opts) {}
  private get m() { return this.list.find(m => m.id === this.model) }
  async start() {
    const s = this.o.server; try { this.list = await models(s) } catch (e: any) { throw new Error(`${s.label} ne répond pas à l’adresse ${s.url}. ${isLocal(s.url) ? 'Lancez-le, puis réessayez.' : e.message}`) }
    if (!this.list.length) throw new Error(`${s.label} répond, mais n’a aucun modèle. Installez-en un depuis ${s.label}, puis réessayez.`)
    if (this.o.model && !this.list.some(m => m.id === this.o.model)) throw new Error(`Le modèle choisi, ${this.o.model}, n’est plus disponible dans ${s.label}. Aucun autre n’est pris à sa place : choisissez-en un dans la liste. Disponibles : ${this.list.map(m => m.id).join(', ')}.`)
    this.model = this.o.model ?? (this.list.find(m => m.tools && m.vision) ?? this.list.find(m => m.tools) ?? this.list[0]).id; this.sync(); return { options: this.options, images: !!this.m?.vision }
  }
  private sync() {
    const m = this.m!; if (m.tools === false) throw new Error(`Le modèle ${m.label} ne sait pas appeler d’outils : il ne peut pas piloter le montage. Choisissez un modèle qui les prend en charge.`)
    this.window = this.o.server.kind === 'ollama' ? Math.min(m.context ?? 32768, 32768) : m.loaded ?? m.context ?? 32768
    this.options = [{ id: 'model', name: 'Modèle', category: 'model', value: this.model, options: this.list.filter(x => x.tools !== false).map(x => ({ value: x.id, name: `${x.label}${x.vision ? ' (voit les images)' : ''}` })) }]; this.o.onEvent({ type: 'mode', options: this.options })
    const need = this.fixed(); if (this.window < need + 2000) throw new Error(`${m.label} est chargé avec un contexte de ${this.window} jetons ; il en faut au moins ${Math.ceil((need + 2000) / 1000)} 000 pour les outils du montage. Augmentez-le dans ${this.o.server.label}, puis réessayez.`)
  }
  private fixed() { return Math.ceil((this.o.guide.length + JSON.stringify(this.o.tools()).length) / 3.4) }
  async setOption(id: string, v: string) { if (id !== 'model') return; if (!this.list.some(m => m.id === v)) throw new Error(`Modèle inconnu : ${v}`); this.model = v; this.log = []; this.sync() }
  cancel() { this.ctl?.abort() }
  stop() { this.cancel(); this.log = [] }
  /** Garde la demande en cours et ses derniers résultats ; les plus anciens sont remplacés par une ligne. */
  private fit(): Msg[] {
    const room = this.window - this.fixed() - 1500, l = this.log.map(m => ({ ...m })); let n = l.reduce((s, m) => s + rough(m), 0)
    for (let i = 0; i < l.length - 4 && n > room; i++) { const m = l[i], was = rough(m); if (m.role === 'tool' && m.content.length > 200) m.content = m.content.slice(0, 120) + '… (résultat ancien, à relire avec l’outil si besoin)'; m.images = undefined; n -= was - rough(m) }
    while (n > room && l.length > 6) { const m = l.shift()!; n -= rough(m); while (l[0]?.role === 'tool') n -= rough(l.shift()!) } return l
  }
  async prompt(blocks: any[]): Promise<string> {
    const E = this.o.onEvent, ctl = this.ctl = new AbortController(), max = this.o.rounds ?? 40, seen = new Map<string, number>(); this.log.push({ role: 'user', content: blocks.filter(b => b.type === 'text').map(b => b.text).join('\n'), images: blocks.filter(b => b.type === 'image').map(b => b.data) })
    try {
      for (let r = 0; r < max; r++) {
        const t0 = Date.now(), a = await this.turn(ctl.signal); E({ type: 'usage', used: a.used, size: this.window, tokens: a.tokens, usd: a.usd, seconds: (Date.now() - t0) / 1000 } as any); this.log.push({ role: 'assistant', content: a.text, calls: a.calls.length ? a.calls : undefined }); if (!a.calls.length) { if (!a.text.trim()) throw new Error(`${this.model} n’a rien répondu.`); return 'end_turn' }
        const imgs: string[] = []
        for (const c of a.calls) {
          if (ctl.signal.aborted) return 'cancelled'; const key = c.name + JSON.stringify(c.args), k = (seen.get(key) ?? 0) + 1; seen.set(key, k); E({ type: 'tool', id: c.id, title: `mcp__contrechamp__${c.name}`, status: 'in_progress', detail: JSON.stringify(c.args).slice(0, 600) })
          const x: ToolResult = k > 3 ? { isError: true, content: [{ type: 'text', text: 'Tu as déjà fait cet appel trois fois, avec le même résultat. Change d’approche, ou conclus en disant ce qui bloque.' }] } : typeof c.args !== 'object' || c.args === null ? { isError: true, content: [{ type: 'text', text: 'Arguments illisibles : envoie un objet JSON.' }] } : await this.o.call(c.name, c.args, ctl.signal)
          E({ type: 'tool', id: c.id, status: x.isError ? 'failed' : 'completed' }); const im = x.content.filter(q => q.type === 'image').map(q => q.data); if (this.m?.vision) imgs.push(...im)
          const text = x.content.filter(q => q.type === 'text').map(q => q.text).join('\n'), lim = Math.max(4000, Math.floor(this.window * 0.9)); this.log.push({ role: 'tool', id: c.id, name: c.name, content: (x.isError ? 'Erreur : ' : '') + (text.length > lim ? text.slice(0, lim) + '… (coupé : demande un passage plus court)' : text) + (im.length && !this.m?.vision ? '\n(Image produite, mais ce modèle ne voit pas les images. Ne décris pas ce que tu n’as pas vu.)' : '') })
        }
        if (imgs.length) this.log.push({ role: 'user', content: 'Images rendues par les outils ci-dessus.', images: imgs.slice(-4) })
      }
      throw new Error(`Arrêt après ${max} allers-retours : la demande est trop large pour ce modèle. Découpez-la, ou choisissez un modèle plus capable.`)
    } catch (e: any) { if (ctl.signal.aborted) return 'cancelled'; throw e?.name === 'TypeError' ? new Error(`${this.o.server.label} a coupé la conversation. Vérifiez qu’il tourne encore.`) : e }
  }
  private async turn(signal: AbortSignal): Promise<{ text: string; calls: { id: string; name: string; args: any }[]; used: number; tokens: number; usd?: number }> {
    const s = this.o.server, ol = s.kind === 'ollama', E = this.o.onEvent, tools = this.o.tools().map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } })), l: Msg[] = [{ role: 'system', content: this.o.guide }, ...this.fit()]
    const messages = l.map(m => ol ? { role: m.role, content: m.content, ...(m.images?.length ? { images: m.images } : {}), ...(m.calls ? { tool_calls: m.calls.map(c => ({ function: { name: c.name, arguments: c.args ?? {} } })) } : {}), ...(m.role === 'tool' ? { tool_name: m.name } : {}) }
      : { role: m.role, content: m.images?.length ? [{ type: 'text', text: m.content }, ...m.images.map(i => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${i}` } }))] : m.content, ...(m.calls ? { tool_calls: m.calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } })) } : {}), ...(m.role === 'tool' ? { tool_call_id: m.id } : {}) })
    const r = await fetch(ol ? base(s) + '/api/chat' : api(s) + '/chat/completions', { method: 'POST', headers: head(s), signal, redirect: 'error', body: JSON.stringify({ model: this.model, messages, tools, stream: true, ...(ol ? { options: { num_ctx: this.window } } : { stream_options: { include_usage: true } }) }) })
    if (!r.ok) { const t = (await r.text()).slice(0, 400); throw new Error(r.status === 401 || r.status === 403 ? `${s.label} refuse la clé.` : /tool/i.test(t) && /support/i.test(t) ? `Le modèle ${this.model} ne sait pas appeler d’outils.` : `${s.label} : erreur ${r.status}. ${t}`) }
    let usd: number | undefined, text = '', used = 0, tokens = 0, buf = '', think = false; const calls: any[] = [], dec = new TextDecoder()
    // Certains modèles écrivent leur réflexion dans la réponse, entre balises : elle n'est ni montrée, ni lue à voix haute.
    const put = (t: string) => { for (const p of t.split(/(<\/?think(?:ing)?>)/)) { if (/^<think/.test(p)) think = true; else if (/^<\/think/.test(p)) think = false; else if (p && !think) { text += p; E({ type: 'text', text: p }) } } }
    const line = (x: string) => {
      x = x.trim(); if (!ol) { if (!x.startsWith('data:')) return; x = x.slice(5).trim(); if (x === '[DONE]') return } if (!x) return; let d: any; try { d = JSON.parse(x) } catch { return } if (d.error) throw new Error(`${s.label} : ${d.error.message ?? d.error}`)
      if (ol) { if (d.message?.content) put(d.message.content); for (const c of d.message?.tool_calls ?? []) calls.push({ id: `c${Date.now().toString(36)}${calls.length}`, name: c.function.name, args: c.function.arguments }); if (d.done) { used = (d.prompt_eval_count ?? 0) + (d.eval_count ?? 0); tokens = used } return }
      if (d.usage) { used = d.usage.total_tokens ?? 0; tokens = used; if (typeof d.usage.cost === 'number') usd = d.usage.cost } const q = d.choices?.[0]?.delta; if (!q) return; if (q.content) put(q.content); for (const c of q.tool_calls ?? []) { const i = c.index ?? calls.length, k = calls[i] ??= { id: '', name: '', raw: '' }; if (c.id) k.id = c.id; if (c.function?.name) k.name += c.function.name; if (c.function?.arguments) k.raw += c.function.arguments }
    }
    for await (const c of r.body as any) { buf += dec.decode(c, { stream: true }); let i; while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1) } } if (buf) line(buf)
    return { text, used, tokens, usd, calls: calls.filter(Boolean).map((c, i) => { if (c.raw === undefined) return c; let args: any = null; try { args = JSON.parse(c.raw || '{}') } catch { /* dit au modèle */ } return { id: c.id || `c${Date.now().toString(36)}${i}`, name: c.name, args } }) }
  }
}
