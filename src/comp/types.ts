// Compositions animées : des vidéos écrites en HTML, CSS et JavaScript, rendues image par image.
// Le format suit celui de HyperFrames et d'OpenMotion : data-composition-id, data-start, data-duration, window.__timelines.

export interface CompVar { id: string; type: 'string' | 'text' | 'number' | 'color' | 'boolean' | 'enum' | 'image' | 'font'; label: string; default?: any; description?: string; min?: number; max?: number; step?: number; options?: { value: string; label: string }[]; /** Rôle de la charte qui donne la valeur par défaut : accent, fond, titre, nom, logo… */ marque?: string }
export interface Comp {
  /** Fichiers texte de la composition ; index.html est la page d'entrée. Ils vivent dans le projet : chaque modification s'annule. */
  files: Record<string, string>
  /** Dossier des images, polices et bibliothèques d'un projet importé, en lecture seule. */
  dir?: string
  vars?: Record<string, any>
  /** Rendu agrandi (2 = deux fois plus de points), pour une timeline plus fine que la page. */
  scale?: number
  template?: string
  /** Fond transparent, à poser sur des images. Sinon la page est peinte sur son propre fond. */
  overlay?: boolean
}
/** Ce qu'il faut au rendu. */
export interface CompSpec extends Comp { width: number; height: number; fps: number; duration: number; brand?: Brand }
export interface Brand {
  name: string
  /** Rôles : primaire, secondaire, accent, fond, surface, texte. */
  colors: Record<string, string>
  fonts: { titre?: string; texte?: string }
  /** Fichiers de police fournis avec la marque. */
  faces?: { family: string; path: string; weight?: string; style?: string }[]
  logo?: string
  radius?: number
  voice?: string
  source?: string
}
export interface CompReport { duration: number; errors: string[]; blocked: string[]; audio: CompSound[]; clips: { id: string; start: number; duration: number; kind: string }[] }
export interface CompSound { src: string; start: number; duration: number; from: number; volume: number; rate: number; fadeIn: number; fadeOut: number }

/** Empreinte courte et stable d'un texte. */
export function hash(s: string) { let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677) } a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909); b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909); return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36) }
export const usesBrand = (c: Comp) => Object.values(c.files).some(f => /marque/.test(f))
/** Deux compositions de même clé donnent la même vidéo. */
export const compKey = (s: CompSpec) => hash(JSON.stringify([s.files, s.dir ?? '', s.vars ?? {}, s.scale ?? 1, !!s.overlay, s.width, s.height, +s.fps.toFixed(4), +s.duration.toFixed(4), usesBrand(s) ? s.brand ?? null : null]))

const attr = (html: string, name: string) => { const m = html.match(new RegExp(`${name}\\s*=\\s*(?:'([^']*)'|"([^"]*)")`)); return m ? (m[1] ?? m[2]).replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') : undefined }
/** Réglages déclarés par la page, sous la forme data-composition-variables='[{id,type,label,default}]'. */
export function varsOf(files: Record<string, string>): CompVar[] {
  const s = attr(files['index.html'] ?? '', 'data-composition-variables'); if (!s) return []
  try { const l = JSON.parse(s); return Array.isArray(l) ? l.filter(v => v && typeof v.id === 'string').map(v => ({ ...v, type: v.type ?? 'string', label: v.label ?? v.id })) : [] } catch { return [] }
}
/** Valeur d'un réglage tel que la page la verra. */
export function valueOf(v: CompVar, c: Comp, b?: Brand) { const own = c.vars?.[v.id]; if (own !== undefined) return own; const k = v.marque; return (k && b && (k === 'titre' ? b.fonts.titre : k === 'texte-police' ? b.fonts.texte : k === 'nom' ? b.name : k === 'logo' ? b.logo : k === 'rayon' ? b.radius : b.colors[k])) ?? v.default }
/** Taille, cadence et durée inscrites sur la racine de la page. */
export function shapeOf(files: Record<string, string>) {
  const h = files['index.html'] ?? '', root = h.match(/<[a-z][^>]*\sdata-composition-id\s*=[^>]*>/i)?.[0] ?? '', n = (k: string) => { const v = parseFloat(attr(root, k) ?? attr(h, k) ?? ''); return v > 0 ? v : undefined }
  return { width: n('data-width'), height: n('data-height'), fps: n('data-fps'), duration: n('data-duration') }
}
