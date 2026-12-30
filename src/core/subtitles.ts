// Lecture des sous-titres écrits ailleurs : SubRip, WebVTT, Advanced SubStation.
export interface Sub { from: number; to: number; text: string }
const sec = (t: string) => { const p = t.trim().replace(',', '.').split(':').map(Number); return p.reduce((s, v) => s * 60 + v, 0) }
const clean = (t: string) => t.replace(/\r/g, '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/\{\\[^}]*\}/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').split('\n').map(l => l.trim()).filter(Boolean).join('\n')
export function readSubtitles(raw: string): Sub[] {
  const s = raw.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'), out: Sub[] = []
  if (/^\s*\[Script Info\]/im.test(s) || /^Dialogue:/m.test(s)) {
    const f = s.match(/\[Events\][\s\S]*?^Format:\s*(.*)$/im)?.[1].split(',').map(x => x.trim().toLowerCase()) ?? ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'], a = f.indexOf('start'), b = f.indexOf('end'), t = f.indexOf('text')
    for (const m of s.matchAll(/^Dialogue:\s*(.*)$/gm)) { const c = m[1].split(','), text = clean(c.slice(t).join(',').replace(/\\N/gi, '\n').replace(/\\h/g, ' ')); if (text && !/\{\\p[1-9]/.test(m[1])) out.push({ from: sec(c[a]), to: sec(c[b]), text }) }
  } else {
    const T = /((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})[^\n]*\n([\s\S]*?)(?=\n\s*\n|\n?$(?![\s\S])|\n(?:\d+\n)?(?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->)/g
    for (const m of s.matchAll(T)) { const text = clean(m[3]); if (text) out.push({ from: sec(m[1]), to: sec(m[2]), text }) }
  }
  return out.filter(x => Number.isFinite(x.from) && x.to > x.from).sort((x, y) => x.from - y.from)
}
