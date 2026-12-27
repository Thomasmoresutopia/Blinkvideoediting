// Reprendre un montage fait ailleurs : EDL CMX 3600, FCPXML (Final Cut, Resolve), XML de Premiere et Final Cut 7, OpenTimelineIO.
// Chaque format devient la même liste de morceaux, que l'application relie ensuite aux rushes.
import type { Media, Role } from './types'

export interface Source { /** Chemin d'origine, ou seulement un nom. */ path: string; name: string; reel?: string; /** Début du fichier sur sa propre horloge, si le format le dit. */ tc?: number; duration?: number; kind?: 'video' | 'audio' | 'image' }
export interface Piece { src?: string; name: string; start: number; dur: number; /** Secondes, sur l'horloge de la source. */ in: number; speed: number; on: boolean; gain?: number; title?: string; tin?: { type: string; dur: number }; tout?: { type: string; dur: number }; tf?: { x?: number; y?: number; scale?: number; rot?: number; opacity?: number } }
export interface Lane { kind: 'video' | 'audio'; name?: string; role?: Role; pieces: Piece[] }
export interface Conform { format: string; name: string; fps: [number, number]; width?: number; height?: number; sources: Record<string, Source>; lanes: Lane[]; markers: { t: number; text: string }[]; /** Ce que le fichier contenait et que l'on ne sait pas reprendre. */ lost: string[] }

// ——— XML, juste ce qu'il en faut
export interface Node { tag: string; at: Record<string, string>; kids: Node[]; text: string }
const plain = (s: string) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[n] ?? m)
export function xml(s: string): Node {
  const root: Node = { tag: '', at: {}, kids: [], text: '' }, up: Node[] = [root], re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?[^>]*>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g; let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    const top = up[up.length - 1]; if (m[1] !== undefined) top.text += m[1]; else if (m[6] !== undefined) top.text += plain(m[6]); else if (m[3]) {
      if (m[2]) { if (up.length > 1) up.pop(); continue } const n: Node = { tag: m[3], at: {}, kids: [], text: '' }; for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) n.at[a[1]] = plain(a[2] ?? a[3]); top.kids.push(n); if (!m[5]) up.push(n)
    }
  } return root
}
const kid = (n: Node | undefined, ...p: string[]): Node | undefined => p.reduce<Node | undefined>((q, t) => q?.kids.find(k => k.tag === t), n), txt = (n: Node | undefined, ...p: string[]) => kid(n, ...p)?.text.trim() ?? '', deep = (n: Node, t: string): Node[] => n.kids.flatMap(k => [...(k.tag === t ? [k] : []), ...deep(k, t)])
const unurl = (u: string) => { let p = u; if (/^file:/i.test(u)) { p = u.replace(/^file:\/\/(localhost)?/i, ''); try { p = decodeURIComponent(p) } catch { /* déjà en clair */ } p = p.replace(/^\/([a-z]):/i, '$1:') } return p }, base = (p: string) => p.split(/[\\/]/).pop() ?? p
/** Cadence arrondie et sa version américaine : 23,976 et non 24. */
const rate = (n: number, ntsc: boolean): [number, number] => ntsc ? [n * 1000, 1001] : [n, 1]
export const nice = (f: number): [number, number] => { const r = Math.round(f); return Math.abs(f - r) < 0.004 ? [r, 1] : Math.abs(f - r / 1.001) < 0.01 ? [r * 1000, 1001] : [Math.round(f * 1000), 1000] }
const WIPE = (n: string) => /dissolve|fondu|enchain|cross/i.test(n) && !/dip|black|noir|white|blanc/i.test(n) ? 'dissolve' : /dip|black|noir|white|blanc|fade/i.test(n) ? /white|blanc/i.test(n) ? 'dip-white' : 'dip' : /wipe|volet/i.test(n) ? 'wipe' : 'dissolve'

