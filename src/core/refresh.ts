// Reporter sur un fournisseur ajouté ce qu'il propose aujourd'hui.
import { isRouter, type OwnModel, type Provider } from './providers'

/** Ce qu'un fournisseur liste : ses modèles de langage (ou tous ses noms), et ses modèles de création quand il les décrit. */
export interface Listed { names: string[]; media: OwnModel[]; checked?: boolean }
const kept = (m: OwnModel) => !!m.recipe || !!(m as { comfy?: unknown }).comfy

/** Durées, formats, voix et prix suivent la liste. Aucun modèle choisi n'est retiré : les disparus sont nommés. */
export function refreshed(p: Provider, l: Listed): { provider: Provider; gone: string[] } {
  const router = isRouter(p.url), gone: string[] = []
  const models = p.models.map(m => {
    if (kept(m)) return m
    const now = l.media.find(x => x.name === m.name && x.kind === m.kind)
    if (now) return { ...m, ...now, ...(now.usd === undefined && m.usd !== undefined ? { usd: m.usd } : {}) }
    // Une liste vide peut venir d'une lecture ratée : elle ne prouve rien.
    const there = router ? l.media.filter(x => x.kind === m.kind).map(x => x.name) : l.names
    if (there.length && !there.includes(m.name)) gone.push(m.name)
    return m
  })
  // La liste écrite d'avance pour Anthropic suit la sienne ; celle que l'utilisateur a saisie ailleurs reste.
  const chat = p.chat.length && l.names.length && /\/\/api\.anthropic\.com(\/|$)/.test(p.url) ? l.names : p.chat
  return { provider: { ...p, models, chat }, gone }
}
