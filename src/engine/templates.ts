// Graphes prêts à l'emploi et mise en place des nœuds.
import type { Graph, GraphNode, Mask } from '../core/types'
import { links } from './nodes'

type N = Omit<GraphNode, 'params' | 'in'> & { params?: GraphNode['params']; in?: GraphNode['in'] }
export interface TemplateOpts { media?: string; tracker?: string; matte?: string; color?: string; frame?: number }
export interface Template { id: string; label: string; doc: string; /** Même description, en mots de tous les jours pour la page Composition. */ ui?: string; uses?: ('media' | 'tracker' | 'matte')[]; build: (o: TemplateOpts) => N[] }
const n = (id: string, type: string, inp: Record<string, string> = {}, params: Record<string, any> = {}, x: Partial<N> = {}): N => ({ id, type, in: inp, params: Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')), ...x })
const zone = (x = 0.5, y = 0.5, w = 0.15, h = 0.2): Mask => ({ shapes: [{ type: 'ellipse', x, y, w, h, soft: 0.05 }] })

export const TEMPLATES: Template[] = [
  { id: 'vide', label: 'Graphe vide', doc: 'L’image du plan reliée à la sortie.', build: () => [n('plan', 'plan'), n('sortie', 'sortie', { image: 'plan' })] },
  { id: 'fond-vert', label: 'Fond vert', doc: 'Incrustation complète : écran nettoyé, différence d’écran, bords recolorés, lumière du décor sur les contours. Le décor est `media`, sinon les pistes du dessous.', ui: 'Détoure devant un fond vert ou bleu, retire la teinte des bords et y ramène la lumière du décor.', uses: ['media'], build: o => [
    n('plan', 'plan'), n('ecran', 'clean-plate', { image: 'plan' }, { color: o.color }), n('cle', 'screen-key', { image: 'plan', A: 'ecran' }), n('matte', 'matte-clean', { image: 'cle' }, { black: 0.02, white: 0.98 }),
    ...(o.media ? [n('decor', 'media', {}, { media: o.media })] : [n('decor', 'below')]), n('bords', 'light-wrap', { image: 'decor', A: 'matte' }, { amount: 0.5 }),
    ...(o.media ? [n('fusion', 'merge', { image: 'decor', A: 'bords' }), n('sortie', 'sortie', { image: 'fusion' })] : [n('sortie', 'sortie', { image: 'bords' })])] },
  { id: 'ecran', label: 'Remplacer un écran', doc: 'Pose `media` dans quatre coins, avec le suivi planaire `tracker`, floute les bords et tient prêt un nœud « Reflets », coupé, à activer si l’écran filmé était éteint ou vert uni.', ui: 'Accroche une image dans un écran, une affiche ou une fenêtre, et la garde en place quand la caméra bouge.', uses: ['media', 'tracker'], build: o => [
    n('plan', 'plan'), n('image', 'media', {}, { media: o.media, fit: 'étirer' }), n('coins', 'pin', { image: 'image' }, { tl: [0.3, 0.3], tr: [0.7, 0.3], br: [0.7, 0.7], bl: [0.3, 0.7], tracker: o.tracker }), n('bords', 'edge-blur', { image: 'pose', A: 'coins' }, { radius: 2, width: 2 }),
    n('pose', 'merge', { image: 'plan', A: 'coins' }), n('reflets', 'merge', { image: 'bords', A: 'plan' }, { op: 'screen' }, { mix: 0.15, on: false, name: 'Reflets', in: { image: 'bords', A: 'plan', mask: 'coins' } }), n('sortie', 'sortie', { image: 'reflets' })] },
  { id: 'effacer', label: 'Effacer par une image propre', doc: 'Fige une image où le décor est dégagé et la repose dans une zone dessinée, accrochée au suivi `tracker` si le cadre bouge.', ui: 'Cache un objet derrière une image du plan où le décor est dégagé.', uses: ['tracker'], build: o => [
    n('plan', 'plan'), n('propre', 'hold', { image: 'plan' }, { frame: o.frame ?? 0 }), n('accroche', 'transform', { image: 'propre' }, { tracker: o.tracker }), n('zone', 'roto', {}, {}, { mask: { ...zone(), ...(o.tracker ? { tracker: o.tracker } : {}) } }), n('pose', 'merge', { image: 'plan', A: 'accroche', mask: 'zone' }, { op: 'copy' }), n('sortie', 'sortie', { image: 'pose' })] },
  { id: 'passants', label: 'Vider un décor fixe', doc: 'La médiane de neuf images espacées fait disparaître ce qui bouge, si la caméra ne bouge pas.', ui: 'Fait disparaître ce qui bouge quand la caméra est fixe.', build: () => [n('plan', 'plan'), n('mediane', 'frame-blend', { image: 'plan' }, { count: 9, step: 12, mode: 'médiane' }), n('sortie', 'sortie', { image: 'mediane' })] },
  { id: 'sujet-fond', label: 'Sujet et décor séparés', doc: 'Avec un détourage `matte` : le décor et le sujet se corrigent chacun de leur côté avant d’être réunis.', ui: 'Corrige le personnage et le décor chacun de leur côté.', uses: ['matte'], build: o => [
    n('plan', 'plan'), n('matte', 'matte', {}, { matte: o.matte }), n('decor', 'color-correct', { image: 'plan' }, { exposure: -0.6, sat: 0.8 }, { name: 'Décor' }), n('sujet', 'color-correct', { image: 'plan' }, { exposure: 0.2 }, { name: 'Sujet' }), n('fusion', 'merge', { image: 'decor', A: 'sujet', mask: 'matte' }, { op: 'copy' }), n('sortie', 'sortie', { image: 'fusion' })] },
  { id: 'element', label: 'Ajouter un élément', doc: 'Pose `media` sur le plan : fumée, étincelles ou explosion filmées sur noir, en écran, avec sa place, sa couleur et son suivi.', ui: 'Ajoute de la fumée, des étincelles ou une explosion filmées sur fond noir.', uses: ['media', 'tracker'], build: o => [
    n('plan', 'plan'), n('element', 'media', {}, { media: o.media, fit: 'tout montrer' }), n('place', 'transform', { image: 'element' }, { tracker: o.tracker }), n('niveaux', 'grade', { image: 'place' }), n('fusion', 'merge', { image: 'plan', A: 'niveaux' }, { op: 'screen' }), n('sortie', 'sortie', { image: 'fusion' })] },
]
export const templateDef = (id: string) => TEMPLATES.find(t => t.id === id)

/** Place les nœuds de haut en bas : le fil principal reste vertical, les branches s'écartent. `all` : reprend aussi les nœuds déjà placés. */
export function layout(g: Graph, all = true) {
  const by = new Map(g.nodes.map(q => [q.id, q])), row = new Map<string, number>(), DX = 170, DY = 72
  const deep = (id: string, r: number, path: Set<string>) => { if (path.has(id) || path.size > 200) return; if ((row.get(id) ?? -1) >= r) return; row.set(id, r); path.add(id); for (const [, v] of links(by.get(id)!)) if (by.has(v)) deep(v, r + 1, path); path.delete(id) }
  const used = new Set(g.nodes.flatMap(q => links(q).map(([, v]) => v))), roots = g.nodes.filter(q => !used.has(q.id)).sort((a, b) => +(b.type === 'sortie') - +(a.type === 'sortie')); for (const r of roots) deep(r.id, 0, new Set())
  const col = new Map<string, number>(), taken = new Set<string>(); let far = 0
  const free = (c: number, r: number, dir: number) => { while (taken.has(`${c},${r}`)) c += dir; return c }
  const put = (id: string, c: number, dir: number) => {
    if (col.has(id)) return; const q = by.get(id)!, r = row.get(id) ?? 0, k = free(c, r, dir); col.set(id, k); taken.add(`${k},${r}`); far = Math.max(far, k)
    const main = q.in.image && by.has(q.in.image) ? q.in.image : undefined; if (main) { for (let i = r + 1; i < (row.get(main) ?? 0); i++) taken.add(`${k},${i}`); put(main, k, dir) }
    for (const [i, v] of links(q)) if (v !== main && by.has(v)) put(v, i === 'mask' ? k + 1 : k - 1, i === 'mask' ? 1 : -1)
  }
  roots.forEach((r, i) => put(r.id, i ? far + 1 : 0, 1))
  const top = Math.max(0, ...row.values()); for (const q of g.nodes) if (all || q.x === undefined || q.y === undefined) { q.x = (col.get(q.id) ?? 0) * DX; q.y = (top - (row.get(q.id) ?? 0)) * DY }
}