/** Un fondu commence avant la coupe ; chez nous il est centré sur elle. */
const add = (c: Conform, kind: Lane['kind'], i: number, p: Piece, name?: string) => { const l = c.lanes.filter(l => l.kind === kind); let t = l[i]; for (let k = l.length; k <= i; k++) c.lanes.push(t = { kind, pieces: [] }); if (name) t.name ??= name; t.pieces.push(p) }
const blank = (format: string, name: string, fps: [number, number]): Conform => ({ format, name, fps, sources: {}, lanes: [], markers: [], lost: [] })

export function fromEdl(s: string, fps: [number, number]): Conform {
  const c = blank('EDL', s.match(/^TITLE:\s*(.*)$/m)?.[1].trim() || 'Montage', fps), r = Math.round(fps[0] / fps[1]), T = (t: string) => { const [h, m, x, f] = t.split(/[:;.]/).map(Number), n = ((h * 60 + m) * 60 + x) * r + f; if (!/;/.test(t)) return n; const M = h * 60 + m; return n - Math.round(r / 15) * (M - Math.floor(M / 10)) }, sec = (f: number) => f * fps[1] / fps[0]
  interface Ev { id: string; reel: string; ch: string; kind: string; d: number; src: [number, number]; rec: [number, number]; from?: string; to?: string; file?: string; speed?: number; note?: string }
  const evs: Ev[] = []; let group: Ev[] = []
  for (const l of s.split(/\r?\n/)) {
    const m = l.match(/^\s*(\d{1,6})\s+(\S+)\s+(\S+)\s+(C|D|W\d+|K\s?[BO]?)\s*(\d+)?\s+(\d\d[:;.]\d\d[:;.]\d\d[:;.]\d\d)\s+(\S+)\s+(\S+)\s+(\S+)/); if (m) { const e: Ev = { id: m[1], reel: m[2], ch: m[3].toUpperCase(), kind: m[4][0], d: +(m[5] ?? 0), src: [T(m[6]), T(m[7])], rec: [T(m[8]), T(m[9])] }; if (group[0]?.id !== e.id) group = []; group.push(e); evs.push(e); continue }
    const e = group[group.length - 1]; if (!e) continue; let q
    if ((q = l.match(/^\*?\s*FROM CLIP NAME:\s*(.+)$/i))) { if (group.length > 1) group[0].from ??= q[1].trim(); else e.from = q[1].trim() } else if ((q = l.match(/^\*?\s*TO CLIP NAME:\s*(.+)$/i))) e.to = q[1].trim(); else if ((q = l.match(/^\*?\s*(?:SOURCE FILE|FROM FILE|FROM CLIP):\s*(.+)$/i))) e.file = q[1].trim(); else if ((q = l.match(/^M2\s+(\S+)\s+(-?[\d.]+)/i))) { const t = group.find(x => x.reel === q![1]) ?? e; t.speed = +q[2] / (fps[0] / fps[1]) } else if (/^\*?\s*(?:ASC_|SUPER|KEY)/i.test(l)) c.lost.push(l.trim().replace(/^\*\s*/, '').slice(0, 60))
  }
  if (!evs.length) throw new Error('Aucun événement dans cette EDL.'); const lo = Math.min(...evs.map(e => e.rec[0])), hour = Math.floor(lo / r / 3600) * 3600 * r, zero = lo - hour < 60 * r ? hour : lo
  const half = new Map<Ev, number>(); evs.forEach((e, i) => { if (e.kind !== 'C' && e.d) { half.set(e, e.d >> 1); void i } })
  const lanesOf = (ch: string): [Lane['kind'], number][] => ch === 'B' ? [['video', 0], ['audio', 0]] : ch.split('/').flatMap<[Lane['kind'], number]>(x => /^V/.test(x) ? [['video', +(x.slice(1) || 1) - 1]] : /^AA/.test(x) ? [['audio', 0], ['audio', 1]] : /^A/.test(x) ? [['audio', +(x.slice(1) || 1) - 1]] : [])
  for (const [i, e] of evs.entries()) {
    if (e.rec[1] <= e.rec[0] || /^BLK?$|^BLACK$/i.test(e.reel)) continue; const h = half.get(e) ?? 0, chs = lanesOf(e.ch), after = evs.slice(i + 1).find(o => o.kind !== 'C' && o.rec[0] === e.rec[1] && lanesOf(o.ch).some(x => chs.some(y => y.join() === x.join())) && evs.some(p => p.id === o.id && p !== o && !/^BLK?$/i.test(p.reel))), tail = after ? half.get(after) ?? 0 : 0
    const name = (e.kind !== 'C' ? e.to ?? e.from : e.from) ?? e.reel, key = (e.file ?? name) + '|' + e.reel, black = e.kind !== 'C' && evs.some(p => p.id === e.id && p !== e && /^BLK?$/i.test(p.reel)), h2 = black ? 0 : h, speed = e.speed ?? 1, start = e.rec[0] - zero + h2
    c.sources[key] ??= { path: e.file ?? name, name: base(e.file ?? name), reel: e.reel }; const p: Piece = { src: key, name, start, dur: e.rec[1] - zero + tail - start, in: speed < 0 ? sec(Math.min(...e.src)) : sec(e.src[0]) + sec(h2) * speed, speed, on: true, ...(e.kind !== 'C' && e.d ? { tin: { type: e.kind === 'W' ? 'wipe' : 'dissolve', dur: e.d } } : {}) }
    for (const [k, n] of chs) add(c, k, n, { ...p })
  } return c
}

