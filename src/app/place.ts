// Poser un objet dans un plan filmé, comme le ferait un truquiste : où il repose, d'où vient la lumière, ce qui passe devant, quel grain. L'écran et l'agent appellent les mêmes fonctions ; chaque supposition est dite.
import { depth, solveCamera, solveView, toClip } from '../agent/tools'
import { health, mend, path, prune, type Health } from '../core/camera-health'
import { bright, depthLine, guessLight, luma, mean, noise, slip, softness, type Side } from '../core/plate'
import type { Clip, Graph } from '../core/types'
import { clipEnd, fpsOf, srcTime } from '../core/util'
import { project, unit, dir4, at4, add, mul, len, sub, type Solve, type V3 } from '../engine/space'
import { solveCam, support } from '../engine/solved'
import { player } from './player'
import { commit, get, tlOf } from './store'

const bad = (m: string): never => { throw new Error(m) }, r = (v: number, d = 3) => +v.toFixed(d), PX = 1920
const lab = (s: Solve) => (get().project.solves ?? {})[s.id] ?? s
/** Images du montage où la caméra est connue. */
function reachOf(c: Clip, s: Solve): number[] { const tl = tlOf(), o: number[] = []; for (let f = c.start; f < clipEnd(c); f++) { const t = srcTime(tl, c, f - c.start); if (t >= s.from - 0.5 / s.fps && t <= s.from + (s.poses.length - 0.5) / s.fps) o.push(f) } return o }

