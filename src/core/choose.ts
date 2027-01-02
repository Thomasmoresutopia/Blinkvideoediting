// Quel outil pour quelle tâche, et ce qu'il coûte. La qualité vient de classements publics à l'aveugle, datés ; un modèle absent est « non mesuré ».
import type { CloudModel } from './catalog'

export const SEEN = '2 janvier 2027'
export type Board = 'texte-video' | 'image-video' | 'retouche-video' | 'image' | 'retouche-image' | 'voix' | 'musique' | 'chanson'
const AA = 'https://artificialanalysis.ai/'
export const BOARDS: Record<Board, { label: string; url: string; of: number }> = {
  'texte-video': { label: 'vidéo d’après un texte, avec son', url: AA + 'video/leaderboard/text-to-video', of: 45 },
  'image-video': { label: 'animation d’image, avec son', url: AA + 'video/leaderboard/image-to-video', of: 46 },
  'retouche-video': { label: 'retouche de vidéo', url: AA + 'video/leaderboard/video-editing', of: 17 },
  image: { label: 'image d’après un texte', url: AA + 'image/leaderboard/text-to-image', of: 88 },
  'retouche-image': { label: 'retouche d’image', url: AA + 'image/leaderboard/editing', of: 63 },
  voix: { label: 'voix de synthèse', url: AA + 'text-to-speech/leaderboard/provider-voice', of: 118 },
  musique: { label: 'musique instrumentale', url: AA + 'music/leaderboard/instrumental', of: 23 },
  chanson: { label: 'musique chantée', url: AA + 'music/leaderboard/vocals', of: 19 },
}
/** Relevé du classement : nom du modèle tel qu'un fournisseur l'écrit, rang, points. La première ligne qui convient l'emporte. */
type Row = [RegExp, number, number]
const end = '(?![\\w.-])', m = (name: string, rank: number, elo: number): Row => [new RegExp(`(^|[/:])(${name})${end}`), rank, elo]
const veo = (v: string) => `veo-?3\\.1${v}(-generate-preview)?`
const TABLE: Record<Board, Row[]> = {
  'texte-video': [m('muse-video-2', 2, 1262), m('seedance-2\\.6', 3, 1236), m('happywan', 5, 1195), m('wan-3\\.0', 8, 1169), m('hailuo-3', 9, 1161), m('seedance-2\\.5(/text-to-video)?', 11, 1152), m('hailuo-3-max', 13, 1150), m('gemini-omni-1\\.2-flash', 15, 1148), m('seedance-2\\.0(/text-to-video)?', 18, 1135), m('gemini-omni-1\\.1-flash', 22, 1120), m('seedance-2\\.5-flash', 24, 1118), m('grok-imagine-video-1\\.5', 27, 1049), m('happyhorse-1\\.1', 28, 1044), m('happyhorse-1\\.0', 30, 1030), m('grok-imagine-video-1\\.5-lite', 34, 987), m(veo(''), 36, 960), m('fal-ai/veo3\\.1', 36, 960), m(veo('-fast'), 37, 950), m(veo('-lite'), 38, 949)],
  'image-video': [m('seedance-2\\.6', 2, 1217), m('muse-video-2', 4, 1185), m('happywan', 5, 1184), m('seedance-2\\.5(/image-to-video)?', 6, 1158), m('seedance-2\\.0(/image-to-video)?', 9, 1139), m('hailuo-3', 13, 1131), m('seedance-2\\.5-flash', 11, 1127), m('hailuo-3-max', 17, 1114), m('wan-3\\.0', 19, 1107), m('gemini-omni-1\\.2-flash', 24, 1082), m('gemini-omni-1\\.1-flash', 28, 1043), m('grok-imagine-video-1\\.5', 28, 1041), m('happyhorse-1\\.1', 30, 1033), m('happyhorse-1\\.0', 32, 1013), m('grok-imagine-video-1\\.5-lite', 35, 990), m(veo(''), 37, 948), m('fal-ai/veo3\\.1/image-to-video', 37, 948), m(veo('-lite'), 38, 933), m(veo('-fast'), 38, 927)],
  'retouche-video': [m('muse-video-2', 1, 1256), m('happywan|higgsfield:happy-wan', 2, 1244), m('seedance-2\\.6', 3, 1218), m('wan-3\\.0|higgsfield:wan', 4, 1218), m('gemini-omni-1\\.2-flash', 6, 1178), m('seedance-2\\.5', 7, 1168), m('hailuo-3', 11, 1155), m('gemini-omni-1\\.1-flash', 10, 1156), m('happy-horse/video-edit|happyhorse-1\\.0', 12, 1098), m('wan:videoedit|wan-2\\.7', 13, 1082), m('seedance-2\\.0', 15, 1065), m('aleph-2', 16, 1015), m('fal-ai/kling-video/o3/pro/video-to-video/edit', 17, 1000)],
  image: [m('gpt-image-2\\.6-sunburst', 1, 1265), m('gpt-image-2\\.6-flare', 2, 1229), m('gpt-image-2\\.5-sunburst', 3, 1229), m('gpt-image-2\\.5-flare', 4, 1214), m('gemini-nano-banana-3', 5, 1214), m('mai-image-2\\.7', 6, 1206), m('gpt-image-2', 7, 1200), m('muse-image-2', 9, 1186), m('flux-3-1-image', 11, 1183), m('gemini-nano-banana-2\\.1', 13, 1169), m('mai-image-2\\.6', 14, 1169), m('grok-imagine-image-2\\.0', 15, 1166), m('mai-image-2\\.7-flash', 16, 1163), m('gemini-3\\.1-flash-image', 18, 1146), m('seedream-5-5', 19, 1134), m('muse-image', 20, 1127), m('gemini-3-pro-image|fal-ai/nano-banana-pro', 23, 1118), m('flux-3-image', 25, 1115), m('seedream-5-0-pro', 27, 1105), m('qwen-image-3-pro', 29, 1093), m('qwen-image-3', 30, 1078), m('krea-2-large', 38, 1035), m('seedream-4\\.5', 40, 1030), m('flux\\.2-flex', 45, 1024), m('flux\\.2-max', 50, 1020), m('seedream-5-0-lite', 53, 1016), m('flux\\.2-pro', 57, 1002), m('gemini-2\\.5-flash-image', 67, 987)],
  'retouche-image': [m('mai-image-2\\.7', 1, 1219), m('gpt-image-2\\.6-sunburst', 2, 1215), m('gpt-image-2\\.5-sunburst', 3, 1207), m('gpt-image-2\\.6-flare', 4, 1207), m('gpt-image-2\\.5-flare', 6, 1191), m('gemini-nano-banana-3', 7, 1190), m('mai-image-2\\.7-flash', 8, 1181), m('flux-3-1-image', 10, 1167), m('muse-image-2', 12, 1161), m('seedream-5-5', 15, 1153), m('gemini-nano-banana-2\\.1', 16, 1151), m('gpt-image-2', 17, 1150), m('seedream-5-0-pro', 19, 1139), m('gemini-3\\.1-flash-image', 23, 1128), m('gemini-3-pro-image|fal-ai/nano-banana-pro(/edit)?', 29, 1114), m('seedream-4\\.5', 51, 1038), m('flux\\.2-pro', 55, 1007), m('flux\\.2-max', 57, 1001), m('flux\\.2-flex', 59, 998), m('gemini-2\\.5-flash-image', 60, 983)],
  voix: [m('qwen-audio-3\\.1-tts-plus', 2, 1366), m('s3-pro', 4, 1345), m('simba-3\\.5', 11, 1300), m('eleven:voice|fal-ai/elevenlabs/tts/eleven-v3', 28, 1200), m('gemini-2\\.5-flash-tts', 67, 1078), m('gemini-2\\.5-pro-tts', 88, 1041)],
  musique: [m('lyria-3-pro-preview', 8, 1074), m('lyria-3\\.5', 9, 1071), m('lyria-4', 10, 1070), m('fal-ai/elevenlabs/music', 11, 1017), m('eleven:music|elevenlabs/music/v2\\.5', 15, 999)],
  chanson: [m('lyria-3\\.5', 10, 1054), m('lyria-3-pro-preview', 11, 1049), m('eleven:music|elevenlabs/music/v2\\.5', 12, 1020), m('lyria-4', 13, 1011), m('fal-ai/elevenlabs/music', 15, 1002)],
}

