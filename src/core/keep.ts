// Garder le vrai plan. Une IA qui retouche une vidéo redessine toute l'image : elle glisse, change de teinte, perd le grain. Ces mesures retrouvent ce qu'elle a déplacé, et ne prennent d'elle que ce qui devait changer.
// Images en valeurs vidéo de 0 à 1, trois couches entrelacées, sauf mention contraire.

/** Moyenne glissante d'un carré de côté 2r + 1, bords tenus. */
export function box(a: Float32Array, w: number, h: number, r: number): Float32Array {
  r = Math.max(0, Math.round(r)); if (!r) return a; const t = new Float32Array(a.length), o = new Float32Array(a.length)
  for (let y = 0; y < h; y++) { const b = y * w; let s = 0, n = 0; for (let x = 0; x < Math.min(r, w); x++) { s += a[b + x]; n++ } for (let x = 0; x < w; x++) { if (x + r < w) { s += a[b + x + r]; n++ } if (x - r - 1 >= 0) { s -= a[b + x - r - 1]; n-- } t[b + x] = s / n } }
  for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let y = 0; y < Math.min(r, h); y++) { s += t[y * w + x]; n++ } for (let y = 0; y < h; y++) { if (y + r < h) { s += t[(y + r) * w + x]; n++ } if (y - r - 1 >= 0) { s -= t[(y - r - 1) * w + x]; n-- } o[y * w + x] = s / n } }
  return o
}
export const soft = (a: Float32Array, w: number, h: number, r: number) => box(box(box(a, w, h, r), w, h, r), w, h, r)
/** Une couche d'une image entrelacée. */
export const plane = (a: Float32Array, c: number) => { const o = new Float32Array(a.length / 3); for (let i = 0; i < o.length; i++) o[i] = a[i * 3 + c]; return o }
export const grey = (a: Float32Array) => { const o = new Float32Array(a.length / 3); for (let i = 0; i < o.length; i++) o[i] = 0.2126 * a[i * 3] + 0.7152 * a[i * 3 + 1] + 0.0722 * a[i * 3 + 2]; return o }

