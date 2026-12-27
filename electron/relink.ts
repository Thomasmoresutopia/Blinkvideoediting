// Retrouver des rushes déplacés : le projet a changé de disque, de dossier ou d'ordinateur.
import fs from 'node:fs'
import path from 'node:path'
import type { Media } from '../src/core/types'

export const GONE = 'Fichier introuvable'
type Lost = Pick<Media, 'id' | 'path' | 'size'>
/** Un chemin peut venir de Windows et s'ouvrir sur un Mac, ou l'inverse. */
const parts = (p: string) => p.split(/[\\/]/).filter(Boolean)
const same = (f: string, m: Lost) => { try { const s = fs.statSync(f); return s.isFile() && (!m.size || s.size === m.size) } catch { return false } }

/** Sans rien parcourir : la fin de chaque ancien chemin est essayée sous les dossiers donnés. Le premier rush retrouvé indique où sont les autres. */
export function near(lost: Lost[], roots: string[]): Map<string, string> {
  const out = new Map<string, string>(); let hint: { root: string; drop: number } | undefined
  for (const m of lost) {
    const p = parts(m.path), at = (root: string, drop: number) => { const f = path.join(root, ...p.slice(drop)); return drop < p.length && same(f, m) ? f : undefined }
    let f = hint && at(hint.root, hint.drop)
    for (const root of f ? [] : roots) for (let d = Math.max(0, p.length - 8); d < p.length && !f; d++) if ((f = at(root, d))) hint = { root, drop: d }
    if (f) out.set(m.id, f)
  }
  return out
}
/** Parcourt un dossier choisi par l'utilisateur. Même nom et même taille ; à égalité, le chemin qui ressemble le plus à l'ancien. `other` compte les fichiers du même nom dont la taille diffère. */
export async function search(lost: Lost[], root: string): Promise<{ found: Map<string, string>; other: number }> {
  // Une EDL ne donne souvent que le nom du plan, sans extension.
  const bare = (s: string) => s.replace(/\.[a-z0-9]{2,5}$/, ''), found = near(lost, [root]), rest = new Map<string, Lost[]>(), best = new Map<string, number>(), named = new Set<string>()
  for (const m of lost) if (!found.has(m.id)) { const k = parts(m.path).pop()!.toLowerCase(); rest.set(k, [...(rest.get(k) ?? []), m]) }
  let todo = rest.size ? [root] : [], seen = 0
  while (todo.length && seen < 3e6) {
    const next: string[] = []
    await Promise.all(todo.splice(0, 16).map(async dir => {
      let l: fs.Dirent[]; try { l = await fs.promises.readdir(dir, { withFileTypes: true }) } catch { return } seen += l.length
      for (const e of l) {
        const f = path.join(dir, e.name); if (e.isDirectory()) { if (!e.name.startsWith('.') && e.name !== '$RECYCLE.BIN' && e.name !== 'node_modules') next.push(f); continue }
        for (const m of rest.get(e.name.toLowerCase()) ?? (/\.(mov|mp4|mxf|mkv|avi|m4v|wav|aiff?|mp3|m4a|braw|r3d|mts|png|jpe?g|tiff?|exr)$/i.test(e.name) ? rest.get(bare(e.name.toLowerCase())) : undefined) ?? []) { if (!same(f, m)) { named.add(m.id); continue } const a = parts(m.path).reverse(), b = parts(f).reverse(); let n = 0; while (n < a.length && a[n].toLowerCase() === b[n]?.toLowerCase()) n++; if (n > (best.get(m.id) ?? -1)) { best.set(m.id, n); found.set(m.id, f) } }
      }
    })); todo = next.concat(todo)
  }
  return { found, other: [...named].filter(i => !found.has(i)).length }
}