export function fromFcpxml(s: string): Conform {
  const x = xml(s), R = kid(x, 'fcpxml', 'resources'), seq = deep(x, 'sequence')[0]; if (!seq) throw new Error('Ce FCPXML ne contient pas de montage.')
  const time = (t?: string) => { if (!t) return 0; const [a, b] = t.replace(/s$/, '').split('/').map(Number); return a / (b || 1) }, res = new Map((R?.kids ?? []).map(n => [n.at.id, n])), F = res.get(seq.at.format), fd = F?.at.frameDuration?.replace(/s$/, '').split('/').map(Number), named = +(F?.at.name?.match(/p(\d{4})$/)?.[1] ?? 0) / 100, c = blank('FCPXML', deep(x, 'project')[0]?.at.name ?? 'Montage', fd?.length === 2 ? nice(fd[1] / fd[0]) : nice(named || 25)); if (F?.at.width) { c.width = +F.at.width; c.height = +F.at.height }
  const fps = c.fps[0] / c.fps[1], fr = (t: number) => Math.round(t * fps), up: Piece[][] = [], down: Piece[][] = [], mains: Piece[] = [], snd: Piece[] = [], CLIPS = new Set(['asset-clip', 'clip', 'video', 'audio', 'title', 'ref-clip', 'sync-clip', 'mc-clip', 'audition', 'gap'])
  const source = (ref?: string): Node | undefined => { const a = ref ? res.get(ref) : undefined; if (!a) return; if (a.tag === 'asset') { const u = a.at.src ?? kid(a, 'media-rep')?.at.src ?? ''; c.sources[ref!] ??= { path: unurl(u) || a.at.name, name: u ? base(unurl(u)) : a.at.name, tc: time(a.at.start), duration: time(a.at.duration) || undefined, kind: a.at.hasVideo === '1' ? 'video' : 'audio' }; return a } return a }
  /** Rush montré par un élément, et ce qu'il faut ajouter à son temps pour lire le fichier. */
  const resolve = (n: Node): { ref: string; asset: Node; shift: number } | null => {
    if (n.at.ref) { const a = source(n.at.ref); if (a?.tag === 'asset') return { ref: n.at.ref, asset: a, shift: 0 }; if (n.tag === 'mc-clip') { const ang = kid(n, 'mc-source')?.at.angleID, g = a && deep(a, 'mc-angle').find(q => q.at.angleID === ang), e = g?.kids.find(k => CLIPS.has(k.tag) && k.tag !== 'gap'), r = e && resolve(e); return r ? { ...r, shift: r.shift + time(e.at.start) - time(e.at.offset) } : null } const e = a && deep(a, 'spine')[0]?.kids.find(k => CLIPS.has(k.tag) && k.tag !== 'gap'), r = e && resolve(e); if (r) { c.lost.push(`plan composé « ${n.at.name ?? ''} » : seul son premier plan est repris`); return { ...r, shift: r.shift + time(e!.at.start) - time(e!.at.offset) } } return null }
    const e = n.kids.find(k => ['video', 'asset-clip', 'clip', 'audio', 'spine'].includes(k.tag)); if (!e) return null; const f = e.tag === 'spine' ? e.kids.find(k => CLIPS.has(k.tag) && k.tag !== 'gap') : e, r = f && resolve(f); return r ? { ...r, shift: r.shift + (f!.tag === 'video' || f!.tag === 'audio' ? time(f!.at.start) - time(f!.at.offset) : time(f!.at.start) - time(f!.at.offset)) } : null
  }
  const walk = (n: Node, at: number, lane: number) => {
    if (n.tag === 'audition') { const f = n.kids.find(k => CLIPS.has(k.tag)); if (f) walk({ ...f, at: { ...f.at, offset: n.at.offset ?? f.at.offset } }, at, lane); return }
    const start = time(n.at.start), dur = time(n.at.duration), S = fr(at), D = Math.max(1, fr(at + dur) - S), on = n.at.enabled !== '0'
    if (n.tag === 'title') { const t = deep(n, 'text')[0], p: Piece = { name: n.at.name ?? 'Titre', start: S, dur: D, in: 0, speed: 1, on, title: t ? deep(t, 'text-style').map(q => q.text).join('') || t.text : n.at.name ?? '' }; lane > 0 ? (up[lane - 1] ??= []).push(p) : mains.push(p) }
    else if (n.tag !== 'gap') {
      const r = resolve(n); if (!r) c.lost.push(`« ${n.at.name ?? n.tag} »`); else {
        const m = kid(n, 'timeMap')?.kids.filter(k => k.tag === 'timept').map(k => [time(k.at.time), time(k.at.value)]), seg = m && m.length > 1 ? m.findLastIndex((q, i) => q[0] <= start + 1e-6 && i < m.length - 1) : -1, a = seg >= 0 ? m![seg] : undefined, b = seg >= 0 ? m![seg + 1] : undefined, speed = a && b ? +((b[1] - a[1]) / (b[0] - a[0])).toFixed(5) : 1, val = a ? a[1] + (start - a[0]) * speed : start + r.shift, inn = speed < 0 ? val + dur * speed : val; if (m && m.length > 2) c.lost.push(`« ${n.at.name} » : vitesse variable ramenée à ${Math.round(speed * 100)} %`)
        const T = kid(n, 'adjust-transform')?.at, g = kid(n, 'adjust-volume')?.at.amount, op = kid(n, 'adjust-blend')?.at.amount, pos = T?.position?.split(' ').map(Number), W = c.width ?? 1920, H = c.height ?? 1080, tf = T || op ? { ...(pos ? { x: +(pos[0] / 100 * H / W).toFixed(4), y: +(-pos[1] / 100).toFixed(4) } : {}), ...(T?.scale ? { scale: +T.scale.split(' ')[0] } : {}), ...(T?.rotation ? { rot: -T.rotation } : {}), ...(op ? { opacity: +op } : {}) } : undefined
        const p: Piece = { src: r.ref, name: n.at.name ?? r.asset.at.name, start: S, dur: D, in: inn, speed, on, ...(tf ? { tf } : {}) }, au = r.asset.at.hasAudio === '1' && n.at.srcEnable !== 'video' && n.tag !== 'video', vi = r.asset.at.hasVideo === '1' && n.at.srcEnable !== 'audio' && n.tag !== 'audio', gain = g ? parseFloat(g) : undefined
        if (vi) lane > 0 ? (up[lane - 1] ??= []).push(p) : lane < 0 ? mains.push(p) : mains.push(p); if (au) { const { tf: _, ...q } = p, sp = { ...q, ...(gain ? { gain } : {}) }; lane < 0 ? (down[-lane - 1] ??= []).push(sp) : snd.push(sp) }
      }
    }
    for (const k of n.kids) { if (k.tag === 'marker' || k.tag === 'chapter-marker') c.markers.push({ t: fr(at + time(k.at.start) - start), text: k.at.value ?? '' }); else if (CLIPS.has(k.tag) && k.at.lane) walk(k, at + time(k.at.offset) - start, +k.at.lane); else if (k.tag === 'spine' && k.at.lane) line(k, at + time(k.at.offset) - start, +k.at.lane) }
  }
  const line = (sp: Node, at: number, lane: number) => { let e = at, trans: { type: string; dur: number; mid: number } | null = null; for (const k of sp.kids) { if (k.tag === 'transition') { const o = at + time(k.at.offset), d = time(k.at.duration); trans = { type: WIPE(k.at.name ?? ''), dur: fr(d), mid: fr(o + d / 2) }; const l = lane > 0 ? up[lane - 1] : mains, last = l?.[l.length - 1]; if (last && last.start + last.dur <= trans.mid + 1) last.tout = { type: trans.type, dur: trans.dur }; continue } if (!CLIPS.has(k.tag)) continue; const o = k.at.offset ? at + time(k.at.offset) : e, l = lane > 0 ? up[lane - 1] ??= [] : mains, n0 = l.length; walk(k, o, lane); if (trans && l[n0] && Math.abs(l[n0].start - trans.mid) <= 1) { l[n0].tin = { type: trans.type, dur: trans.dur }; if (l[n0 - 1]) delete l[n0 - 1].tout } trans = null; e = o + time(k.at.duration) } }
  const main = kid(seq, 'spine'); if (main) line(main, -time(seq.at.tcStart) * 0, 0); c.lanes.push({ kind: 'video', pieces: mains }, ...up.map(p => ({ kind: 'video' as const, pieces: p ?? [] }))); if (snd.length) c.lanes.push({ kind: 'audio', pieces: snd }); c.lanes.push(...down.map(p => ({ kind: 'audio' as const, pieces: p ?? [] }))); return c
}

