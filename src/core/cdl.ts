// Étalonnage → valeurs ASC CDL.
import { ZONES } from '../engine/curves'
import type { GradeNode } from './types'

/** Valeur d'un réglage, à la première image clé s'il est animé. */
export const still = (v: any): any => v && typeof v === 'object' && 'k' in v ? v.k[0]?.v : v
export interface Cdl { slope: number[]; offset: number[]; power: number[]; sat: number; /** Réglages laissés de côté. */ lost: string[] }
const R3 = [0, 1, 2]
/** Roues, contraste, exposition et saturation en ASC CDL, appliquée sur l'image Rec.709. Le reste est nommé dans `lost`. */
export function cdl(nodes: GradeNode[]): Cdl {
  const lost = new Set<string>(), o: Cdl = { slope: [1, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], sat: 1, lost: [] }; let pow = false, sat = false
  const affine = (k: number[], b: number[], nom: string) => { if (k.every(v => Math.abs(v - 1) < 1e-6) && b.every(v => Math.abs(v) < 1e-6)) return; if (pow || sat) { lost.add(nom); return } for (const i of R3) { o.offset[i] = o.offset[i] * k[i] + b[i]; o.slope[i] *= k[i] } }
  for (const x of nodes) if (x.on) {
    const n = Object.fromEntries(Object.entries(x).map(([k, v]) => [k, still(v)])) as any, w = (k: string) => { const v = n[k] ?? [0, 0, 0, 0]; return R3.map(i => (v[i] ?? 0) + (v[3] ?? 0)) }, z = (n: number) => [n, n, n], what = `« ${n.name || 'Nœud'} »`
    if (n.key?.on || n.mask?.shapes?.length || n.mask?.matte || (n.join && n.join !== 'serie') || (n.mix ?? 1) !== 1) { lost.add(`${what}, qui n’agit que sur une partie de l’image`); continue }
    if (n.exposure) affine(z(2 ** (n.exposure / 2.4)), z(0), `exposition de ${what}`); const c = n.contrast ?? 1, pv = n.pivot ?? 0.48; affine(z(c), z(pv * (1 - c)), `contraste de ${what}`)
    const L = w('lift'), G = w('gain').map(v => 1 + v), M = w('gamma'), O = w('offset'); affine(G.map((g, i) => g - L[i]), L, `noirs et blancs de ${what}`)
    if (M.some(v => Math.abs(v) > 1e-6)) { if (sat) lost.add(`moyens de ${what}`); else { M.forEach((m, i) => { o.power[i] /= Math.max(0.05, 1 + m) }); pow = true } } affine(z(1), O, `décalage de ${what}`)
    if ((n.sat ?? 1) !== 1) { o.sat *= n.sat; sat = true }
    for (const [k, l] of [['temp', 'température'], ['tint', 'teinte'], ['vib', 'vibrance'], ['hue', 'rotation de teinte'], ['shadows', 'ombres'], ['highlights', 'hautes lumières'], ['curves', 'courbes'], ['lut', 'LUT'], ['warp', 'maillage de couleur'], ['detail', 'détail'], ['logLow', 'roues logarithmiques'], ['logMid', 'roues logarithmiques'], ['logHigh', 'roues logarithmiques'], ...ZONES.map(q => [q.id, 'zones d’exposition'])]) if (n[k] && (!Array.isArray(n[k]) || n[k].some((v: number) => v))) lost.add(`${l} de ${what}`)
  }
  o.lost = [...lost]; return o
}
const X = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
export const ccc = (l: { id: string; cdl: Cdl }[]) => `<?xml version="1.0" encoding="UTF-8"?>\n<ColorCorrectionCollection xmlns="urn:ASC:CDL:v1.2">\n${l.map(({ id, cdl: c }) => `  <ColorCorrection id="${X(id)}">\n    <SOPNode>\n      <Slope>${c.slope.map(v => v.toFixed(6)).join(' ')}</Slope>\n      <Offset>${c.offset.map(v => v.toFixed(6)).join(' ')}</Offset>\n      <Power>${c.power.map(v => v.toFixed(6)).join(' ')}</Power>\n    </SOPNode>\n    <SatNode>\n      <Saturation>${c.sat.toFixed(6)}</Saturation>\n    </SatNode>\n  </ColorCorrection>`).join('\n')}\n</ColorCorrectionCollection>\n`
