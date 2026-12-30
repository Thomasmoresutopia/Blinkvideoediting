// Commandes de l'espace 3D : une scène au montage, un objet de plus, un mouvement de caméra.
import { z } from 'zod'
import { layout, templateDef } from '../engine/templates'
import { nodeDef, outNode } from '../engine/nodes'
import { add, cross, len, look, mul, sub, unit, type V3 } from '../engine/space'
import type { Ctx } from './commands'
import type { Kit } from './commands-film'
import * as ops from './ops'
import type { Clip, Graph, GraphNode, Key } from './types'
import { at, ease, isAnim, uid } from './util'

export const MOVES = ['avancer', 'reculer', 'aller à gauche', 'aller à droite', 'monter', 'descendre', 'tourner autour', 'panoramique gauche', 'panoramique droite', 'panoramique haut', 'panoramique bas', 'zoom avant', 'zoom arrière', 'zoom compensé', 'caméra portée', 'fixe'] as const
export type Move = typeof MOVES[number]
const op = (n?: GraphNode) => n && nodeDef(n.type)?.op, RIG = new Set(['camera-3d', 'light-3d', 'sky-3d'])
/** Nœud de rendu d'un graphe, et sa caméra à l'antenne. */
export const renderOf = (g?: Graph) => g?.nodes.find(n => n.type === 'render-3d' && n.on !== false)
export const cameraOf = (g?: Graph) => g?.nodes.findLast(n => n.type === 'camera-3d' && n.on !== false)
/** Endroit de la chaîne où poser un objet : avant les caméras et les lumières, pour que le graphe reste lisible. */
function insert(g: Graph, n: GraphNode) { let cur = renderOf(g)!; const by = (id?: string) => g.nodes.find(q => q.id === id); for (let i = 0; i < 200; i++) { const q = by(cur.in.image); if (!q || !RIG.has(q.type)) break; cur = q } if (cur.in.image) n.in.image = cur.in.image; cur.in.image = n.id; g.nodes.push(n) }
export const freeId = (g: Graph, base: string) => { let id = base; for (let i = 2; g.nodes.some(n => n.id === id); i++) id = `${base}-${i}`; return id }

