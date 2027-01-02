// Fournisseurs ajoutés par l'utilisateur : n'importe quelle API d'IA, décrite par son adresse, sa clé et ses modèles.
import type { CloudModel, Kind } from './catalog'
import { about, readGraph, slotsOf, type Comfy } from './comfy'

/** Requête sur mesure, pour les services qui ne parlent pas le format d'OpenAI. */
export interface Recipe { /** Chemin ajouté à l'adresse, ou adresse complète du même serveur. */ path: string; /** Corps JSON. {prompt}, {model}, {seconds}, {image} et {image_end} sont remplacés. */ body: string; /** Où lire le résultat, comme data.0.url. Vide : Contrechamp le cherche. */ result?: string; /** Suivi d'un travail long : chemin avec {id}. */ poll?: string; id?: string; status?: string; /** Chemin du fichier à télécharger une fois le travail fini, avec {id}. */ file?: string }
export interface OwnModel { name: string; kind: Kind; /** Dollars par création, pour le budget. Vide : inconnu. */ usd?: number; /** Dollars par seconde publiés par le fournisseur, du moins cher au plus cher selon la définition et le son. */ per_second?: [number, number]; recipe?: Recipe; /** Workflow d'un serveur ComfyUI. */ comfy?: Comfy; /** Ce que le fournisseur annonce pour ce modèle. */ durations?: number[]; aspects?: string[]; voices?: string[] }
export interface Provider { id: string; label: string; url: string; /** Serveur ComfyUI : ses modèles sont des workflows. */ comfy?: boolean; /** En-tête qui porte la clé. Vide : Authorization: Bearer. */ header?: string; /** Propose ses modèles de langage comme agent de montage. */ agent: boolean; /** Modèles de langage, quand le serveur ne sait pas les lister. */ chat: string[]; models: OwnModel[] }

const host = (u: string) => { try { return new URL(u).hostname } catch { return '' } }
/** OpenRouter a ses propres chemins pour les images, la voix, la vidéo et la musique. */
export const isRouter = (u: string) => /(^|\.)openrouter\.ai$/.test(host(u))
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
    if (p.comfy || m.comfy) { if (!m.comfy || m.kind !== 'video' && m.kind !== 'image') throw new Error('Un serveur ComfyUI reçoit des workflows, qui rendent une vidéo ou une image.'); const graph = readGraph(m.comfy.graph); return { name, kind: m.kind, ...(m.usd !== undefined && m.usd >= 0 ? { usd: +m.usd } : {}), comfy: { graph, slots: slotsOf(graph) } } }
    if (!m.recipe) { if (m.kind === 'sound' || m.kind === 'music' && !isRouter(p.url)) throw new Error('Le format d’OpenAI ne prévoit ni musique ni bruitage : choisissez « Requête sur mesure ».') }
    else { if (!m.recipe.path?.trim()) throw new Error('Indiquez le chemin de la requête.'); try { JSON.parse(m.recipe.body) } catch { throw new Error('Le corps de la requête n’est pas un JSON valide. Gardez les guillemets autour de "{prompt}".') } }
    const usd = m.usd !== undefined && m.usd >= 0 && isFinite(m.usd) ? +m.usd : undefined; const durations = m.durations?.filter(d => d > 0).sort((a, b) => a - b), list = { ...(durations?.length ? { durations } : {}), ...(m.aspects?.length ? { aspects: m.aspects.map(String) } : {}), ...(m.voices?.length ? { voices: m.voices.map(String) } : {}), ...(m.per_second?.length === 2 && m.per_second.every(v => v > 0 && isFinite(v)) ? { per_second: m.per_second } : {}) }
    return { name, kind: m.kind, ...(usd !== undefined ? { usd } : {}), ...(m.recipe ? { recipe: m.recipe } : {}), ...list }
  })
  return { id: p.id, label, url: checkUrl(p.url), ...(header ? { header } : {}), ...(p.comfy ? { comfy: true } : {}), agent: !!p.agent && !p.comfy, chat: (p.chat ?? []).map(x => x.trim()).filter(Boolean), models }
}

