// Choix d'une transition : chaque vignette joue la vraie transition, entre les deux vrais plans de la coupe.
import { ChevronDown, Search, Trash2 } from 'lucide-react'
import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { ask } from '../agent/session'
import { player } from '../app/player'
import { attempt, commit, get, set, tlOf, useStore } from '../app/store'
import type { Clip, ParamDef, Project, Transition } from '../core/types'
import { active, clipEnd, duration, fpsOf, lane, toSec } from '../core/util'
import type { Tex } from '../engine/gl'
import { Renderer } from '../engine/renderer'
import * as SH from '../engine/shaders'
import { commonParams, FAMILIES, transitionDef, TRANSITIONS } from '../engine/transitions'
import { fmt, IconBtn, Num, Section, Select, Slide, Toggle } from './kit'

const W = 160, H = 90
/** Petit moteur à part, partagé par toutes les vignettes : la visionneuse n'est jamais ralentie par un choix en cours. */
let lab: { R: Renderer; a: Tex; b: Tex; key: string; buf: Uint8ClampedArray<ArrayBuffer> } | undefined
const waiting = new Set<() => void>(); let turning = 0
const turn = () => { turning = 0; const f = waiting.values().next().value; if (f) { waiting.delete(f); f() } if (waiting.size) turning = requestAnimationFrame(turn) }
/** Une vignette par image d'écran : ouvrir la liste ne fige rien, même sur une petite carte graphique. */
const later = (f: () => void) => { waiting.add(f); turning ||= requestAnimationFrame(turn) }
const newer = new Set<() => void>()
function engine() {
  if (lab) return lab; const R = new Renderer(new OffscreenCanvas(16, 16)), g = R.gl, [a, b] = [0, 1].map(() => g.keep(g.tex(W, H))); lab = { R, a, b, key: '', buf: new Uint8ClampedArray(W * H * 4) }
  const flat = (t: Tex, n: number) => { const d = new Uint8Array(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = 0.55 + 0.45 * (y / H), k = Math.hypot(x - W * 0.5, y - H * 0.55) < H * 0.24 ? 1.35 : 1; d.set((n ? [70, 120, 150] : [205, 120, 62]).map(c => Math.min(255, c * v * k)).concat(255), (y * W + x) * 4) } load(t, d) }
  flat(a, 0); flat(b, 1); return lab
}
function load(to: Tex, d: Uint8Array) { const g = lab!.R.gl, gl = g.gl, t = g.scratch(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, d); g.params(); g.use(SH.HEAD + 'uniform sampler2D uTex;void main(){o=vec4(fromCode(texture(uTex,vUv).rgb),1.);}').s('uTex', t).draw(to); gl.deleteTexture(t) }
/** Les deux images de la coupe, juste avant et juste après la transition. */
async function shoot(c: Clip, edge: 'in' | 'out') {
  const s = get(), tl = tlOf(s), L = engine(), D = duration(tl), at = edge === 'in' ? c.start : clipEnd(c), key = `${c.id}${edge}${at}${s.project.id}`; if (L.key === key || !player) return; L.key = key
  const cut = { ...tl, width: W * 4, height: H * 4, output: 'rec709' as const, clips: Object.fromEntries(Object.entries(tl.clips).map(([k, x]) => [k, x.tin || x.tout ? { ...x, tin: undefined, tout: undefined } : x])) }, p: Project = { ...s.project, timelines: { ...s.project.timelines, [tl.id]: cut } }
  try { for (const [t, f] of [[L.a, at - 1], [L.b, at]] as const) { if (f < 0 || f >= D) { load(t, new Uint8Array(W * H * 4).fill(0)); continue } const g = await player.grab(p, cut, f, { width: W }); if (L.key !== key) return; if (g.w === W && g.h === H) load(t, g.data) } newer.forEach(f => f()) } catch { L.key = '' }
}
function paint(cv: HTMLCanvasElement | null, p: Project, tr: Transition, k: number) {
  if (!cv?.isConnected) return; const { R, a, b, buf } = engine(), g = R.gl, gl = g.gl, tl = { ...active(p), output: 'rec709' as const }
  try { const n = R.transition(p, tr, a, b, k, k * 0.8), o = R.output(tl, n, 'u8')!; gl.bindFramebuffer(gl.FRAMEBUFFER, o.fbo!); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf); g.endFrame(); cv.getContext('2d')!.putImageData(new ImageData(buf, W, H), 0, 0) } catch { g.endFrame() }
}
const Tile = memo(function Tile({ id, label, doc, on, pick }: { id: string; label: string; doc: string; on: boolean; pick: (id: string) => void }) {
  const cv = useRef<HTMLCanvasElement>(null), raf = useRef(0), still = () => paint(cv.current, get().project, { type: id, dur: 20 }, 0.42)
  useEffect(() => { let seen = false; const draw = () => { if (seen) later(still) }, io = new IntersectionObserver(e => { const v = e[e.length - 1].isIntersecting; if (v && !seen) { seen = true; draw() } }, { rootMargin: '80px' }); io.observe(cv.current!); newer.add(draw); return () => { io.disconnect(); newer.delete(draw); waiting.delete(still); cancelAnimationFrame(raf.current) } }, [id])
  const stop = () => { cancelAnimationFrame(raf.current); raf.current = 0; later(still) }, play = () => { cancelAnimationFrame(raf.current); const t0 = performance.now(), go = () => { const t = (performance.now() - t0) / 1000 % 1.7; paint(cv.current, get().project, { type: id, dur: 20 }, Math.min(1, Math.max(0, (t - 0.2) / 1.1))); raf.current = requestAnimationFrame(go) }; go() }
  return <button type="button" className={`tr-tile ${on ? 'on' : ''}`} aria-pressed={on} title={`${doc}\nÀ glisser sur une coupe, ou cliquer.`} draggable onDragStart={e => { e.dataTransfer.setData('text/transition', id); e.dataTransfer.setData('x-transition', id); e.dataTransfer.effectAllowed = 'copy' }} onPointerEnter={play} onPointerLeave={stop} onFocus={play} onBlur={stop} onClick={() => pick(id)}><canvas ref={cv} width={W} height={H} /><span>{label}</span></button>
})
/** Entre deux plans qui se touchent, la transition appartient au plan de droite : la sortie de l'un est l'entrée de l'autre. */
export function holder(c: Clip, edge: 'in' | 'out'): { clip: Clip; edge: 'in' | 'out' } { if (edge === 'out') { const l = lane(tlOf(), c.track), n = l[l.indexOf(c) + 1]; if (n && n.start === clipEnd(c)) return { clip: n, edge: 'in' } } return { clip: c, edge } }

