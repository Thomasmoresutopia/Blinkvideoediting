// Ce que la timeline montre du film : calculs de zoom et de position, et recherche d'un endroit par son numéro, son nom ou son temps.
import type { Timeline } from './types'
import { clamp, clipEnd, fpsOf, lastFrame, shotNo, shots, tc } from './util'

/** Première image visible, et pixels par image. */
export interface View { x0: number; z: number }
export const MOST = 40
/** Zoom qui montre tout le film, et le plus petit permis. */
export const whole = (w: number, d: number) => w && d ? clamp((w - 60) / d, 1e-6, 24) : 4
export const least = (w: number, d: number) => Math.min(0.02, whole(w, d))
/** Position tenue dans le film ; après la dernière image, au plus une demi-vue de vide, pour y déposer la suite. */
export const hold = (x0: number, z: number, w: number, d: number) => clamp(x0, 0, Math.max(0, d + w / 2 / z - w / z))
/** Change de zoom en gardant immobile l'image qui se trouve à `px`. */
export function zoomAt(v: View, k: number, px: number, w: number, d: number): View { const z = clamp(v.z * k, least(w, d), MOST), f = v.x0 + px / v.z; return { z, x0: hold(f - px / z, z, w, d) } }
/** Montre un passage entier, avec de l'air de chaque côté. */
export function fitTo(a: number, b: number, w: number, d: number): View { const n = Math.max(1, b - a), z = clamp(w * 0.8 / n, least(w, d), 24); return { z, x0: Math.max(0, (a + b) / 2 - w / z / 2) } }
/** Position qui rend une image visible : inchangée si elle l'est déjà, à peine décalée pour un petit pas, recentrée pour un saut. `null` : rien à faire. */
export function reveal(v: View, f: number, w: number): number | null {
  const px = (f - v.x0) * v.z; if (!w || px >= 0 && px <= w - 2) return null
  const off = px < 0 ? -px : px - w; return Math.max(0, f - (off > w ? 0.5 : px < 0 ? 0.85 : 0.15) * w / v.z)
}
/** Vitesse du défilement quand un geste touche le bord, en pixels par image d'écran : seulement si la main va vers ce bord. */
export function edgePull(px: number, w: number, dx: number, zone = 32): number { const l = zone - px, r = px - (w - zone); return l > 0 && dx < 0 ? -Math.min(28, 2 + l * 0.4) : r > 0 && dx > 0 ? Math.min(28, 2 + r * 0.4) : 0 }

export interface Place { kind: 'plan' | 'titre' | 'son' | 'repère' | 'temps'; label: string; at: number; end?: number; clip?: string; n?: number }
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
/** Temps écrit à la main : 1:20, 00:01:20:12, 80s, 1 min 20. Un nombre seul est un numéro de plan. */
function timeOf(tl: Timeline, q: string): number | undefined {
  const r = Math.round(fpsOf(tl)); let m = q.match(/^\d+(?:[:;]\d+){1,3}$/)
  if (m) { const p = q.split(/[:;]/).map(Number); return p.length === 4 ? ((p[0] * 60 + p[1]) * 60 + p[2]) * r + p[3] : Math.round(p.reduce((a, b) => a * 60 + b, 0) * fpsOf(tl)) }
  m = q.match(/^(?:(\d+) ?(?:min|mn|m))? ?(?:(\d+(?:[.,]\d+)?) ?(?:s|sec)?)?$/); if (!m || !m[1] && !/s|sec$/.test(q)) return
  return Math.round(((+m[1] || 0) * 60 + (+(m[2] ?? '0').replace(',', '.'))) * fpsOf(tl))
}
/** Endroits du film qui répondent à une demande. Vide : repères puis plans, dans l'ordre du film. */
export function places(tl: Timeline, query = '', max = 60): Place[] {
  const q = plain(query.trim()).replace(/^(?:va |aller )?(?:au |a )?/, ''), end = lastFrame(tl), out: Place[] = [], kinds = new Map(tl.tracks.map(t => [t.id, t.kind]))
  const shot = (c: Timeline['clips'][string]): Place => ({ kind: 'plan', label: c.name, at: c.start, end: clipEnd(c), clip: c.id, n: shotNo(tl, c.id) })
  const t = q ? timeOf(tl, q) : undefined; if (t !== undefined) return [{ kind: 'temps', label: tc(tl, Math.min(t, end)), at: Math.min(t, end) }]
  const no = q.match(/^(?:plan ?|n°? ?|#)?(\d+)$/); if (no) { const c = shots(tl)[+no[1] - 1]; if (c) out.push(shot(c)) }
  const words = q.split(/\s+/).filter(Boolean), ok = (s: string) => { const p = plain(s); return words.every(w => p.includes(w)) }
  for (const m of [...tl.markers].sort((a, b) => a.t - b.t)) if (out.length < max && ok(m.text)) out.push({ kind: 'repère', label: m.text, at: m.t })
  for (const c of shots(tl)) { if (out.length >= max) break; if (ok(c.name) && out[0]?.clip !== c.id) out.push(shot(c)) }
  if (q) for (const c of Object.values(tl.clips).filter(c => c.kind === 'title' || kinds.get(c.track) === 'audio' && !c.link).sort((a, b) => a.start - b.start)) { if (out.length >= max) break; const s = c.kind === 'title' && c.title?.text ? c.title.text.replace(/\n/g, ' ') : c.name; if (ok(s)) out.push({ kind: c.kind === 'title' ? 'titre' : 'son', label: s, at: c.start, end: clipEnd(c), clip: c.id }) }
  return out
}
