// Lumière, décor et vrai plan : les trucages qui gardent la prise de vue. Les mêmes fonctions servent à l'agent.
import { useMemo, useRef, useState } from 'react'
import { checkEdit, protectEdit, relight, replaceBackground, type Keep } from '../app/vfx'
import { attempt, dispatch, set, toast, useUI } from '../app/store'
import { fromClip, toClip } from '../agent/tools'
import type { Clip, Matte, Media } from '../core/types'
import { LAMPS, LIGHTS } from '../engine/studio'
import { Section, Select, Toggle } from './kit'
import { read, write } from './params'
import { P1, Params } from './Side'
import { effectDef } from '../engine/effects'

const LETTER: Record<string, string> = { key: '1', fill: '2', rim: '3' }, studio = (c?: Clip) => c?.fx?.find(e => e.type === 'studio')
/** Les lampes dans l'image : on les glisse, Alt et glisser les approche ou les éloigne de la caméra. */
export function LampHandles({ c, f, W, H }: { c: Clip; f: number; W: number; H: number }) {
  const svg = useRef<SVGSVGElement>(null), e = studio(c); if (!e) return null
  const at = (x: { clientX: number; clientY: number }) => { const r = svg.current!.getBoundingClientRect(); return toClip(c, f, (x.clientX - r.left) / r.width, (x.clientY - r.top) / r.height) }, lim = (v: number) => +Math.max(-1, Math.min(2, v)).toFixed(4)
  const drag = (id: string, d: React.PointerEvent) => { d.preventDefault(); d.stopPropagation(); const y0 = d.clientY, z0 = read(c, `fx.${e.id}.${id}_front`, 0.5), M = (m: PointerEvent) => { if (d.altKey) write(c, `fx.${e.id}.${id}_front`, +Math.max(-1, Math.min(1, z0 + (m.clientY - y0) / 200)).toFixed(3)); else { const [x, y] = at(m); write(c, `fx.${e.id}.${id}_at`, [lim(x), lim(y)]) } }, U = () => { window.removeEventListener('pointermove', M); window.removeEventListener('pointerup', U) }; window.addEventListener('pointermove', M); window.addEventListener('pointerup', U) }
  return <svg ref={svg} className="ov">{LAMPS.map(l => { const p = read(c, `fx.${e.id}.${l.id}_at`, l.at as any) as number[], power = read(c, `fx.${e.id}.${l.id}`, 0) as number, front = read(c, `fx.${e.id}.${l.id}_front`, 0.5) as number, [u, v] = fromClip(c, f, p[0], p[1]), x = Math.max(-14, Math.min(W + 14, u * W)), y = Math.max(-14, Math.min(H + 14, v * H)), far = Math.hypot(x - u * W, y - v * H) > 1
    return <g key={l.id} className={`lamp ${power > 0 ? '' : 'off'}`} transform={`translate(${x},${y})`} onPointerDown={d => drag(l.id, d)}><circle r={12 + 5 * (front + 1)} className="halo" style={{ stroke: read(c, `fx.${e.id}.${l.id}_color`, '#ffffff') as string }} /><circle r={9} style={{ fill: read(c, `fx.${e.id}.${l.id}_color`, '#ffffff') as string }} /><text y={4}>{LETTER[l.id]}</text><title>{`${l.label}${power > 0 ? '' : ', éteinte'}${far ? ', hors de l’image' : ''}. Glisser pour la déplacer, Alt et glisser pour l’avancer ou la reculer.`}</title></g> })}</svg>
}

