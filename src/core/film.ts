// Mémoire du film : ce que l'équipe veut, ce qu'elle a décidé, ce qui reste ouvert. Elle vit dans le fichier du projet et se lit, se corrige, s'efface et s'exporte comme lui.
import type { Impact } from './impact'

/** Origine d'une information : lue dans un fichier, dite par l'utilisateur, ou supposée par un modèle. Les trois ne se confondent jamais. */
export type Source = 'mesure' | 'dit' | 'suppose'
export interface Brief {
  /** Une phrase : de quoi parle le film. */ concept?: string
  synopsis?: string; intention?: string; public?: string; image?: string; son?: string; structure?: string
  /** Secondes. */ duree?: number
  contraintes?: string[]; livrables?: string[]
  /** Éléments qui doivent figurer dans le film : répliques, plans, mentions. Vérifiés avant de livrer. */ requis?: string[]
}
export interface Person { id: string; name: string; role?: string; notes?: string; /** Voix repérée dans les rushes : « rush/voix ». */ voices?: string[]; by: Source; ok?: boolean }
export interface SceneNote { id: string; name: string; doc?: string; /** Rushes tournés pour cette scène. */ media: string[]; people?: string[]; place?: string; text?: string; by: Source; ok?: boolean }
export interface Fact { id: string; about: string; text: string; by: Source; from?: string; at: number; sure?: number; ok?: boolean }
export type DecisionKind = 'applique' | 'partiel' | 'refuse' | 'annule' | 'correction' | 'choix' | 'direct'
export interface Decision { id: string; at: number; by: 'user' | 'agent'; kind: DecisionKind; what: string; why?: string; lines?: string[]; proposal?: string; timeline?: string; refs?: string[]; /** Tour de conversation. */ turn?: string }
export interface Step { id: string; label: string; why?: string; cmds: [string, any][]; /** Étapes sans lesquelles celle-ci n'a pas de sens. */ needs?: string[] }
export interface Proposal {
  id: string; at: number; by: 'agent' | 'user'; turn?: string; title: string; why?: string; timeline: string
  /** Empreinte du montage au moment du calcul : un montage différent oblige à recalculer. */ base: string
  steps: Step[]; impact?: Impact; checks?: Check[]; doubts?: string[]
  state: 'ouverte' | 'appliquee' | 'partielle' | 'refusee'; done?: { at: number; steps: string[]; entry?: number }; note?: string
}
export interface Check { level: 'bloquant' | 'important' | 'suggestion' | 'artistique'; text: string; at?: number; clip?: string; kind?: string; /** Calculé, ou jugé par un modèle. */ by?: 'mesure' | 'avis' }
export interface Delivery { id: string; at: number; file: string; format: string; timeline: string; name: string; /** Empreinte du montage livré. */ sign: string; /** Passage livré, en images de la timeline. */ from?: number; to?: number; checks?: Check[] }
export interface MissionStep { id: string; label: string; state: 'attente' | 'encours' | 'fait' | 'passe' | 'echec'; note?: string; tries?: number }
export interface Mission { id: string; at: number; ask: string; state: 'encours' | 'pause' | 'finie' | 'echec' | 'arretee'; steps: MissionStep[]; notes: { at: number; text: string }[]; limits?: { tries?: number; minutes?: number; usd?: number; rounds?: number }; /** Relances faites sans que l'utilisateur ait parlé. */ rounds?: number; why?: string; turn?: string; spent?: { seconds: number; tokens?: number; usd?: number }; result?: string }
export interface Usage { tokens: number; usd: number; estimated: number; seconds: number; sentBytes: number; saved: number; calls: number }
export interface Film { brief?: Brief; /** Origine de chaque point de l'intention. */ briefBy?: Record<string, Source>; people?: Person[]; scenes?: SceneNote[]; facts?: Fact[]; decisions?: Decision[]; proposals?: Proposal[]; boards?: import('./board').Board[]; missions?: Mission[]; deliveries?: Delivery[]; usage?: Usage; /** Catégories d'observations coupées par l'utilisateur. */ quiet?: string[]; /** Remarques écartées une par une. */ dismissed?: string[]; cards?: Record<string, import('./cards').Card[]> }

