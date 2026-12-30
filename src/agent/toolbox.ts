// Boîte à outils courte : les modèles locaux et les petits contextes reçoivent l'essentiel, et trouvent le reste par recherche.
import { norm } from '../voice/grammar'
/** Outils donnés d'emblée. Les autres se trouvent avec find_tools et s'exécutent avec call_tool. */
export const CORE = new Set(['find_tools', 'call_tool', 'take_role', 'get_project_context', 'project_memory', 'get_timeline', 'get_clip', 'understand_rushes', 'look', 'contact_sheet', 'get_transcript', 'search_shots', 'search_dialogue', 'story_board', 'create_edit_variant', 'propose_edit', 'simulate_transaction', 'apply_transaction', 'revert_transaction', 'proposals', 'verify_timeline', 'mission', 'add_clips', 'delete_clips', 'move_clips', 'trim', 'split', 'delete_ranges', 'remove_silences', 'set_transition', 'add_title', 'add_subtitles', 'propose_rough_cut', 'grade', 'update_clips', 'control', 'undo', 'export_video', 'wait_job', 'project'])
const stem = (w: string) => w.replace(/(es|s|x|er|e)$/, '')
export function findTools<T extends { name: string; doc: string }>(l: T[], q: string, max = 8): T[] {
  const ws = norm(q).split(/[^a-z0-9]+/).filter(w => w.length > 2 && !/^(les|des|une|pour|avec|dans|sur|the|and|que|qui|est)$/.test(w)).map(stem); if (!ws.length) return []
  const docs = l.map(t => ({ t, n: norm(t.name.replaceAll('_', ' ')), d: norm(t.doc) })), df = new Map(ws.map(w => [w, docs.filter(x => x.n.includes(w) || x.d.includes(w)).length]))
  return docs.map(x => ({ t: x.t, s: ws.reduce((s, w) => { const idf = Math.log(1 + docs.length / (1 + (df.get(w) ?? 0))); return s + (x.n.includes(w) ? 3 * idf : 0) + (x.d.includes(w) ? idf * (x.d.indexOf(w) < 90 ? 1.4 : 1) : 0) }, 0) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, max).map(x => x.t)
}
