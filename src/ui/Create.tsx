// Créer : vidéo, image, son, musique ou voix à partir d'un texte, avec les comptes de l'utilisateur. Le résultat arrive dans les médias.
import { Clapperboard, Image as Img, Mic, Music, Volume2, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { askSpend } from '../agent/session'
import { addModel, generate, money, type Pic } from '../agent/tools'
import { call } from '../app/native'
import { attempt, dispatch, get, set, toast, useStore } from '../app/store'
import { budget } from '../app/usage'
import { accountOf, fill, KINDS, kindOf, models, PROVIDERS, quote, readyIn, viaOf, type CloudModel, type Custom, type Kind, type Via } from '../core/catalog'
import { advise, boardOf, priceNote, rankText } from '../core/choose'
import type { Media } from '../core/types'
import { Section, Select, Slide, Toggle } from './kit'
import { Thumb } from './Side'

const ICON = { video: Clapperboard, image: Img, sound: Volume2, music: Music, voice: Mic }, VIAS = Object.keys(PROVIDERS) as Via[]
const HINT: Record<Kind, string> = { video: 'Une rue sous la pluie, la nuit. La caméra avance lentement, reflets de néons au sol, 35 mm.', image: 'Une cuisine de ferme au petit matin, lumière rasante par la fenêtre, 50 mm.', sound: 'Pas lents sur du gravier, vent léger, un portail qui grince au loin.', music: 'Piano et cordes, lent, retenu, une lueur d’espoir à la fin.', voice: 'Le texte à dire, mot pour mot.' }
const has = (keys: any, v: Via) => !!keys?.[PROVIDERS[v].key]

/** Comptes branchés : une clé par fournisseur, gardée dans le trousseau du système. */
export function Accounts({ only }: { only?: Via[] }) { return <ul className="agents accounts" data-humain>{(only ?? VIAS).map(v => PROVIDERS[v].login ? <Login key={v} /> : <Account key={v} v={v} />)}</ul> }
/** Compte Higgsfield : la connexion se fait dans le navigateur, sans clé à copier. */
function Login() {
  const P = PROVIDERS.higgsfield, got = useStore(s => s.settings.keys?.higgsfield), local = useStore(s => s.settings.localOnly), [say, setSay] = useState<{ bad?: boolean; t: string } | null>(null), [busy, setBusy] = useState(false)
  const look = async () => { const n = await call<number | null>('higgsfield.credits'); setSay({ t: n === null ? 'Compte connecté.' : `Compte connecté, ${n} crédits.` }) }, go = (f: () => Promise<void>) => async () => { setBusy(true); setSay(null); try { await f() } catch (e: any) { setSay({ bad: true, t: e.message }) } setBusy(false) }
  return <li><div><b>{P.label}</b><small>{P.doc}</small>{got && <small>{got === 'session' ? 'Connexion gardée jusqu’à la fermeture : cet ordinateur n’a pas de trousseau sécurisé.' : 'Connexion gardée dans le trousseau du système.'}</small>}<small role="status" className={say?.bad ? 'wrong' : ''}>{busy ? got ? 'Un instant' : 'Terminez la connexion dans votre navigateur.' : say?.t}</small>
    <div className="rowf">{got ? <><button type="button" className="btn" disabled={busy || local} onClick={go(look)}>Voir mes crédits</button><button type="button" className="btn" onClick={() => attempt(async () => { set({ settings: await call('higgsfield.leave') }); setSay(null) })}>Déconnecter</button></>
      : <>{busy ? <button type="button" className="btn" onClick={() => call('higgsfield.stop')}>Abandonner</button> : <button type="button" className="btn pri" disabled={local} onClick={go(async () => { set({ settings: await call('higgsfield.connect') }); await look() })}>Se connecter</button>}<button type="button" className="txt" onClick={() => call('open.url', P.url)}>En savoir plus</button></>}</div></div></li>
}
function Account({ v }: { v: Via }) {
  const P = PROVIDERS[v], got = useStore(s => s.settings.keys?.[P.key]), local = useStore(s => s.settings.localOnly), [k, setK] = useState(''), [say, setSay] = useState<{ bad?: boolean; t: string } | null>(null), [busy, setBusy] = useState(false)
  const test = async () => { setBusy(true); setSay(null); try { await call('cloud.check', v); setSay({ t: 'Clé acceptée.' }) } catch (e: any) { setSay({ bad: true, t: e.message }) } setBusy(false) }
  const save = (x: string) => attempt(async () => { set({ settings: await call('settings.key', P.key, x) }); setK(''); setSay(null); if (x && !local) await test() })
  return <li><div><b>{P.label}</b><small>{P.doc}</small>{got && <small>{got === 'session' ? 'Clé gardée jusqu’à la fermeture : cet ordinateur n’a pas de trousseau sécurisé.' : 'Clé enregistrée dans le trousseau du système.'}</small>}<small role="status" className={say?.bad ? 'wrong' : ''}>{busy ? 'Essai de la clé' : say?.t}</small>
    {got ? <div className="rowf"><button type="button" className="btn" disabled={busy || local} onClick={test}>Essayer la clé</button><button type="button" className="btn" onClick={() => save('')}>Retirer</button></div>
      : <div className="rowf"><input type="password" autoComplete="off" value={k} aria-label={`Clé ${P.label}`} placeholder="Collez votre clé" onChange={e => setK(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && k.trim()) void save(k) }} /><button type="button" className="btn pri" disabled={!k.trim()} onClick={() => save(k)}>Enregistrer</button><button type="button" className="txt" onClick={() => call('open.url', P.url)}>Obtenir une clé</button></div>}</div></li>
}