/** Nom à chercher : celui du fournisseur pour un modèle ajouté, sinon l'identifiant du catalogue. Un workflow ou une requête sur mesure n'a pas de rang : on ignore ce qu'il lance. */
const nameOf = (x: CloudModel) => x.own ? x.own.model.recipe || (x.own.model as { comfy?: unknown }).comfy ? '' : x.own.model.name.toLowerCase() : x.id.toLowerCase()
/** Le classement qui juge cette demande, null quand aucun ne la couvre (bruitage, effacement, agrandissement, lèvres). */
export function boardOf(x: CloudModel, ask: { images?: number; sung?: boolean } = {}): Board | null {
  switch (x.task) {
    case 'text': case 'animate': return x.out !== 'video' ? null : x.task === 'animate' || (ask.images ?? 0) > 0 ? 'image-video' : 'texte-video'
    case 'edit': return x.out === 'video' ? 'retouche-video' : 'retouche-image'
    case 'image': return x.needs.includes('image') || (ask.images ?? 0) > 0 ? 'retouche-image' : 'image'
    case 'voice': return 'voix'
    case 'music': return ask.sung ? 'chanson' : 'musique'
    default: return null
  }
}
export interface Rank { rank: number; elo: number; board: Board }
export function rankOf(x: CloudModel, ask: Parameters<typeof boardOf>[1] = {}): Rank | null {
  const board = boardOf(x, ask), name = nameOf(x), row = board && name ? TABLE[board].find(r => r[0].test(name)) : undefined
  return row ? { rank: row[1], elo: row[2], board: board! } : null
}
export const rankText = (x: CloudModel, ask?: Parameters<typeof boardOf>[1]) => { const r = rankOf(x, ask); return r ? `${r.rank === 1 ? '1er' : `${r.rank}e`} sur ${BOARDS[r.board].of} en ${BOARDS[r.board].label} (Artificial Analysis, ${SEEN})` : 'qualité non mesurée' }
/** Les mieux classés d'abord, les non mesurés ensuite dans leur ordre d'arrivée. */
export const byQuality = <T extends CloudModel>(l: T[], ask?: Parameters<typeof boardOf>[1]): T[] => [...l].sort((a, b) => (rankOf(b, ask)?.elo ?? 0) - (rankOf(a, ask)?.elo ?? 0))

