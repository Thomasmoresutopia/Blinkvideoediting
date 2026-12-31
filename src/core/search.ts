// Recherche dans du texte : un seul grand tampon d'octets, balayé d'un trait. Tout tient en mémoire, donc chaque lettre tapée répond aussitôt.
export type FileKind = 'video' | 'audio' | 'image'
export const KINDS: FileKind[] = ['video', 'audio', 'image']
export type Where = 'name' | 'image' | 'sound' | 'speech'
export type Sort = 'pertinence' | 'recent' | 'name' | 'duration' | 'size'
export interface Filters { kind?: FileKind[]; /** Secondes. */ min_duration?: number; max_duration?: number; /** Petit côté, en pixels. */ min_height?: number; shape?: 'horizontal' | 'vertical' | 'carre'; /** Millisecondes. */ after?: number; before?: number; folder?: string }
export interface Query extends Filters { q: string; where?: Where[]; sort?: Sort; limit?: number; /** Cherche ce qui ressemble à cette image. */ like?: { path: string; t?: number }; /** Paroles : cherche aussi par le sens. */ sense?: boolean }
export interface Moment { t: number; to: number; score: number; text?: string; /** Trouvé par le sens, pas par les mots. */ sense?: boolean }
export interface Hit { id: number; path: string; name: string; dir: string; kind: FileKind; size: number; mtime: number; date: number; duration: number; width: number; height: number; fps: number; /** Disque débranché, ou fichier resté dans le nuage. */ away?: boolean; /** Musiques : allure mesurée. */ bpm?: number; score: number; moments?: Moment[] }
export interface Found { where: Where; hits: Hit[]; total: number; ms: number; /** Orthographe retenue quand rien ne correspondait mot pour mot. */ corrected?: string; /** Filtres lus dans la demande. */ said?: string[]; /** Pourquoi cette recherche n'est pas possible. */ missing?: 'model' | 'empty' }
export interface Status {
  roots: { path: string; auto: boolean; files: number; away?: boolean }[]; files: number; counts: Record<FileKind, number>; scanning: boolean; bytes: number
  content: { image: Part; sound: Part; speech: Part }; paused: '' | 'user' | 'busy' | 'battery'; working?: string; download?: { label: string; progress: number }; error?: string
}
export interface Part { on: boolean; done: number; total: number; ready: boolean }

/** Minuscules, sans accents : « Été » et « ete » se valent. */
export const fold = (s: string) => { let plain = true; for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 126) { plain = false; break } s = s.toLowerCase(); return plain ? s : s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/ß/g, 'ss').replace(/[’‘]/g, "'").normalize('NFC') }
export interface Terms { all: string[]; not: string[] }
/** Mots séparés par des espaces, "expression exacte", -mot à exclure. */
export function terms(q: string): Terms {
  const all: string[] = [], not: string[] = []
  for (const m of fold(q).matchAll(/(-?)"([^"]+)"?|(\S+)/g)) { if (m[2] !== undefined) { const t = m[2].trim(); if (t) (m[1] ? not : all).push(t) } else if (m[3].length > 1 && m[3][0] === '-') not.push(m[3].slice(1)); else { const t = m[3].replace(/"/g, ''); if (t) all.push(t) } }
  return { all: [...new Set(all)], not }
}

