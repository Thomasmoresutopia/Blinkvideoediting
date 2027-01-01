// Recherche de plans dans les rushes du projet : une demande en français devient des critères mesurés, plus une description libre comparée aux images.
import type { Card, Move, Size } from './cards'
import type { Film, Person } from './film'
import type { Media, Project, Word } from './types'
import { fold } from './search'

export interface Voice { id: string; seconds: number; print: number[]; turns: { t: number; d: number }[] }
export interface Ask {
  size?: Size[]; move?: Move[]; look?: 'gauche' | 'droite' | 'camera'; faces?: { min?: number; max?: number }; light?: 'jour' | 'nuit' | 'sombre' | 'clair'
  silent?: boolean; speech?: boolean; reaction?: boolean; min?: number; max?: number; near?: number
  /** Réplique cherchée mot pour mot. */ quote?: string; person?: string; media?: string[]; sharp?: boolean; /** Ce qu'aucun critère ne couvre, comparé au contenu des images. */ text?: string; match?: boolean
}
export interface Spot { media: string; from: number; to: number; score: number; /** Ce qui a été vérifié, et comment. */ why: { what: string; ok: boolean | null; sure?: number; by?: string }[]; card?: Card; text?: string }

const S: [RegExp, Size[]][] = [[/\btres gros plans?\b|\binserts?\b/, ['tres-gros-plan']], [/\bgros plans?\b/, ['gros-plan', 'tres-gros-plan']], [/\bplans? (?:rapproches?|poitrine|taille|serres?)\b/, ['rapproche']], [/\bplans? americains?\b/, ['americain']], [/\bplans? (?:moyens?|en pied|pied)\b/, ['moyen']], [/\bplans? d ensemble\b/, ['ensemble', 'general']], [/\bplans? (?:generaux|general|larges?)\b/, ['general', 'ensemble']]]
const M: [RegExp, Move[]][] = [[/\b(?:travelling|traveling|zoom) (?:vers l )?avant\b|\bcamera (?:qui )?avance\b/, ['avant']], [/\b(?:travelling|traveling|zoom) (?:vers l )?arriere\b|\bcamera (?:qui )?recule\b/, ['arriere']], [/\bpanoramiques? (?:vers la |a |de la )?gauche\b/, ['panoramique-gauche']], [/\bpanoramiques? (?:vers la |a |de la )?droite\b/, ['panoramique-droite']], [/\bpanoramiques? (?:vers le )?haut\b/, ['panoramique-haut']], [/\bpanoramiques? (?:vers le )?bas\b/, ['panoramique-bas']], [/\b(?:panoramiques?|travellings? lateral|travellings? lateraux)\b/, ['panoramique-gauche', 'panoramique-droite', 'panoramique-haut', 'panoramique-bas']], [/\b(?:plans? fixes?|camera fixe|sur pied)\b/, ['fixe']], [/\b(?:a l epaule|camera portee|cameras? tremblantes?|qui tremble)\b/, ['portee']]]
const NUM: Record<string, number> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, quinze: 15, vingt: 20, trente: 30 }
const N = `(\\d+(?:[.,]\\d+)?|${Object.keys(NUM).join('|')})`, num = (s: string) => NUM[s] ?? +s.replace(',', '.')
/** Lit une demande. Ce qui est compris devient un critère ; le reste décrit l'image. */
export function parseAsk(q: string): Ask {
  const a: Ask = {}, quote = q.match(/[«"“]\s*(.+?)\s*[»"”]/); if (quote) { a.quote = quote[1]; q = q.replace(quote[0], ' ') } let s = ' ' + fold(q).replace(/[^a-z0-9.,]+/g, ' ') + ' '; const eat = (r: RegExp) => { const m = s.match(r); if (m) s = s.replace(r, ' '); return m }
  for (const [r, v] of S) if (eat(r)) { a.size = v; break } for (const [r, v] of M) if (eat(r)) { a.move = v; break }
  let m = eat(/\b(?:regard(?:s|e|ent|ant)?|tournee?s?|tourne|visages?)(?: \w+){0,2}? (?:a |vers )?(?:la |l |sa )?(gauche|droite|camera|objectif)\b/); if (m) a.look = m[1] === 'objectif' ? 'camera' : m[1] as any
  m = eat(new RegExp(`\\b(?:de |d |entre )?${N} (?:a|et) ${N} secondes?\\b`)); if (m) { a.min = num(m[1]); a.max = num(m[2]) } else if (m = eat(new RegExp(`\\b(?:au moins|plus de|minimum) ${N} secondes?\\b`))) a.min = num(m[1]); else if (m = eat(new RegExp(`\\b(?:au plus|moins de|maximum) ${N} secondes?\\b`))) a.max = num(m[1]); else if (m = eat(new RegExp(`\\b(?:de |d |pendant )?${N} secondes?\\b`))) { a.near = num(m[1]); a.min = num(m[1]) }
  if (eat(/\breactions?\b/)) { a.reaction = true; a.silent = true; a.faces = { min: 1 } } if (eat(/\b(?:silencieu(?:x|ses?)|muets?|sans (?:parole|parler|dialogue|voix))\b/)) a.silent = true; else if (eat(/\b(?:qui parlent?|parle|en train de parler|avec dialogue)\b/)) a.speech = true
  if (eat(/\b(?:sans personne|vides?|sans personnages?)\b/)) a.faces = { max: 0 }; else if (m = eat(/\b(deux|trois|quatre|2|3|4) (?:personnes?|personnages?|visages?)\b/)) a.faces = { min: num(m[1]), max: num(m[1]) }; else if (eat(/\b(?:un seul personnage|une seule personne|seul a l image)\b/)) a.faces = { min: 1, max: 1 }; else if (/\b(?:visages?|personnages?)\b/.test(s)) { eat(/\b(?:visages?|personnages?)\b/); a.faces ??= { min: 1 } }
  if (eat(/\b(?:de |la )?nuit\b|\bnocturnes?\b/)) a.light = 'nuit'; else if (eat(/\b(?:de |en plein )?jour\b/)) a.light = 'jour'; else if (eat(/\bsombres?\b/)) a.light = 'sombre'; else if (eat(/\b(?:lumineu(?:x|ses?)|tres clairs?)\b/)) a.light = 'clair'; if (eat(/\bnets?\b/)) a.sharp = true
  if (eat(/\b(?:qui )?raccord(?:e|ent|er|s)?\b/)) { a.match = true; eat(/\b(?:avec|a) (?:celui ci|ce plan|cette image|celle ci)\b/) }
  s = s.replace(/\b(?:cherche|trouve|montre|donne|moi|tous|toutes|les|des|une?|le|la|l|du|de|d|ou|qui|que|est|sont|avec|dans|sur|plans?|images?|prises?|cette|ce|celui|ci|replique|passages?|ils?|elles?|y|a|et|au|aux|en|se|me)\b/g, ' ').replace(/\s+/g, ' ').trim()
  // La description garde les mots tels qu'écrits : le modèle d'image lit le français accentué.
  const got = Object.keys(a).length; if (s && !got) a.text = q.trim().replace(/^(?:(?:cherche|trouve|montre|donne|affiche)(?:[- ]moi)?\s+)?(?:(?:tous |toutes )?(?:les |des |un |une |le |la )?(?:plans?|images?|passages?|prises?)\s+(?:avec |de |d['’]|où |ou |qui montrent? |sur )?)?/i, '') || s
  else if (s) { const keep = new Set(s.split(' ')); a.text = q.replace(/['’]/g, ' ').split(/\s+/).filter(w => keep.has(fold(w).replace(/[^a-z0-9]/g, ''))).join(' ') || s } return a
}
export const wordsOf = (m: Media): Word[] => m.transcript?.segments.flatMap(s => s.words) ?? []
/** Passages sans parole dans un rush transcrit. Sans transcription, on ne sait pas. */
export function quiet(m: Media, min = 0.8): { t: number; d: number }[] | null {
  if (m.kind === 'video' && !m.hasAudio) return [{ t: 0, d: m.duration }]; if (!m.transcript) return null; const w = wordsOf(m).sort((a, b) => a.t - b.t), out: { t: number; d: number }[] = []; let e = 0; for (const x of w) { if (x.t - e >= min) out.push({ t: e, d: x.t - e }); e = Math.max(e, x.t + Math.min(x.d, 1.2)) } if (m.duration - e >= min) out.push({ t: e, d: m.duration - e }); return out
}
/** Qui parle à cet instant : la voix repérée, et la personne si l'utilisateur ou l'agent l'a nommée. */
export function speakerAt(m: Media, f: Film | undefined, t: number): { voice?: string; person?: Person } { const v = m.voices?.find(v => v.turns.some(x => t >= x.t - 0.05 && t < x.t + x.d + 0.05)); return v ? { voice: v.id, person: f?.people?.find(p => p.voices?.includes(`${m.id}/${v.id}`)) } : {} }

export const SIZE_FR: Record<Size, string> = { 'tres-gros-plan': 'très gros plan', 'gros-plan': 'gros plan', rapproche: 'plan rapproché', americain: 'plan américain', moyen: 'plan moyen', ensemble: 'plan d’ensemble', general: 'plan général' }
export const MOVE_FR: Record<Move, string> = { fixe: 'fixe', 'panoramique-gauche': 'panoramique vers la gauche', 'panoramique-droite': 'panoramique vers la droite', 'panoramique-haut': 'panoramique vers le haut', 'panoramique-bas': 'panoramique vers le bas', avant: 'avancée', arriere: 'recul', roulis: 'roulis', portee: 'caméra portée', mobile: 'mouvement complexe' }
const LADDER: Size[] = ['tres-gros-plan', 'gros-plan', 'rapproche', 'americain', 'moyen', 'ensemble', 'general']
/** Une fiche en quelques mots. */
export const cardText = (c: Card) => [c.size && (c.size.sure ?? 1) > 0.35 ? SIZE_FR[c.size.v] : '', c.faces ? c.faces.v ? `${c.faces.v} visage${c.faces.v > 1 ? 's' : ''}` : '' : '', c.look && c.faces?.v ? `regard ${c.look.v === 'camera' ? 'vers la caméra' : `à ${c.look.v}`}` : '', c.move ? MOVE_FR[c.move.v] : '', c.light?.v ?? '', c.text?.v ?? (c.seen?.filter(l => l.sure >= 0.45).slice(0, 2).map(l => l.v).join(', ') ?? '')].filter(Boolean).join(', ')
/** Classe les passages. `seen` : ressemblance de chaque instant avec la description, déjà ramenée entre 0 et 1. `pair` : écart nuit moins jour. */
export function findSpots(p: Project, a: Ask, o: { cards?: Record<string, Card[]>; seen?: { media: string; t: number; score: number; night?: number }[]; limit?: number } = {}): Spot[] {
  const cards = o.cards ?? p.film?.cards ?? {}, out: Spot[] = [], person = a.person ? p.film?.people?.find(x => fold(x.name) === fold(a.person!)) : undefined
  for (const [id, l] of Object.entries(cards)) {
    const m = p.media[id]; if (!m || a.media && !a.media.includes(id)) continue; const calm = a.silent || a.speech ? quiet(m, a.silent ? Math.max(0.8, Math.min(a.min ?? 0.8, 60)) : 0.5) : null
    for (const c of l) {
      const why: Spot['why'] = [], w: number[] = []; let dead = false, from = c.from, to = c.to; const put = (what: string, v: number | null, sure = 1, by = 'mesuré') => { if (v === null) { why.push({ what, ok: null }); w.push(0.3) } else if (v <= 0) dead = true; else { why.push({ what, ok: true, sure: +(v * sure).toFixed(2), by }); w.push(v * sure) } }, src = (b?: string) => b === 'suppose' ? 'estimé' : b === 'dit' ? 'noté par vous' : 'mesuré'
      if (a.size) { const i = c.size ? a.size.indexOf(c.size.v) : -1, d = c.size ? Math.min(...a.size.map(s => Math.abs(LADDER.indexOf(s) - LADDER.indexOf(c.size!.v)))) : 9; put(c.size && i ? `${SIZE_FR[c.size.v]}, voisin de ${SIZE_FR[a.size[0]]}` : SIZE_FR[a.size[0]], !c.size ? c.faces?.v === 0 && a.size[0] !== 'general' ? 0 : null : i >= 0 ? 1 - i * 0.25 : d === 1 && (c.size.sure ?? 1) < 0.65 ? 0.35 : 0, c.size?.sure ?? 0.5, src(c.size?.by)) }
      if (a.move) put(MOVE_FR[a.move[0]], !c.move ? null : a.move.includes(c.move.v) ? 1 : 0, c.move?.sure, src(c.move?.by)); if (a.look) put(a.look === 'camera' ? 'regard vers la caméra' : `regard à ${a.look}`, !c.look ? c.faces?.v === 0 ? 0 : null : c.look.v === a.look ? 1 : 0, c.look?.sure, src(c.look?.by))
      if (a.faces) { const n = c.faces?.v; put(a.faces.max === 0 ? 'personne à l’image' : 'visage visible', n === undefined ? null : n >= (a.faces.min ?? 0) && n <= (a.faces.max ?? 99) ? 1 : 0, c.faces?.sure) } if (a.sharp) put('net', c.sharp === undefined ? null : c.sharp > 0.15 ? Math.min(1, c.sharp * 2.5) : 0)
      const near = o.seen?.filter(x => x.media === id && x.t >= c.from - 0.5 && x.t <= c.to + 0.5) ?? []
      if (a.light) { const n = near.length ? near.reduce((s, x) => s + (x.night ?? 0), 0) / near.length : undefined; if (a.light === 'sombre' || a.light === 'clair') put(a.light, c.luma === undefined ? null : a.light === 'sombre' ? c.luma < 0.22 ? 1 : 0 : c.luma > 0.55 ? 1 : 0); else if (c.light?.by === 'dit' && (c.light.v === 'nuit' || c.light.v === 'jour')) put(a.light, c.light.v === a.light ? 1 : 0, 1, 'noté par vous'); else if (n !== undefined) { const v = a.light === 'nuit' ? n : -n; put(a.light, v > 0.012 ? Math.min(1, 0.5 + v * 12) : v > -0.004 ? null : 0, 0.8, 'estimé') } else put(a.light, a.light === 'nuit' && c.luma !== undefined && c.luma > 0.45 ? 0 : null) }
      if (a.speech) put('parole', calm === null ? null : calm.some(q => q.t <= from && q.t + q.d >= to) ? 0 : 1); if (person) { const s = m.voices?.filter(v => person.voices?.includes(`${id}/${v.id}`)).flatMap(v => v.turns).reduce((s, x) => s + Math.max(0, Math.min(to, x.t + x.d) - Math.max(from, x.t)), 0); put(`${person.name} parle`, !m.voices ? null : s! > 0.5 ? Math.min(1, s! / (to - from) + 0.3) : 0) }
      if (dead) continue
      // Un silence peut n'occuper qu'une partie du plan : on ne rend que ce morceau.
      const spans = a.silent ? calm === null ? [[from, to]] : calm.map(q => [Math.max(from, q.t + (q.t > 0 ? 0.1 : 0)), Math.min(to, q.t + q.d - 0.05)]) : [[from, to]]
      for (const [x, y] of spans) {
        let [f, t] = [x, y]; const d = t - f, best = near.filter(q => q.t >= f - 0.5 && q.t <= t + 0.5).sort((p, q) => q.score - p.score)[0]; if (m.kind !== 'image' && (d < (a.min ?? 0.6) - 0.04 || a.max && d < 0.4)) continue
        const y2 = [...why], w2 = [...w]; if (a.silent) { y2.push({ what: 'sans parole', ok: calm === null ? null : true, by: 'mesuré', sure: 1 }); w2.push(calm === null ? 0.3 : 1) }
        const want = a.near ?? a.max; if (want && d > want) { const mid = best ? best.t : f + d / 2; f = Math.max(f, Math.min(t - want, mid - want / 2)); t = f + want } if (a.near || a.min || a.max) y2.push({ what: `${(t - f).toFixed(1).replace('.', ',')} s`, ok: true, sure: 1 })
        if (a.text) { if (c.text && a.text.split(/[\s'’]+/).filter(k => k.length > 3 || !a.text!.includes(' ')).every(k => fold(c.text!.v).includes(fold(k)))) { y2.push({ what: `« ${a.text} »`, ok: true, sure: 0.9, by: src(c.text.by) }); w2.push(0.9, 0.9) } else if (best) { if (best.score < 0.35 && w.length < 1) continue; y2.push({ what: `${best.score >= 0.5 ? 'parmi les images les plus proches de' : 'ressemble peu à'} « ${a.text} »`, ok: best.score >= 0.5 ? true : null, sure: +(best.score * 0.8).toFixed(2), by: 'estimé' }); w2.push(best.score, best.score) } else { y2.push({ what: `« ${a.text} »`, ok: null }); w2.push(0.15) } }
        out.push({ media: id, from: +f.toFixed(2), to: +t.toFixed(2), score: +(w2.length ? w2.reduce((s, v) => s + v, 0) / w2.length : 0.5).toFixed(3), why: y2, card: c })
      }
    }
  }
  return out.sort((x, y) => y.score - x.score).slice(0, o.limit ?? 20)
}
/** Dit si deux plans se suivent bien : même lumière, échelle différente, regards qui se répondent. Aucun score « artistique » : chaque critère est donné à part. */
export function joins(a: Card, b: Card, same?: number): { score: number; why: Spot['why'] } {
  const why: Spot['why'] = [], w: number[] = [], put = (what: string, v: number) => { why.push({ what, ok: v >= 0.5, sure: +v.toFixed(2), by: 'mesuré' }); w.push(v) }; if (a.luma !== undefined && b.luma !== undefined) { const d = Math.abs(a.luma - b.luma); put(d < 0.08 ? 'lumière proche' : 'écart de lumière', Math.max(0, 1 - d / 0.25)) } if (a.warm !== undefined && b.warm !== undefined) { const d = Math.abs(a.warm - b.warm); put(d < 0.05 ? 'teinte proche' : 'écart de teinte', Math.max(0, 1 - d / 0.2)) }
  if (a.size && b.size) { const d = Math.abs(LADDER.indexOf(a.size.v) - LADDER.indexOf(b.size.v)); put(d ? 'échelle différente' : 'même échelle, risque de saute', d ? Math.min(1, 0.6 + d * 0.2) : 0.25) } if (a.look && b.look && a.look.v !== 'camera' && b.look.v !== 'camera') put(a.look.v !== b.look.v ? 'regards qui se répondent' : 'regards du même côté', a.look.v !== b.look.v ? 1 : 0.4)
  if (a.move && b.move) { const f = (m: Move) => m === 'fixe' ? 0 : 1, opp = [['panoramique-gauche', 'panoramique-droite'], ['avant', 'arriere'], ['panoramique-haut', 'panoramique-bas']].some(([x, y]) => a.move!.v === x && b.move!.v === y || a.move!.v === y && b.move!.v === x); put(opp ? 'mouvements opposés' : 'mouvements compatibles', opp ? 0.1 : f(a.move.v) === f(b.move.v) ? 0.9 : 0.6) }
  if (same !== undefined) { why.push({ what: 'même lieu ou même sujet', ok: same >= 0.5 ? true : null, sure: +same.toFixed(2), by: 'estimé' }); w.push(same, same) } return { score: w.length ? +(w.reduce((s, v) => s + v, 0) / w.length).toFixed(3) : 0, why }
}
