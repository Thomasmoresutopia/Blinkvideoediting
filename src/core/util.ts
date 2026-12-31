import { isDraft, original } from 'immer'
import type { Anim, Clip, Ease, Grade, Key, Project, Timeline, Track, Transcript, Media, Word } from './types'

let n = 0
export const uid = (p: string) => p + (Date.now().toString(36).slice(-4) + (n++).toString(36) + Math.random().toString(36).slice(2, 5))
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t

function bez(p: [number, number, number, number], x: number) {
  const f = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3
  let lo = 0, hi = 1
  for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (f(p[0], p[2], m) < x) lo = m; else hi = m }
  return f(p[1], p[3], (lo + hi) / 2)
}
const EASES: Record<string, [number, number, number, number]> = { in: [0.5, 0, 0.9, 0.6], out: [0.1, 0.4, 0.4, 1], inout: [0.6, 0, 0.3, 1] }
export function ease(e: Ease | undefined, x: number): number {
  if (!e || e === 'linear') return x
  if (e === 'hold') return x >= 1 ? 1 : 0
  return bez(Array.isArray(e) ? e : EASES[e] ?? [0, 0, 1, 1], x)
}
const mix = (a: any, b: any, t: number): any =>
  typeof a === 'number' ? lerp(a, b, t)
    : Array.isArray(a) && Array.isArray(b) && a.length === b.length ? a.map((v, i) => mix(v, b[i], t))
      : typeof a === 'string' && /^#[0-9a-f]{6}$/i.test(a) && /^#[0-9a-f]{6}$/i.test(b) ? hex(mix(rgb(a), rgb(b), t))
        : t < 1 ? a : b
export const rgb = (h: string): number[] => { const s = h.replace('#', ''); const f = s.length === 3 ? s.split('').map(c => c + c).join('') : s; return [0, 2, 4].map(i => parseInt(f.slice(i, i + 2), 16) / 255) }
export const hex = (c: number[]) => '#' + c.slice(0, 3).map(v => Math.round(clamp(v) * 255).toString(16).padStart(2, '0')).join('')

export const isAnim = (v: any): v is { k: Key<any>[] } => !!v && typeof v === 'object' && Array.isArray(v.k)
/** Valeur d'un paramètre à l'image t. L'interpolation d'une clé vaut pour le segment qui la suit. */
export function at<T>(v: Anim<T> | undefined, t: number, def: T): T {
  if (v === undefined || v === null) return def
  if (!isAnim(v)) return v as T
  const k = v.k as Key<T>[]
  if (!k.length) return def
  if (t <= k[0].t) return k[0].v
  for (let i = 1; i < k.length; i++) if (t < k[i].t) {
    const a = k[i - 1], b = k[i]
    return mix(a.v, b.v, ease(a.e ?? 'inout', (t - a.t) / (b.t - a.t)))
  }
  return k[k.length - 1].v
}
export function maxOf(v: Anim | undefined, def: number) { return v === undefined ? def : isAnim(v) ? Math.max(...v.k.map(k => k.v)) : (v as number) }

