// Prises d'une même réplique, dites mot pour mot ou presque, et comparées critère par critère. Aucune note globale : le choix reste celui de l'utilisateur.
import type { Card } from './cards'
import { wordsOf } from './find'
import { fold } from './search'
import type { Media, Project, Word } from './types'

const key = (w: string) => fold(w).replace(/[^a-z0-9]/g, ''), HESITATE = /^(euh+|heu+|hum+|hmm+|bah|ben|uh+|um+|erm)$/
export interface TakeHit { media: string; from: number; to: number; text: string; /** Part des mots demandés, dans l'ordre. */ same: number; missing: string[]; words: Word[] }
/** Retrouve une réplique même quand un mot change d'une prise à l'autre. Alignement local, mot à mot. */
export function takesOf(p: Project, quote: string, o: { min?: number; media?: string[]; limit?: number } = {}): TakeHit[] {
  const q = quote.split(/\s+/).map(key).flatMap(k => k ? [k] : []), out: TakeHit[] = [], min = o.min ?? 0.6; if (!q.length) return out
  for (const m of Object.values(p.media)) {
    if (!m.transcript || o.media && !o.media.includes(m.id)) continue; const w = wordsOf(m), k = w.map(x => key(x.w)), n = q.length, L = k.length; if (!L) continue
    // Smith-Waterman : +2 pour un mot retrouvé, -1 pour un mot en trop ou en moins.
    const S = Array.from({ length: n + 1 }, () => new Int16Array(L + 1)); for (let i = 1; i <= n; i++) for (let j = 1; j <= L; j++) S[i][j] = Math.max(0, S[i - 1][j - 1] + (q[i - 1] === k[j - 1] ? 2 : -1), S[i - 1][j] - 1, S[i][j - 1] - 1)
    const used = new Uint8Array(L); for (let turn = 0; turn < 40; turn++) {
      let b = 0, bj = 0, bi = 0; for (let i = 1; i <= n; i++) for (let j = 1; j <= L; j++) if (S[i][j] > b && !used[j - 1]) { b = S[i][j]; bi = i; bj = j } if (b < n * 2 * min * 0.7) break
      let i = bi, j = bj, a = j; const got = new Set<number>(); while (i > 0 && j > 0 && S[i][j] > 0) { if (S[i][j] === S[i - 1][j - 1] + (q[i - 1] === k[j - 1] ? 2 : -1)) { if (q[i - 1] === k[j - 1]) got.add(i - 1); i--; j-- ; a = j } else if (S[i][j] === S[i - 1][j] - 1) i--; else { j--; a = j } }
      let clash = false; for (let x = a; x < bj; x++) { if (used[x]) clash = true; used[x] = 1 } const same = got.size / n; if (clash || same < min) { continue } const ws = w.slice(a, bj), l = ws[ws.length - 1]; if (l.t + l.d - ws[0].t > n * 1.6 + 6) continue
      out.push({ media: m.id, from: ws[0].t, to: +(l.t + l.d).toFixed(3), text: ws.map(x => x.w.trim()).join(' '), same: +same.toFixed(2), missing: q.filter((_, x) => !got.has(x)), words: ws })
    }
  }
  const order = new Map(Object.keys(p.media).map((k, i) => [k, i])); /* l'identifiant d'un rush est tiré au sort : à égalité, c'est l'ordre d'import qui compte */
  return out.sort((x, y) => y.same - x.same || order.get(x.media)! - order.get(y.media)! || x.from - y.from).slice(0, o.limit ?? 30)
}
const SMALL = new Set('les des une que qui est pas plus moi toi lui elle ils elles nous vous son ses mon mes ton tes sur dans avec pour par mais donc tout tous cette ces etait quand comme trouve cherche montre parle parler moment passage endroit'.split(' '))
/** Deux mots se valent : identiques, même racine, ou presque pareils quand la transcription a mal entendu. « jour » n'est pas « journaux ». */
export function sameWord(a: string, b: string): number {
  if (a === b) return 1; const n = Math.min(a.length, b.length), m = Math.max(a.length, b.length); if (n < 4) return 0; if (m - n <= 2 && (a.startsWith(b) || b.startsWith(a))) return 0.95; if (n >= 5 && m - n <= 4 && a.slice(0, n - 1) === b.slice(0, n - 1)) return 0.85; if (n < 5 || m - n > 2) return 0
  let row = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next } const d = row[b.length] / m; return d <= 0.25 ? 0.7 : 0
}
/** Mots d'une phrase, gardés avec elle : chercher vingt fois dans les mêmes rushes ne les relit pas vingt fois. */
const split = new WeakMap<object, string[]>(), wordsAt = (s: { text: string }) => { let k = split.get(s); if (!k) split.set(s, k = fold(s.text).split(/[^a-z0-9]+/).filter(Boolean)); return k }
export interface Heard { media: string; /** Rang du passage dans la transcription. */ i: number; from: number; to: number; text: string; /** 0 à 1. */ score: number; /** Mots de la demande absents de cette phrase. */ missing: string[] }
/** Phrases des rushes les plus proches d'une demande. Un mot rare compte plus qu'un mot courant, et l'ordre des mots départage. */
export function heard(p: Project, query: string, o: { media?: string[]; limit?: number } = {}): Heard[] {
  const raw = fold(query).split(/[^a-z0-9]+/).filter(x => x.length > 2), big = raw.filter(x => !SMALL.has(x)), q = [...new Set(big.length ? big : raw)]; if (!q.length) return []
  const near = q.map(() => new Map<string, number>()), all: { h: Heard; k: string[]; hit: { v: number; at: number }[] }[] = []; for (const m of Object.values(p.media)) if (m.transcript && (!o.media || o.media.includes(m.id))) m.transcript.segments.forEach((s, i) => { const k = wordsAt(s); all.push({ h: { media: m.id, i, from: s.t, to: s.t + s.d, text: s.text.trim(), score: 0, missing: [] }, k, hit: q.map((w, qi) => { let v = 0, at = -1; k.forEach((x, n) => { let e = near[qi].get(x); if (e === undefined) near[qi].set(x, e = sameWord(w, x)); if (e > v) { v = e; at = n } }); return { v, at } }) }) })
  // Un mot jamais prononcé, comme « trouve » dans la demande elle-même, ne doit pas écraser les autres.
  const seen = q.map((_, n) => all.filter(a => a.hit[n].v > 0).length), rare = seen.map(c => Math.log(1 + all.length / (0.5 + c))), low = Math.min(...rare.filter((_, n) => seen[n]), 9), W = rare.map((v, n) => seen[n] ? v : low * 0.25), sum = W.reduce((a, b) => a + b, 0) || 1, whole = fold(query).replace(/[^a-z0-9]+/g, ' ').trim()
  for (const a of all) { const got = a.hit.filter(x => x.v > 0), order = got.length > 1 ? got.slice(1).filter((x, n) => x.at > got[n].at).length / (got.length - 1) : 0; a.h.score = +Math.min(1, a.hit.reduce((s, x, n) => s + x.v * W[n], 0) / sum * 0.9 + order * 0.05 + (a.k.join(' ').includes(whole) ? 0.1 : 0)).toFixed(3) }
  for (const a of all) a.h.missing = q.filter((_, n) => !a.hit[n].v)
  return all.map(a => a.h).filter(h => h.score >= 0.4).sort((x, y) => y.score - x.score || x.from - y.from).slice(0, o.limit ?? 15)
}
export interface Compared { media: string; name: string; from: number; to: number; text: string; scores: { what: string; /** 0 à 1, ou vide si rien ne permet de le mesurer. */ v: number | null; note: string }[] }
/** Ondes au centième de seconde, 0 à 255 : assez pour juger niveau et silences. */
export function compareTakes(p: Project, l: TakeHit[], cards: Record<string, Card[]> = {}, peaks: (m: Media) => Uint8Array | undefined = () => undefined): Compared[] {
  return l.map(t => {
    const m = p.media[t.media], d = t.to - t.from, hes = t.words.filter(w => HESITATE.test(key(w.w))).length, rep = t.words.filter((w, i) => i && key(w.w) === key(t.words[i - 1].w) && key(w.w).length > 1).length, rate = t.words.length / Math.max(0.3, d), holes = t.words.slice(1).map((w, i) => ({ d: w.t - t.words[i].t - t.words[i].d, at: w.t })).filter(x => x.d > 0.45), c = (cards[t.media] ?? []).filter(c => c.to > t.from && c.from < t.to), avg = (f: (c: Card) => number | undefined) => { let s = 0, w = 0; for (const x of c) { const v = f(x), o = Math.min(t.to, x.to) - Math.max(t.from, x.from); if (v !== undefined) { s += v * o; w += o } } return w ? s / w : null }
    const S: Compared['scores'] = [{ what: 'Texte', v: t.same, note: t.missing.length ? `manque « ${t.missing.slice(0, 5).join(' ')} »` : 'mot pour mot' }, { what: 'Diction', v: Math.max(0, +(1 - (hes + rep) * 0.2).toFixed(2)), note: hes + rep ? `${hes ? `${hes} hésitation${hes > 1 ? 's' : ''}` : ''}${hes && rep ? ', ' : ''}${rep ? `${rep} mot${rep > 1 ? 's' : ''} répété${rep > 1 ? 's' : ''}` : ''}` : 'sans hésitation' }, { what: 'Débit', v: null, note: `${rate.toFixed(1).replace('.', ',')} mots par seconde, ${holes.length ? `${holes.length} pause${holes.length > 1 ? 's' : ''}, la plus longue de ${Math.max(...holes.map(h => h.d)).toFixed(1).replace('.', ',')} s` : 'sans pause'}` }]
    const pk = peaks(m); if (pk) { const a = [...pk.subarray(Math.floor(t.from * 100), Math.ceil(t.to * 100))].map(x => (x / 255) ** 2).sort((x, y) => x - y), loud = a[Math.floor(a.length * 0.9)] ?? 0, floor = a[Math.floor(a.length * 0.08)] ?? 0, top = a[a.length - 1] ?? 0, snr = 20 * Math.log10(Math.max(1e-4, loud) / Math.max(1e-4, floor)); S.push({ what: 'Son', v: +Math.max(0, Math.min(1, snr / 36) * (top >= 0.99 ? 0.5 : 1)).toFixed(2), note: `${Math.round(snr)} dB entre la voix et le fond${top >= 0.99 ? ', saturation probable' : ''}` }) } else S.push({ what: 'Son', v: null, note: 'pas encore mesuré' })
    const sharp = avg(x => x.sharp), steady = avg(x => x.steady), face = avg(x => x.faces ? x.faces.v ? 1 : 0 : undefined); if (m.kind === 'video') { S.push({ what: 'Netteté', v: sharp === null ? null : +Math.min(1, sharp * 2.5).toFixed(2), note: sharp === null ? 'rush pas encore lu' : sharp > 0.25 ? 'net' : 'détails doux, à vérifier à l’œil' }, { what: 'Tenue du cadre', v: steady === null ? null : +steady.toFixed(2), note: steady === null ? 'rush pas encore lu' : steady > 0.7 ? 'cadre tenu' : 'cadre mobile' }, { what: 'Visage', v: face === null ? null : +face.toFixed(2), note: face === null ? 'rush pas encore lu' : face > 0.6 ? 'visible' : face > 0.1 ? 'visible par moments' : 'pas trouvé' }) }
    return { media: t.media, name: m.name, from: +t.from.toFixed(2), to: +t.to.toFixed(2), text: t.text, scores: S }
  })
}
const WEIGH: Record<string, number> = { Son: 0.5, Diction: 0.25, Netteté: 0.15, 'Tenue du cadre': 0.1 }
export interface Ranked { hit: TakeHit; /** Propreté mesurée, de 0 à 1. */ clean: number; /** Écart entre la voix et le fond, tel qu'il s'affiche. */ sound?: string; /** Vide pour la prise retenue. */ why: string }
/** Range les prises d'une réplique : le texte d'abord, puis, à texte presque égal, la plus propre. Des mesures seulement : le jeu se juge à l'écoute. */
export function rankTakes(p: Project, l: TakeHit[], cards: Record<string, Card[]> = {}, peaks?: (m: Media) => Uint8Array | undefined): Ranked[] {
  const top = Math.max(0, ...l.map(t => t.same)), all = compareTakes(p, l, cards, peaks).map((c, i) => { const s = c.scores.filter(x => x.v !== null && WEIGH[x.what]), w = s.reduce((n, x) => n + WEIGH[x.what], 0), son = c.scores.find(x => x.what === 'Son' && x.v !== null); return { hit: l[i], near: l[i].same >= top - 0.05, clean: +(w ? s.reduce((n, x) => n + x.v! * WEIGH[x.what], 0) / w : 0).toFixed(3), son: son?.v ?? null, sound: son ? /^-?\d+ dB/.exec(son.note)?.[0] : undefined, i } })
  // Un écart infime ne départage rien : l'ordre des rushes décide, toujours le même.
  all.sort((x, y) => +y.near - +x.near || (x.near ? Math.round(y.clean * 20) - Math.round(x.clean * 20) : 0) || y.hit.same - x.hit.same || x.i - y.i); const a = all[0]
  return all.map((x, n) => ({ hit: x.hit, clean: x.clean, sound: x.sound, why: !n ? '' : !x.near ? `texte à ${Math.round(x.hit.same * 100)} % : « ${x.hit.text.slice(0, 60)} »` : a.son !== null && x.son !== null && a.son - x.son > 0.1 ? `même texte, son moins propre : ${x.sound} entre la voix et le fond, contre ${a.sound}` : a.clean - x.clean > 0.05 ? 'même texte, prise un peu moins propre' : 'même texte : à départager à l’écoute' }))
}
