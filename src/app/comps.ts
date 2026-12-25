// Tient à jour le rendu des compositions animées : toute modification, annulation ou ouverture de projet refait les images qui ne correspondent plus.
import { compKey, type CompReport, type CompSpec } from '../comp/types'
import type { Media, Project } from '../core/types'
import { call } from './native'
import { get, updateMedia, useStore } from './store'

export const specOf = (p: Project, m: Media): CompSpec => ({ ...m.comp!, width: m.width, height: m.height, fps: m.fps, ...(p.brand && { brand: p.brand }) })
const going = new Map<string, { key: string; done: Promise<void> }>(), failed = new Map<string, string>(); let timer: any
const stale = (p: Project) => Object.values(p.media).filter(m => m.comp).map(m => ({ m, key: compKey(specOf(p, m)) })).filter(x => x.key !== x.m.rendered)
function sync() {
  timer = undefined; const p = get().project
  for (const { m, key } of stale(p)) {
    if (going.get(m.id)?.key === key || failed.get(m.id) === key) continue
    const done: Promise<void> = call<CompReport>('comp.render', m.id, m.name, specOf(p, m), key).then(() => { failed.delete(m.id) }, (e: any) => { if (going.get(m.id)?.key !== key) return; failed.set(m.id, key); updateMedia(m.id, { error: e.message, ...(m.proxy ? {} : { status: 'error' }) }) }).finally(() => { if (going.get(m.id)?.key === key) going.delete(m.id) }); going.set(m.id, { key, done })
  }
}
let seen: any, brand: any; useStore.subscribe(s => { if (s.project.media === seen && s.project.brand === brand) return; seen = s.project.media; brand = s.project.brand; if (!stale(s.project).length) return; clearTimeout(timer); timer = setTimeout(sync, 250) })
/** Attend que les compositions, ou l'une d'elles, montrent leur dernière version. */
export async function settled(ids?: string[], signal?: AbortSignal) {
  for (;;) {
    if (signal?.aborted) throw new Error('Annulé'); const l = stale(get().project).filter(x => !ids || ids.includes(x.m.id)); if (!l.length) return
    const bad = l.find(x => failed.get(x.m.id) === x.key); if (bad) throw new Error(`Composition « ${bad.m.name} » : ${bad.m.error ?? 'le rendu a échoué'}`)
    sync(); await Promise.race([Promise.all(l.map(x => going.get(x.m.id)?.done)), new Promise(r => setTimeout(r, 400))]); await new Promise(r => setTimeout(r, 140))
  }
}
/** Nouvel essai après une panne qui ne venait pas de la page. */
export const retry = (id: string) => { failed.delete(id); updateMedia(id, { error: undefined }); sync() }