/** Ressemblance des détails de deux images, de −1 à 1, là où `w` vaut quelque chose. La lumière et les grands aplats ne comptent pas. */
export function likeness(a: Float32Array, b: Float32Array, W: number, H: number, w?: Float32Array): number {
  const A = box(a, W, H, 4), B = box(b, W, H, 4); let aa = 0, bb = 0, ab = 0; for (let i = 0; i < a.length; i++) { const k = w ? w[i] : 1; if (k <= 0) continue; const x = a[i] - A[i], y = b[i] - B[i]; aa += k * x * x; bb += k * y * y; ab += k * x * y }
  return aa < 1e-9 || bb < 1e-9 ? 0 : ab / Math.sqrt(aa * bb)
}
/** Droite vrai = a × ia + b, pour une couche, sans se laisser tirer par ce qui a vraiment changé. */
export function level(s: Float32Array, g: Float32Array, w: Float32Array): { a: number; b: number } {
  let a = 1, b = 0; const st = Math.max(1, Math.floor(s.length / 24000)), X = new Float64Array(Math.ceil(s.length / st)), Y = new Float64Array(X.length); let n = 0; for (let i = 0; i < s.length; i += st) if (w[i] > 0.5 && s[i] > 0.01 && s[i] < 0.98 && g[i] > 0.01 && g[i] < 0.98) { X[n] = g[i]; Y[n++] = s[i] } if (n < 200) return { a, b }; const k = new Float64Array(n).fill(1), e = new Float64Array(n)
  for (let it = 0; it < 8; it++) {
    let S = 0, x = 0, y = 0, xx = 0, xy = 0; for (let j = 0; j < n; j++) { const q = k[j]; S += q; x += q * X[j]; y += q * Y[j]; xx += q * X[j] * X[j]; xy += q * X[j] * Y[j] } const D = S * xx - x * x + S * S * 1e-5; a = Math.min(1.8, Math.max(0.5, (S * xy - x * y + S * S * 1e-5) / D)); b = (y - a * x) / S
    for (let j = 0; j < n; j++) e[j] = Math.abs(Y[j] - a * X[j] - b); const m = Math.max(0.002, Float64Array.from(e).sort()[n >> 1]); for (let j = 0; j < n; j++) k[j] = 1 / (1 + (e[j] / (2 * m)) ** 2)
  }
  return { a, b }
}
/** Image de l'IA ramenée à la teinte du plan `s`, pour les comparer. Là où elle est écrêtée, la vraie valeur était n'importe où au-dessus : on lui laisse le doute. */
export function matched(s: Float32Array, g: Float32Array, t: { a: number; b: number }[]): Float32Array { const o = new Float32Array(g.length); for (let i = 0; i < o.length; i++) { const k = t[i % 3], v = toned(g[i], k); o[i] = g[i] > 0.965 ? Math.min(Math.max(s[i], Math.min(v, k.a * g[i] + k.b) - 0.02), Math.max(v, 1)) : v } return o }
/** Ce que l'IA a changé, de 0 à 1. Le seuil suit le bruit de l'image : un léger flou ou un peu de compression ne compte pas. */
export function changed(s: Float32Array, g: Float32Array, w: number, h: number): { mask: Float32Array; floor: number } {
  const n = w * h, d = new Float32Array(n), S = [0, 1, 2].map(c => box(plane(s, c), w, h, 2)), G = [0, 1, 2].map(c => box(plane(g, c), w, h, 2)); for (let i = 0; i < n; i++) d[i] = Math.max(Math.abs(S[0][i] - G[0][i]), Math.abs(S[1][i] - G[1][i]), Math.abs(S[2][i] - G[2][i]))
  const q = Float32Array.from(d).sort(), floor = 0.03 + 2.2 * q[Math.floor(n * 0.4)], lo = Math.min(0.16, floor), e = box(d, w, h, 2), raw = new Float32Array(n); for (let i = 0; i < n; i++) raw[i] = e[i] > lo ? 1 : 0
  // Un point isolé n'est pas une retouche ; un trou dans une retouche en fait partie.
  const k = box(raw, w, h, 3), a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = k[i] > 0.5 ? 1 : 0; const f = box(a, w, h, 6), o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = f[i] > 0.3 ? 1 : 0; return { mask: islands(o, w, h, n * 0.0006), floor: lo }
}
/** Retire les îlots de moins de `min` pixels. */
function islands(m: Float32Array, w: number, h: number, min: number) { const seen = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) { if (!m[i] || seen[i]) continue; const l = [i]; seen[i] = 1; for (let k = 0; k < l.length; k++) { const q = l[k], x = q % w; for (const j of [x ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) if (j >= 0 && j < m.length && m[j] && !seen[j]) { seen[j] = 1; l.push(j) } } if (l.length < min) for (const q of l) m[q] = 0 } return m }
/** Applique une droite sans teinter ce que l'IA a rendu blanc : une lumière écrêtée n'a plus de couleur à corriger. */
export const toned = (v: number, t: { a: number; b: number }) => { const q = t.a * v + t.b, k = v > 0.95 ? Math.min(1, (v - 0.95) / 0.05) : 0; return q + (v - q) * k * k * (3 - 2 * k) }
/** Écart doux à ajouter pour que le raccord ne se voie pas : mesuré hors de la zone (`out` = 1), prolongé dedans, et qui s'éteint en s'éloignant du bord. */
export function seam(s: Float32Array, g: Float32Array, out: Float32Array, w: number, h: number, r: number): Float32Array {
  const n = w * h, k = soft(out, w, h, r), o = new Float32Array(n * 3); for (let c = 0; c < 3; c++) { const d = new Float32Array(n); for (let i = 0; i < n; i++) d[i] = Math.max(-0.3, Math.min(0.3, s[i * 3 + c] - g[i * 3 + c])) * out[i]; const q = soft(d, w, h, r); for (let i = 0; i < n; i++) o[i * 3 + c] = Math.max(-0.25, Math.min(0.25, q[i] / (k[i] + 0.03))) } return o
}
/** Lumière de l'IA, matière du tournage : pour chaque endroit, la droite (gain, décalage) qui mène du vrai plan à l'image de l'IA. Appliquée au vrai plan, elle en garde chaque détail. */
export function lightOf(s: Float32Array, g: Float32Array, w: number, h: number, r: number, eps = 8e-4, only?: Float32Array): { gain: Float32Array; lift: Float32Array } {
  // `only` : le sujet gardé. Le nouveau décor ne doit pas compter dans sa lumière, sinon il déteint sur les bords.
  const n = w * h, gain = new Float32Array(n * 3), lift = new Float32Array(n * 3), W = only?.map(v => v * v + 1e-4), T = W && box(W, w, h, r), mean = (a: Float32Array) => { if (!W) return box(a, w, h, r); const o = box(a.map((v, i) => v * W[i]), w, h, r); for (let i = 0; i < n; i++) o[i] /= T![i]; return o }
  for (let c = 0; c < 3; c++) {
    const I = plane(s, c), p = plane(g, c), II = new Float32Array(n), Ip = new Float32Array(n); for (let i = 0; i < n; i++) { II[i] = I[i] * I[i]; Ip[i] = I[i] * p[i] } const mI = mean(I), mp = mean(p), mII = mean(II), mIp = mean(Ip), a = new Float32Array(n), b = new Float32Array(n)
    // Dans un aplat, la droite n'est pas tenue par les détails : elle tend vers le simple rapport des moyennes, comme le ferait une lumière.
    for (let i = 0; i < n; i++) { const z = Math.min(3, Math.max(0.15, mp[i] / Math.max(0.02, mI[i]))), v = Math.max(0, mII[i] - mI[i] * mI[i]), e = Math.max(0, mIp[i] - mI[i] * mp[i]); a[i] = Math.min(3, Math.max(0.1, (e + eps * z) / (v + eps))); b[i] = mp[i] - a[i] * mI[i] } const A = mean(a), B = mean(b); for (let i = 0; i < n; i++) { gain[i * 3 + c] = A[i]; lift[i * 3 + c] = B[i] }
  }
  return { gain, lift }
}
/** Grain d'une image : écart type et ressemblance entre voisins, dans ses zones les plus unies. `ok` dit où regarder. */
export function grain(y: Float32Array, w: number, h: number, ok?: (x: number, y: number) => boolean): { sigma: number; near: number } {
  const B = 10, l: { s: number; c: number }[] = []
  for (let Y = 2; Y + B < h - 2; Y += B * 2) for (let X = 2; X + B < w - 2; X += B * 2) {
    if (ok && !ok(X + 5, Y + 5)) continue; let m = 0, gx = 0, gy = 0, q = 0; const c = (B - 1) / 2; for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { const v = y[(Y + j) * w + X + i]; m += v; gx += v * (i - c); gy += v * (j - c); q += (i - c) ** 2 } m /= B * B; gx /= q; gy /= q; if (m < 0.04 || m > 0.94) continue
    let v = 0, k = 0, n = 0, p = 0; for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { const e = y[(Y + j) * w + X + i] - m - gx * (i - c) - gy * (j - c); v += e * e; if (i) { k += e * p; n++ } p = e } l.push({ s: Math.sqrt(v / (B * B - 3)), c: v > 1e-12 ? k / n / (v / (B * B)) : 0 })
  }
  if (l.length < 12) return { sigma: 0, near: 0 }; l.sort((a, b) => a.s - b.s); const t = l.slice(0, Math.max(8, Math.floor(l.length * 0.2))); return { sigma: t[t.length >> 1].s, near: Math.max(0, Math.min(0.85, t.reduce((a, x) => a + x.c, 0) / t.length)) }
}
/** Carreau de grain d'écart type 1, aussi lié d'un pixel à l'autre que `near`. */
export function grainTile(n: number, near: number, seed = 3): Float32Array {
  let s = seed; const R = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) + 1) / 0x80000001, a = new Float32Array(n * n); for (let i = 0; i < a.length; i++) a[i] = Math.sqrt(-2 * Math.log(R())) * Math.cos(6.283185 * R())
  const k = Math.min(0.5, near * 0.55), o = new Float32Array(n * n); if (k > 0.02) { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) o[y * n + x] = a[y * n + x] + k * (a[y * n + (x + 1) % n] + a[y * n + (x + n - 1) % n]); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) a[y * n + x] = o[y * n + x] + k * (o[((y + 1) % n) * n + x] + o[((y + n - 1) % n) * n + x]) }
  let v = 0; for (const x of a) v += x * x; v = Math.sqrt(v / a.length); return a.map(x => x / v)
}