export interface PlaceOpts {
  clip?: string; solve?: string; at?: number; x?: number; y?: number
  model?: string; media?: string; shape?: string; color?: string; name?: string
  /** Plus grande dimension en mètres (hauteur pour une image). */ size?: number; turn?: number
  light?: Side; soft?: number; occlusion?: 'auto' | 'profondeur' | 'aucune'; front?: string; focal?: number; grain?: boolean
}
export async function placeObject(o: PlaceOpts, c: { turn?: string; signal?: AbortSignal } = {}) {
  const doubts: string[] = [], known = () => { try { return solveView(o.solve, o.clip, o.at) } catch (e: any) { if (!/Aucune caméra retrouvée/.test(e.message) && Object.keys(get().project.solves ?? {}).length && !/inconnue/.test(e.message)) throw e; return null } }
  if (o.model && !get().project.models?.[o.model]) bad(`Modèle 3D inconnu : ${o.model}. Importe-le d’abord.`); if (o.media && !get().project.media[o.media]) bad(`Média inconnu : ${o.media}.`)
  const z = get().zone, px = o.x ?? (z ? z.x + z.w / 2 : bad('Dis où poser l’objet : un point de l’image, ou une zone montrée.')), py = o.y ?? (z ? z.y + z.h * 0.75 : 0.7); let v = known(), solved = false
  if (!v) { const id = o.clip ?? get().selection[0]; const k = await solveCamera(id as any, { focal: o.focal }, c.signal); solved = true; v = solveView(k.solve, k.clip, o.at) } if (c.signal?.aborted) bad('Annulé')
  const s = v.s, cam = solveCam(s, v.t), as = v.aspect, eye = at4(cam.m), at = v.pt({ x: px, y: py }); if (at[0] < 0 || at[0] > 1 || at[1] < 0 || at[1] > 1) bad('Ce point tombe hors du plan filmé.')
  const q = support(s, cam, as, at) ?? bad('Ce point est au-dessus de l’horizon : montre l’endroit exact où l’objet touche la table ou le sol.'), D = Math.max(0.05, len(sub(q.p, eye))), H = health(s)
  if (q.kind === 'supposé') doubts.push(s.fixed ? 'La caméra ne se déplace pas : la surface est supposée être un sol, à 1,60 m sous l’objectif.' : 'Aucun point suivi à cet endroit : l’objet est posé à la hauteur du sol, à vérifier.'); else if (q.off > D * 0.006) doubts.push('La surface trouvée n’est pas bien plane autour de ce point.')
  if (!H.ok) doubts.push(`La caméra retrouvée est douteuse par endroits (écart moyen ${r(s.error, 2)} pixel) : voir camera_report.`)

  // Taille : la vraie si le modèle la donne et que l'échelle du plan est mesurée, sinon une taille lisible à l'image.
  const M = o.model ? get().project.models![o.model] : undefined, own = M ? Math.max(...M.size) : 0, frame = D * cam.sensor / cam.focal / as; let size = o.size
  if (!size) { size = s.known && own > 0.01 && own < 20 ? own : frame * 0.24; doubts.push(s.known && size === own ? `Taille du fichier gardée : ${r(own, 2)} m.` : `Taille supposée : ${r(size, 2)} m. Donne size si tu la connais.`) } if (!s.known) doubts.push('Échelle du plan supposée (objectif à 1,60 m du sol). orient_camera la règle sur une longueur réelle.')
  const wide = M ? size * Math.max(M.size[0], M.size[2]) / own : size, yaw = Math.atan2(eye[0] - q.p[0], eye[2] - q.p[2]) * 180 / Math.PI + (o.turn ?? 0), base = { pos: q.p.map(x => r(x, 5)), rot: [0, r(yaw, 2), 0] }
  if (q.kind === 'surface' && q.reach < wide * 0.6) doubts.push('L’objet est presque aussi large que la surface reconnue : regarde s’il dépasse du bord.')
  const object = o.model ? { type: 'model-3d', params: { model: o.model, ...base, fit: true, stand: true, scale: r(size, 5), shadow: true }, name: o.name ?? M!.name } : o.media ? { type: 'image-3d', params: { ...base, pos: [base.pos[0], r(q.p[1] + size / 2, 5), base.pos[2]], scale: r(size, 5), lit: true, shadow: true }, media: o.media, name: o.name ?? get().project.media[o.media].name }
    : { type: 'shape-3d', params: { ...base, shape: o.shape ?? 'cube', size: [size, size, size], round: (o.shape ?? 'cube') === 'cube' ? r(size * 0.04, 4) : 0, stand: true, shadow: true, ...(o.color ? { color: o.color } : {}) }, name: o.name ?? 'Objet' }

  // Lumière : quantité et teinte mesurées autour du point ; la direction n'est qu'une supposition si on ne la donne pas.
  const tl = tlOf(), P = get().project, clean = await player.plate(P, tl, v.c, v.f, Math.min(1920, P.media[s.media].width ?? 1920)), here = bright(mean(clean, px, py, 0.05)), all = bright(mean(clean)), g = guessLight(clean), from = o.light ?? g.from, soft = o.soft ?? r(3 + (1 - g.hard) * 14, 1), share = 0.35 + 0.35 * (soft < 8 ? 1 : 0.4), need = Math.max(0.02, here) / 0.4
  if (!o.light) doubts.push(`Lumière supposée venir ${{ gauche: 'de la gauche', droite: 'de la droite', face: 'de face', 'contre-jour': 'de derrière', dessus: 'du dessus' }[from]}, d’après les parties claires de l’image. Corrige avec light.`)
  const flat = (a: V3): V3 => unit([a[0], 0, a[2]]), X = flat(dir4(cam.m, [1, 0, 0])), Z = flat(dir4(cam.m, [0, 0, 1])), k = { gauche: [-1, 1, 0.45], droite: [1, 1, 0.45], face: [0.35, 0.8, 1], 'contre-jour': [0.25, 0.8, -1], dessus: [0.2, 1.6, 0.2] }[from], dir = unit(add(add(mul(X, k[0]), [0, k[1], 0]), mul(Z, k[2]))), clamp = (x: number) => r(Math.min(40, Math.max(0.01, x)), 4)
  const hex = '#' + ap1Hex(g.tint), sun = { kind: 'soleil', pos: add(q.p, mul(dir, size * 6)).map(x => r(x, 4)), target: base.pos, power: clamp(need * share / Math.max(0.3, dir[1])), soft, color: hex, shadow: true }, sky = { power: clamp(need * (1 - share) / Math.max(0.005, all)) }

  // Grain et douceur, mesurés sur l'image à sa taille d'origine, puis ramenés à une image de 1080 lignes.
  const n = noise(clean), sf = softness(clean), up = 1080 / clean.h, grain = o.grain === false || !n.sigma ? 0 : r(Math.min(0.2, n.sigma / 0.42), 4)

  // Passage derrière le décor : nécessaire si des points connus passent devant l'objet, ou si une carte de profondeur est déjà là.
  const frames = reachOf(v.c, s), mid = add(q.p, [0, size / 2, 0]) as V3, some = frames.filter((_, i) => i % Math.max(1, Math.floor(frames.length / 12)) === 0); let before = 0
  if (!s.fixed) for (const f of some) { const u = solveCam(s, srcTime(tl, v.c, f - v.c.start)), [a, b, w] = project(u, as, mid); if (!(w > 0)) continue; const R = size / w * u.focal / u.sensor * 0.55; before = Math.max(before, s.points.filter(p => { const [x, y, d] = project(u, as, p as unknown as V3); return d > 0 && d < (w - size * 0.7) * 0.94 && Math.hypot(x - a, (y - b) / as) < R }).length) }
  const maps = () => Object.values(get().project.mattes).findLast(m => m.media === s.media && m.kind === 'depth' && m.from <= v!.t + 0.1 && m.to >= v!.t - 0.1), mode = o.occlusion ?? 'auto'; let map = mode === 'aucune' || o.front && mode === 'auto' ? undefined : maps(), hide: { slope: number; base: number } | undefined
  if (!map && (mode === 'profondeur' || mode === 'auto' && !o.front && before >= 4)) { try { const d = await depth(v.c.id, c.signal); map = get().project.mattes[d.matte] } catch (e: any) { if (mode === 'profondeur' || c.signal?.aborted) throw e; doubts.push(`Des éléments du décor passent devant l’objet, mais la profondeur n’a pas pu être calculée (${e.message}).`) } }
  if (map) { const l: { d: number; i: number }[] = [], G: Graph = { nodes: [{ id: 'plan', type: 'plan', in: {}, params: {} }, { id: 'm', type: 'matte', in: {}, params: { matte: map.id } }, { id: 'sortie', type: 'sortie', in: { image: 'm' }, params: {} }] as any }; for (const f of some.filter((_, i) => i % 3 === 0)) { const d = await player.plate(get().project, tl, v.c, f, 640, G), u = solveCam(s, srcTime(tl, v.c, f - v.c.start)); for (const p of s.points) { const [x, y, w] = project(u, as, p as unknown as V3); if (!(w > 0) || x < 0.01 || x > 0.99 || y < 0.01 || y > 0.99) continue; const [a, b] = back(v.c, f, x, y); if (a < 0 || b < 0 || a >= 1 || b >= 1) continue; const t = d.data[(Math.floor(b * d.h) * d.w + Math.floor(a * d.w)) * 4]; if (t > 0.01) l.push({ d: t, i: 1 / w }) } }
    const e = depthLine(l); if (e && e.fit > 0.55 && e.slope > 0) hide = { slope: r(e.slope, 5), base: r(e.base, 5) }; else { map = undefined; doubts.push('La profondeur calculée ne s’accorde pas avec la caméra retrouvée : l’objet ne passera derrière rien. Détoure ce qui doit passer devant et donne front.') } }
  else if (mode === 'auto' && !o.front && !doubts.some(q => /profondeur/.test(q))) doubts.push('Rien de fixe ne passe devant l’objet. Si une personne passe devant, détoure-la et donne front, ou demande occlusion: profondeur.')

  const w = commit([['place_in_shot', { clip: v.c.id, solve: s.id, object, floor: { pos: base.pos, size: r(q.kind === 'surface' ? Math.max(size * 2.5, q.reach * 2.2) : Math.max(size * 12, 6), 3), opacity: r(Math.min(0.85, share + 0.1), 2) }, sun, sky, integrate: { ...(hide ?? { hide: 0 }), grain, size: r(Math.min(6, Math.max(0.5, n.size * up)), 2), soft: r(Math.min(3, sf * up * 0.8), 2) }, view: { near: 0.05, far: r(D * 6 + 10, 2) }, ...(map ? { depth: map.id } : {}), ...(o.front ? { front: o.front } : {}) }]], { by: c.turn ? 'agent' : 'user', turn: c.turn, label: `Poser « ${object.name} » dans le plan`, select: false })[0] as any
  const a = s.fixed ? null : await anchor(v.c.id, s.id, q.p, size, c.signal).catch(() => null); if (a && a.slip_px > 2) doubts.push(`Le décor glisse de ${a.slip_px} pixels sous l’objet autour de l’image ${a.worst_frame} : corrige la caméra (mend_camera) ou relance-la sur un passage plus court.`)
  return { clip: v.c.id, node: w.node, solve: s.id, solved_now: solved || undefined, joined_scene: w.joined || undefined, position_m: base.pos, size_m: r(size), distance_m: r(D, 2), rests_on: { kind: q.kind, tracked_points: q.points, height_m: r(q.p[1], 3) }, light: { from, power: sun.power, soft, color: hex, guessed: !o.light || undefined }, shadow: true, grain: grain || undefined, behind: hide ? 'profondeur' : o.front ? 'détourage' : undefined, anchor: a ?? undefined, doubts }
}
/** Point du média → point de l'image montée. */
function back(c: Clip, f: number, x: number, y: number): [number, number] { const [a, b] = toClip(c, f, 0, 0), [p, q] = toClip(c, f, 1, 1); return [(x - a) / (p - a || 1), (y - b) / (q - b || 1)] }
/** Teinte linéaire ACEScg → couleur affichable. */
function ap1Hex(c: number[]) { const m = [1.70505, -0.62179, -0.08326, -0.13026, 1.1408, -0.01055, -0.024, -0.12897, 1.15297], v = [0, 1, 2].map(i => Math.max(0, m[i * 3] * c[0] + m[i * 3 + 1] * c[1] + m[i * 3 + 2] * c[2])), x = Math.max(...v, 1e-6); return v.map(q => Math.round((q / x) ** (1 / 2.4) * 255).toString(16).padStart(2, '0')).join('') }

