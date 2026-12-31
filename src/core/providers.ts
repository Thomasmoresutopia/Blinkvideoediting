// Fournisseurs ajoutés par l'utilisateur : n'importe quelle API d'IA, décrite par son adresse, sa clé et ses modèles.
import type { CloudModel, Kind } from './catalog'

/** Requête sur mesure, pour les services qui ne parlent pas le format d'OpenAI. */
export interface Recipe { /** Chemin ajouté à l'adresse, ou adresse complète du même serveur. */ path: string; /** Corps JSON. {prompt}, {model}, {seconds}, {image} et {image_end} sont remplacés. */ body: string; /** Où lire le résultat, comme data.0.url. Vide : Contrechamp le cherche. */ result?: string; /** Suivi d'un travail long : chemin avec {id}. */ poll?: string; id?: string; status?: string; /** Chemin du fichier à télécharger une fois le travail fini, avec {id}. */ file?: string }
export interface OwnModel { name: string; kind: Kind; /** Dollars par création, pour le budget. Vide : inconnu. */ usd?: number; recipe?: Recipe }
export interface Provider { id: string; label: string; url: string; /** En-tête qui porte la clé. Vide : Authorization: Bearer. */ header?: string; /** Propose ses modèles de langage comme agent de montage. */ agent: boolean; /** Modèles de langage, quand le serveur ne sait pas les lister. */ chat: string[]; models: OwnModel[] }

const host = (u: string) => { try { return new URL(u).hostname } catch { return '' } }
export const isLocal = (u: string) => { const h = host(u); return h === 'localhost' || h === '[::1]' || /^127\./.test(h) }
/** Réseau de la maison : la clé peut y circuler sans chiffrement. */
const near = (u: string) => isLocal(u) || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|\.(local|lan)$/.test(host(u))
export function checkUrl(u: string): string {
  let x: URL; try { x = new URL(u.trim()) } catch { throw new Error('Adresse attendue, comme https://api.exemple.com/v1') }
  if (x.protocol !== 'https:' && !(x.protocol === 'http:' && near(x.href))) throw new Error('Une adresse en ligne doit commencer par https://, sinon la clé circulerait en clair.')
  if (x.username || x.password || x.search || x.hash) throw new Error('L’adresse ne doit contenir ni clé, ni paramètres. La clé se colle dans son champ.')
  return x.href.replace(/\/+$/, '')
}
/** Racine d'une API au format d'OpenAI : /v1 est ajouté quand l'adresse n'indique aucune version. */
export const apiRoot = (u: string) => { const b = u.replace(/\/+$/, ''); return /\/(v\d\w*|openai)(\/openai)?$/.test(b) ? b : b + '/v1' }

export function checkProvider(p: Provider): Provider {
  const label = p.label?.trim().slice(0, 40); if (!label) throw new Error('Donnez un nom à ce fournisseur.')
  const header = p.header?.trim() || undefined; if (header && !/^[\w-]+$/.test(header)) throw new Error('Nom d’en-tête attendu, comme x-api-key.')
  const models = (p.models ?? []).map(m => {
    const name = m.name?.trim(); if (!name) throw new Error('Donnez le nom du modèle.')
    if (!m.recipe) { if (m.kind === 'music' || m.kind === 'sound') throw new Error('Le format d’OpenAI ne prévoit ni musique ni bruitage : choisissez « Requête sur mesure ».') }
    else { if (!m.recipe.path?.trim()) throw new Error('Indiquez le chemin de la requête.'); try { JSON.parse(m.recipe.body) } catch { throw new Error('Le corps de la requête n’est pas un JSON valide. Gardez les guillemets autour de "{prompt}".') } }
    const usd = m.usd !== undefined && m.usd >= 0 && isFinite(m.usd) ? +m.usd : undefined; return { name, kind: m.kind, ...(usd !== undefined ? { usd } : {}), ...(m.recipe ? { recipe: m.recipe } : {}) }
  })
  return { id: p.id, label, url: checkUrl(p.url), ...(header ? { header } : {}), agent: !!p.agent, chat: (p.chat ?? []).map(x => x.trim()).filter(Boolean), models }
}

/** Les modèles d'un fournisseur, présentés comme ceux du catalogue. */
export function ownModels(l: Provider[] = []): CloudModel[] {
  return l.flatMap(p => p.models.map((m): CloudModel => {
    const timed = m.kind === 'video' || m.kind === 'sound' || m.kind === 'music', router = /(^|\.)openrouter\.ai$/.test(host(p.url)), local = isLocal(p.url)
    const images = m.recipe ? m.recipe.body.includes('{image_end}') ? 2 : m.recipe.body.includes('{image}') ? 1 : 0 : m.kind === 'image' ? 4 : m.kind === 'video' && router ? 2 : 0
    return {
      id: `own:${p.id}:${m.kind}:${m.name}`, via: 'own', label: `${m.name} (${p.label})`, task: ({ video: 'text', image: 'image', sound: 'sound', music: 'music', voice: 'voice' } as const)[m.kind], out: m.kind === 'video' ? 'video' : m.kind === 'image' ? 'image' : 'audio', needs: ['text'], images, doc: `Modèle de ${p.label}, ajouté par vous.`,
      own: { label: p.label, key: `fournisseur:${p.id}`, local, provider: p, model: m }, ...(timed ? { min: 1, max: m.kind === 'video' ? 60 : 600, usual: m.kind === 'music' ? 30 : m.kind === 'video' ? 8 : 5, length: (s: number) => Math.round(s) || 1 } : {}), ...(m.kind === 'video' && router ? { aspects: ['16:9', '9:16', '1:1'] } : {}),
      price: () => m.usd ?? (local ? 0 : null), build: a => a,
    }
  }))
}

/** Remplit un corps JSON champ par champ : un texte saisi ne peut pas en changer la structure. */
export function fillBody(body: string, v: Record<string, string | number | undefined>): any {
  const walk = (x: any): any => {
    if (Array.isArray(x)) return x.map(walk).filter(y => y !== undefined)
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]).filter(([, y]) => y !== undefined))
    if (typeof x !== 'string') return x
    const whole = x.match(/^\{(\w+)\}$/); if (whole && whole[1] in v) return v[whole[1]]
    return x.replace(/\{(prompt|model|seconds)\}/g, (_, k) => String(v[k] ?? ''))
  }
  return walk(JSON.parse(body))
}
export const dig = (o: any, p: string): any => p.split('.').reduce((x, k) => x?.[k], o)
/** Cherche un fichier dans une réponse inconnue : une adresse, des données en clair ou en base64. */
export function findResults(o: any, key = '', out: string[] = []): string[] {
  if (/^(polling|status|cancel|callback|web|get|stream)(_?url)?$/i.test(key)) return out
  if (typeof o === 'string') { if (/^data:(audio|video|image)\//.test(o) || /url|output|audio|video|image|result|file|uri/i.test(key) && /^https?:\/\//.test(o) || /^(b64_json|b64|base64)$|_base64$|^(audio|image|video)$/i.test(key) && o.length > 200 && /^[A-Za-z0-9+/=\s]+$/.test(o)) out.push(o) }
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) findResults(v, Array.isArray(o) ? key : k, out)
  return out
}