/** En dessous de cet écart de points, deux modèles sont jugés proches. */
export const CLOSE = 50
export interface Pick { model: CloudModel; usd: number | null; why: string }
export interface Advice { best?: Pick; value?: Pick; cheapest?: Pick; unmeasured: number }
const dollars = (v: number) => `${v < 0.1 ? v.toFixed(3) : v.toFixed(2)} $`
/** Conseil pour une même tâche : ne mélanger que des modèles qui répondent à la même demande. `price` : dollars pour cette demande, null s'il est inconnu. */
export function advise(l: CloudModel[], price: (x: CloudModel) => number | null, ask?: Parameters<typeof boardOf>[1]): Advice {
  const all = l.map(model => ({ model, usd: price(model), r: rankOf(model, ask) })), ranked = all.filter(x => x.r).sort((a, b) => b.r!.elo - a.r!.elo || (a.usd ?? 1e9) - (b.usd ?? 1e9)), priced = all.filter(x => x.usd !== null).sort((a, b) => a.usd! - b.usd! || (b.r?.elo ?? 0) - (a.r?.elo ?? 0))
  const out: Advice = { unmeasured: all.length - ranked.length }, top = ranked[0]
  if (top) out.best = { model: top.model, usd: top.usd, why: `le mieux classé de vos modèles : ${rankText(top.model, ask)}` }
  const good = top && ranked.filter(x => x.usd !== null && top.r!.elo - x.r!.elo <= CLOSE).sort((a, b) => a.usd! - b.usd!)[0]
  if (good && good !== top && (top.usd === null || good.usd! < top.usd)) out.value = { model: good.model, usd: good.usd, why: `proche du mieux classé (${top.r!.elo - good.r!.elo} points d’écart), à ${dollars(good.usd!)}${top.usd === null ? '' : ` au lieu de ${dollars(top.usd)}`}` }
  const low = priced[0]
  if (low && low.model !== out.best?.model && low.model !== out.value?.model) out.cheapest = { model: low.model, usd: low.usd, why: `le prix connu le plus bas, ${dollars(low.usd!)} ; ${low.r ? rankText(low.model, ask) : 'qualité non mesurée'}` }
  return out
}