export const fpsOf = (tl: Pick<Timeline, 'fps'>) => tl.fps[0] / tl.fps[1]
export const toSec = (tl: Timeline, f: number) => f * tl.fps[1] / tl.fps[0]
export const toFrame = (tl: Timeline, s: number) => Math.round(s * tl.fps[0] / tl.fps[1])
export const clipEnd = (c: Clip) => c.start + c.dur
const STATE = Symbol.for('immer-state')
/** Contenu actuel d'un brouillon, sans ses enveloppes : parcourir trois mille plans à travers elles coûte cent fois plus que de les lire. Réservé à la lecture : un objet pris ici ne se modifie pas, et ne suit pas les changements faits ensuite. */
export const bare = <T extends object>(x: T): T => { const s = (x as any)[STATE]; return s?.base_ ? s.copy_ ?? s.base_ : x }
/** Plans qui répondent à une condition, modifiables. Seuls ceux-là sont ouverts en écriture. */
export function pick(tl: Pick<Timeline, 'clips'>, ok: (c: Clip) => unknown): Clip[] { const r = bare(tl.clips); return Object.values(r).filter(ok).map(c => tl.clips[c.id]) }
const some = (tl: Timeline, ok: (c: Clip) => unknown): Clip | undefined => { const r = bare(tl.clips); for (const i in r) if (ok(r[i])) return tl.clips[i] }
export const duration = (tl: Timeline) => Object.values(bare(tl.clips)).reduce((m, c) => Math.max(m, clipEnd(c)), 0)
/** Temps de source parcouru par une vitesse variable, en images de montage : `c[f]` au début de l'image f. Une courbe se remplace, elle ne se modifie jamais sur place : le calcul est gardé avec elle. */
const ramps = new WeakMap<object, { c: Float64Array; first: number; last: number }>()
function rampOf(c: Clip) {
  const k = c.ramp!, key = isDraft(k) ? original(k)! : k; let r = ramps.get(key); const n = Math.max(c.dur, k.k[k.k.length - 1]?.t ?? 0) + 1
  if (!r || r.c.length < n + 1) { const o = new Float64Array(n + 64); for (let f = 0; f < o.length - 1; f++) o[f + 1] = o[f] + Math.max(0, at(k as Anim, f + 0.5, 1)); r = { c: o, first: Math.max(0, at(k as Anim, -1e9, 1)), last: Math.max(0, at(k as Anim, 1e9, 1)) }; ramps.set(key, r) }
  return r
}
/** Images de source (à la cadence du montage) entre le début du plan et l'image locale f, avant ou après lui compris. */
function travelled(c: Clip, f: number) { const r = rampOf(c), n = r.c.length - 1; if (f <= 0) return f * r.first; if (f >= n) return r.c[n] + (f - n) * r.last; const i = Math.floor(f); return r.c[i] + (r.c[i + 1] - r.c[i]) * (f - i) }
/** Vitesse du plan ; moyenne quand elle varie. */
export const speedOf = (c: Clip) => c.ramp ? Math.max(1e-4, travelled(c, c.dur) / c.dur) : c.speed ?? 1
/** Vitesse à une image du plan. */
export const speedAt = (c: Clip, f: number) => c.ramp ? Math.max(0, at(c.ramp as Anim, f, 1)) : c.speed ?? 1
/** Secondes de source entre le début du plan et l'image locale f, pour une vitesse positive. */
export const advance = (tl: Pick<Timeline, 'fps'>, c: Clip, f: number) => (c.ramp ? travelled(c, f) : f * speedOf(c)) * tl.fps[1] / tl.fps[0]
/** Image locale où passe l'instant source t : l'inverse d'`advance`. */
export function frameOf(tl: Pick<Timeline, 'fps'>, c: Clip, t: number): number {
  const d = (t - c.in) * tl.fps[0] / tl.fps[1]; if (!c.ramp) return d / (speedOf(c) || 1)
  let lo = -c.dur, hi = c.dur * 2; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (travelled(c, m) < d) lo = m; else hi = m } return hi
}
/** Plus grand nombre d'images tenant dans `sec` secondes de source. */
export function framesFor(tl: Pick<Timeline, 'fps'>, c: Clip, sec: number): number { const d = sec * tl.fps[0] / tl.fps[1]; if (!c.ramp) return speedOf(c) ? d / Math.abs(speedOf(c)) : Infinity; const r = rampOf(c); if (r.last <= 1e-6 && travelled(c, r.c.length) <= d) return Infinity; let lo = 0, hi = 1; while (travelled(c, hi) <= d && hi < 1e8) hi *= 2; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (travelled(c, m) <= d) lo = m; else hi = m } return lo }
/** Instant source (s) affiché par un plan à l'image locale f. À l'envers, `in` reste le début du passage utilisé. */
export function srcTime(tl: Timeline, c: Clip, f: number) {
  if (c.ramp) return c.in + advance(tl, c, f); const s = speedOf(c), d = toSec(tl, f)
  return s >= 0 ? c.in + d * s : c.in + (toSec(tl, c.dur - 1) - d) * -s
}
export const srcSpan = (tl: Timeline, c: Clip) => toSec(tl, c.dur) * Math.abs(speedOf(c))
export const tracksOf = (tl: Timeline, k?: Track['kind']) => k ? tl.tracks.filter(t => t.kind === k) : tl.tracks
export const clipsOn = (tl: Timeline, track: string) => Object.values(bare(tl.clips)).filter(c => c.track === track).sort((a, b) => a.start - b.start).map(c => tl.clips[c.id])
/** Plans d'une piste, dans l'ordre. Le calcul est gardé tant que la timeline ne change pas : réservé à la lecture d'un état validé, jamais à un brouillon en cours de modification. */
const laneCache = new WeakMap<object, { byTrack: Map<string, Clip[]>; end: number; groups: Map<string, Clip[]>; nests: Set<string>; media: Set<string>; grades: Set<Grade>; shots?: Clip[]; numbers?: Map<string, number> }>()
function lanes(tl: Timeline) {
  let l = laneCache.get(tl.clips); if (l) return l
  l = { byTrack: new Map(), end: 0, groups: new Map(), nests: new Set(), media: new Set(), grades: new Set() }
  const push = (m: Map<string, Clip[]>, k: string, c: Clip) => { const a = m.get(k); if (a) a.push(c); else m.set(k, [c]) }
  for (const c of Object.values(tl.clips)) { push(l.byTrack, c.track, c); if (c.link) push(l.groups, c.link, c); if (clipEnd(c) > l.end) l.end = clipEnd(c); if (c.nest) l.nests.add(c.nest); if (c.media) l.media.add(c.media); if (c.grade) l.grades.add(c.grade) }
  for (const a of l.byTrack.values()) a.sort((x, y) => x.start - y.start)
  laneCache.set(tl.clips, l); return l
}
const NONE: Clip[] = []
export const lane = (tl: Timeline, track: string): Clip[] => lanes(tl).byTrack.get(track) ?? NONE
/** Sous-montages, médias et étalonnages posés dans une timeline, chacun une fois. État validé seulement, comme `lane`. */
export const nestsOf = (tl: Timeline) => lanes(tl).nests, mediaOf = (tl: Timeline) => lanes(tl).media, gradesOf = (tl: Timeline) => lanes(tl).grades
export const lastFrame = (tl: Timeline) => lanes(tl).end
/** Plans liés entre eux, le plan lui-même compris. */
export const group = (tl: Timeline, c: Clip): Clip[] => c.link ? lanes(tl).groups.get(c.link) ?? [c] : [c]
/** Rang du dernier plan qui commence à f ou avant, -1 s'il n'y en a pas. */
export function rankAt(cs: Clip[], f: number) { let lo = 0, hi = cs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (cs[m].start <= f) lo = m + 1; else hi = m } return lo - 1 }
/** Plans d'une piste qui touchent [from, to[. */
export function laneBetween(tl: Timeline, track: string, from: number, to: number): Clip[] { const cs = lane(tl, track); let a = Math.max(0, rankAt(cs, from)); if (cs[a] && clipEnd(cs[a]) <= from) a++; const b = rankAt(cs, to - 1); return b < a ? NONE : cs.slice(a, b + 1) }
export const active = (p: Project) => p.timelines[p.active]
/** Plans du film dans l'ordre où ils se numérotent : « plan 12 » désigne le même pour la voix, l'agent et la timeline. */
export function shots(tl: Timeline): Clip[] { const c = lanes(tl); return c.shots ??= tl.tracks.filter(t => t.kind === 'video').flatMap((t, i) => (c.byTrack.get(t.id) ?? NONE).filter(x => x.kind === 'media' || x.kind === 'nest').map(x => [x, i] as const)).sort((a, b) => a[0].start - b[0].start || a[1] - b[1]).map(x => x[0]) }
export const shotNo = (tl: Timeline, id: string): number => { const c = lanes(tl); c.numbers ??= new Map(shots(tl).map((x, i) => [x.id, i + 1])); return c.numbers.get(id) ?? 0 }
const nearby = (tl: Timeline, c: Clip, ok: (o: Clip, t: Clip) => boolean) => { const t = bare(c); return some(tl, o => o.track === t.track && o.id !== t.id && ok(o, t)) }
export const prevClip = (tl: Timeline, c: Clip) => nearby(tl, c, (o, t) => clipEnd(o) === t.start)
export const nextClip = (tl: Timeline, c: Clip) => nearby(tl, c, (o, t) => o.start === clipEnd(t))

