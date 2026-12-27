// Générique : un texte simple devient des lignes mesurées, et le défilement avance d'un nombre entier de pixels par image. C'est ce qui le garde net et sans saccade en salle.
import type { TitleProps } from './types'
import { at } from './util'

export type Row = { h: number; y: number } & ({ kind: 'film'; text: string } | { kind: 'part'; text: string } | { kind: 'line'; text: string } | { kind: 'pair'; role: string; text: string } | { kind: 'gap' })
/** « # Film », « ## Rubrique », « Rôle | Nom | Nom », ligne vide pour respirer, toute autre ligne est centrée. Hauteurs en pixels d'une image de 1080 lignes. */
export function creditRows(t: TitleProps): { rows: Row[]; height: number; last: number } {
  const size = at(t.size, 0, 38), lh = size * (t.leading ?? 1.35), rows: Row[] = []; let y = 0, last = 0, gap = true
  const put = (r: any, h: number) => { rows.push({ ...r, h, y }); y += h }
  for (const raw of t.text.split('\n')) {
    const l = raw.trim(); if (!l) { if (!gap) put({ kind: 'gap' }, lh * 1.4); gap = true; continue }
    if (gap) last = y; gap = false
    const m = l.match(/^(#{1,2})\s+(.*)$/); if (m) { put({ kind: m[1].length === 1 ? 'film' : 'part', text: m[2] }, lh * (m[1].length === 1 ? 2.2 : 1.7)); continue }
    const [role, ...names] = l.split('|').map(x => x.trim()); if (!names.length) { put({ kind: 'line', text: l }, lh); continue }
    names.filter((n, i) => n || !i).forEach((text, i) => put({ kind: 'pair', role: i ? '' : role, text }, lh))
  }
  while (rows.at(-1)?.kind === 'gap') y -= rows.pop()!.h
  return { rows, height: y, last }
}
const each = (step: number, H: number) => Math.max(1, Math.round(step * H / 1080))
/** Trajet du bloc, en pixels de la timeline : il entre par le bas et sort par le haut, ou s'arrête quand son dernier paragraphe est au centre. */
function travel(t: TitleProps, H: number) { const { height, last } = creditRows(t), k = H / 1080; return Math.ceil(t.roll!.hold ? H / 2 + (last + height) / 2 * k : H + height * k) }
export const rollFrames = (t: TitleProps, H: number) => Math.ceil(travel(t, H) / each(t.roll!.step, H)) + (t.roll!.hold ?? 0)
/** Pas, pour une image de 1080 lignes, qui approche au mieux la durée voulue sans quitter les pixels entiers. */
export const rollStep = (t: TitleProps, H: number, frames: number) => Math.max(1, Math.round(travel(t, H) / Math.max(1, frames - (t.roll?.hold ?? 0)))) * 1080 / H
/** Haut du bloc à l'image lf, en pixels de la timeline. Pas nul : carton fixe, centré. */
export function rollTop(t: TitleProps, H: number, lf: number) { if (!t.roll!.step) return Math.round((H - creditRows(t).height * H / 1080) / 2); return H - Math.min((lf + (t.roll!.from ?? 0)) * each(t.roll!.step, H), t.roll!.hold ? travel(t, H) : Infinity) }