/** D'où vient le prix montré, en une phrase. */
export function priceNote(x: CloudModel, q: { seconds?: number }, usd: number | null): string {
  const credits = (x as { credits?: (s: number, a: any) => number }).credits
  if (x.own?.local) return usd ? `Prix saisi par vous : ${dollars(usd)}.` : 'Sur votre ordinateur, sans facture.'
  if (credits) return `Payé en crédits de votre abonnement : ${credits(q.seconds ?? 5, q)} au plus. Un crédit n’a pas de prix fixe en dollars.`
  if (usd === null) return 'Prix inconnu : le montant sera débité sur votre compte, et n’est pas compté dans le budget du projet.'
  const rate = x.out === 'video' && x.length && q.seconds ? ` (${dollars(usd / q.seconds)} par seconde, ${+q.seconds.toFixed(1)} s)` : ''
  const day = x.via === 'google' || x.via === 'eleven' ? ' le 31 décembre 2026' : !x.via && x.id.includes('/') && !x.id.startsWith('fal:') ? ' le 23 décembre 2026' : ''
  const from = x.id.startsWith('fal:') ? `Environ ${dollars(usd)}${rate}, tarif publié par fal.ai, lu à l’ajout du modèle.` : x.own ? x.own.model.per_second ? `Au plus ${dollars(usd)}${rate} d’après le tarif publié par ${x.own.label}.` : `Prix saisi pour ${x.own.label} : ${dollars(usd)}.` : `Environ ${dollars(usd)}${rate}, tarif public relevé par Contrechamp${day}.`
  return `${from} La facture du fournisseur fait foi.`
}

/** Les demandes que les modèles prêts savent servir, chacune avec son conseil. */
export function adviceByBoard(l: CloudModel[], price: (x: CloudModel) => number | null): Partial<Record<Board, Advice>> {
  const groups = new Map<Board, CloudModel[]>(); for (const x of l) { const b = boardOf(x); if (b) groups.set(b, [...(groups.get(b) ?? []), x]) }
  return Object.fromEntries([...groups].map(([b, g]) => [b, advise(g, price)]))
}
/** Avant un envoi : un modèle prêt qui sert la même demande, moins cher et proche en qualité ou mieux classé. */
export function cheaper(chosen: CloudModel, usd: number | null, ready: CloudModel[], price: (x: CloudModel) => number | null, ask: Parameters<typeof boardOf>[1] = {}): Pick | null {
  const mine = rankOf(chosen, ask); if (!mine || usd === null) return null
  const l = ready.flatMap(model => { const r = model.id !== chosen.id && boardOf(model, ask) === mine.board ? rankOf(model, ask) : null, v = r && mine.elo - r.elo <= CLOSE ? price(model) : null; return r && v !== null && v < usd * 0.9 ? [{ model, usd: v, r }] : [] }).sort((a, b) => a.usd - b.usd)
  return l[0] ? { model: l[0].model, usd: l[0].usd, why: `${l[0].model.label}, ${dollars(l[0].usd)} : ${l[0].r.elo >= mine.elo ? 'mieux classé' : `à ${mine.elo - l[0].r.elo} points de ${chosen.label}`}` } : null
}
