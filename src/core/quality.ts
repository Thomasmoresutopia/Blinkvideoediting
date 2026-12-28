import type { Clip, Project, Timeline } from './types'
import { clipEnd, duration, fpsOf, tc } from './util'

export interface Issue { level: 'grave' | 'attention' | 'info'; text: string; at?: number; clip?: string }
export interface Review { issues: Issue[]; loudness?: { integrated: number; peak: number } }

// Balayer les intervalles plutôt que toutes les images d'un long métrage.
// Un carton est une image à part entière. Les sous-titres ne le sont pas.
export function pictureGaps(tl: Timeline, visible: Clip[]): Issue[] {
  const subs = new Set(tl.tracks.filter(t => t.name === 'Sous-titres').map(t => t.id))
  const spans = visible.filter(c => c.kind !== 'adjustment' && !(c.kind === 'title' && subs.has(c.track)))
    .sort((a,b) => a.start - b.start)
  let cursor = 0
  const out: Issue[] = []
  function gap(end: number) {
    if (end > cursor) out.push({
      level: end - cursor < fpsOf(tl) ? 'grave' : 'attention', at: cursor,
      text: `Trou dans l’image de ${tc(tl, cursor)} à ${tc(tl, end)} (${end - cursor} images).`
    })
  }
  for (const clip of spans) { gap(clip.start); cursor = Math.max(cursor, clipEnd(clip)) }
  gap(duration(tl))
  return out
}

export function sourceIssues(p: Project, clips: Clip[]): Issue[] {
  const out: Issue[] = []
  for (const c of clips) {
    if (!c.media) continue
    const m = p.media[c.media]
    const problem = !m || m.error === 'Fichier introuvable' ? 'Rush introuvable' :
      m.status === 'error' ? 'Source illisible' : m.status === 'pending' ? 'Source en préparation' : ''
    if (problem) out.push({ level: 'grave', text: problem + ' · ' + (m?.name ?? c.name), at: c.start, clip: c.id })
  }
  return out
}

export function qualityReport(p: Project, tl: Timeline, r: Review) {
  const clean = (s: string) => s.replace(/[\r\n\t]+/g, ' ')
  const count = (level: Issue['level']) => r.issues.filter(i => i.level === level).length
  const header = [
    'CONTRECHAMP    /    Contrôle avant livraison',
    clean(p.name) + '    /    ' + clean(tl.name),
    `${tl.width} × ${tl.height}    ·    ${tl.fps.join('/')} i/s    ·    ${tl.output}    ·    ${tc(tl, duration(tl))}`,
    `${count('grave')} grave(s)    ·    ${count('attention')} à vérifier    ·    ${count('info')} information(s)`,
    'Repères relatifs à la timeline, en heures, minutes, secondes et images.',
    'L’analyse visuelle échantillonne le milieu des plans. Vérifier le fichier final en lecture intégrale.', ''
  ]
  const rows = r.issues.map(i => [i.at === undefined ? 'Ensemble' : tc(tl, i.at), i.level.toUpperCase(),
    i.clip && tl.clips[i.clip] ? clean(tl.clips[i.clip].name) : '', clean(i.text)].filter(Boolean).join('    '))
  return [...header, ...rows, ''].join('\n')
}

// Une nouvelle copie PCM ou une vignette peut arriver pendant l'analyse.
// N'invalider le rapport que si le montage ou ses sources ont changé.
export function currentReview(a: Project, b: Project) {
  if (a === b) return true
  if (a.id !== b.id || a.active !== b.active || a.timelines[a.active] !== b.timelines[b.active] ||
      a.mattes !== b.mattes || a.trackers !== b.trackers || a.shaders !== b.shaders) return false
  return Object.keys(a.media).every(id => {
    const x = a.media[id], y = b.media[id]
    return x === y || !!y && x.path === y.path && x.status === y.status && x.error === y.error &&
      x.duration === y.duration && x.space === y.space && x.analysis === y.analysis &&
      x.rendered === y.rendered && x.hasAudio === y.hasAudio && x.size === y.size
  })
}