/** XML de Final Cut 7, celui que Premiere, Avid et Resolve savent écrire. */
export function fromXmeml(s: string): Conform {
  const x = xml(s), seq = deep(x, 'sequence')[0]; if (!seq) throw new Error('Ce XML ne contient pas de séquence.'); const R = (n?: Node): [number, number] | null => { const t = +txt(n, 'rate', 'timebase'); return t ? rate(t, /true/i.test(txt(n, 'rate', 'ntsc'))) : null }, fps = R(seq) ?? [25, 1], c = blank('XML', txt(seq, 'name') || 'Montage', fps), V = kid(seq, 'media', 'video'), A = kid(seq, 'media', 'audio'), sc = kid(V, 'format', 'samplecharacteristics'); if (txt(sc, 'width')) { c.width = +txt(sc, 'width'); c.height = +txt(sc, 'height') }
  const files = new Map<string, Node>(); for (const f of deep(x, 'file')) if (f.at.id && f.kids.length) files.set(f.at.id, f)
  const src = (it: Node): string | undefined => { const f0 = kid(it, 'file'), f = f0 && (files.get(f0.at.id) ?? f0); if (!f) return; const u = unurl(txt(f, 'pathurl')), n = txt(f, 'name') || txt(it, 'name'), k = f0!.at.id || u || n, fr = R(f) ?? R(it) ?? fps, tc = kid(f, 'timecode'), t = +txt(tc, 'frame'); c.sources[k] ??= { path: u || n, name: u ? base(u) : n, ...(tc && t ? { tc: t * fr[1] / fr[0] } : { tc: 0 }), duration: +txt(f, 'duration') * fr[1] / fr[0] || undefined, kind: kid(f, 'media', 'video') ? 'video' : kid(f, 'media', 'audio') ? 'audio' : undefined }; return k }
  const lane = (tr: Node, kind: Lane['kind'], i: number) => {
    const its = tr.kids.filter(k => ['clipitem', 'transitionitem', 'generatoritem'].includes(k.tag)); its.forEach((it, j) => {
      if (it.tag === 'transitionitem') return; const N = (k: string) => +(txt(it, k) || -1), before = its[j - 1]?.tag === 'transitionitem' ? its[j - 1] : undefined, after = its[j + 1]?.tag === 'transitionitem' ? its[j + 1] : undefined, T = (t: Node) => { const a = +txt(t, 'start'), b = +txt(t, 'end'); return { a, b, mid: (a + b) >> 1, type: WIPE(txt(t, 'effect', 'name')) } }, rin = R(it) ?? fps, sp = kid(it, 'filter') && it.kids.filter(k => k.tag === 'filter').map(k => kid(k, 'effect')).find(e => txt(e, 'effectid') === 'timeremap'), P = (id: string) => txt(sp?.kids.find(k => k.tag === 'parameter' && txt(k, 'parameterid') === id), 'value'), speed = sp && !/true/i.test(P('variablespeed')) ? (+P('speed') || 100) / 100 * (/true/i.test(P('reverse')) ? -1 : 1) : 1
      // -1 : le bord du plan est caché par la transition voisine.
      let start = N('start'), end = N('end'), inn = +txt(it, 'in'), tin: Piece['tin'], tout: Piece['tout']; if (before) { const t = T(before); if (start < 0) { start = t.mid; inn += t.mid - t.a } if (Math.abs(start - t.mid) <= t.b - t.a) tin = { type: t.type, dur: t.b - t.a } } if (after) { const t = T(after); if (end < 0) end = t.mid; if (its[j + 2]?.tag !== 'clipitem') tout = { type: t.type, dur: t.b - t.a } } if (start < 0 || end <= start) { c.lost.push(`« ${txt(it, 'name')} »`); return }
      const p0 = { name: txt(it, 'name'), start, dur: end - start, speed, on: !/false/i.test(txt(it, 'enabled')), ...(tin ? { tin } : {}), ...(tout ? { tout } : {}) }
      if (it.tag === 'generatoritem') { const t = deep(it, 'parameter').find(k => txt(k, 'parameterid') === 'str'); if (t) add(c, kind, i, { ...p0, in: 0, speed: 1, title: txt(t, 'value') }); else c.lost.push(`« ${txt(it, 'name')} »`); return }
      const k = src(it); if (!k) { c.lost.push(kid(it, 'sequence') ? `séquence imbriquée « ${txt(it, 'name')} »` : `« ${txt(it, 'name')} »`); return } const f = c.sources[k], level = it.kids.filter(q => q.tag === 'filter').map(q => kid(q, 'effect')).find(e => txt(e, 'effectid') === 'audiolevels'), lv = level && +txt(level.kids.find(q => q.tag === 'parameter'), 'value')
      const bm = it.kids.filter(q => q.tag === 'filter').map(q => kid(q, 'effect')).find(e => txt(e, 'effectid') === 'basic'), B = (id: string) => bm?.kids.find(q => q.tag === 'parameter' && txt(q, 'parameterid') === id), sca = +txt(B('scale'), 'value'), cen = kid(B('center'), 'value'), tf = kind === 'video' && bm ? { ...(sca && sca !== 100 ? { scale: sca / 100 } : {}), ...(cen && (+txt(cen, 'horiz') || +txt(cen, 'vert')) ? { x: +txt(cen, 'horiz'), y: +txt(cen, 'vert') } : {}), ...(+txt(B('rotation'), 'value') ? { rot: +txt(B('rotation'), 'value') } : {}) } : {}
      add(c, kind, i, { ...p0, src: k, in: (f.tc ?? 0) + inn * rin[1] / rin[0] * (speed === 1 ? 1 : Math.abs(speed)), ...(lv && lv !== 1 ? { gain: +(20 * Math.log10(lv)).toFixed(1) } : {}), ...(Object.keys(tf).length ? { tf } : {}) })
    })
  }
  V?.kids.filter(k => k.tag === 'track').forEach((t, i) => lane(t, 'video', i)); const at = (A?.kids ?? []).filter(k => k.tag === 'track'); at.forEach((t, i) => lane(t, 'audio', i))
  // Premiere écrit un son stéréo sur deux pistes identiques : une seule suffit, le fichier garde ses deux canaux.
  const au = c.lanes.filter(l => l.kind === 'audio'), sig = (l: Lane) => l.pieces.map(p => `${p.src}|${p.start}|${p.dur}|${p.in.toFixed(3)}`).join(); for (let i = au.length - 1; i > 0; i--) if (au[i].pieces.length && sig(au[i]) === sig(au[i - 1])) c.lanes.splice(c.lanes.indexOf(au[i]), 1)
  for (const m of seq.kids.filter(k => k.tag === 'marker')) c.markers.push({ t: +txt(m, 'in'), text: txt(m, 'name') || txt(m, 'comment') }); return c
}

