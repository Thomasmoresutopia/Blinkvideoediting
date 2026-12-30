// Ce que l'IA consomme : jetons et coût annoncés par le fournisseur, ou estimés quand il ne dit rien. Les deux restent séparés.
import type { Usage } from '../core/film'
import { film, mem } from './proposals'
import { get } from './store'

export interface Spend { tokens?: number; /** Coût dit par le fournisseur, en dollars. */ usd?: number; /** Coût calculé ici d'après un prix connu. */ estimated?: number; seconds?: number; sentBytes?: number; /** Dépense évitée grâce à un résultat déjà en réserve. */ saved?: number; calls?: number; tool?: string }
const none = (): Usage => ({ tokens: 0, usd: 0, estimated: 0, seconds: 0, sentBytes: 0, saved: 0, calls: 0 })
/** Dépenses pas encore écrites dans le projet : elles s'y ajoutent par paquets, pour ne pas redessiner l'interface à chaque échange. */
let wait: Usage | null = null, timer: ReturnType<typeof setTimeout> | undefined
const KEYS = ['tokens', 'usd', 'estimated', 'seconds', 'sentBytes', 'saved', 'calls'] as const, plus = (a: Usage, b: Spend | Usage) => { const o = { ...a }; for (const k of KEYS) if (b[k]) o[k] = +(o[k] + b[k]!).toFixed(6); return o }
export const usage = (): Usage => plus({ ...none(), ...mem().usage }, wait ?? {})
export function spend(x: Spend) { wait = plus(wait ?? none(), x); timer ??= setTimeout(() => { timer = undefined; const w = wait; wait = null; if (w) film(m => { m.usage = plus({ ...none(), ...m.usage }, w) }) }, 800) }
/** Budget du projet en dollars, dépenses estimées comprises. null : pas de limite. */
export const budget = () => { const max = get().settings.budget, u = usage(), used = u.usd + u.estimated; return { limit: max > 0 ? +max : null, used: +used.toFixed(4), left: max > 0 ? +Math.max(0, max - used).toFixed(4) : null } }
export function affordable(usd: number) { const b = budget(); if (b.left !== null && usd > b.left) throw new Error(`Budget du projet atteint : ${b.used.toFixed(2)} $ dépensés sur ${b.limit} $, cette opération coûte ${usd.toFixed(2)} $. Seul l’utilisateur peut relever la limite, dans les réglages.`) }
/** Refuse tout envoi quand l'utilisateur travaille en local strict. */
export function online(what: string) { if (get().settings.localOnly) throw new Error(`${what} envoie des données en ligne, et le mode local strict est actif. Seul l’utilisateur peut le lever, dans les réglages.`) }
