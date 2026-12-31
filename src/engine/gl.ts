// Fine couche WebGL2 : programmes mis en cache, textures flottantes recyclées, passes plein écran.
export interface Tex { t: WebGLTexture; w: number; h: number; fbo?: WebGLFramebuffer; fmt: 'f16' | 'u8' | 'f32' | 'u16' | 'rg' }

export class ShaderError extends Error {}
/** Un programme est encore en fabrication sur la carte graphique : redessiner un peu plus tard. */
export class NotReady extends Error {}
const VERT = `#version 300 es
in vec2 a;out vec2 vUv;void main(){vUv=a*.5+.5;gl_Position=vec4(a,0.,1.);}`

export class GL {
  gl: WebGL2RenderingContext
  private progs = new Map<string, { p: WebGLProgram; u: Map<string, WebGLUniformLocation | null> }>()
  private soon = new Map<string, { p: WebGLProgram; v: WebGLShader; f: WebGLShader; sync: WebGLSync | null }>()
  private par: KHR_parallel_shader_compile | null
  /** Vrai pendant le dessin de la visionneuse : un programme pas encore prêt lève `NotReady` au lieu de figer toute la fenêtre jusqu'à la fin de sa compilation. */
  patient = false
  private pool = new Map<string, Tex[]>()
  private live = new Set<Tex>()
  private cur!: { p: WebGLProgram; u: Map<string, WebGLUniformLocation | null> }
  private unit = 0
  private tri: WebGLBuffer
  private bound: unknown[] = []; private none?: WebGLTexture
  maxTex: number
  /** Textures entières normalisées sur 16 bits, quand la carte sait y dessiner. */
  n16: EXT_texture_norm16 | null = null
  /** f16 pour la visionneuse, f32 pour l'export et les mesures. */
  depth: 'f16' | 'f32' = 'f16'
  constructor(public canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' }) as WebGL2RenderingContext
    if (!gl) throw new Error('WebGL 2 est indisponible sur cette machine.')
    this.gl = gl
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('La carte graphique ne gère pas le rendu flottant.')
    gl.getExtension('OES_texture_float_linear')
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE); this.par = gl.getExtension('KHR_parallel_shader_compile')
    const b = this.tri = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, b)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    const x = this.n16 = gl.getExtension('EXT_texture_norm16')
    if (x) { const t = this.tex(4, 4, 'u16'), ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE && gl.getError() === 0; this.live.delete(t); this.drop(t); gl.bindFramebuffer(gl.FRAMEBUFFER, null); if (!ok) this.n16 = null }
    gl.disable(gl.DITHER); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.PACK_ALIGNMENT, 1)
  }
  compile(frag: string) {
    const hit = this.progs.get(frag); if (hit) return hit
    const gl = this.gl; let q = this.soon.get(frag)
    if (!q) {
      const mk = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s }
      const p = gl.createProgram()!, v = mk(gl.VERTEX_SHADER, VERT), f = mk(gl.FRAGMENT_SHADER, frag)
      gl.attachShader(p, v); gl.attachShader(p, f); gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); q = { p, v, f, sync: null }
      if (this.patient) { q.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); this.soon.set(frag, q); throw new NotReady() }
    } else if (this.patient && !this.baked(q)) throw new NotReady()
    // Le résultat n'est demandé qu'ici : la moindre question posée plus tôt attendrait la carte graphique.
    const { p, v, f } = q; this.soon.delete(frag); if (q.sync) gl.deleteSync(q.sync)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) { const log = [v, f].map(s => gl.getShaderParameter(s, gl.COMPILE_STATUS) ? '' : gl.getShaderInfoLog(s) ?? '').join('') || (gl.getProgramInfoLog(p) ?? 'link'); for (const s of [v, f]) gl.deleteShader(s); gl.deleteProgram(p); throw new ShaderError(log) }
    gl.deleteShader(v); gl.deleteShader(f)
    const l3 = gl.getUniformLocation(p, 'uLut'); if (l3) { gl.useProgram(p); gl.uniform1i(l3, 14); if (this.cur) gl.useProgram(this.cur.p) } // un sampler3D ne peut pas partager l'unité d'un sampler2D
    const r = { p, u: new Map() }; this.progs.set(frag, r); return r
  }
  /** Reste-t-il un programme en fabrication ? À demander avant de redessiner : recommencer l'image à chaque essai noierait la carte graphique sous un travail inutile. */
  get baking() { for (const q of this.soon.values()) if (!this.baked(q)) return true; return false }
  private baked(q: { p: WebGLProgram; sync: WebGLSync | null }) { const gl = this.gl; if (!q.sync || gl.isContextLost()) return true; return gl.getSyncParameter(q.sync, gl.SYNC_STATUS) === gl.SIGNALED && (!this.par || !!gl.getProgramParameter(q.p, this.par.COMPLETION_STATUS_KHR)) }
  tex(w: number, h: number, fmt: Tex['fmt'] = this.depth): Tex {
    w = Math.max(1, Math.min(this.maxTex, Math.round(w))); h = Math.max(1, Math.min(this.maxTex, Math.round(h)))
    const l = this.pool.get(`${w}x${h}${fmt}`), hit = l?.pop(); if (hit) { this.live.add(hit); return hit }
    const gl = this.gl, t = this.scratch()
    const [i] = fmt === 'f16' ? [gl.RGBA16F] : fmt === 'f32' ? [gl.RGBA32F] : fmt === 'rg' ? [gl.RG32F] : fmt === 'u16' ? [this.n16!.RGBA16_EXT] : [gl.RGBA8]
    gl.texStorage2D(gl.TEXTURE_2D, 1, i, w, h); this.params()
    const fbo = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0)
    const r = { t, w, h, fbo, fmt }; this.live.add(r); return r
  }
  /** Nouvelle texture liée à une unité réservée, pour ne pas déranger les échantillonneurs déjà posés. */
  scratch(target: number = this.gl.TEXTURE_2D) { const gl = this.gl, t = gl.createTexture()!; gl.activeTexture(gl.TEXTURE15); gl.bindTexture(target, t); return t }
  params(filter: number = this.gl.LINEAR, target: number = this.gl.TEXTURE_2D) {
    const gl = this.gl
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(target, k, v)
  }
  free(...ts: (Tex | undefined)[]) { for (const t of ts) if (t && this.live.delete(t)) { const k = `${t.w}x${t.h}${t.fmt}`; let l = this.pool.get(k); if (!l) this.pool.set(k, l = []); l.push(t) } }
  /** Fin d'image : rend les textures encore vivantes et purge les tailles inutilisées. */
  endFrame() { this.free(...this.live); let n = 0; for (const l of this.pool.values()) n += l.length; if (n > 60) { for (const l of this.pool.values()) while (l.length > 2) this.drop(l.pop()!); if (this.pool.size > 24) { for (const [k, l] of [...this.pool].slice(0, 8)) { l.forEach(t => this.drop(t)); this.pool.delete(k) } } } }
  /** Garde une texture d'une image à l'autre : c'est à l'appelant de la rendre avec `drop`. */
  keep(t: Tex) { this.live.delete(t); return t }
  /** Rend une texture gardée par `keep` à la réserve. */
  adopt(t: Tex) { this.live.add(t); this.free(t) }
  drop(t: Tex) { this.gl.deleteTexture(t.t); if (t.fbo) this.gl.deleteFramebuffer(t.fbo) }
  /** Un autre moteur vient de dessiner dans ce contexte : on oublie ce qu'on croyait posé, et on repose le triangle plein écran. */
  forget() { const gl = this.gl; this.bound = []; gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, this.tri); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); for (let i = 0; i < 16; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null) } }
  private last = ''
  use(frag: string) { if (this.clocks) { let l = this.label.get(frag); if (!l) { let h = 0; for (let i = 0; i < frag.length; i++) h = (h * 31 + frag.charCodeAt(i)) | 0; this.label.set(frag, l = (frag.match(/\/\/#(\w+)/)?.[1] ?? '') + '#' + (h >>> 0).toString(36) + ' ' + [...frag.matchAll(/uniform \w+ (u\w+)/g)].slice(0, 4).map(m => m[1]).join(',')) } this.last = l } this.cur = this.compile(frag); this.gl.useProgram(this.cur.p); this.unit = 0; return this }
  loc(n: string) { let l = this.cur.u.get(n); if (l === undefined) { l = this.gl.getUniformLocation(this.cur.p, n); this.cur.u.set(n, l) } return l }
  f(n: string, ...v: number[]) { const l = this.loc(n), gl = this.gl; if (l) v.length === 1 ? gl.uniform1f(l, v[0]) : v.length === 2 ? gl.uniform2f(l, v[0], v[1]) : v.length === 3 ? gl.uniform3f(l, v[0], v[1], v[2]) : gl.uniform4f(l, v[0], v[1], v[2], v[3]); return this }
  i(n: string, v: number) { const l = this.loc(n); if (l) this.gl.uniform1i(l, v); return this }
  i2(n: string, a: number, b: number) { const l = this.loc(n); if (l) this.gl.uniform2i(l, a, b); return this }
  /** Matrice donnée par lignes. */
  m(n: string, v: number[]) { const l = this.loc(n); if (l) this.gl.uniformMatrix3fv(l, true, v); return this }
  s(n: string, t: Tex | WebGLTexture | null, target: number = this.gl.TEXTURE_2D) {
    const l = this.loc(n); if (!l) return this
    const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + this.unit); const x = t && 't' in (t as any) ? (t as Tex).t : t as WebGLTexture; gl.bindTexture(target, x); if (target === gl.TEXTURE_2D) this.bound[this.unit] = x; gl.uniform1i(l, this.unit++); return this
  }
  /** Banc de mesure : temps réel de chaque passe sur la carte graphique, quand elle sait le dire. */
  private clocks?: { ext: any; wait: { q: WebGLQuery; k: string }[]; sum: Map<string, { n: number; ms: number }> }
  time(on: boolean) { const ext = on && this.gl.getExtension('EXT_disjoint_timer_query_webgl2'); this.clocks = ext ? { ext, wait: [], sum: new Map() } : undefined; return !!ext }
  times() { const c = this.clocks, gl = this.gl; if (!c) return []; while (c.wait.length && gl.getQueryParameter(c.wait[0].q, gl.QUERY_RESULT_AVAILABLE)) { const { q, k } = c.wait.shift()!, s = c.sum.get(k) ?? { n: 0, ms: 0 }; s.n++; s.ms += gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; c.sum.set(k, s); gl.deleteQuery(q) } return [...c.sum].map(([k, s]) => ({ passe: k, n: s.n, ms: +(s.ms / s.n).toFixed(2) })).sort((a, b) => b.n * b.ms - a.n * a.ms) }
  private label = new Map<string, string>()
  draw(to: Tex | null, w?: number, h?: number) {
    // Une texture recyclée peut être restée sur une unité que le programme déclare sans s'en servir. WebGL refuserait alors le dessin et la passe garderait une image périmée.
    if (to) for (let u = 0; u < this.bound.length; u++) if (this.bound[u] === to.t) { this.none ??= this.scratch(); this.gl.activeTexture(this.gl.TEXTURE0 + u); this.gl.bindTexture(this.gl.TEXTURE_2D, this.none); this.bound[u] = this.none }
    const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, to?.fbo ?? null); gl.viewport(0, 0, to?.w ?? w ?? gl.drawingBufferWidth, to?.h ?? h ?? gl.drawingBufferHeight)
    const c = this.clocks; if (!c) { gl.drawArrays(gl.TRIANGLES, 0, 3); return to! }
    const q = gl.createQuery()!; gl.beginQuery(c.ext.TIME_ELAPSED_EXT, q); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.endQuery(c.ext.TIME_ELAPSED_EXT); c.wait.push({ q, k: `${this.last} ${to?.w ?? 0}x${to?.h ?? 0} ${to?.fmt ?? 'ecran'}` }); return to!
  }
  clear(t: Tex, c: [number, number, number, number] = [0, 0, 0, 0]) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo!); gl.viewport(0, 0, t.w, t.h); gl.clearColor(...c); gl.clear(gl.COLOR_BUFFER_BIT); return t }
}