/** Modèles ajoutés par leur nom, chez fal.ai ou Replicate. */
export function MyModels() {
  const mine = (useStore(s => s.settings.customModels) ?? []) as Custom[], [via, setVia] = useState<'fal' | 'replicate'>('fal'), [name, setName] = useState(''), [kind, setKind] = useState<Kind>('video'), [busy, setBusy] = useState(false)
  const add = async () => { setBusy(true); await attempt(async () => { const m = await addModel(via, name, kind); setName(''); toast(`${m.label} ajouté`) }); setBusy(false) }
  return <details className="mymodels"><summary>Ajouter un autre modèle{mine.length ? ` (${mine.length})` : ''}</summary><p>Collez l’adresse de sa page chez fal.ai ou Replicate, ou son nom. Seule sa fiche est lue : rien n’est facturé.</p>
    <div className="rowf"><Select label="Chez" value={via} options={[{ value: 'fal', label: 'fal.ai' }, { value: 'replicate', label: 'Replicate' }]} onChange={v => setVia(v as 'fal')} /><Select label="Crée" value={kind} options={Object.entries(KINDS).map(([value, label]) => ({ value, label }))} onChange={v => setKind(v as Kind)} /></div>
    <div className="rowf"><input value={name} aria-label="Nom du modèle" placeholder="auteur/modèle" onChange={e => setName(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && name.trim() && !busy) void add() }} /><button type="button" className="btn" disabled={busy || !name.trim()} onClick={add}>{busy ? 'Lecture de sa fiche' : 'Ajouter'}</button></div>
    {mine.map(m => <div className="rowf" key={m.id}><span>{m.label}</span><small className="dim">{PROVIDERS[m.via].label}, {KINDS[m.kind].toLowerCase()}</small><button type="button" className="txt" onClick={() => attempt(async () => { await addModel(m.via, m.id.replace(/^(fal|replicate):/, ''), m.kind); toast(`${m.label} mis à jour`) })}>Mettre à jour</button><button type="button" className="txt" onClick={() => attempt(async () => set({ settings: await call('cloud.forget', m.id) }))}>Retirer</button></div>)}</details>
}