/** Contrôle d'ancrage, indépendant du calcul de la caméra : on revoit le décor autour du point, image après image, et on mesure de combien il s'écarte de l'endroit prévu. */
export async function anchor(clip: string, solve: string, p: V3, size = 1, signal?: AbortSignal) {
  const v = solveView(solve, clip), s = lab(v.s), tl = tlOf(), all = reachOf(v.c, s), step = Math.max(1, Math.min(Math.round(fpsOf(tl) / 4), Math.ceil(all.length / 40))), fs = all.filter((_, i) => i % step === 0); if (fs.length < 2) return null
  const near = [...s.points].map(q => ({ q: q.slice(0, 3) as V3, d: len(sub(q as unknown as V3, p)) })).sort((a, b) => a.d - b.d).slice(0, 14); let prev: { g: Float32Array; w: number; h: number; at: (q: V3) => number[] } | undefined, X = 0, Y = 0, worst = { v: 0, f: fs[0] }, seen = 0; const drift: { frame: number; px: number }[] = []
  for (const f of fs) { if (signal?.aborted) bad('Annulé'); const d = await player.plate(get().project, tl, v.c, f, 960), u = solveCam(s, srcTime(tl, v.c, f - v.c.start)), at = (q: V3) => { const [x, y, w] = project(u, v.aspect, q); if (!(w > 0)) return [-9, -9]; const [a, b] = back(v.c, f, x, y); return [a * d.w - 0.5, b * d.h - 0.5] }, now = { g: luma(d), w: d.w, h: d.h, at }
    if (prev) { const l = near.map(n => slip(prev!.g, now.g, d.w, d.h, prev!.at(n.q), now.at(n.q))).filter(x => !!x) as { x: number; y: number }[]; if (l.length >= 3) { const m = (k: 'x' | 'y') => l.map(q => q[k]).sort((a, b) => a - b)[l.length >> 1]; X += m('x'); Y += m('y'); seen++; const e = Math.hypot(X, Y) * PX / d.w; drift.push({ frame: f, px: r(e, 2) }); if (e > worst.v) worst = { v: e, f } } } prev = now }
  void size; return seen < Math.max(2, fs.length * 0.4) ? null : { slip_px: r(worst.v, 2), worst_frame: worst.f, checked_frames: seen, by: 'détails du décor revus dans l’image, en pixels d’une image de 1920' }
}