/** Ce que la comparaison a mesuré. Les parts vont de 0 à 1, les écarts sont en pour cent de l'échelle vidéo. */
export interface KeepReport {
  /** Ressemblance des détails hors de la zone : 1, l'IA a tout gardé ; moins de 0,5, elle a redessiné le plan. */ match: number
  /** Images de décalage dans le temps, et étirement de la durée. */ late: number; stretch: number
  /** Glissement de l'image, en pixels du plan. */ slide_px: number
  /** Changement de teinte ou de lumière là où rien ne devait changer. */ colour_shift: number
  /** Part du plan que l'IA a touchée hors de la zone demandée. */ spill: number
  /** Part du plan prise à l'IA. */ taken: number
  /** Écart qui reste au bord de la zone, après raccord. */ seam: number
  /** Variation de lumière d'une image à l'autre, ajoutée par l'IA. */ flicker: number
  /** Définition de l'IA rapportée à celle du plan. */ sharpness: number
}
/** Lecture d'un bilan : ce qu'il faut en penser, en clair. */
/** Partie d'un changement `m` qui touche un détourage `seed`, sans s'en éloigner de plus de `far` pixels : un objet de remplacement déborde souvent de celui qu'il remplace. */
export function touching(m: Float32Array, seed: Float32Array, w: number, h: number, far: number): Float32Array {
  const near = box(seed, w, h, far), o = new Float32Array(m.length), q: number[] = []; for (let i = 0; i < m.length; i++) if (m[i] && seed[i] > 0.5) { o[i] = 1; q.push(i) }
  for (let k = 0; k < q.length; k++) { const p = q[k], x = p % w; for (const j of [x ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (j >= 0 && j < m.length && m[j] && !o[j] && near[j] > 1e-6) { o[j] = 1; q.push(j) } } return o
}
/** Endroits distincts d'un masque, du plus grand au plus petit, avec leur place dans l'image. Ceux qui pèsent peu à côté du premier sont laissés de côté. */
export function areas(m: Float32Array, w: number, h: number): { part: number; where: string }[] {
  const seen = new Uint8Array(m.length), l: { n: number; x: number; y: number }[] = []
  for (let i = 0; i < m.length; i++) { if (!m[i] || seen[i]) continue; const q = [i]; seen[i] = 1; let sx = 0, sy = 0; for (let k = 0; k < q.length; k++) { const p = q[k], x = p % w, y = (p - x) / w; sx += x; sy += y; for (const j of [x ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (j >= 0 && j < m.length && m[j] && !seen[j]) { seen[j] = 1; q.push(j) } } l.push({ n: q.length, x: sx / q.length / w, y: sy / q.length / h }) }
  l.sort((a, b) => b.n - a.n); return l.filter(a => a.n > l[0].n * 0.12 && a.n > m.length * 0.002).map(a => ({ part: a.n / m.length, where: [a.y < 0.36 ? 'en haut' : a.y > 0.64 ? 'en bas' : '', a.x < 0.36 ? 'à gauche' : a.x > 0.64 ? 'à droite' : 'au centre'].filter(Boolean).join(' ') }))
}
export function judge(r: KeepReport, zone: boolean): { verdict: 'bon' | 'à regarder' | 'à refaire'; notes: string[] } {
  const n: string[] = []; let v = 0; const say = (k: number, t: string) => { v = Math.max(v, k); n.push(t) }
  if (r.match < 0.45) say(2, 'L’IA a redessiné tout le plan : hors de la zone, les détails ne correspondent plus. Le raccord ne peut pas tenir.'); else if (r.match < 0.7) say(1, 'Les détails ne se superposent qu’en partie hors de la zone : regarde les bords en mouvement.')
  if (r.taken > 0.7 && zone) say(1, `L’IA a changé ${Math.round(r.taken * 100)} % de l’image : délimite la retouche avec un détourage, ou garde seulement sa lumière.`); if (r.taken < 0.002 && zone) say(2, 'Rien n’a changé : l’IA a rendu le plan presque tel quel.')
  if (r.seam > 4) say(1, 'Le bord de la zone reste visible : agrandis la marge (grow) ou adoucis le bord (soft).'); if (r.flicker > 1.2) say(1, 'La lumière de l’IA tremble d’une image à l’autre.')
  if (zone && r.spill > 0.08) say(0, `L’IA avait aussi changé ${Math.round(r.spill * 100)} % du plan hors de la zone : c’est rétabli.`); if (zone && r.sharpness < 0.72) say(0, 'L’image de l’IA est moins définie que le plan : la zone retouchée sera un peu plus douce.')
  return { verdict: (['bon', 'à regarder', 'à refaire'] as const)[v], notes: n }
}
/** Classe plusieurs essais, du plus sûr au moins sûr. Rien d'esthétique : seulement ce qui tient au vrai plan. */
export function rank(l: { id: string; report: KeepReport }[]): string[] { const s = (r: KeepReport) => (1 - r.match) * 4 + r.seam * 0.12 + r.flicker * 0.3 + r.colour_shift * 0.05 + r.spill + Math.max(0, 1 - r.sharpness) * 0.6 + (r.taken < 0.002 ? 10 : 0); return [...l].sort((a, b) => s(a.report) - s(b.report)).map(x => x.id) }