/** Les modèles d'un fournisseur, présentés comme ceux du catalogue. */
export function ownModels(l: Provider[] = []): CloudModel[] {
  return l.flatMap(p => p.models.map((m): CloudModel => {
    if (m.comfy) { const s = m.comfy.slots, video = !!s.video; return { id: `own:${p.id}:${m.kind}:${m.name}`, via: 'own', label: `${m.name} (${p.label})`, task: video ? s.mask ? 'inpaint' : 'edit' : m.kind === 'image' ? 'image' : s.images.length ? 'animate' : 'text', out: m.kind === 'image' ? 'image' : 'video', needs: [...(video ? ['video' as const, ...(s.mask ? ['mask' as const] : [])] : s.images.length ? ['image' as const] : []), ...(s.prompt ? ['text' as const] : [])], images: s.images.length, doc: `Workflow ComfyUI ajouté par vous. ${about(m.comfy, m.kind as 'video')}`, own: { label: p.label, key: `fournisseur:${p.id}`, local: isLocal(p.url), provider: p, model: m }, ...(!video && m.kind === 'video' && s.frames ? { min: 0.5, max: 60, usual: 4 } : {}), price: () => m.usd ?? (isLocal(p.url) ? 0 : null), build: a => a } }
    const router = isRouter(p.url), local = isLocal(p.url), d = m.durations, usual = m.kind === 'music' ? 30 : m.kind === 'video' ? 8 : 5
    // La musique d'OpenRouter ne prend pas de durée : c'est le modèle qui la fixe.
    const timed = m.kind === 'video' || m.kind === 'sound' || m.kind === 'music' && !(router && !m.recipe)
    const near = (s: number) => d!.reduce((a, b) => Math.abs(b - s) < Math.abs(a - s) ? b : a)
    const images = m.recipe ? m.recipe.body.includes('{image_end}') ? 2 : m.recipe.body.includes('{image}') ? 1 : 0 : m.kind === 'image' ? 4 : m.kind === 'video' && router ? 2 : 0
    return {
      id: `own:${p.id}:${m.kind}:${m.name}`, via: 'own', label: `${m.name} (${p.label})`, task: ({ video: 'text', image: 'image', sound: 'sound', music: 'music', voice: 'voice' } as const)[m.kind], out: m.kind === 'video' ? 'video' : m.kind === 'image' ? 'image' : 'audio', needs: ['text'], images, doc: `Modèle de ${p.label}, ajouté par vous.`,
      own: { label: p.label, key: `fournisseur:${p.id}`, local, provider: p, model: m }, ...(timed ? d ? { min: d[0], max: d[d.length - 1], usual: near(usual), length: near } : { min: 1, max: m.kind === 'video' ? 60 : 600, usual, length: (s: number) => Math.round(s) || 1 } : {}), ...(m.kind === 'video' && router ? { aspects: m.aspects ?? ['16:9', '9:16', '1:1'] } : {}),
      price: s => m.usd ?? (local ? 0 : m.per_second && timed ? m.per_second[1] * (s || usual) : null), build: a => a,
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

/** Le tarif à la seconde d'OpenRouter, quand il en donne un. Les tarifs au jeton ne se calculent pas d'avance. */
function perSecond(skus: any): { per_second?: [number, number] } {
  const l = Object.entries(skus ?? {}).flatMap(([k, v]) => /^duration_seconds/.test(k) ? [Number(v)] : /^cents_per_(video_output_second|second_output)/.test(k) ? [Number(v) / 100] : []).filter(v => v > 0 && isFinite(v))
  return l.length ? { per_second: [Math.min(...l), Math.max(...l)] } : {}
}
/** Les modèles de création d'OpenRouter, d'après ses quatre listes publiques. */
export function routerMedia(images: any[] = [], videos: any[] = [], speech: any[] = [], audio: any[] = []): OwnModel[] {
  const voices = (m: any): string[] | undefined => [m.supported_voices, ...(m.output_modalities ?? []).map((o: any) => o?.supported_parameters?.voice?.values), ...(m.endpoints ?? []).flatMap((e: any) => (e?.output_modalities ?? []).map((o: any) => o?.supported_parameters?.voice?.values))].find(Array.isArray)
  return [
    ...images.map((m): OwnModel => ({ name: m.id, kind: 'image' })),
    // Sans durée annoncée, le modèle agrandit ou retouche une vidéo : il ne sait pas en créer une.
    ...videos.filter(m => m.supported_durations?.some((d: number) => d > 0)).map((m): OwnModel => ({ ...perSecond(m.pricing_skus), name: m.id, kind: 'video', durations: m.supported_durations.filter((d: number) => d > 0), ...(m.supported_aspect_ratios?.length ? { aspects: m.supported_aspect_ratios } : {}) })),
    ...speech.map((m): OwnModel => { const v = voices(m); return { name: m.id, kind: 'voice', ...(v?.length ? { voices: v } : {}) } }),
    // Parmi les modèles qui rendent du son en conversation, seul Lyria compose.
    ...audio.filter(m => /lyria/i.test(m.id)).map((m): OwnModel => ({ name: m.id, kind: 'music', ...(+m.pricing?.request > 0 ? { usd: +m.pricing.request } : {}) })),
  ].filter(m => typeof m.name === 'string' && m.name)
}
