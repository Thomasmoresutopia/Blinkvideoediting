// Postproduction : son enregistré à part, plusieurs caméras. Les mêmes gestes servent à la voix, à l'interface et à l'agent.
import type { Angle, Clip, Media, Multicam, Project, Role, Timeline, Track } from './types'
import * as ops from './ops'
import { advance, clipEnd, clipsOn, duration, fpsOf, speedOf, srcSpan, toSec, uid } from './util'

/** Passage du son enregistré à part qui répond à ce passage du rush, s'il le couvre. */
export function soundFor(p: Project, m: Media, inn: number, span: number): { media: Media; in: number } | null {
  const s = m.sync, a = s && p.media[s.media]; if (!a) return null; const x = inn * (1 + (s.drift ?? 0)) + s.offset
  return x >= -0.02 && x + span <= a.duration + 0.05 ? { media: a, in: Math.max(0, x) } : null
}
/** Passe les plans d'un rush sur son son enregistré à part, ou les rend au son de la caméra. */
export function applySync(p: Project, m: Media, before?: string): { done: number; short: number } {
  let done = 0, short = 0
  for (const tl of Object.values(p.timelines)) for (const v of Object.values(tl.clips)) {
    if (v.media !== m.id || ops.getTrack(tl, v.track).kind !== 'video' || !v.link) continue
    for (const x of ops.linked(tl, v)) {
      if (ops.getTrack(tl, x.track).kind !== 'audio' || x.media !== m.id && x.media !== before) continue
      // Une coupe en J ou en L a décalé le son : son début se lit par rapport à celui de l'image.
      const inn = v.ramp ? v.in + advance(tl, v, x.start - v.start) : v.in + toSec(tl, x.start - v.start) * speedOf(v), q = m.sync && soundFor(p, m, inn, srcSpan(tl, x))
      if (q) { x.media = q.media.id; x.in = q.in; done++ } else { if (m.sync) short++; if (x.media !== m.id && m.hasAudio) { x.media = m.id; x.in = Math.max(0, inn) } }
    }
  }
  return { done, short }
}