type Run = (f: () => Promise<any>, ok: string) => void
/** Rééclairer le plan avec trois lampes. */
export function Light({ c, matte, run }: { c: Clip; matte?: Matte; run: Run }) {
  const s = useUI('overlay'), e = studio(c), [only, setOnly] = useState(false), [mirror, setMirror] = useState(false), [open, setOpen] = useState(''), on = s.overlay === 'lamps', defs = effectDef('studio')!.params
  const go = (look: string) => run(async () => { await relight({ clip: c.id, look, mirror, matte: only ? matte?.id : undefined }); set({ overlay: 'lamps' }) }, 'Plan rééclairé')
  return <Section title="Lumière"><p className="hint">{e ? 'Glissez les lampes dans l’image. Alt et glisser les rapproche ou les éloigne.' : 'Trois lampes épousent les volumes du plan et portent des ombres. Rien n’est redessiné. Le premier calcul prend une à trois secondes par image.'}</p>
    <div className="lib">{LIGHTS.map(l => <button type="button" key={l.id} title={l.doc} onClick={() => go(l.id)}>{l.label}</button>)}</div>
    <div className="rowf"><Toggle label="De l’autre côté" on={mirror} onChange={setMirror} />{matte && !e && <Toggle label="Sur le sujet seulement" on={only} onChange={setOnly} />}</div>
    {e && <><div className="rowf"><button type="button" className={`btn ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => set({ overlay: on ? 'none' : 'lamps' })}>{on ? 'Terminer' : 'Placer les lampes'}</button><button type="button" className="txt" onClick={() => { set({ overlay: 'none' }); attempt(() => dispatch('remove_effects', { clip: c.id, effects: [e.id] }, { select: false })) }}>Retirer l’éclairage</button></div>
      {LAMPS.map(l => <div key={l.id}><P1 c={c} path={`fx.${e.id}.${l.id}`} label={`${LETTER[l.id]}. ${l.label}`} min={0} max={4} def={0} /><button type="button" className="txt" aria-expanded={open === l.id} onClick={() => setOpen(open === l.id ? '' : l.id)}>{open === l.id ? 'Moins' : 'Couleur, douceur, distance'}</button>{open === l.id && <Params c={c} base={`fx.${e.id}`} defs={defs.filter(d => [`${l.id}_color`, `${l.id}_soft`, `${l.id}_front`].includes(d.id))} />}</div>)}
      <Params c={c} base={`fx.${e.id}`} defs={defs.filter(d => ['ambient', 'flatten', 'shadows', 'view'].includes(d.id))} /></>}</Section>
}

/** Changer le décor derrière le sujet détouré. */
export function Decor({ c, matte, run }: { c: Clip; matte?: Matte; run: Run }) {
  const s = useUI('project'), list = Object.values(s.project.media).filter(m => m.kind !== 'audio' && m.id !== c.media), [id, setId] = useState(''), back = list.find(m => m.id === id) ?? list[list.length - 1], [edges, setEdges] = useState(true)
  return <Section title="Nouveau décor">{!matte ? <p className="hint">Détourez d’abord le sujet, juste au-dessus. Il gardera ses vrais pixels et prendra la lumière du nouveau décor.</p> : !back ? <p className="hint">Importez une image ou une vidéo de décor, ou créez-la dans l’onglet Créer.</p> : <><Select label="Décor" value={back.id} options={list.map(m => ({ value: m.id, label: m.name }))} onChange={setId} /><Toggle label="Affiner les cheveux et les bords flous" on={edges} onChange={setEdges} /><button type="button" className="btn pri" onClick={() => run(async () => { const r = await replaceBackground({ clip: c.id, media: back.id, matte: matte.id, edges }); if (r.doubts) toast(r.doubts[0]) }, 'Décor remplacé')}>Poser derrière « {matte.label} »</button><p className="hint">Le décor suit la caméra et prend le grain du plan. Tout se règle ensuite dans la page Composition.</p></>}</Section>
}

const LABEL = (r: any): string => [`${Math.round(r.match * 100)} % de ressemblance hors de la zone`, r.slide_px > 0.5 && `glissement de ${String(r.slide_px).replace('.', ',')} px, corrigé`, r.late && `décalage de ${Math.abs(r.late)} image${Math.abs(r.late) > 1 ? 's' : ''}, corrigé`].filter(Boolean).join(', ')
/** N'accepter d'une vidéo d'IA que ce qui devait changer. */
export function TrueShot({ c, matte, run }: { c: Clip; matte?: Matte; run: Run }) {
  const s = useUI('project'), P = s.project, list = useMemo(() => Object.values(P.media).filter((m): m is Media => m.kind !== 'audio' && m.id !== c.media).sort((a, b) => +(b.origin?.from === c.media) - +(a.origin?.from === c.media)), [P.media, c.media]), [id, setId] = useState(''), made = list.find(m => m.id === id) ?? list[0], [keep, setKeep] = useState<Keep>('zone'), [use, setUse] = useState(false), [said, setSaid] = useState<{ id: string; t: string[] }>(), o = made && { clip: c.id, keep, matte: use ? matte?.id : undefined }
  const tell = (r: any) => setSaid({ id: made!.id, t: [`Verdict : ${r.verdict}. ${LABEL(r.report)}.`, ...(r.notes ?? [])] })
  return <Section title="Garder le vrai plan" open={!!list[0]?.origin?.from && list[0].origin.from === c.media}>{!made || !o ? <p className="hint">Après une retouche par une IA, même faite ailleurs (Beeble, Higgsfield, ComfyUI), importez sa vidéo : Contrechamp n’en prendra que ce qui devait changer.</p> : <><Select label="Vidéo de l’IA" value={made.id} options={list.map(m => ({ value: m.id, label: m.name }))} onChange={setId} /><Select label="Prendre" value={keep} options={[{ value: 'zone', label: 'La zone changée seulement' }, { value: 'lumiere', label: 'Sa lumière et ses couleurs' }]} onChange={v => setKeep(v as Keep)} />{matte && <Toggle label={keep === 'zone' ? `Zone : « ${matte.label} »` : `Garder « ${matte.label} », décor de l’IA`} on={use} onChange={setUse} />}
    <div className="rowf"><button type="button" className="btn" onClick={() => void attempt(async () => { const r = await checkEdit({ ...o, media: [made.id] }); tell(r.results[0]) })}>Comparer</button><button type="button" className="btn pri" onClick={() => run(async () => { const r = await protectEdit({ ...o, media: made.id }); tell(r); if (!r.placed) throw new Error(`Trop différent du plan, rien n’a été posé. ${r.notes?.[0] ?? ''}`) }, 'Posé sur le vrai plan')}>Poser sur le plan</button></div>{said?.id === made.id && said.t.map(t => <p className="hint" key={t} role="status">{t}</p>)}</>}</Section>
}