/** Une image de départ ou de référence : la vue sous la tête de lecture, ou une image des médias. */
function Pics({ m, l, put }: { m: CloudModel; l: Pic[]; put: (l: Pic[]) => void }) {
  const all = useStore(s => s.project.media), stills = useMemo(() => Object.values(all).filter(x => x.kind === 'image'), [all]), film = useStore(s => Object.keys(s.project.timelines[s.project.active].clips).length > 0), max = m.images ?? 0, role = (i: number) => kindOf(m) === 'video' && max <= 2 ? ['Image de départ', 'Image de fin'][i] : `Référence ${i + 1}`
  return <div className="pics">{l.map((p, i) => <div className="rowf" key={i}><small>{role(i)}</small><span>{'frame' in p ? 'Vue du film' : all[p.media]?.name ?? 'Image retirée'}</span><button type="button" className="ib" aria-label={`Retirer : ${role(i)}`} onClick={() => put(l.filter((_, k) => k !== i))}><X size={13} /></button></div>)}
    {l.length < max && <div className="rowf"><small>{role(l.length)}{m.needs.includes('image') && !l.length ? '' : ', facultatif'}</small><button type="button" className="btn" disabled={!film} title="L’image que montre la tête de lecture" onClick={() => put([...l, { frame: get().playhead }])}>Image du film</button>{stills.length > 0 && <Select hide label="Image des médias" value="" options={[{ value: '', label: 'Une image des médias' }, ...stills.map(x => ({ value: x.id, label: x.name }))]} onChange={v => { if (v) put([...l, { media: v }]) }} />}</div>}</div>
}