export function tc(tl: Pick<Timeline, 'fps'>, f: number) {
  const r = Math.round(fpsOf(tl)), a = Math.max(0, Math.round(f)), p = (x: number) => String(x).padStart(2, '0')
  return `${p(Math.floor(a / r / 3600))}:${p(Math.floor(a / r / 60) % 60)}:${p(Math.floor(a / r) % 60)}:${p(a % r)}`
}
/** Accepte des images (nombre entier), "12.5s", ou un timecode "HH:MM:SS:II" / "MM:SS". */
export function parseTime(tl: Timeline, v: number | string): number {
  if (typeof v === 'number') return Math.round(v)
  const s = v.trim(), r = Math.round(fpsOf(tl))
  if (/^-?[\d.]+s$/.test(s)) return toFrame(tl, parseFloat(s))
  if (/^-?\d+f?$/.test(s)) return parseInt(s)
  const p = s.split(/[:;]/).map(Number)
  if (p.some(isNaN)) throw new Error(`Temps illisible : « ${v} ». Utilisez des images (120), des secondes ("4.5s") ou un timecode ("00:00:04:12").`)
  if (p.length === 4) return ((p[0] * 60 + p[1]) * 60 + p[2]) * r + p[3]
  if (p.length === 3) return toFrame(tl, (p[0] * 60 + p[1]) * 60 + p[2])
  if (p.length === 2) return toFrame(tl, p[0] * 60 + p[1])
  return toFrame(tl, p[0])
}
export const mul3 = (a: number[], b: number[]) => [0, 1, 2].flatMap(r => [0, 1, 2].map(c => a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]))
export function inv3(m: number[]) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = a * A + b * B + c * C || 1e-12
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(v => v / D)
}
export const app3 = (m: number[], x: number, y: number): [number, number] => { const w = m[6] * x + m[7] * y + m[8] || 1e-9; return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w] }

/** Mots prononcés dans un plan. Le repère est pris près de l'attaque : la reconnaissance étire souvent la fin d'un mot sur le silence qui suit. */
export function wordsIn(tl: Timeline, m: Media, c: Clip): Word[] {
  if (!m.transcript) return []
  const ws = flatWords(m.transcript), a = c.in, b = a + srcSpan(tl, c), out: Word[] = []; let lo = 0, hi = ws.length
  while (lo < hi) { const k = (lo + hi) >> 1; if (ws[k].t < a - 0.2) lo = k + 1; else hi = k }
  for (let i = lo; i < ws.length && ws[i].t < b; i++) { const x = ws[i].t + Math.min(ws[i].d / 2, 0.15); if (x >= a && x < b) out.push(ws[i]) }
  return out
}
/** Tous les mots d'une transcription, rangés une fois pour toutes : un entretien d'une heure en compte neuf mille, et un film s'en sert des centaines de fois. */
const flat = new WeakMap<object, Word[]>()
function flatWords(t: Transcript): Word[] { const k = isDraft(t) ? original(t)! : t; let w = flat.get(k); if (!w) flat.set(k, w = k.segments.flatMap(s => s.words).sort((x, y) => x.t - y.t)); return w }