export const BRIEF: { id: keyof Brief; label: string; hint: string; many?: boolean }[] = [
  { id: 'concept', label: 'Le film en une phrase', hint: 'Une luthière referme son atelier après quarante ans.' }, { id: 'intention', label: 'Intention', hint: 'Ce que le spectateur doit ressentir ou comprendre.' }, { id: 'synopsis', label: 'Synopsis', hint: 'Le récit, du début à la fin.' }, { id: 'structure', label: 'Structure', hint: 'Ouverture sur le témoignage, puis l’enfance, puis l’atelier.' }, { id: 'public', label: 'Public', hint: 'Festival, réseaux, équipe interne…' },
  { id: 'image', label: 'Image', hint: 'Lumière naturelle, plans longs, teintes chaudes.' }, { id: 'son', label: 'Son', hint: 'Sons d’atelier, peu de musique.' }, { id: 'requis', label: 'À voir ou à entendre absolument', hint: 'Une ligne par élément.', many: true }, { id: 'contraintes', label: 'Contraintes', hint: 'Une ligne par contrainte.', many: true }, { id: 'livrables', label: 'Livrables', hint: 'Web 16:9, version verticale de 30 s…', many: true },
]
/** Mémoire en quelques lignes, pour le contexte de l'agent. Les suppositions sont annoncées comme telles. */
export function recall(f: Film | undefined, max = 1800): string {
  if (!f) return ''; const L: string[] = [], b = f.brief, cut = (s: string, n: number) => s.length > n ? s.slice(0, n - 1) + '…' : s
  if (b) for (const k of BRIEF) { const v = b[k.id]; if (Array.isArray(v) ? v.length : v) L.push(`${k.label} : ${cut(Array.isArray(v) ? v.join(' ; ') : String(v), 260)}`) } if (b?.duree) L.push(`Durée visée : ${b.duree} s`)
  if (f.people?.length) L.push(`Personnes : ${f.people.slice(0, 14).map(p => `${p.name}${p.role ? `, ${p.role}` : ''}${p.by === 'suppose' && !p.ok ? ' (à confirmer)' : ''}`).join(' ; ')}`)
  if (f.scenes?.length) L.push(`Scènes : ${f.scenes.slice(0, 20).map(s => s.name).join(' ; ')}${f.scenes.length > 20 ? ` et ${f.scenes.length - 20} autres` : ''}`)
  const op = f.proposals?.filter(p => p.state === 'ouverte') ?? []; if (op.length) L.push(`Propositions en attente : ${op.map(p => `${p.id} « ${p.title} »`).join(' ; ')}`)
  const m = f.missions?.filter(m => m.state === 'encours' || m.state === 'pause') ?? []; for (const x of m) L.push(`Mission ${x.id} ${x.state === 'pause' ? 'en pause' : 'en cours'} : « ${cut(x.ask, 140)} », prochaine étape : ${x.steps.find(s => s.state === 'encours' || s.state === 'attente')?.label ?? 'conclure'}`)
  const d = (f.decisions ?? []).filter(d => ['refuse', 'correction', 'choix', 'annule'].includes(d.kind)).slice(-6); if (d.length) L.push(`Derniers choix de l’utilisateur : ${d.map(x => `${{ refuse: 'refusé', correction: 'corrigé', choix: 'choisi', annule: 'annulé' }[x.kind as 'refuse']} « ${cut(x.what, 90)} »${x.why ? ` (${cut(x.why, 80)})` : ''}`).join(' ; ')}`)
  return cut(L.join('\n'), max)
}
/** Mémoire en texte, pour la garder ailleurs ou la relire. */
export function memoryText(f: Film | undefined, name: string): string {
  const o = [`# Mémoire du film « ${name} »`, ''], D = (t: number) => new Date(t).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }), S = { mesure: 'mesuré', dit: 'dit par l’utilisateur', suppose: 'supposé' }
  if (f?.brief) { o.push('## Intention', ''); for (const k of BRIEF) { const v = f.brief[k.id]; if (Array.isArray(v) ? v.length : v) o.push(`- **${k.label}** : ${Array.isArray(v) ? v.join(' ; ') : v}`) } if (f.brief.duree) o.push(`- **Durée visée** : ${f.brief.duree} s`); o.push('') }
  if (f?.people?.length) o.push('## Personnes', '', ...f.people.map(p => `- ${p.name}${p.role ? `, ${p.role}` : ''} (${S[p.by]}${p.ok ? ', confirmé' : ''})${p.notes ? ` : ${p.notes}` : ''}`), ''); if (f?.scenes?.length) o.push('## Scènes', '', ...f.scenes.map(s => `- ${s.name}${s.place ? `, ${s.place}` : ''} (${S[s.by]})${s.doc ? ` : ${s.doc}` : ''}`), '')
  if (f?.facts?.length) o.push('## Faits', '', ...f.facts.map(x => `- ${x.about} : ${x.text} (${S[x.by]}${x.from ? `, ${x.from}` : ''})`), ''); if (f?.decisions?.length) o.push('## Décisions', '', ...f.decisions.map(d => `- ${D(d.at)}, ${d.by === 'user' ? 'utilisateur' : 'agent'}, ${KINDS[d.kind]} : ${d.what}${d.why ? `. Raison : ${d.why}` : ''}${d.lines?.length ? ` [${d.lines.join(' ; ')}]` : ''}`), ''); return o.join('\n')
}
export const KINDS: Record<DecisionKind, string> = { applique: 'accepté', partiel: 'accepté en partie', refuse: 'refusé', annule: 'annulé', correction: 'corrigé à la main', choix: 'choisi', direct: 'fait par l’agent' }
