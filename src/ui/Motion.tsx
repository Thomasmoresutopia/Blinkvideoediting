// Compositions animées dans l'interface : modèles, charte de marque, réglages d'une composition, versions du projet.
import { Code2, FileDown, Globe, Image as Img, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { create, keepVersion, lay, missing, openPack, packProject, restoreVersion, templates, type Template } from '../agent/motion-tools'
import { retry, specOf } from '../app/comps'
import { call, url } from '../app/native'
import { attempt, commit, current, dispatch, get, seek, set, toast, useStore } from '../app/store'
import { compKey, valueOf, varsOf, type Brand, type CompVar } from '../comp/types'
import type { Media } from '../core/types'
import { clamp } from '../core/util'
import { Dialog, fmt, IconBtn, Num, Section, Select, Slide, Toggle } from './kit'

const me = { by: 'user' as const }, ROLES = [['fond', 'Fond'], ['texte', 'Texte'], ['primaire', 'Primaire'], ['secondaire', 'Secondaire'], ['accent', 'Accent'], ['surface', 'Surface']]
const FONTS = ['Archivo', 'Inter', 'Bricolage Grotesque', 'Space Grotesk', 'Fraunces', 'Instrument Serif', 'Anton', 'JetBrains Mono'], opts = (l: string[]) => [...new Set(l)].filter(Boolean).map(value => ({ value, label: value }))
const stop = (e: React.KeyboardEvent) => e.stopPropagation()

/** Importe un projet OpenMotion ou HyperFrames et le pose dans le montage. */
export async function bring(f: string) { for (const x of await call<any[]>('comp.import', f)) { const { media, report } = await create({ name: x.name, files: x.files, dir: x.dir }, me); lay(media, undefined, undefined, me); toast(report.errors.length ? `${x.name} : ${report.errors[0]}` : `${x.name} importé`, !!report.errors.length) } }
export function Motion() {
  const [l, setL] = useState<Template[]>([]), [busy, setBusy] = useState(''); useEffect(() => { templates().then(setL) }, []); const groups = useMemo(() => [...new Set(l.map(t => t.genre))].sort((a, b) => rank(a) - rank(b)).map(g => ({ g, l: l.filter(t => t.genre === g) })), [l])
  const pose = (t: Template) => attempt(async () => { setBusy(t.id); try { const { media } = await create({ name: t.name, files: t.files, template: t.id, overlay: t.overlay }, me), p = lay(media, undefined, undefined, me), c = p.result?.clips?.[0]?.id ?? p.result?.[0]?.id; if (get().playhead < p.start) seek(p.start); if (c) set({ selection: [c] }); set({ tab: 'reglages' }) } finally { setBusy('') } })
  const imp = () => attempt(async () => { const f = await call<string | undefined>('dialog.comp'); if (!f) return; setBusy('import'); try { await bring(f) } finally { setBusy('') } })
  return <><BrandEd />{groups.map(({ g, l }) => <Section key={g} title={g}><div className="grid tpl">{l.map(t => <button type="button" key={t.id} className="med" title={t.doc} disabled={!!busy} onClick={() => pose(t)}><Strip src={t.picture} /><span className="nm">{busy === t.id ? 'Préparation' : t.name}</span></button>)}</div></Section>)}
    <Section title="Depuis un autre outil"><p className="hint">Un projet OpenMotion ou HyperFrames, en ZIP ou par sa page index.html, devient une composition modifiable.</p><button type="button" className="btn" disabled={!!busy} onClick={imp}><FileDown size={14} />{busy === 'import' ? 'Import en cours' : 'Importer un projet'}</button></Section></>
}
const N = 8, ORDER = ['Titres', 'Textes', 'Repères', 'Données'], rank = (g: string) => g === 'Fin' ? 99 : (ORDER.indexOf(g) + 1 || 50)
function Strip({ src }: { src?: string }) { const [k, setK] = useState(5); return <span className="th" onPointerMove={e => { const r = e.currentTarget.getBoundingClientRect(); setK(Math.min(N - 1, Math.floor(clamp((e.clientX - r.left) / r.width) * N))) }} onPointerLeave={() => setK(5)}>{src && <span style={{ width: '100%', height: '100%', backgroundImage: `url("${src}")`, backgroundSize: `${N * 100}% 100%`, backgroundPosition: `${k / (N - 1) * 100}% 0` }} />}</span> }

function BrandEd() {
  const b = useStore(s => s.project.brand), [site, setSite] = useState(''), [busy, setBusy] = useState(false), [saved, setSaved] = useState<Brand[]>([]), [warn, setWarn] = useState<string>(), [fail, setFail] = useState(''), up = (x: any, k = '') => attempt(() => commit([['set_brand', x]], { key: 'br' + k, select: false }))
  useEffect(() => { call<Brand[]>('brand.list').then(setSaved) }, []); useEffect(() => { if (b) missing(b.fonts).then(setWarn); else setWarn(undefined) }, [b?.fonts])
  const read = async () => { setBusy(true); setFail(''); try { const r = await call<any>('brand.site', site.trim()); dispatch('set_brand', { ...r.brand, replace: true }, { select: false }); setSite(''); toast(r.notes[0] ?? `Charte de ${r.brand.name} relevée`) } catch (e: any) { setFail(e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')) } finally { setBusy(false) } }
  return <Section title={b ? `Charte : ${b.name}` : 'Charte de marque'} right={b && <IconBtn icon={Trash2} label="Retirer la charte du projet" size={14} onClick={() => up({ clear: true })} />}>
    {!b && <p className="hint">Couleurs, polices et logo repris par tous les modèles.</p>}
    <form className="rowf" onSubmit={e => { e.preventDefault(); if (site.trim()) read() }}><input value={site} aria-label="Adresse du site" placeholder="marque.fr" onChange={e => { setSite(e.target.value); setFail('') }} onKeyDown={stop} style={{ flex: 1 }} /><button type="submit" className="btn" disabled={busy || !site.trim()}><Globe size={14} />{busy ? 'Lecture du site' : 'Relever'}</button></form>{fail && <p className="hint bad" role="alert">{fail}</p>}
    {b ? <><label className="sel"><span>Nom</span><input value={b.name} aria-label="Nom de la marque" onChange={e => up({ name: e.target.value }, 'n')} onKeyDown={stop} /></label><div className="roles">{ROLES.map(([k, l]) => <label key={k}><input type="color" aria-label={l} value={b.colors[k] ?? '#808080'} className={b.colors[k] ? '' : 'off'} onChange={e => up({ colors: { [k]: e.target.value } }, k)} /><span>{l}</span></label>)}</div>
      <Select label="Titres" value={b.fonts.titre ?? 'Archivo'} options={opts([b.fonts.titre ?? '', ...FONTS])} onChange={v => up({ fonts: { titre: v } })} /><Select label="Textes" value={b.fonts.texte ?? 'Archivo'} options={opts([b.fonts.texte ?? '', ...FONTS])} onChange={v => up({ fonts: { texte: v } })} />{warn && <p className="hint">{warn.split('. ')[0]}. Une police voisine sera utilisée.</p>}
      <div className="rowf"><button type="button" className="btn" onClick={() => attempt(async () => { const f = await call<string | undefined>('dialog.image'); if (f) up({ logo: f }) })}><Img size={14} />{b.logo ? 'Changer le logo' : 'Ajouter un logo'}</button>{b.logo && <span className="logo"><img src={url(b.logo)} alt="Logo" /></span>}</div>
      <div className="rowf"><button type="button" className="txt" onClick={() => attempt(async () => { setSaved(await call('brand.keep', [b, ...saved.filter(x => x.name !== b.name)])); toast('Charte gardée pour vos autres films') })}>Garder pour d’autres films</button></div></>
      : <button type="button" className="txt" onClick={() => up({ name: 'Ma marque', colors: { fond: '#14130f', texte: '#f5f1e8', primaire: '#d2622a', accent: '#f2a65a' }, fonts: { titre: 'Archivo', texte: 'Archivo' }, replace: true })}>Saisir à la main</button>}
    {saved.filter(x => x.name !== b?.name).length > 0 && <Select label="Gardées" value="" options={[{ value: '', label: 'Choisir' }, ...saved.map(x => ({ value: x.name, label: x.name }))]} onChange={v => { const x = saved.find(q => q.name === v); if (x) up({ ...x, replace: true }) }} />}</Section>
}

/** Réglages d'une composition posée dans la timeline. */
export function CompEd({ m }: { m: Media }) {
  const brand = useStore(s => s.project.brand), k = m.comp!, vs = useMemo(() => varsOf(k.files), [k.files]), [code, setCode] = useState(false), u = (x: any, key: string) => attempt(() => commit([['update_composition', { media: m.id, ...x }]], { key: 'cp' + m.id + key, select: false }))
  return <><Section title="Composition">{m.error && <div className="call"><p>{m.error}</p><button type="button" className="btn" onClick={() => retry(m.id)}>Réessayer</button></div>}{!m.error && !!m.remarks?.length && <p className="hint bad">{m.remarks[0]}</p>}
    <Draft m={m} />{vs.map(v => <Var key={v.id} v={v} value={valueOf(v, k, brand)} own={k.vars?.[v.id] !== undefined} set={x => u({ vars: { [v.id]: x } }, v.id)} />)}
    <Slide label="Durée" value={k.duration} min={0.5} max={Math.max(20, k.duration * 1.5)} def={k.duration} step={0.1} digits={1} unit="s" onChange={x => u({ duration: Math.max(0.2, Math.round(x * 10) / 10) }, 'dur')} />
    <div className="rowf"><button type="button" className="btn" onClick={() => setCode(true)}><Code2 size={14} />Code</button>{Object.keys(k.vars ?? {}).length > 0 && <button type="button" className="txt" onClick={() => u({ vars: Object.fromEntries(Object.keys(k.vars!).map(i => [i, null])) }, 'reset')}>Valeurs d’origine</button>}</div></Section>{code && <CodeDlg m={m} close={() => setCode(false)} />}</>
}
/** L'image en cours, tout de suite, le temps que le rendu complet arrive. */
function Draft({ m }: { m: Media }) {
  const p = useStore(s => s.project), key = compKey(specOf(p, m)), old = key !== m.rendered && !m.error, [src, setSrc] = useState('')
  useEffect(() => { if (!old) { setSrc(''); return } let on = true; const t = setTimeout(() => { const c = current(get()), f = p.timelines[p.active].fps, at = c?.media === m.id ? c.in + (get().playhead - c.start) * f[1] / f[0] : m.comp!.duration / 2; call<any>('comp.frames', specOf(p, m), [clamp(at, 0, m.comp!.duration - 0.05)], 560).then(r => { if (on) setSrc(URL.createObjectURL(new Blob([r.frames[0].jpeg], { type: 'image/jpeg' }))) }, () => {}) }, 180); return () => { on = false; clearTimeout(t) } }, [key, old])
  useEffect(() => () => { if (src) URL.revokeObjectURL(src) }, [src]); return old && src ? <figure className="draft"><img src={src} alt="Aperçu immédiat" /><figcaption>Aperçu immédiat, le rendu arrive</figcaption></figure> : null
}
function Var({ v, value, own, set: put }: { v: CompVar; value: any; own: boolean; set: (x: any) => void }) {
  const media = useStore(s => s.project.media)
  if (v.type === 'color') return <label className="col var"><span>{v.label}</span><input type="color" aria-label={v.label} value={/^#[0-9a-f]{6}/i.test(value) ? value.slice(0, 7) : '#808080'} onChange={e => put(e.target.value)} />{v.marque && !own && get().project.brand && <small className="dim">charte</small>}</label>
  if (v.type === 'number') return v.min !== undefined && v.max !== undefined && v.max - v.min <= 1000 ? <Slide label={v.label} value={+value || 0} min={v.min} max={v.max} step={v.step} digits={v.step && v.step < 1 ? 2 : 0} def={+(v.default ?? 0)} onChange={put} /> : <label className="col var"><span>{v.label}</span><Num label={v.label} value={+value || 0} min={v.min} max={v.max} step={v.step ?? 1} digits={v.step && v.step < 1 ? 2 : 0} def={+(v.default ?? 0)} onChange={put} wide /></label>
  if (v.type === 'boolean') return <div className="rowf"><Toggle label={v.label} on={!!value} onChange={put} /></div>
  if (v.type === 'enum' || v.type === 'font') return <Select label={v.label} value={String(value)} options={[...(v.options?.some(o => o.value === value) ? [] : [{ value: String(value), label: String(value) }]), ...(v.options ?? FONTS.map(f => ({ value: f, label: f })))]} onChange={put} />
  if (v.type === 'image') { const id = String(typeof value === 'string' ? value : value?.url ?? '').replace('/media/', ''), im = Object.values(media).filter(m => m.kind === 'image'); return <Select label={v.label} value={media[id] ? id : value ? 'x' : ''} options={[{ value: '', label: 'Aucune' }, ...(value && !media[id] ? [{ value: 'x', label: 'Logo de la charte' }] : []), ...im.map(m => ({ value: m.id, label: m.name }))]} onChange={i => put(i === 'x' ? null : i ? `/media/${i}` : '')} /> }
  const t = String(value ?? ''), long = v.type === 'text' || t.length > 46 || t.includes('\n'); return <label className={`var ${long ? 'long' : ''}`}><span>{v.label}</span>{long ? <textarea className="ttl" rows={Math.min(7, Math.max(2, t.split('\n').length))} value={t} onChange={e => put(e.target.value)} onKeyDown={stop} /> : <input value={t} onChange={e => put(e.target.value)} onKeyDown={stop} />}</label>
}
function CodeDlg({ m, close }: { m: Media; close: () => void }) {
  const [f, setF] = useState('index.html'), [draft, setDraft] = useState<Record<string, string>>({}), files = m.comp!.files, dirty = Object.keys(draft).filter(k => draft[k] !== files[k])
  return <Dialog wide title={m.name} onClose={close}><div className="code"><div className="chips">{Object.keys(files).map(k => <button type="button" key={k} className={k === f ? 'on' : ''} onClick={() => setF(k)}>{k}{dirty.includes(k) ? ' •' : ''}</button>)}</div><textarea spellCheck={false} aria-label={f} value={draft[f] ?? files[f] ?? ''} onChange={e => setDraft({ ...draft, [f]: e.target.value })} onKeyDown={e => { stop(e); if (e.key === 'Tab') { e.preventDefault(); const t = e.currentTarget, a = t.selectionStart; t.setRangeText('  ', a, t.selectionEnd, 'end'); setDraft({ ...draft, [f]: t.value }) } }} /><div className="rowf"><button type="button" className="btn pri" disabled={!dirty.length} onClick={() => attempt(() => { dispatch('update_composition', { media: m.id, files: Object.fromEntries(dirty.map(k => [k, draft[k]])) }, { select: false }); setDraft({}) })}>Appliquer</button><span className="dim">Le rendu se refait après chaque application. Tout s’annule.</span></div></div></Dialog>
}

export function VersionsDlg({ close }: { close: () => void }) {
  const id = useStore(s => s.project.id), [l, setL] = useState<any[]>([]), [name, setName] = useState(''), load = () => call<any[]>('versions.list', id).then(setL); useEffect(() => { load() }, [id]); const keep = () => attempt(async () => { await keepVersion(name.trim(), 'user'); setName(''); await load() })
  return <Dialog title="Versions du projet" onClose={close}><p>Gardez l’état du montage sous un nom, puis revenez-y quand vous voulez.</p><form className="rowf" onSubmit={e => { e.preventDefault(); if (name.trim()) keep() }}><input value={name} autoFocus aria-label="Nom de la version" placeholder="Montage avant retours" onChange={e => setName(e.target.value)} onKeyDown={stop} style={{ flex: 1 }} /><button type="submit" className="btn pri" disabled={!name.trim()}>Garder</button></form>
    <ul className="agents">{l.map(v => <li key={v.id}><div><b>{v.name}</b><small>{new Date(v.at).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}, {v.clips} plans, {fmt(v.duration, 1)} s{v.by === 'agent' ? ', par l’agent' : ''}</small></div><div><button type="button" className="btn" onClick={() => attempt(async () => { await restoreVersion(v, 'user'); toast(`Retour à « ${v.name} »`); close() })}>Revenir</button><IconBtn icon={Trash2} label={`Supprimer ${v.name}`} size={14} onClick={() => attempt(async () => { await call('versions.forget', id, v.id); await load() })} /></div></li>)}</ul></Dialog>
}
export const sendAll = () => attempt(async () => { const p = get().project.name, f = await call<string | undefined>('dialog.save', `${p === 'Sans titre' ? 'Mon film' : p}.contrechamp.zip`, 'zip', 'Projet complet'); if (!f) return; const r = await packProject(f); toast(`Projet complet enregistré, ${Math.max(1, Math.round(r.size / 1e6))} Mo${r.missing.length ? `. Fichiers absents : ${r.missing.slice(0, 3).join(', ')}` : ''}`, r.missing.length > 0) })
export const openAll = () => attempt(() => openPack())
