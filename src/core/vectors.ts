// Collection de vecteurs comparés tous à la requête : résultat exact, sans index approché à entretenir.
import { DOT } from './dot'
export const DIM = 768
const PAGE = 65536, QBYTES = DIM * 2
export class Vectors {
  n = 0; /** Fiche de chaque vecteur, ou -1 s'il est oublié. */ ref = new Int32Array(256); t = new Float32Array(256); to = new Float32Array(256); private scale = new Float32Array(256)
  private mem = new WebAssembly.Memory({ initial: 4, maximum: 65536 }); private f: (v: number, q: number, o: number, n: number) => void; private cap = 0; private base = 0
  constructor() { this.f = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(DOT), c => c.charCodeAt(0))), { e: { m: this.mem } }).exports.dot as any; this.room(256) }
  /** Mémoire : requête, puis sorties, puis vecteurs. */
  private room(cap: number) {
    if (cap <= this.cap) return; cap = Math.max(cap, Math.ceil(this.cap * 1.5)); const base = Math.ceil((QBYTES + cap * 4) / 16) * 16, need = Math.ceil((base + cap * DIM) / PAGE), have = this.mem.buffer.byteLength / PAGE; if (need > have) this.mem.grow(need - have)
    if (this.n) new Uint8Array(this.mem.buffer).copyWithin(base, this.base, this.base + this.n * DIM); this.base = base; this.cap = cap
    const g = <T extends Float32Array | Int32Array>(x: T, C: any): T => { const y = new C(cap); y.set(x.subarray(0, this.n)); return y }; this.ref = g(this.ref, Int32Array); this.t = g(this.t, Float32Array); this.to = g(this.to, Float32Array); this.scale = g(this.scale, Float32Array)
  }
  reserve(n: number) { this.room(n) }
  add(ref: number, t: number, to: number, v: Uint8Array | Packed) { const p = v instanceof Uint8Array ? unpackRow(v) : v; if (this.n >= this.cap) this.room(this.n + 1); new Int8Array(this.mem.buffer, this.base + this.n * DIM, DIM).set(p.q); this.ref[this.n] = ref; this.t[this.n] = t; this.to[this.n] = to; this.scale[this.n++] = p.scale }
  forget(refs: Set<number>) { let w = 0; const m = new Uint8Array(this.mem.buffer); for (let i = 0; i < this.n; i++) { if (refs.has(this.ref[i])) continue; if (w !== i) { m.copyWithin(this.base + w * DIM, this.base + i * DIM, this.base + (i + 1) * DIM); this.ref[w] = this.ref[i]; this.t[w] = this.t[i]; this.to[w] = this.to[i]; this.scale[w] = this.scale[i] } w++ } this.n = w }
  /** Ressemblance (cosinus) de chaque vecteur avec la requête. */
  search(q: Float32Array, hit: (i: number, score: number) => void) {
    let max = 1e-9; for (const x of q) max = Math.max(max, Math.abs(x)); const k = 2047 / max, w = new Int16Array(this.mem.buffer, 0, DIM); for (let i = 0; i < DIM; i++) w[i] = Math.round(q[i] * k)
    this.f(this.base, 0, QBYTES, this.n); const o = new Int32Array(this.mem.buffer, QBYTES, this.n); for (let i = 0; i < this.n; i++) hit(i, o[i] * this.scale[i] / k)
  }
}
export interface Packed { q: Int8Array; scale: number }
export function normal(v: ArrayLike<number>): Float32Array { let s = 0; for (let i = 0; i < v.length; i++) s += v[i] * v[i]; s = Math.sqrt(s) || 1; const o = new Float32Array(v.length); for (let i = 0; i < v.length; i++) o[i] = v[i] / s; return o }
/** Un vecteur sur disque : son échelle, puis 768 octets. Les vecteurs plus courts sont complétés par des zéros. */
export function packRow(v: Float32Array): Uint8Array { const b = new Uint8Array(4 + DIM), q = new Int8Array(b.buffer, 4); let max = 1e-9; for (const x of v) max = Math.max(max, Math.abs(x)); new DataView(b.buffer).setFloat32(0, max / 127, true); for (let i = 0; i < v.length; i++) q[i] = Math.round(v[i] / max * 127); return b }
export const unpackRow = (b: Uint8Array): Packed => ({ scale: new DataView(b.buffer, b.byteOffset).getFloat32(0, true), q: new Int8Array(b.buffer, b.byteOffset + 4, DIM) })
export const vectorOf = (b: Uint8Array): Float32Array => { const { q, scale } = unpackRow(b), o = new Float32Array(DIM); for (let i = 0; i < DIM; i++) o[i] = q[i] * scale; return o }
