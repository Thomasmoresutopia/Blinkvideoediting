// Sortir un étalonnage vers un autre logiciel : table .cube.
import type { Clip, GradeNode, InputSpace, Project, Timeline } from '../core/types'
import type { Renderer } from '../engine/renderer'
import { SPACES } from '../engine/color'
import { still } from '../core/cdl'
import { needLuts } from './player'

/** Ce qu'une table de couleurs ne peut pas porter : tout ce qui dépend de l'endroit ou du temps. */
export function lutLimits(nodes: GradeNode[]): string[] {
  const o = new Set<string>(); for (const n of nodes) if (n.on) { if (n.mask?.shapes.length) o.add('les zones dessinées'); if (n.mask?.matte) o.add('les détourages'); if (n.detail) o.add('le détail des tons moyens'); if (n.key?.on && (n.key.denoise || n.key.grow || n.key.blur)) o.add('le débruitage, l’extension et le flou des sélections'); if (Object.values(n).some(v => v && typeof v === 'object' && 'k' in (v as any))) o.add('les images clés') } return [...o]
}
/** Étalonnage d'un plan calculé sur une grille N×N×N, en valeurs Rec.709 (gamma 2,4). `from` : espace attendu en entrée. */
export async function bake(R: Renderer, p: Project, c: Clip, n: number, from: InputSpace): Promise<Float32Array> {
  await needLuts(p); const g = R.gl, gl = g.gl, /* dimensions paires : le décodage arrondit à deux pixels */ N = 2 * Math.ceil(Math.sqrt(n) / 2), W = N * n, H = 2 * Math.ceil(n / N / 2) * n, at = (r: number, y: number, b: number) => ((Math.floor(b / N) * n + y) * W + (b % N) * n + r) * 4, d = new Float32Array(W * H * 4); for (let b = 0; b < n; b++) for (let y = 0; y < n; y++) for (let r = 0; r < n; r++) d.set([r / (n - 1), y / (n - 1), b / (n - 1), 1], at(r, y, b))
  const flat = (x: GradeNode): GradeNode => { const q: any = Object.fromEntries(Object.entries(x).map(([k, v]) => [k, still(v)])); delete q.mask; delete q.detail; if (q.key) q.key = { ...q.key, denoise: 0, grow: 0, blur: 0, show: false }; return q }
  const nodes = (c.grade?.nodes ?? []).filter(x => x.on && !(x.mask && (x.mask.shapes.length || x.mask.matte))).map(flat), k: Clip = { id: 'lut', kind: 'media', name: 'lut', media: 'lut', track: 'v', start: 0, dur: 1, in: 0, grade: { nodes, rolloff: c.grade?.rolloff } }
  const tl: Timeline = { id: 'lut', name: 'lut', width: W, height: H, fps: [25, 1], output: 'rec709', markers: [], tracks: [{ id: 'v', kind: 'video', name: 'V' }], clips: { lut: k } }, q: Project = { ...p, active: 'lut', timelines: { lut: tl }, media: { lut: { id: 'lut', name: 'lut', kind: 'image', path: '', duration: 1, width: W, height: H, fps: 25, hasAudio: false, space: from } as any } }
  const t = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, W, H, 0, gl.RGBA, gl.FLOAT, d); g.params(gl.NEAREST); const depth = g.depth; g.depth = 'f32'
  try { const o = R.output(tl, R.render(q, tl, 0, new Map([['media:lut@0', { tex: t, w: W, h: H }]])), 'f32')!, v = R.readF(o), r = new Float32Array(n ** 3 * 3); g.endFrame(); let i = 0; for (let b = 0; b < n; b++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const a = at(x, y, b); r[i++] = v[a]; r[i++] = v[a + 1]; r[i++] = v[a + 2] } return r } finally { g.depth = depth; gl.deleteTexture(t) }
}
export function cube(d: Float32Array, n: number, title: string, from: InputSpace) { const l = [`TITLE "${title.replace(/["\n]/g, ' ')}"`, `# Entrée : ${SPACES[from].label}. Sortie : Rec.709 (gamma 2.4).`, `LUT_3D_SIZE ${n}`, 'DOMAIN_MIN 0.0 0.0 0.0', 'DOMAIN_MAX 1.0 1.0 1.0', '']; for (let i = 0; i < d.length; i += 3) l.push(`${d[i].toFixed(7)} ${d[i + 1].toFixed(7)} ${d[i + 2].toFixed(7)}`); return l.join('\n') + '\n' }
