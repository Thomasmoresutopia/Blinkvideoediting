// Titres : mise en page, styles et animations par lettre, mot ou ligne.
import type { TitleProps } from '../core/types'
import { creditRows, rollTop } from '../core/credits'
import { at, clamp, ease } from '../core/util'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
interface Glyph { s: string; x: number; y: number; w: number; line: number; word: number; i: number }

export function layoutTitle(c: Ctx, t: TitleProps, W: number, H: number, lf = 0) {
  const px = H / 1080, size = at(t.size, lf, 72) * px, tr = at(t.tracking, lf, 0) * size / 100, lh = (t.leading ?? 1.15) * size
  c.font = `${t.italic ? 'italic ' : ''}${t.weight ?? 600} ${size}px "${t.font ?? 'Archivo Variable'}", "Archivo", "Helvetica Neue", Arial, sans-serif`
  c.fontKerning = 'normal'; c.textBaseline = 'alphabetic'
  const maxW = (t.width ?? 0.86) * W, txt = t.upper ? t.text.toUpperCase() : t.text, lines: string[] = []
  const wd = (s: string) => c.measureText(s).width + tr * [...s].length
  for (const para of txt.split('\n')) { let l = ''; for (const w of para.split(' ')) { const n = l ? l + ' ' + w : w; if (l && wd(n) > maxW) { lines.push(l); l = w } else l = n } lines.push(l) }
  const cx = (t.x ?? 0.5) * W, cy = (t.y ?? 0.5) * H, th = lines.length * lh, al = t.align ?? 'center', gs: Glyph[] = []
  let word = 0, i = 0, x0 = Infinity, x1 = -Infinity
  lines.forEach((l, li) => {
    const lw = wd(l) - tr; let x = al === 'center' ? cx - lw / 2 : al === 'left' ? cx : cx - lw; x0 = Math.min(x0, x); x1 = Math.max(x1, x + lw)
    const y = cy - th / 2 + li * lh + lh / 2 + size * 0.35; let acc = ''
    for (const ch of l) { const a = c.measureText(acc).width, b = c.measureText(acc + ch).width; if (ch === ' ') word++; else gs.push({ s: ch, x: x + a + tr * [...acc].length, y, w: b - a, line: li, word, i: i++ }); acc += ch }
    word++
  })
  return { gs, size, lh, lines, box: [x0, cy - th / 2, x1 - x0, th] as [number, number, number, number] }
}
export function drawTitle(c: Ctx, t: TitleProps, W: number, H: number, lf: number, dur: number, fps: number) {
  c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.filter = 'none'; c.clearRect(0, 0, W, H); if (!t.text) return
  const L = layoutTitle(c, t, W, H, lf), px = H / 1080, nW = 1 + Math.max(0, ...L.gs.map(g => g.word)), nL = L.lines.length, nC = L.gs.length
  const prog = (a: TitleProps['in'], g: Glyph, out: boolean) => {
    if (!a || a.type === 'none') return 1
    const per = a.per ?? 'all', k = per === 'all' ? 0 : per === 'line' ? g.line : per === 'word' ? g.word : g.i, n = per === 'all' ? 1 : per === 'line' ? nL : per === 'word' ? nW : nC
    const d = Math.max(1, a.dur ?? Math.round(fps * 0.5)), st = Math.min(a.stagger ?? (per === 'char' ? 1.2 : per === 'word' ? 3 : 5), n > 1 ? (dur * 0.45) / (n - 1) : 1e9)
    const f = out ? dur - 1 - lf - (n - 1 - k) * st : lf - k * st
    return ease('out', clamp(f / d))
  }
  const now = lf / fps, words = t.words, text = t.upper ? t.text.toUpperCase() : t.text, spoken = words?.findIndex(w => now >= w.t && now < w.t + w.d + 0.02) ?? -1
  void text
  if (t.box) { const a = Math.min(prog(t.in, { word: 0, line: 0, i: 0 } as any, false), prog(t.out, { word: nW - 1, line: nL - 1, i: nC - 1 } as any, true)), p = t.box.pad * px; c.globalAlpha = a; c.fillStyle = t.box.color; c.beginPath(); c.roundRect(L.box[0] - p, L.box[1] - p * 0.6, L.box[2] + 2 * p, L.box[3] + p * 1.2, t.box.radius * px); c.fill() }
  for (const layer of t.stroke ? ['stroke', 'fill'] : ['fill']) for (const g of L.gs) {
    let a = 1, dx = 0, dy = 0, sc = 1, bl = 0
    for (const [an, out] of [[t.in, false], [t.out, true]] as const) {
      if (!an || an.type === 'none') continue
      const k = prog(an, g, out), q = 1 - k, s = out ? -1 : 1
      if (an.type === 'type') { a *= k > 0 && (out ? k >= 1 : true) && (out || lf >= 0) ? (k > 0.02 ? 1 : 0) : 0; continue }
      a *= k
      if (an.type === 'rise') dy += q * L.size * 0.6 * s; if (an.type === 'drop') dy -= q * L.size * 0.6 * s; if (an.type === 'slide') dx -= q * L.size * 1.2 * s
      if (an.type === 'scale') sc *= 0.6 + 0.4 * k; if (an.type === 'blur') bl += q * 18 * px; if (an.type === 'track') dx += (g.x + g.w / 2 - (L.box[0] + L.box[2] / 2)) * q * 0.35
    }
    if (a <= 0.002) continue
    const cx = g.x + g.w / 2, cy = g.y - L.size * 0.35
    c.setTransform(sc, 0, 0, sc, cx + dx - cx * sc, cy + dy - cy * sc); c.globalAlpha = a; c.filter = bl > 0.3 ? `blur(${bl}px)` : 'none'
    if (t.shadow && layer === (t.stroke ? 'stroke' : 'fill')) { c.shadowColor = t.shadow.color; c.shadowBlur = t.shadow.blur * px; c.shadowOffsetX = t.shadow.x * px; c.shadowOffsetY = t.shadow.y * px } else c.shadowColor = 'transparent'
    if (layer === 'stroke') { c.strokeStyle = t.stroke!.color; c.lineWidth = t.stroke!.width * 2 * px; c.lineJoin = 'round'; c.strokeText(g.s, g.x, g.y) }
    else { c.fillStyle = spoken === g.word ? t.highlight ?? '#ffd27a' : t.color ?? '#ffffff'; c.fillText(g.s, g.x, g.y) }
  }
  c.setTransform(1, 0, 0, 1, 0, 0); c.filter = 'none'; c.shadowColor = 'transparent'; c.globalAlpha = 1
}
/** Générique : rôles à droite de l'axe, noms à gauche, comme au cinéma. HT : hauteur de la timeline, qui fixe le pas en pixels entiers. */
export function drawCredits(c: Ctx, t: TitleProps, W: number, H: number, lf: number, dur: number, HT: number) {
  c.setTransform(1, 0, 0, 1, 0, 0); c.filter = 'none'; c.shadowColor = 'transparent'; c.clearRect(0, 0, W, H)
  const px = H / 1080, size = at(t.size, 0, 38) * px, w = t.weight ?? 600, top = rollTop(t, HT, lf) * H / HT, mid = Math.round((t.x ?? 0.5) * W), gut = size * 0.55, max = W * 0.44, up = (s: string) => t.upper ? s.toUpperCase() : s
  const a = Math.min(t.in && t.in.type !== 'none' ? clamp((lf + 1) / (t.in.dur ?? 12)) : 1, t.out && t.out.type !== 'none' ? clamp((dur - lf) / (t.out.dur ?? 12)) : 1)
  const put = (s: string, x: number, y: number, k: number, weight: number, align: CanvasTextAlign, dim: number, room: number, track = at(t.tracking, 0, 0) / 100) => { c.font = `${t.italic ? 'italic ' : ''}${weight} ${size * k}px "${t.font ?? 'Archivo Variable'}", "Archivo", "Helvetica Neue", Arial, sans-serif`; c.letterSpacing = `${size * k * track}px`; c.textAlign = align; c.globalAlpha = a * dim; c.fillText(s, x + (align === 'center' ? size * k * track / 2 : 0), y, room) }
  c.fontKerning = 'normal'; c.textBaseline = 'alphabetic'; c.fillStyle = t.color ?? '#ffffff'
  for (const r of creditRows(t).rows) {
    const y = top + r.y * px, b = y + r.h * px / 2 + size * 0.35; if (y > H || y + r.h * px < 0 || r.kind === 'gap') continue
    if (r.kind === 'film') put(up(r.text), mid, b + size * 0.3, 1.8, Math.min(900, w + 100), 'center', 1, W * 0.86)
    else if (r.kind === 'part') put(r.text.toUpperCase(), mid, b, 0.66, w, 'center', 0.72, W * 0.86, 0.16)
    else if (r.kind === 'line') put(up(r.text), mid, b, 1, w, 'center', 1, W * 0.86)
    else { put(up(r.role), mid - gut, b, 1, Math.max(300, w - 250), 'right', 0.78, max); put(up(r.text), mid + gut, b, 1, w, 'left', 1, max) }
  }
  c.letterSpacing = '0px'; c.textAlign = 'start'; c.globalAlpha = 1
}