export function fromOtio(s: string): Conform {
  let o = JSON.parse(s); if (/SerializableCollection/.test(o.OTIO_SCHEMA ?? '')) o = o.children?.find((x: any) => /^Timeline/.test(x.OTIO_SCHEMA)); if (!/^Timeline/.test(o?.OTIO_SCHEMA ?? '')) throw new Error('Ce fichier OTIO ne contient pas de montage.'); const T = (t: any) => t ? t.value / (t.rate || 1) : 0
  const rates: number[] = []; (function dig(x: any) { if (x && typeof x === 'object') { if (/^Clip/.test(x.OTIO_SCHEMA ?? '') && x.source_range) rates.push(x.source_range.duration.rate); for (const v of Object.values(x)) dig(v) } })(o.tracks); const g = o.global_start_time?.rate, c = blank('OTIO', o.name || 'Montage', nice(g > 1 ? g : rates.sort((a, b) => a - b)[rates.length >> 1] ?? 25)), fps = c.fps[0] / c.fps[1], n = { video: 0, audio: 0 }
  for (const t of o.tracks?.children ?? []) {
    const kind = t.kind === 'Audio' ? 'audio' as const : 'video' as const, i = n[kind]++; let at = 0, tr: { type: string; dur: number } | undefined; const l: Lane = { kind, name: t.name || undefined, pieces: [] }; c.lanes.push(l); void i
    const kids = t.children ?? []; kids.forEach((x: any, j: number) => {
      const sch = x.OTIO_SCHEMA ?? '', refs = x.media_references ?? {}, ref = x.media_reference ?? refs[x.active_media_reference_key ?? 'DEFAULT_MEDIA'] ?? Object.values(refs)[0] as any, av = ref?.available_range, r = x.source_range ?? av
      if (/^Transition/.test(sch)) { const d = Math.max(2, Math.round((T(x.in_offset) + T(x.out_offset)) * fps)); tr = { type: WIPE(x.transition_type === 'SMPTE_Dissolve' ? 'dissolve' : x.name || 'dissolve'), dur: d }; const p = l.pieces[l.pieces.length - 1]; if (!/^Clip/.test(kids[j + 1]?.OTIO_SCHEMA ?? '') && p) { p.tout = tr; tr = undefined } return }
      const d = T(r?.duration), S = Math.round(at * fps), D = Math.max(1, Math.round((at + d) * fps) - S); at += d; if (/^Gap/.test(sch) || !d) return
      const e = (x.effects ?? []).find((q: any) => /^(LinearTimeWarp|FreezeFrame)/.test(q.OTIO_SCHEMA ?? '')), speed = e ? /^Freeze/.test(e.OTIO_SCHEMA) ? 0 : +e.time_scalar : 1, u = ref?.target_url, tin = tr; tr = undefined; for (const m of x.markers ?? []) c.markers.push({ t: S + Math.round((T(m.marked_range?.start_time) - T(r.start_time)) * fps), text: m.name ?? '' })
      if (!/^Clip/.test(sch) || !u && !/Missing/.test(ref?.OTIO_SCHEMA ?? '')) { c.lost.push(/^Stack|^Track/.test(sch) ? `montage imbriqué « ${x.name ?? ''} »` : `« ${x.name ?? sch} »`); return }
      const k = u || x.name; c.sources[k] ??= { path: u ? unurl(u) : x.name, name: u ? base(unurl(u)) : x.name, tc: av ? T(av.start_time) : 0, duration: av ? T(av.duration) || undefined : undefined, kind }; if (kind === 'video') c.sources[k].kind = 'video'
      l.pieces.push({ src: k, name: x.name || base(k), start: S, dur: D, in: T(r.start_time), speed, on: x.enabled !== false, ...(tin ? { tin } : {}) })
    })
  }
  for (const m of o.tracks?.markers ?? []) c.markers.push({ t: Math.round(T(m.marked_range?.start_time) * fps), text: m.name ?? '' }); return c
}
export function readConform(text: string, file: string, fps: [number, number]): Conform {
  const s = text.replace(/^\ufeff/, ''); if (/\.aaf$/i.test(file)) throw new Error('L’AAF d’Avid ne se lit pas ici. Exportez plutôt une EDL ou un XML.')
  if (/<fcpxml/i.test(s.slice(0, 2000))) return fromFcpxml(s); if (/<xmeml/i.test(s.slice(0, 2000))) return fromXmeml(s); if (/^\s*\{/.test(s) && /OTIO_SCHEMA/.test(s)) return fromOtio(s); if (/^\s*\d{1,6}\s+\S+\s+\S+\s+[CDWK]/m.test(s)) return fromEdl(s, fps); throw new Error('Format non reconnu. Contrechamp lit les EDL, FCPXML, XML de Premiere et OTIO.')
}

const stem = (s: string) => s.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, ''), tight = (s: string) => stem(s).replace(/[^a-z0-9]/g, '')
/** Rush qui répond à une source : même chemin, même nom, nom sans extension, puis nom de bobine. */
export function findMedia(s: Source, ms: Media[]): Media | undefined {
  const n = s.name.toLowerCase(), same = ms.filter(m => m.path === s.path); if (same.length) return same[0]; const f = (m: Media) => m.path.split(/[\\/]/).pop()!.toLowerCase()
  return ms.find(m => f(m) === n || m.name.toLowerCase() === n) ?? ms.find(m => stem(f(m)) === stem(n) || stem(m.name) === stem(n)) ?? (s.reel && !/^(ax|aux|\d{1,3})$/i.test(s.reel) ? ms.find(m => tight(f(m)) === tight(s.reel!)) ?? ((l: Media[]) => l.length === 1 ? l[0] : undefined)(ms.filter(m => tight(f(m)).startsWith(tight(s.reel!)) && tight(s.reel!).length >= 4)) : undefined)
}
/** Du temps de la source au temps du fichier : le timecode du fichier fait foi, puis celui qu'annonce le montage. */
export function fileTime(t: number, span: number, s: Source, m?: Media): number | null {
  const D = m && m.duration ? m.duration : s.duration ?? Infinity, fits = (x: number) => x >= -0.05 && x + span <= D + 0.1; for (const z of [s.tc, m?.tc, 0, Math.floor(t / 3600) * 3600]) if (z !== undefined && fits(t - z)) return Math.max(0, t - z); return null
}