const frameAt = (c: Clip, s: Solve, i: number) => { const l = reachOf(c, s), tl = tlOf(); return l.find(f => (srcTime(tl, c, f - c.start) - s.from) * s.fps >= i - 0.5) }
/** Bilan d'une caméra retrouvée : images douteuses, trajet, et ce qui reste supposé. */
export function cameraReport(solve?: string, clip?: string): Health & { solve: string; clip: string; label: string; focal: number; path: ReturnType<typeof path>; spans: { from?: number; to?: number; first: number; last: number; why: string }[]; per?: number[][]; points: number } {
  const v = solveView(solve, clip), s = v.s, h = health(s); return { ...h, solve: s.id, clip: v.c.id, label: s.label, focal: r(s.focal, 1), path: path(s), points: s.points.length, per: s.per, spans: h.weak.map(w => ({ from: frameAt(v.c, s, w.from), to: frameAt(v.c, s, w.to), first: w.from, last: w.to, why: w.why })) }
}
/** Corrige un passage, sans relancer le calcul. from et to en images du montage. */
export function mendCamera(o: { solve?: string; clip?: string; from?: number; to?: number; how?: 'relier' | 'lisser'; force?: number; drop?: number }, turn?: string) {
  const v = solveView(o.solve, o.clip), s = v.s, tl = tlOf(), I = (f: number) => Math.round((srcTime(tl, v.c, f - v.c.start) - s.from) * s.fps); let q = s; const n = s.points.length
  if (o.how) { if (o.from === undefined || o.to === undefined) bad('Donne from et to, les bords du passage à corriger.'); q = mend(q, I(o.from!), I(o.to!), o.how, o.force) } if (o.drop) { q = prune(q, o.drop); if (q.points.length < 30) bad(`Il ne resterait que ${q.points.length} points : garde une limite plus haute.`) } if (q === s) bad('Rien à corriger : donne how, ou drop.')
  commit([['set_solve', { solve: s.id, poses: q.poses, points: q.points, ...(o.how && s.per ? { per: s.per.map((p, i) => i >= I(o.from!) && i <= I(o.to!) ? [-1, 99, 99] : p) } : {}) }]], { by: turn ? 'agent' : 'user', turn, label: o.how ? `Caméra : ${o.how} un passage` : 'Caméra : retirer des points', select: false }); return { solve: s.id, points_removed: n - q.points.length || undefined, next: 'Contrôle l’ancrage des objets posés avec check_anchor.' }
}

