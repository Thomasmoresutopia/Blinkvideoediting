// Le film entier en une bande, sous la timeline : ce qu'on en voit, où est la tête de lecture, et de quoi aller ailleurs d'un geste.
import { Search } from 'lucide-react'
import { memo, useEffect, useRef, type PointerEvent as Press } from 'react'
import { shown, set, useStore, useUI } from '../app/store'
import { setView, toggleAll } from '../app/view'
import { active, clamp, clipEnd, lane, lastFrame, rankAt, shots } from '../core/util'
import { MOST } from '../core/view'
import { useSize } from './kit'
import { knownTint } from './Timeline'

const PAD = 4, EDGE = 6
/** Numéro du plan sous la tête de lecture ; ouvre la recherche d'un endroit. */
export function Where() {
  const t = useStore(s => { const tl = active(shown(s)), l = shots(tl); if (!l.length) return ''; let i = rankAt(l, s.playhead); while (i > 0 && clipEnd(l[i]) <= s.playhead && l[i].start > s.playhead - 5000) i--; return l[i] && clipEnd(l[i]) > s.playhead ? `Plan ${i + 1} / ${l.length}` : `${l.length} plan${l.length > 1 ? 's' : ''}` })
  return <button type="button" className="where" aria-label="Aller à" title="Aller à un plan, un repère ou un temps  (G)" onClick={() => set({ goto: true })}><Search size={12} />{t || 'Aller à'}</button>
}
function Head({ k }: { k: number }) { const f = useStore(s => s.playhead); return <i className="ov-head" style={{ transform: `translateX(${PAD + f * k}px)` }} /> }
export const Overview = memo(function Overview({ loaded }: { loaded: number }) {
  const [ref, size] = useSize<HTMLDivElement>(), cv = useRef<HTMLCanvasElement>(null), s = useUI('project', 'ghost', 'selection', 'x0', 'zoom', 'span'), P = shown(), tl = active(P), D = lastFrame(tl), k = D ? (size.w - PAD * 2) / D : 0
  // Les plans ne se redessinent que si le montage change, une fois le geste posé ; se déplacer ne bouge que le cadre.
  useEffect(() => { const t = setTimeout(() => {
    const c = cv.current; if (!c || !size.w) return; const r = devicePixelRatio || 1; c.width = Math.round(size.w * r); c.height = Math.round(size.h * r); const g = c.getContext('2d')!; g.scale(r, r); if (!D) return
    const v = tl.tracks.filter(t => t.kind === 'video').reverse(), rows = [...v, ...tl.tracks.filter(t => t.kind === 'audio')].filter(t => lane(tl, t.id).length), h = (size.h - 9) / rows.length, sel = new Set(s.selection)
    rows.forEach((t, i) => { const y = 6 + i * h, b = Math.max(1, h - 1); let to = -1; for (const q of lane(tl, t.id)) { const x = PAD + q.start * k, w = Math.max(1, q.dur * k), on = sel.has(q.id); if (!on && x + w <= to) continue; /* rien de neuf à cette échelle */ const m = q.media ? P.media[q.media] : undefined; g.globalAlpha = q.on === false || t.mute ? 0.35 : 1; g.fillStyle = on ? '#f2a65a' : q.color ?? (t.kind === 'audio' ? '#4d655a' : q.kind === 'title' ? '#8a744c' : m && knownTint(m) || '#69717b'); g.fillRect(x, y, w > 3 ? w - 1 : w, b); to = Math.max(to, x + w) } })
    g.globalAlpha = 1; for (const m of tl.markers) { g.fillStyle = m.color ?? (m.by === 'agent' ? '#8fb8ff' : '#f2a65a'); g.fillRect(PAD + m.t * k - 1, 0, 2, 5) }
  }, 80); return () => clearTimeout(t) }, [tl, P.media, s.selection, size, loaded])
  const a = clamp(s.x0 * k, 0, size.w), b = clamp((s.x0 + s.span / s.zoom) * k, a, size.w - PAD * 2), wide = Math.max(12, b - a), left = PAD + Math.min(a, size.w - PAD * 2 - wide)
  const part = (px: number) => px < left - EDGE || px > left + wide + EDGE ? 'out' : px < left + Math.min(EDGE, wide / 4) ? 'start' : px > left + wide - Math.min(EDGE, wide / 4) ? 'end' : 'in'
  const down = (e: Press) => {
    if (e.button > 1 || !k) return; e.preventDefault(); const el = e.currentTarget as HTMLElement, box = el.getBoundingClientRect(), px = e.clientX - box.left, p = part(px), n = s.span / s.zoom, x0 = p === 'out' ? (px - PAD) / k - n / 2 : s.x0, end = s.x0 + n, least = s.span / MOST; el.setPointerCapture(e.pointerId); if (p === 'out') setView({ x0, z: s.zoom })
    const M = (ev: PointerEvent) => { const d = (ev.clientX - e.clientX) / k; if (!d) return; if (p === 'start') { const f = clamp(s.x0 + d, 0, end - least); setView({ x0: f, z: s.span / (end - f) }) } else if (p === 'end') setView({ x0, z: s.span / Math.max(least, Math.min(D * 1.1, end + d) - x0) }); else setView({ x0: Math.max(0, x0) + d, z: s.zoom }) }, U = () => { el.removeEventListener('pointermove', M); el.removeEventListener('pointerup', U); el.removeEventListener('pointercancel', U) }
    el.addEventListener('pointermove', M); el.addEventListener('pointerup', U); el.addEventListener('pointercancel', U)
  }
  const move = (e: Press) => { if (e.buttons) return; const p = part(e.clientX - e.currentTarget.getBoundingClientRect().left); (e.currentTarget as HTMLElement).style.cursor = p === 'in' ? 'grab' : p === 'out' ? 'pointer' : 'ew-resize' }
  return <div className="ov-strip" ref={ref} role="scrollbar" aria-label="Vue d’ensemble du film" aria-orientation="horizontal" aria-controls="timeline" aria-valuemin={0} aria-valuemax={D} aria-valuenow={Math.round(s.x0)} title="Glisser le cadre pour se déplacer, tirer un bord pour zoomer, double-clic pour tout voir" onPointerDown={down} onPointerMove={move} onDoubleClick={() => toggleAll()}><canvas ref={cv} style={{ width: size.w, height: size.h }} />{D > 0 && size.w > 0 && <><Head k={k} /><div className="ov-win" style={{ transform: `translateX(${left}px)`, width: wide }} /></>}</div>
})