/** Instant de la scène au début du plan. */
export const sceneTime = (mc: Multicam, c: Clip): number => { const a = mc.angles.find(a => a.media === c.media); return a ? a.at + c.in / (1 + (a.drift ?? 0)) : NaN }
const inAt = (a: Angle, t: number) => (t - a.at) * (1 + (a.drift ?? 0))
export function angleOf(mc: Multicam, k: string | number): Angle {
  const n = typeof k === 'number' ? k : /^\d+$/.test(k.trim()) ? +k : 0, s = String(k).toLowerCase()
  return (n ? mc.angles[n - 1] : mc.angles.find(a => a.media === k || a.label.toLowerCase() === s) ?? mc.angles.find(a => a.label.toLowerCase().includes(s))) ?? ops.err(`Caméra introuvable : ${k}. Caméras : ${mc.angles.map((a, i) => `${i + 1} (${a.label})`).join(', ')}.`)
}
export const multicamOf = (p: Project, c: Clip): Multicam => (c.cam && p.multicams?.[c.cam]) || ops.err(`${c.name} ne vient pas d'une scène à plusieurs caméras.`)
const covers = (p: Project, a: Angle, t: number, span: number, slack: number) => { const x = inAt(a, t); return x >= -slack && x + span <= p.media[a.media].duration + slack }
/** Montre un autre angle au même instant. Le son ne change pas : il vient de la scène entière. */
export function showAngle(p: Project, tl: Timeline, c: Clip, a: Angle): boolean {
  if (c.media === a.media) return false; const mc = multicamOf(p, c), t = sceneTime(mc, c), slack = 1.5 / fpsOf(tl)
  if (!covers(p, a, t, srcSpan(tl, c), slack)) ops.err(`${a.label} ne filmait pas pendant tout ce plan.`)
  // Chaque caméra garde son cadre et son étalonnage : ceux du plan le plus proche qui montre déjà cet angle.
  const twin = Object.values(tl.clips).filter(o => o.cam === c.cam && o.media === a.media && o.id !== c.id && ops.getTrack(tl, o.track).kind === 'video').sort((x, y) => Math.abs(x.start - c.start) - Math.abs(y.start - c.start))[0]
  c.media = a.media; c.in = Math.max(0, inAt(a, t)); c.name = a.label; delete c.graph; delete c.mask; delete c.follow; if (c.fx) c.fx = c.fx.filter(e => !e.mask)
  if (twin) for (const k of ['grade', 'tf'] as const) if (twin[k]) (c as any)[k] = JSON.parse(JSON.stringify(twin[k])); else delete c[k]
  return true
}
/** Recolle deux plans que plus rien ne distingue : même caméra, à la suite dans la source. */
function heal(tl: Timeline, cam: string, from: number, to: number) {
  for (const t of tl.tracks.filter(t => t.kind === 'video')) {
    let a: Clip | undefined; for (const b of clipsOn(tl, t.id)) {
      if (a && a.cam === cam && b.cam === cam && a.media === b.media && clipEnd(a) === b.start && b.start >= from && b.start <= to && !b.tin && speedOf(a) === speedOf(b) && Math.abs(a.in + srcSpan(tl, a) - b.in) < 0.6 / fpsOf(tl)) {
        const sa = ops.linked(tl, a).filter(x => x !== a), sb = ops.linked(tl, b).filter(x => x !== b), pair = sb.map(y => sa.find(x => x.track === y.track && x.media === y.media && clipEnd(x) === y.start))
        if (pair.every(Boolean)) { sb.forEach((y, i) => { const x = pair[i]!; x.dur += y.dur; if (y.audio?.fadeOut) (x.audio ??= {}).fadeOut = y.audio.fadeOut; delete tl.clips[y.id] }); a.dur += b.dur; if (b.tout) a.tout = b.tout; delete tl.clips[b.id]; continue }
      } a = b
    }
  }
}
export function cutScene(p: Project, tl: Timeline, cuts: { at: number; angle: string | number }[]): { clips: Clip[]; shown: number; missing: number } {
  const l = [...cuts].sort((a, b) => a.at - b.at), vids = new Set(tl.tracks.filter(t => t.kind === 'video' && !t.lock).map(t => t.id)), on = (f: number) => Object.values(tl.clips).filter(c => c.cam && vids.has(c.track) && c.start <= f && clipEnd(c) > f), first = on(l[0].at)[0] ?? Object.values(tl.clips).filter(c => c.cam && vids.has(c.track) && c.start > l[0].at).sort((a, b) => a.start - b.start)[0] ?? ops.err('Pas de scène à plusieurs caméras à cet endroit.')
  const cam = first.cam!, mc = multicamOf(p, first); let end = clipEnd(first); for (;;) { const n = on(end).find(c => c.cam === cam); if (!n) break; end = clipEnd(n) }
  let missing = 0, shown = 0; const seen = new Set<string>()
  l.forEach((q, i) => {
    const a = angleOf(mc, q.angle), x = Math.max(q.at, first.start), y = Math.min(end, l[i + 1]?.at ?? end); if (y <= x) return
    for (const f of [x, y]) for (const c of on(f)) if (c.cam === cam && c.start < f) ops.splitAt(tl, f, [c.id])
    // Une caméra partie plus tard ou coupée plus tôt ne montre que ce qu'elle a filmé.
    for (const c of Object.values(tl.clips)) if (c.cam === cam && vids.has(c.track) && c.start >= x && c.start < y) for (const t of [a.at, a.at + p.media[a.media].duration / (1 + (a.drift ?? 0))]) { const f = c.start + Math[t === a.at ? 'ceil' : 'floor']((t - sceneTime(mc, c)) / speedOf(c) * fpsOf(tl)); if (f > c.start && f < clipEnd(c)) ops.splitAt(tl, f, [c.id]) }
    for (const c of Object.values(tl.clips)) if (c.cam === cam && vids.has(c.track) && c.start >= x && c.start < y) { try { showAngle(p, tl, c, a); shown++ } catch { missing++ } seen.add(c.track) }
  })
  heal(tl, cam, l[0].at, end); return { clips: Object.values(tl.clips).filter(c => c.cam === cam && seen.has(c.track)).sort((a, b) => a.start - b.start), shown, missing }
}
/** Pose la scène dans la timeline : la première caméra partout où elle filmait, une autre là où elle manque. */
export function placeScene(p: Project, tl: Timeline, mc: Multicam, at?: number): Clip[] {
  const end = (a: Angle) => a.at + p.media[a.media].duration / (1 + (a.drift ?? 0)), snd = mc.sound && p.media[mc.sound.media], T0 = Math.max(Math.min(...mc.angles.map(a => a.at)), snd ? mc.sound!.at : -Infinity), T1 = Math.min(Math.max(...mc.angles.map(end)), snd ? mc.sound!.at + snd.duration : Infinity), fps = fpsOf(tl), N = Math.floor((T1 - T0) * fps + 1e-3); if (N < 1) ops.err('Ces prises n’ont aucun moment en commun avec le son.')
  const s0 = at ?? duration(tl), V = tl.tracks.find(t => t.kind === 'video' && !t.lock) ?? ops.addTrack(tl, 'video'), A = tl.tracks.find(t => t.kind === 'audio' && !t.lock && ops.isFree(tl, t.id, s0, s0 + N)) ?? ops.addTrack(tl, 'audio')
  // Bornes où une caméra commence ou s'arrête.
  const edges = [...new Set([0, N, ...mc.angles.flatMap(a => [Math.ceil((a.at - T0) * fps - 1e-3), Math.floor((end(a) - T0) * fps + 1e-3)])])].filter(f => f >= 0 && f <= N).sort((a, b) => a - b), out: Clip[] = []; let run: { a: Angle; from: number; to: number } | null = null
  const flush = () => { if (!run) return; const len = run.to - run.from, t = T0 + run.from / fps, link = uid('l'), v: Clip = { ...ops.mediaClip(p.media[run.a.media], V.id, s0 + run.from, len, Math.max(0, inAt(run.a, t)), run.a.label), cam: mc.id }, set = [v]; ops.limitToSource(p, tl, v); const m = snd ?? (p.media[run.a.media].hasAudio ? p.media[run.a.media] : undefined); if (m) { v.link = link; set.push({ ...ops.mediaClip(m, A.id, v.start, v.dur, snd ? Math.max(0, t - mc.sound!.at) : v.in, snd ? undefined : run.a.label), link }); ops.limitToSource(p, tl, set[1]) } ops.place(tl, set, 'overwrite'); out.push(...set); run = null }
  for (let i = 0; i + 1 < edges.length; i++) { const [x, y] = [edges[i], edges[i + 1]], t = T0 + x / fps, a: Angle | undefined = mc.angles.find(a => covers(p, a, t, (y - x) / fps, 1 / fps)); if (a && run && (run as any).a === a) { (run as any).to = y; continue } flush(); if (a) run = { a, from: x, to: y } } flush(); return out
}
/** Qui parle ? `levels` : niveau en dB de chaque caméra (ou de son micro), `rate` valeurs par seconde. Rend les coupes : la suite d'angles la moins changeante qui montre celui qui parle. */
export function chooseAngles(levels: ArrayLike<number>[], rate: number, o: { min?: number; wide?: number } = {}): { t: number; angle: number }[] {
  const K = levels.length, n = Math.min(...levels.map(l => l.length)); if (K < 2 || n < 1) return [{ t: 0, angle: 0 }]; const min = Math.max(1, Math.round((o.min ?? 2.5) * rate)), wide = o.wide ?? -1
  // Chaque micro a son propre fond : on juge ce qui le dépasse.
  const rel = levels.map((l, k) => { const r = Math.max(1, Math.round(rate * 0.3)), s = new Float32Array(n); for (let i = 0; i < n; i++) { let e = 0, c = 0; for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) { e += 10 ** (l[j] / 10); c++ } s[i] = 10 * Math.log10(e / c + 1e-9) } const q = Float32Array.from(s).sort(), lo = q[Math.floor(n * 0.15)], hi = q[Math.floor(n * 0.95)]; return k === wide ? s.fill(-99) : s.map(v => (v - lo) / Math.max(6, hi - lo)) })
  const cost = Array.from({ length: K }, () => new Float32Array(n)); for (let i = 0; i < n; i++) { const o2 = rel.map((r, k) => [r[i], k]).sort((a, b) => b[0] - a[0]), clear = o2[0][0] > 0.35 && o2[0][0] - o2[1][0] > 0.18; for (let k = 0; k < K; k++) cost[k][i] = clear ? k === o2[0][1] ? 0 : k === wide ? 0.6 : 1 : k === wide ? 0 : 0.25 }
  const swap = min * 0.55, best = Array.from({ length: K }, (_, k) => cost[k][0]), from = Array.from({ length: K }, () => new Int16Array(n)); for (let i = 1; i < n; i++) { let m = 0; for (let k = 1; k < K; k++) if (best[k] < best[m]) m = k; const b = best[m]; for (let k = 0; k < K; k++) { const jump = b + swap < best[k]; from[k][i] = jump ? m : k; best[k] = (jump ? b + swap : best[k]) + cost[k][i] } }
  let k = best.indexOf(Math.min(...best)); const path = new Int16Array(n); for (let i = n - 1; i >= 0; i--) { path[i] = k; if (i) k = from[k][i] }
  const runs: { t: number; angle: number }[] = []; for (let i = 0; i < n; i++) if (!i || path[i] !== path[i - 1]) runs.push({ t: i, angle: path[i] })
  for (let i = 0; i < runs.length && runs.length > 1;) { const len = (runs[i + 1]?.t ?? n) - runs[i].t; if (len >= min) { i++; continue } if (i) runs.splice(i, 1); else runs.splice(0, 1, ...[]), runs[0].t = 0; for (let j = 1; j < runs.length; j++) if (runs[j].angle === runs[j - 1].angle) runs.splice(j--, 1); i = 0 }
  return runs.map(r => ({ t: r.t / rate, angle: r.angle }))
}

