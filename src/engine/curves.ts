// Courbes : interpolation cubique monotone (Fritsch-Carlson), sans dépassement entre deux points.
export function curveFn(pts: number[][], wrap = false): (x: number) => number {
  let p = [...pts].sort((a, b) => a[0] - b[0]).filter((q, i, a) => !i || q[0] - a[i - 1][0] > 1e-5)
  if (!p.length) return x => x
  if (wrap) p = [...p.slice(-2).map(q => [q[0] - 1, q[1]]), ...p, ...p.slice(0, 2).map(q => [q[0] + 1, q[1]])]
  if (p.length === 1) return () => p[0][1]
  const n = p.length, d: number[] = [], m: number[] = []
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]))
  for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2)
  for (let i = 0; i < n - 1; i++) {
    if (!d[i]) { m[i] = m[i + 1] = 0; continue }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i] }
  }
  return x => {
    if (x <= p[0][0]) return p[0][1] + (x - p[0][0]) * (wrap ? 0 : m[0])
    if (x >= p[n - 1][0]) return p[n - 1][1] + (x - p[n - 1][0]) * (wrap ? 0 : m[n - 1])
    let i = 0; while (x > p[i + 1][0]) i++
    const h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h, t2 = t * t, t3 = t2 * t
    return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1]
  }
}
export interface Lut { size: number; data: Float32Array; min: number[]; max: number[]; title?: string }
export function parseCube(txt: string): Lut {
  let size = 0, one = 0; const min = [0, 0, 0], max = [1, 1, 1], v: number[] = []; let title
  for (const raw of txt.split(/\r?\n/)) {
    const l = raw.trim(); if (!l || l[0] === '#') continue
    if (/^TITLE/i.test(l)) { title = l.replace(/^TITLE\s*"?|"$/gi, ''); continue }
    const p = l.split(/\s+/)
    if (/^LUT_3D_SIZE/i.test(l)) size = +p[1]
    else if (/^LUT_1D_SIZE/i.test(l)) one = +p[1]
    else if (/^DOMAIN_MIN/i.test(l)) p.slice(1, 4).forEach((x, i) => min[i] = +x)
    else if (/^DOMAIN_MAX/i.test(l)) p.slice(1, 4).forEach((x, i) => max[i] = +x)
    else if (/^LUT_3D_INPUT_RANGE/i.test(l)) { min.fill(+p[1]); max.fill(+p[2]) }
    else if (/^[-+.\d]/.test(l)) for (let i = 0; i < 3; i++) v.push(+p[i])
  }
  if (one && !size) { // 1D → cube équivalent
    size = 33; const o = new Float32Array(size ** 3 * 3), s = (x: number, ch: number) => { const f = x * (one - 1), i = Math.min(one - 2, Math.floor(f)); return v[i * 3 + ch] + (v[i * 3 + 3 + ch] - v[i * 3 + ch]) * (f - i) }
    let k = 0; for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) { o[k++] = s(r / (size - 1), 0); o[k++] = s(g / (size - 1), 1); o[k++] = s(b / (size - 1), 2) }
    return { size, data: o, min, max, title }
  }
  if (!size || size > 129 || v.length !== size ** 3 * 3 || v.some(x => !isFinite(x))) throw new Error('Fichier .cube invalide ou incomplet.')
  return { size, data: new Float32Array(v), min, max, title }
}
