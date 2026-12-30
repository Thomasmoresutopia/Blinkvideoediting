// Modèles 3D du projet : import, relecture à l'ouverture, et ce que le moteur en demande.
import type { Model3D, Project } from '../core/types'
import { uid } from '../core/util'
import { DRACO, MODEL_EXT, readModel } from '../engine/models'
import type { Model } from '../engine/scene3d'
import { call, url } from './native'
import { get, resource, toast } from './store'

export { MODEL_EXT }
DRACO.text = async () => (await import('three/examples/jsm/libs/draco/gltf/draco_decoder.js?raw')).default as unknown as string
const OPEN = new Map<string, Model | null>(), wait = new Map<string, Promise<void>>()
export const modelOf = (id: string) => OPEN.get(id) ?? undefined
const neighbour = (file: string) => { const i = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')), dir = file.slice(0, i + 1); return (rel: string) => url(dir + rel) }
async function openModel(id: string, file: string) { await call('model.open', file); const r = await fetch(url(file)); if (!r.ok) throw new Error(`Modèle introuvable : ${file}`); const m = await readModel(id, file, await r.arrayBuffer(), neighbour(file)); OPEN.set(id, m); return m }
/** Charge les modèles du projet qui ne le sont pas encore. Rend ceux qui viennent d'arriver. */
export async function needModels(p: Project): Promise<string[]> {
  const out: string[] = []; for (const m of Object.values(p.models ?? {})) if (!OPEN.has(m.id)) { let w = wait.get(m.id); if (!w) wait.set(m.id, w = openModel(m.id, m.path).then(() => {}, e => { OPEN.set(m.id, null); toast(`« ${m.name} » : ${e.message}`, true) }).finally(() => wait.delete(m.id))); await w; out.push(m.id) } return out
}
export interface Imported { model: Model3D; notes: string[] }
/** Importe des modèles dans le projet. Un fichier déjà importé n'est pas relu. */
export async function importModels(paths: string[]): Promise<{ models: Imported[]; errors: string[] }> {
  const models: Imported[] = [], errors: string[] = []
  for (const f of paths) { const name = f.split(/[\\/]/).pop()!, have = Object.values(get().project.models ?? {}).find(m => m.path === f); if (have && modelOf(have.id)) { models.push({ model: have, notes: [] }); continue }
    try { const id = have?.id ?? uid('m3d'), m = await openModel(id, f), r3 = (v: number) => +v.toFixed(4), model: Model3D = { id, name: name.replace(/\.\w+$/, ''), path: f, anims: m.clips.map(c => ({ name: c.name || 'Animation', s: +c.duration.toFixed(2) })), tris: m.tris, size: [r3(m.box.max.x - m.box.min.x), r3(m.box.max.y - m.box.min.y), r3(m.box.max.z - m.box.min.z)], ...(m.camera ? { cams: m.cams.length } : {}) }; resource(p => { (p.models ??= {})[id] = model }); models.push({ model, notes: (m as any).notes ?? [] }) } catch (e: any) { errors.push(`${name} : ${e.message}`) } }
  return { models, errors }
}