/** Fin d'une prise arrêtée par « stop » : le dernier mot part avec le silence qui le précède. */
export function tailCut(x: Float32Array, rate: number): number {
  const h = Math.round(rate / 100), n = Math.floor(x.length / h), e = new Float32Array(n); for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < h; k++) s += x[i * h + k] ** 2; e[i] = 10 * Math.log10(s / h + 1e-10) }
  const o = Float32Array.from(e).sort(), top = o[Math.floor(n * 0.95)] ?? -99, floor = o[Math.floor(n * 0.05)] ?? -99, th = Math.max(floor + (top - floor) * 0.3, top - 38); let i = n - 1; while (i >= 0 && e[i] < th) i--
  const end = i; for (let quiet = 0; i >= 0; i--) { quiet = e[i] < th ? quiet + 1 : 0; if (quiet >= 9) { const burst = end - i - quiet; if (burst > 95) return x.length; let b = i; while (b > 0 && e[b - 1] < th) b--; return Math.min(x.length, Math.max(0, Math.min(i + quiet - 3, b + 25)) * h) } if (end - i > 110) return x.length } return 0
}

const NAMED: [RegExp, Role][] = [[/musi|music|score|chanson|\bbo\b/i, 'musique'], [/ambi|atmos|\bfond/i, 'ambiance'], [/bruit|sfx|\bfx\b|foley|effet/i, 'effets'], [/voix|voice|dialog|parole|doublage|perche|micro|\bvo\b|narrat/i, 'dialogue']]
/** Ce que porte une piste son : son étiquette, sinon son nom, sinon ce qu'elle contient. */
export function roleOf(p: Project, tl: Timeline, t: Track): Role {
  if (t.role) return t.role; const n = NAMED.find(([r]) => r.test(t.name)); if (n) return n[1]
  const w: Record<Role, number> = { dialogue: 0, musique: 0, effets: 0, ambiance: 0 }
  for (const c of clipsOn(tl, t.id)) { const m = p.media[c.media ?? '']; if (!m) continue; const k = NAMED.find(([r]) => r.test(m.name))?.[1]; w[c.link || m.transcript?.segments.length || m.take ? 'dialogue' : k ?? (ops.isBed(tl, c) && m.duration > 40 ? 'musique' : 'effets')] += c.dur }
  return (Object.keys(w) as Role[]).reduce((a, b) => w[b] > w[a] ? b : a)
}