/** Ce qui est écrit dans l'onglet survit au passage par un autre onglet. */
const kept = new Map<string, any>(); function useKept<T>(k: string, v: T): [T, (x: T) => void] { const [x, setX] = useState<T>(kept.has(k) ? kept.get(k) : v); return [x, n => { kept.set(k, n); setX(n) }] }
export function Create() {
  const st = useStore(s => s.settings), jobs = useStore(s => s.jobs), all = useStore(s => s.project.media), tl = useStore(s => s.project.timelines[s.project.active]); useStore(s => s.project.film)
  const [kind, setKind] = useKept<Kind>('kind', 'video'), [pick, setPick] = useKept<Partial<Record<Kind, string>>>('pick', {}), [text, setText] = useKept<Partial<Record<Kind, string>>>('text', {}), [sec, setSec] = useKept<Partial<Record<string, number>>>('sec', {}), [res, setRes] = useKept<string | undefined>('res', undefined), [asp, setAsp] = useKept<string | undefined>('asp', undefined), [sung, setSung] = useKept('sung', false), [pics, setPics] = useKept<Pic[]>('pics', []), [voice, setVoice] = useKept('voice', ''), [voices, setVoices] = useState<{ id: string; name: string; about?: string }[]>([]), [wait, setWait] = useState(0)
  const ready = useMemo(() => models(st.customModels, st.providers).filter(m => readyIn(m, st.keys)), [st.customModels, st.providers, st.keys]), list = ready.filter(m => kindOf(m) === kind), m = list.find(x => x.id === pick[kind]) ?? list[0], prompt = text[kind] ?? ''
  const eleven = m && viaOf(m) === 'eleven' && kind === 'voice', elevenKey = st.keys?.elevenlabs; useEffect(() => { if (eleven && !st.localOnly) call('cloud.voices').then(setVoices, e => { setVoices([]); toast(e.message, true) }) }, [eleven, elevenKey, st.localOnly])
  const made = useMemo(() => Object.values(all).filter(x => x.origin?.by === 'ai' && x.origin.prompt).reverse().slice(0, 24), [all]), run = Object.values(jobs).filter(j => j.state === 'run' && ready.some(x => j.label.startsWith(`${x.label} : `)))
  const tabs = <div className="kinds" role="group" aria-label="Que créer">{(Object.keys(KINDS) as Kind[]).map(k => { const I = ICON[k]; return <button type="button" key={k} aria-pressed={k === kind} className={k === kind ? 'on' : ''} onClick={() => setKind(k)}><I size={16} />{KINDS[k]}</button> })}</div>
  if (!ready.length && !VIAS.some(v => has(st.keys, v))) return <><p className="lead">Créez des plans, des images, des bruitages, de la musique ou une voix off sans quitter le montage. Branchez un compte pour commencer. Un seul suffit, et fal.ai couvre tout.</p><Accounts /><button type="button" className="txt" onClick={() => set({ dialog: 'settings' })}>OpenRouter et d’autres fournisseurs</button><p className="hint">Chaque création est facturée par ce compte. Le prix s’affiche avant l’envoi, et rien ne part sans votre accord.</p></>
  let q: any, usd: number | null = null; if (m) { q = fill(m, { prompt, seconds: sec[m.id], resolution: m.res?.includes(res ?? '') ? res : undefined, aspect: m.aspects ? m.aspects.includes(asp ?? '') ? asp : near(m.aspects, tl.width / tl.height) : undefined }); usd = quote(m, q) }
  const use = pics.filter(p => 'frame' in p || all[p.media]).slice(0, m?.images ?? 0), long = !!m && !!(m.min || m.max) && m.min !== m.max, left = budget().left, lack = !prompt.trim() || !!m?.needs.includes('image') && !use.length
  const asked = { images: use.length, sung: kind === 'music' && sung }
  const go = () => attempt(async () => { setWait(n => n + 1); try {
    const r: any = await generate({ model: m.id, prompt: prompt.trim(), seconds: long ? q.seconds : undefined, resolution: q.resolution, aspect: q.aspect, instrumental: kind === 'music' ? !sung : undefined, voice: eleven || m.own ? voice || undefined : undefined, language: kind === 'voice' ? st.language || undefined : undefined, pics: use, place: 'none' }, { ask: askSpend }); if (!r.refused) toast(`${r.media[0].name} est dans vos médias`)
  } finally { setWait(n => n - 1) } })
  return <>{tabs}{!m ? <div className="call"><p>Aucun de vos comptes ne crée ceci pour l’instant. Branchez-en un autre, ou ajoutez un modèle.</p><button type="button" className="btn" onClick={() => set({ dialog: 'settings' })}>Mes comptes</button></div> : <div className="create" onKeyDown={e => e.stopPropagation()}>
    <textarea className="ttl" rows={4} value={prompt} maxLength={m.chars} aria-label={kind === 'voice' ? 'Texte à dire' : 'Description'} placeholder={HINT[kind]} onChange={e => setText({ ...text, [kind]: e.target.value })} />
    <Select label="Modèle" value={m.id} options={list.map(x => ({ value: x.id, label: `${x.label}, ${tag(x)}` }))} onChange={v => setPick({ ...pick, [kind]: v })} /><p className="hint">{m.doc}</p><p className="hint">Qualité : {rankText(m, asked)}.</p>
    <Advise list={list} price={x => { try { return quote(x, { prompt }, q.seconds) } catch { return null } }} ask={asked} now={m.id} put={v => setPick({ ...pick, [kind]: v })} />
    {!!m.images && <Pics m={m} l={use} put={setPics} />}
    {long && <Slide label="Durée" value={q.seconds} min={m.min ?? 1} max={Math.min(m.max ?? 60, 600)} def={m.usual ?? 5} step={(m.max ?? 60) > 60 ? 5 : kind === 'sound' ? 0.5 : 1} digits={kind === 'sound' ? 1 : 0} unit=" s" onChange={v => setSec({ ...sec, [m.id]: v })} />}
    {(m.res || m.aspects) && <div className="rowf">{m.res && <Select label="Définition" value={q.resolution} options={m.res.map(value => ({ value, label: value }))} onChange={setRes} />}{m.aspects && <Select label="Format" value={q.aspect} options={m.aspects.map(value => ({ value, label: value }))} onChange={setAsp} />}</div>}
    {kind === 'music' && !m.id.includes(':') || m.id === 'eleven:music' ? <Toggle label="Avec du chant" on={sung} onChange={setSung} /> : null}
    {kind === 'voice' && m.own && <label className="sel"><span>Voix</span><input list="own-voices" value={voice} placeholder={m.own.model.voices?.[0] ?? 'alloy'} onChange={e => setVoice(e.target.value)} /><datalist id="own-voices">{m.own.model.voices?.map(v => <option key={v} value={v} />)}</datalist></label>}
    {eleven && voices.length > 0 && <Select label="Voix" value={voice || voices[0].id} options={voices.map(v => ({ value: v.id, label: v.about ? `${v.name} (${v.about})` : v.name }))} onChange={setVoice} />}
    <button type="button" className="btn pri big" disabled={lack || (!!st.localOnly && !m.own?.local)} onClick={go}>Créer, {money(usd)}</button><p className="hint">{priceNote(m, q, usd)}</p>
    <p className="hint">{st.localOnly && !m.own?.local ? 'Le mode local strict est actif : rien ne part en ligne. Il se lève dans les réglages.' : `Vous confirmez avant l’envoi. Facturé par ${accountOf(m).label}${left !== null ? `, reste ${left.toFixed(2)} $ au budget du projet` : ''}.`}{wait > run.length ? ' Votre accord est attendu dans la conversation, à gauche.' : ''}</p></div>}
    {run.map(j => <div className="job" key={j.id}><span>{j.label}</span><small>{j.message}</small><i><b style={{ width: `${j.progress * 100}%` }} /></i><button type="button" className="txt" onClick={() => call('jobs.cancel', j.id)}>Annuler</button></div>)}
    {made.length > 0 && <Section title="Créations">{made.map(x => <Made key={x.id} m={x} again={k => { setKind(k); setText({ ...text, [k]: x.origin!.prompt }); const o = ready.find(y => y.id === x.origin!.model); if (o) setPick({ ...pick, [k]: o.id }) }} />)}</Section>}
    <MyModels /><button type="button" className="txt" onClick={() => set({ dialog: 'settings' })}>Mes comptes</button></>
}
const near = (l: string[], r: number) => l.reduce((a, b) => { const v = (s: string) => { const [x, y] = s.split(':').map(Number); return Math.abs(Math.log(x / y / r)) }; return v(b) < v(a) ? b : a })
/** Ordre de prix, pour comparer d'un coup d'œil. */
/** Le conseil pour ce qu'on crée : un geste choisit le modèle, et la raison reste écrite. */
function Advise({ list, price, ask, now, put }: { list: CloudModel[]; price: (m: CloudModel) => number | null; ask: { images: number; sung: boolean }; now: string; put: (id: string) => void }) {
  const same = list.filter(x => boardOf(x, ask) === boardOf(list.find(y => y.id === now)!, ask)), a = advise(same, price, ask), picks = ([['Meilleure qualité', a.best], ['Bon rapport', a.value], ['Moins cher', a.cheapest]] as const).filter(x => x[1])
  if (same.length < 2 || !picks.length) return null
  return <div className="advice"><div className="rowf">{picks.map(([label, p]) => <button type="button" className="btn" key={label} aria-pressed={p!.model.id === now} title={`${p!.model.label} : ${p!.why}`} onClick={() => put(p!.model.id)}>{label}</button>)}</div>
    {picks.filter(([, p]) => p!.model.id === now).map(([label, p]) => <p className="hint" key={label}>{label} : {p!.why}.</p>)}</div>
}
const tag = (m: CloudModel) => { const s = m.usual ?? 5, v = quote(m, { prompt: '' }, s); return kindOf(m) === 'voice' ? accountOf(m).label : v === null ? 'prix non publié' : kindOf(m) === 'image' || !m.min && !m.max ? `${v.toFixed(2)} $` : `${v < 0.1 ? v.toFixed(3) : v.toFixed(2)} $ les ${fill(m, {}, s).seconds} s` }
function Made({ m, again }: { m: Media; again: (k: Kind) => void }) {
  const o = useStore(s => models(s.settings.customModels, s.settings.providers).find(x => x.id === m.origin!.model)?.label), known = models(get().settings.customModels, get().settings.providers).find(x => x.id === m.origin!.model), k = known && kindOf(known)
  return <div className="made" draggable onDragStart={e => { e.dataTransfer.setData('text/medias', JSON.stringify([m.id])); e.dataTransfer.setData('x-media-' + m.id, ''); e.dataTransfer.effectAllowed = 'copy' }}><Thumb m={m} /><div><p title={m.origin!.prompt}>{m.origin!.prompt}</p><small>{o ?? m.origin!.model}</small><div className="rowf"><button type="button" className="btn" onClick={() => attempt(() => dispatch('add_clips', { clips: [{ media: m.id, at: get().playhead }], mode: 'insert' }))}>Insérer ici</button>{k && <button type="button" className="txt" onClick={() => again(k)}>Reprendre le texte</button>}</div></div></div>
}