/** Les images clés d'un mouvement, à partir de la place actuelle de la caméra. */
export function moveKeys(m: Move, c: { pos: V3; target: V3; focal: number }, amount: number | undefined, a: number, b: number, e: any, fps: number, seed = 1): Partial<Record<'pos' | 'target' | 'focal', Key<any>[]>> {
  const { pos, target, focal } = c, d = len(sub(pos, target)) || 1, M = look(pos, target), X: V3 = [M[0], M[1], M[2]], n = Math.max(1, b - a), r = (v: V3): V3 => v.map(x => +x.toFixed(5)) as V3
  const two = (k: string, u: any, v: any) => ({ [k]: [{ t: a, v: u, e }, { t: b, v }] }), many = (steps: number, f: (k: number) => Record<string, any>) => { const o: Record<string, Key<any>[]> = {}; for (let i = 0; i <= steps; i++) for (const [k, v] of Object.entries(f(ease(e, i / steps)))) (o[k] ??= []).push({ t: Math.round(a + n * i / steps), v, e: 'linear' }); return o }
  const turn = (v: V3, ax: V3, g: number): V3 => { const k = g * Math.PI / 180, u = unit(ax), s = Math.sin(k), q = Math.cos(k), w = cross(u, v), p = u[0] * v[0] + u[1] * v[1] + u[2] * v[2]; return add(add(mul(v, q), mul(w, s)), mul(u, p * (1 - q))) }, shift = (v: V3) => ({ ...two('pos', r(pos), r(add(pos, v))), ...two('target', r(target), r(add(target, v))) })
  switch (m) {
    case 'avancer': case 'reculer': { const k = amount ?? 0.35 * d; return two('pos', r(pos), r(add(pos, mul(unit(sub(target, pos)), m === 'avancer' ? Math.min(k, d * 0.97) : -k)))) }
    case 'aller à gauche': return shift(mul(X, -(amount ?? d * 0.3))); case 'aller à droite': return shift(mul(X, amount ?? d * 0.3))
    case 'monter': return two('pos', r(pos), r(add(pos, [0, amount ?? d * 0.35, 0]))); case 'descendre': return two('pos', r(pos), r(add(pos, [0, -(amount ?? d * 0.35), 0])))
    case 'tourner autour': { const g = amount ?? 45; return many(Math.min(48, Math.max(4, Math.ceil(Math.abs(g) / 8), Math.ceil(n / 12))), k => ({ pos: r(add(target, turn(sub(pos, target), [0, 1, 0], g * k))) })) }
    case 'panoramique gauche': case 'panoramique droite': case 'panoramique haut': case 'panoramique bas': { const g = (amount ?? 20) * (m === 'panoramique droite' || m === 'panoramique bas' ? -1 : 1), ax: V3 = /haut|bas/.test(m) ? X : [0, 1, 0]; return many(Math.min(24, Math.max(4, Math.ceil(n / 12))), k => ({ target: r(add(pos, turn(sub(target, pos), ax, g * k))) })) }
    case 'zoom avant': return two('focal', focal, +(focal * (amount ?? 1.6)).toFixed(3)); case 'zoom arrière': return two('focal', focal, +(focal / (amount ?? 1.6)).toFixed(3))
    // La cible garde sa taille, le décor s'écrase ou se creuse.
    case 'zoom compensé': { const k1 = amount ?? 0.45; return many(Math.min(32, Math.max(6, Math.ceil(n / 6))), k => { const s = 1 + (k1 - 1) * k; return { pos: r(add(target, mul(sub(pos, target), s))), focal: +(focal * s).toFixed(4) } }) }
    case 'caméra portée': { const k = (amount ?? 1) * d * 0.012, st = Math.max(2, Math.round(fps / 5)), R = (i: number, j: number) => { const s = Math.sin(i * 12.9898 + j * 78.233 + seed * 37.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1 }, P: Key<any>[] = [], T: Key<any>[] = []; for (let i = 0; i * st <= n; i++) { const t = a + i * st; P.push({ t, v: r(add(pos, [R(i, 1) * k, R(i, 2) * k, R(i, 3) * k * 0.6])) }); T.push({ t, v: r(add(target, [R(i, 4) * k * 0.9, R(i, 5) * k * 0.7, 0])) }) } return { pos: P, target: T } }
  } return {}
}

export function spaceCommands({ cmd, Time, T, sel, vis, brief }: Kit, deps: { checkParams: (c: Ctx, type: string, v: any) => any; topVideo: (c: Ctx, from: number, to: number) => string | undefined }) {
  const known = (c: Ctx, a: any) => { if (a.model && !c.p.models?.[a.model]) ops.err(`Modèle 3D inconnu : ${a.model}. import_media l’importe.`); if (a.media && !c.p.media[a.media]) ops.err(`Média inconnu : ${a.media}.`); if (a.solve && !c.p.solves?.[a.solve]) ops.err(`Caméra retrouvée inconnue : ${a.solve}. solve_camera la calcule.`) }
  const build = (id: string, o: any): Graph => { const g: Graph = { nodes: templateDef(id)!.build(o).map(n => ({ ...n, in: n.in ?? {}, params: n.params ?? {} })) as GraphNode[] }; layout(g); return g }
  const info = (x: Clip) => ({ graph: x.graph!.nodes.map(n => ({ id: n.id, type: n.type, ...(Object.keys(n.in).length ? { in: n.in } : {}) })) })
  cmd('add_scene', (a: any) => a.text ? 'Titre en volume' : 'Scène 3D', 'Pose au montage une scène 3D prête : objet, sol, lumières, caméra et rendu, sur fond transparent au-dessus de l’image. text : un titre en volume ; model : un modèle importé ; media : une image dans l’espace ; sinon un cube à remplacer. Règle ensuite ses nœuds avec edit_graph, ajoute des objets avec add_object3d, bouge la caméra avec move_camera. floor : sol visible, ombres seules, ou aucun.', { at: Time.optional(), duration: Time.default('5s'), text: z.string().optional(), model: z.string().optional(), media: z.string().optional(), color: z.string().optional(), floor: z.enum(['visible', 'ombres', 'aucun']).optional(), name: z.string().optional(), track: z.string().optional() }, (c, a) => {
    known(c, a); const s = a.at === undefined ? c.playhead : T(c, a.at), d = Math.max(1, T(c, a.duration)), under = deps.topVideo(c, s, s + d), t = a.track ? ops.getTrack(c.tl, a.track) : ops.freeTrack(c.tl, 'video', s, s + d, under), floor = a.floor ?? (under ? 'ombres' : a.text ? 'aucun' : 'visible')
    const x: Clip = { id: uid('c'), kind: 'generator', name: a.name ?? (a.text ? a.text.split('\n')[0].slice(0, 40) : a.model ? c.p.models![a.model].name : 'Scène 3D'), track: t.id, start: s, dur: d, in: 0, gen: { type: 'scene', params: {} }, graph: build(a.text ? 'titre-3d' : 'scene-3d', { ...a, floor }) }
    ops.place(c.tl, [x], 'overwrite'); c.select = [x.id]; return { ...(brief(c, x) as any), ...info(x) }
  })
  cmd('add_object3d', (a: any) => ({ 'text-3d': 'Texte en volume', 'model-3d': 'Modèle 3D', 'image-3d': 'Image dans l’espace', 'light-3d': 'Lumière', 'relief-3d': 'Logo en volume' } as Record<string, string>)[a.type] ?? 'Objet 3D', 'Ajoute un objet, une lumière ou une caméra à la scène 3D d’un plan, et crée la scène s’il n’en a pas (le plan passe alors derrière). type : image-3d, shape-3d, text-3d, relief-3d, model-3d, light-3d, sky-3d, camera-3d ; params : ceux de list_nodes (catégorie 3D). media donne l’image de image-3d et relief-3d, ou habille les autres.', { clip: z.string().optional(), type: z.enum(['image-3d', 'shape-3d', 'text-3d', 'relief-3d', 'model-3d', 'light-3d', 'sky-3d', 'camera-3d']), params: z.record(z.string(), z.any()).default({}), media: z.string().optional(), id: z.string().regex(/^[\w-]{1,40}$/).optional(), name: z.string().max(80).optional() }, (c, a) => {
    known(c, { media: a.media, model: a.params.model }); const x = vis(c, sel(c, a.clip ? [a.clip] : undefined)[0]); if (a.type === 'model-3d' && !a.params.model) ops.err('Donne params.model, l’identifiant d’un modèle importé.'); if ((a.type === 'image-3d' || a.type === 'relief-3d') && !a.media) ops.err('Donne media : l’image à poser.')
    if (!renderOf(x.graph)) { const g = x.graph, o = g && outNode(g); if (!g || !o) x.graph = build('scene-vide', {}); else { const r: GraphNode = { id: freeId(g, 'rendu'), type: 'render-3d', in: o.in.image ? { A: o.in.image } : {}, params: {} }; g.nodes.push(r); o.in.image = r.id } }
    const g = x.graph!, id = a.id && !g.nodes.some(n => n.id === a.id) ? a.id : freeId(g, a.id ?? a.type.replace('-3d', '')), n: GraphNode = { id, type: a.type, in: {}, params: deps.checkParams(c, a.type, { ...a.params }), ...(a.name ? { name: a.name } : {}) }
    if (a.media) { const m = freeId(g, 'image'); g.nodes.push({ id: m, type: 'media', in: {}, params: { media: a.media }, name: c.p.media[a.media].name.slice(0, 40) }); n.in.A = m } insert(g, n); layout(g); return { clip: x.id, node: id, ...info(x) }
  })
  cmd('set_solve', 'Caméra retrouvée : sol et échelle', 'Remplace le repère d’une caméra retrouvée.', { solve: z.string(), poses: z.array(z.array(z.number())), points: z.array(z.array(z.number())) }, (c, a) => { const s = c.p.solves?.[a.solve]; if (!s) ops.err(`Caméra retrouvée inconnue : ${a.solve}.`); s!.poses = a.poses; s!.points = a.points; return { solve: a.solve } })
  cmd('move_camera', (a: any) => `Caméra : ${a.move}`, 'Fait bouger la caméra 3D d’un plan : écrit les images clés de sa position, de sa cible ou de sa focale. amount : mètres pour avancer, reculer, aller, monter, descendre ; degrés pour tourner autour et les panoramiques ; facteur pour les zooms (zoom compensé : distance finale, 0.45 rapproche) ; force pour la caméra portée. from et to : passage du plan, en temps relatif à son début ; tout le plan par défaut. chain : part de la fin du mouvement précédent au lieu de le remplacer.', { clip: z.string().optional(), node: z.string().optional().describe('Nœud Caméra, si le plan en a plusieurs'), move: z.enum(MOVES), amount: z.number().optional(), from: Time.optional(), to: Time.optional(), ease: z.enum(['linear', 'in', 'out', 'inout']).default('inout'), chain: z.boolean().default(false) }, (c, a) => {
    const x = vis(c, sel(c, a.clip ? [a.clip] : undefined)[0]), g = x.graph; if (!g || !g.nodes.some(n => op(n) === 'solid' || op(n) === 'render3d')) ops.err('Ce plan n’a pas de scène 3D. add_scene ou add_object3d en crée une.')
    let cam = a.node ? g!.nodes.find(n => n.id === a.node && n.type === 'camera-3d') ?? ops.err(`${a.node} n’est pas une caméra.`) : cameraOf(g)
    if (!cam) { cam = { id: freeId(g!, 'camera'), type: 'camera-3d', in: {}, params: {} }; const r = renderOf(g); if (!r) ops.err('Cette composition n’a pas de nœud Rendu 3D.'); cam.in = r!.in.image ? { image: r!.in.image } : {}; r!.in.image = cam.id; g!.nodes.push(cam); layout(g!) }
    if (cam.params.solve) ops.err('Cette caméra suit le plan filmé : elle ne se déplace pas à la main. Bouge plutôt l’objet.')
    const A = a.from === undefined ? 0 : T(c, a.from), B = a.to === undefined ? x.dur - 1 : Math.min(x.dur - 1, T(c, a.to)); if (B <= A) ops.err('Le passage est vide : to doit venir après from.')
    const P = cam.params, d = nodeDef('camera-3d')!, when = a.chain ? A : isAnim(P.pos) || isAnim(P.target) || isAnim(P.focal) ? 0 : A, V = (k: string): any => at(P[k], when, d.params.find(q => q.id === k)!.def)
    if (V('aim') !== 'vers un point') { const p = V('pos') as V3, r = V('rot') as V3, t = Math.PI / 180, z: V3 = [Math.sin(r[1] * t) * Math.cos(r[0] * t), -Math.sin(r[0] * t), Math.cos(r[1] * t) * Math.cos(r[0] * t)]; P.target = add(p, mul(z, -(+V('focus') || 5))); P.aim = 'vers un point'; if (!P.roll) P.roll = r[2] }
    const now = { pos: V('pos') as V3, target: at(P.target, when, [0, 0, 0]) as V3, focal: +V('focal') }, keys = a.move === 'fixe' ? {} : moveKeys(a.move, now, a.amount, A, B, a.ease, c.tl.fps[0] / c.tl.fps[1])
    for (const k of ['pos', 'target', 'focal'] as const) { const old = P[k]; if (keys[k]) { const l = keys[k]!; P[k] = { k: a.chain && isAnim(old) ? [...old.k.filter((q: Key<any>) => q.t < A), ...l] : l } } else if (!a.chain) P[k] = now[k] }
    c.select = [x.id]; return { clip: x.id, camera: cam.id, move: a.move, from: A, to: B, ends_at: Object.fromEntries((['pos', 'target', 'focal'] as const).map(k => [k, at(P[k], B, undefined)])) }
  })
}