const enc = new TextEncoder(), dec = new TextDecoder(), SEP = 1, END = 10
const word = (c: number) => c >= 97 && c <= 122 || c >= 48 && c <= 57 || c > 127
/** Lignes de texte replié : champ principal, puis les autres. Une ligne modifiée est réécrite à la fin, l'ancienne est oubliée. */
export class TextIndex {
  buf = Buffer.alloc(1 << 16); len = 0; rows = 0; dead = 0
  off = new Uint32Array(1 << 10); /** Fin du champ principal. */ head = new Uint32Array(1 << 10); /** Ligne → fiche, ou -1 si la ligne est morte. */ ref = new Int32Array(1 << 10)
  private words: Map<string, number> | null = null
  add(ref: number, main: string, rest = ''): number {
    const a = fold(main).replace(/[\x00-\x1f]/g, ' '), b = fold(rest).replace(/[\x00-\x1f]/g, ' '), need = (a.length + b.length) * 3 + 2
    if (this.len + need > this.buf.length) { const n = Buffer.alloc(Math.max(this.buf.length * 2, this.len + need)); this.buf.copy(n, 0, 0, this.len); this.buf = n }
    if (this.rows + 1 >= this.off.length) { const g = <T extends Uint32Array | Int32Array>(x: T, C: any): T => { const n = new C(x.length * 2); n.set(x); return n }; this.off = g(this.off, Uint32Array); this.head = g(this.head, Uint32Array); this.ref = g(this.ref, Int32Array) }
    const r = this.rows++; this.off[r] = this.len; this.len += this.buf.write(a, this.len); this.head[r] = this.len; this.buf[this.len++] = SEP; this.len += this.buf.write(b, this.len); this.buf[this.len++] = END; this.off[r + 1] = this.len; this.ref[r] = ref
    if (this.words) this.learn(this.words, a); return r
  }
  kill(r: number) { if (this.ref[r] >= 0) { this.ref[r] = -1; this.dead++ } }
  /** Réécrit le tampon sans ses lignes mortes ; `moved` reçoit la nouvelle place de chaque ligne. */
  pack(moved: (ref: number, row: number) => void) {
    let w = 0, p = 0; for (let r = 0; r < this.rows; r++) { if (this.ref[r] < 0) continue; const a = this.off[r], b = this.off[r + 1], h = this.head[r] - a; this.buf.copyWithin(p, a, b); this.off[w] = p; this.head[w] = p + h; this.ref[w] = this.ref[r]; p += b - a; this.off[w + 1] = p; moved(this.ref[w], w++) }
    this.rows = w; this.len = p; this.dead = 0; this.words = null
  }
  private row(p: number, lo: number) { let hi = this.rows; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.off[m] <= p) lo = m; else hi = m } return lo }
  /** Première position d'un mot dans [a, b[, ou -1. */
  private at(t: Uint8Array, a: number, b: number) { const B = this.buf, c = t[0], n = t.length; b -= n; o: for (let i = a; i <= b; i++) { if (B[i] !== c) continue; for (let k = 1; k < n; k++) if (B[i + k] !== t[k]) continue o; return i } return -1 }
  /** Place d'un mot dans une ligne : nom complet, début, début de mot, milieu, ou champ secondaire. */
  private rank(t: Uint8Array, r: number): number {
    const a = this.off[r], h = this.head[r], e = this.off[r + 1], B = this.buf; let p = this.at(t, a, h), best = 0
    if (p < 0) { p = this.at(t, h, e); return p < 0 ? -1 : word(B[p - 1]) ? 1 : 2 }
    for (let k = 0; p >= 0 && k < 4; k++) { const start = p === a || !word(B[p - 1]), stop = !word(B[p + t.length]); best = Math.max(best, start ? (stop ? 10 : 8) + (p === a ? 2 : 0) : stop ? 5 : 4); if (best >= 10) break; p = this.at(t, p + 1, h) } return best
  }
  /** Appelle `hit` pour chaque ligne contenant tous les mots. */
  scan(q: Terms, hit: (ref: number, score: number, row: number) => void) {
    const all = q.all.map(t => enc.encode(t)), not = q.not.map(t => enc.encode(t)), B = this.buf.subarray(0, this.len)
    const test = (r: number, from?: Uint8Array) => { const ref = this.ref[r]; if (ref < 0) return; let s = 0; for (const t of all) { const k = this.rank(t, r); if (k < 0) return; s += k } for (const t of not) if (this.at(t, this.off[r], this.off[r + 1]) >= 0) return; void from; hit(ref, all.length ? s / all.length - Math.min(1.5, (this.head[r] - this.off[r]) / 100) : 0, r) }
    if (!all.length) { for (let r = 0; r < this.rows; r++) test(r); return }
    // Le mot le plus long est le plus rare : c'est lui qui balaie, les autres vérifient.
    const key = Buffer.from(all.reduce((a, b) => b.length > a.length ? b : a)); let r = 0
    if (key.length === 1) { for (; r < this.rows; r++) test(r); return }
    for (let p = B.indexOf(key); p >= 0;) { r = p < this.off[Math.min(this.rows, r + 9)] ? this.near(p, r) : this.row(p, r); test(r++); if (r >= this.rows) break; p = B.indexOf(key, this.off[r]) }
  }
  private near(p: number, r: number) { while (this.off[r + 1] <= p) r++; return r }
  text(r: number) { return dec.decode(this.buf.subarray(this.off[r], this.head[r])) }
  private learn(m: Map<string, number>, s: string) { for (const w of s.match(/[a-z\u0080-\uffff]{4,}/g) ?? []) m.set(w, (m.get(w) ?? 0) + 1) }
  /** Mots connus les plus proches d'un mot introuvable, pour pardonner une faute de frappe. */
  close(t: string): string[] {
    if (t.length < 4 || /\d/.test(t)) return []; if (!this.words) { const m = this.words = new Map(); for (let r = 0; r < this.rows; r++) if (this.ref[r] >= 0) this.learn(m, this.text(r)) }
    const max = t.length > 7 ? 2 : 1, out: [string, number][] = []; for (const [w, n] of this.words) { if (Math.abs(w.length - t.length) > max && w.length < t.length) continue; const d = distance(t, w.length > t.length + max ? w.slice(0, t.length) : w, max); if (d <= max) out.push([w, d * 1e9 - n]) }
    return out.sort((a, b) => a[1] - b[1]).slice(0, 3).map(x => x[0])
  }
}
/** Distance d'édition avec inversions de lettres, abandonnée au-delà de `max`. */
export function distance(a: string, b: string, max: number): number {
  const n = b.length; let p2: number[] = [], p = Array.from({ length: n + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) { const c = [i]; let lo = i; for (let j = 1; j <= n; j++) { const e = a[i - 1] === b[j - 1] ? 0 : 1; let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + e); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1); c[j] = v; if (v < lo) lo = v } if (lo > max) return max + 1; p2 = p; p = c } return p[n]
}
/** Les k meilleurs, sans trier le reste. */
export class Top {
  k: number; ids: number[] = []; ss: number[] = []; total = 0
  constructor(k: number) { this.k = k }
  add(id: number, s: number) {
    this.total++; const { ids, ss, k } = this; let i = ids.length; if (i >= k) { if (s <= ss[0]) return; i = 0; for (;;) { let c = 2 * i + 1; if (c >= k) break; if (c + 1 < k && ss[c + 1] < ss[c]) c++; if (ss[c] >= s) break; ids[i] = ids[c]; ss[i] = ss[c]; i = c } ids[i] = id; ss[i] = s; return }
    ids.push(id); ss.push(s); while (i) { const q = (i - 1) >> 1; if (ss[q] <= s) break; ids[i] = ids[q]; ss[i] = ss[q]; i = q } ids[i] = id; ss[i] = s
  }
  list(): [number, number][] { return this.ids.map((x, i) => [x, this.ss[i]] as [number, number]).sort((a, b) => b[1] - a[1] || a[0] - b[0]) }
}