export function Transitions({ c }: { c: Clip }) {
  const open = useStore(s => s.trans); return <Section key={String(!!open)} title="Transitions" open={!!(open || c.tin || c.tout)}>{(['in', 'out'] as const).map(e => <Edge key={e} c={c} side={e} open={open === e} />)}{!open && <button type="button" className="btn" onClick={() => set({ trans: 'in' })}>Choisir une transition</button>}</Section>
}
function Edge({ c, side, open }: { c: Clip; side: 'in' | 'out'; open: boolean }) {
  const P = useStore(s => s.project), tl = active(P), h = holder(c, side), t = h.edge === 'in' ? h.clip.tin : h.clip.tout, d = t && (transitionDef(t.type) ?? P.shaders[t.type]), name = side === 'in' ? 'Entrée' : 'Sortie'
  const go = (type: string, params: any, dur = t?.dur ?? Math.round(fpsOf(tl) * (type === 'morph' ? 0.35 : 0.8)), key = type) => attempt(() => commit([['set_transition', { clips: [h.clip.id], edge: h.edge, type, duration: dur, params }]], { key: `tr${h.clip.id}${h.edge}${key}`, select: false }))
  const put = (id: string, v: any) => { const n = { ...t!.params, [id]: v }; go(t!.type, n, t!.dur, id) }
  return <div className="tr-edge"><div className="rowf"><button type="button" className={`tr-now ${open ? 'on' : ''}`} aria-expanded={open} onClick={() => set({ trans: open ? null : side })}><small>{name}</small><b>{d?.label ?? 'Coupe franche'}</b><ChevronDown size={13} /></button>{t && <><Num label={`Durée, ${name.toLowerCase()}`} value={t.dur} min={2} max={250} step={0.3} digits={0} unit="i" onChange={v => go(t.type, t.params, Math.round(v), 'dur')} /><span className="dim">{fmt(toSec(tl, t.dur), 2)} s</span><IconBtn size={13} icon={Trash2} label="Retirer la transition" onClick={() => go('none', undefined, 2)} /></>}</div>
    {t && d && <div className="tr-set">{[...d.params, ...(transitionDef(t.type) ? commonParams(d as any) : [])].map(q => <Field key={q.id} d={q} v={t.params?.[q.id] ?? q.def} put={v => put(q.id, v)} />)}</div>}
    {open && <Picker c={h.clip} edge={h.edge} now={t?.type} pick={id => go(id, undefined)} />}</div>
}
function Field({ d, v, put }: { d: ParamDef; v: any; put: (v: any) => void }) {
  return d.type === 'float' || d.type === 'angle' ? <Slide label={d.label} value={+v} min={d.min!} max={d.max!} def={d.def as number} unit={d.unit} onChange={put} /> : d.type === 'color' ? <div className="rowf"><label className="col">{d.label}<input type="color" value={v} onChange={e => put(e.target.value)} /></label></div> : d.type === 'bool' ? <Toggle label={d.label} on={!!v} onChange={put} /> : d.type === 'enum' ? <Select label={d.label} value={v} options={d.opts!.map(o => ({ value: o, label: o[0].toUpperCase() + o.slice(1) }))} onChange={put} /> : d.type === 'point' ? <div className="crop"><span>{d.label}</span>{[0, 1].map(i => <Num key={i} label={`${d.label} ${i ? 'vertical' : 'horizontal'}`} value={v[i]} min={-0.5} max={1.5} step={0.002} onChange={x => put(v.map((q: number, k: number) => k === i ? x : q))} />)}</div> : null
}
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
function Picker({ c, edge, now, pick }: { c: Clip; edge: 'in' | 'out'; now?: string; pick: (id: string) => void }) {
  const [q, setQ] = useState(''), dq = plain(useDeferredValue(q)), shaders = useStore(s => s.project.shaders), last = useRef(pick); last.current = pick; const choose = useMemo(() => (id: string) => last.current(id), [])
  const list = useMemo(() => [...TRANSITIONS, ...Object.values(shaders).filter(x => x.kind === 'transition').map(x => ({ id: x.id, label: x.label, doc: x.doc ?? '', cat: 'Sur mesure' }))].filter(t => !dq || dq.split(/\s+/).every(w => plain(`${t.label} ${t.doc} ${t.cat} ${t.id}`).includes(w))), [dq, shaders]), cats = [...FAMILIES, 'Sur mesure'].filter(k => list.some(t => t.cat === k))
  useEffect(() => { void shoot(c, edge) }, [c.id, edge, c.start]); const box = useRef<HTMLDivElement>(null); useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }) }, [])
  return <div className="tr-pick" ref={box}><label className="search"><Search size={13} /><input value={q} aria-label="Chercher une transition" placeholder={`Chercher parmi ${TRANSITIONS.length} transitions`} onChange={e => setQ(e.target.value)} onKeyDown={e => e.stopPropagation()} /></label>
    {cats.map(k => <section key={k}><h4>{k}</h4><div className="tr-grid">{list.filter(t => t.cat === k).map(t => <Tile key={t.id} id={t.id} label={t.label} doc={t.doc} on={t.id === now} pick={choose} />)}</div></section>)}
    {!list.length && <div className="call"><p>Cette transition n’existe pas encore. L’agent peut l’écrire.</p><button type="button" className="btn pri" onClick={() => ask(`Crée une transition sur mesure « ${q} » et pose-la à ${edge === 'in' ? 'l’entrée' : 'la sortie'} de ce plan.`)}>Créer « {q} »</button></div>}</div>
}
