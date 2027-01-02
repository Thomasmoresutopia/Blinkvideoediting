// Ajouter n'importe quel fournisseur d'IA : son adresse, sa clé, ses modèles. Réservé à la personne devant l'écran.
import { useEffect, useRef, useState } from 'react'
import { call } from '../app/native'
import { attempt, set, toast, useStore } from '../app/store'
import { KINDS, type Kind } from '../core/catalog'
import { about } from '../core/comfy'
import { isRouter, type OwnModel, type Provider } from '../core/providers'
import { workflow } from '../agent/tools'
import { PRESETS } from '../core/presets'
import type { Listed } from '../core/refresh'
import { Select, Toggle } from './kit'

const EMPTY: Provider = { id: '', label: '', url: '', agent: false, chat: [], models: [] }
const stop = (e: React.KeyboardEvent) => e.stopPropagation()
function Field({ label, value, onChange, placeholder, type, focus }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string; focus?: boolean }) { return <label className="field"><span>{label}</span><input type={type} autoFocus={focus} autoComplete="off" value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} onKeyDown={stop} /></label> }

export function Providers({ onSaved }: { onSaved?: () => void }) {
  const list = (useStore(s => s.settings.providers) ?? []) as Provider[], keys = useStore(s => s.settings.keys), [edit, setEdit] = useState<Provider | null>(null), [update, setUpdate] = useState(false), [sure, setSure] = useState('')
  const open = (p: Provider, fresh = false) => { setUpdate(fresh); setSure(''); setEdit(p) }
  const remove = (p: Provider) => attempt(async () => { set({ settings: await call('providers.remove', p.id) }); setSure(''); toast(`${p.label} supprimé`); onSaved?.() })
  if (edit?.comfy) return <ComfyForm p={edit} close={() => { setEdit(null); onSaved?.() }} />
  if (edit) return <Form p={edit} update={update} close={() => { setEdit(null); onSaved?.() }} />
  return <div className="providers" data-humain><ul className="agents">{list.map(p => <li key={p.id}><div><b>{p.label}</b><small>{p.url}</small><small>{[p.agent && 'Peut piloter le montage', p.models.length && `${p.models.length} modèle${p.models.length > 1 ? 's' : ''} de création`, keys?.[`fournisseur:${p.id}`] ? 'clé enregistrée' : 'sans clé'].filter(Boolean).join(', ')}</small></div>{sure === p.id
      ? <span className="acts"><small role="alert">Sa clé sera effacée.</small><button type="button" className="btn" onClick={() => remove(p)}>Confirmer la suppression</button><button type="button" className="txt" onClick={() => setSure('')}>Annuler</button></span>
      : <span className="acts">{!('comfy' in p && p.comfy) && <button type="button" className="btn" onClick={() => open(p, true)}>Mettre à jour</button>}<button type="button" className="btn" onClick={() => open(p)}>Modifier</button><button type="button" className="txt" onClick={() => setSure(p.id)}>Supprimer</button></span>}</li>)}</ul>
    <p className="hint">Déjà remplis, il ne reste qu’à coller votre clé :</p>
    {[...new Set(PRESETS.map(x => x.group))].map(g => <div className="presets" key={g}><small className="dim">{g}</small>{PRESETS.filter(x => x.group === g && !list.some(p => p.url === x.url)).map(({ group, ...x }) => <button type="button" className="btn" key={x.label} onClick={() => setEdit({ ...EMPTY, ...x, chat: x.chat })}>{x.label}</button>)}</div>)}
    <button type="button" className="btn" onClick={() => setEdit(EMPTY)}>Un autre service</button></div>
}

function Form({ p: start, update, close }: { p: Provider; update: boolean; close: () => void }) {
  const [p, setP] = useState(start), [secret, setSecret] = useState(''), [chat, setChat] = useState((start.chat ?? []).join(', ')), [found, setFound] = useState<Listed>({ names: [], media: [] }), [gone, setGone] = useState<string[]>([]), [note, setNote] = useState<{ bad?: boolean; t: string }>(), had = useStore(s => !!s.settings.keys?.[`fournisseur:${p.id}`]), up = (x: Partial<Provider>) => setP(o => ({ ...o, ...x }))
  const save = async () => { const r = await call<any>('providers.save', { ...p, chat: chat.split(',') }, secret); set({ settings: r.settings }); setSecret(''); setP(r.settings.providers.find((x: Provider) => x.id === r.id)); return r.id as string }
  const read = async () => {
    setNote({ t: 'Lecture de ses modèles' })
    try {
      const id = await save(), r = await call<{ list: Listed; gone: string[]; settings: any }>('providers.refresh', id), q = r.settings.providers.find((x: Provider) => x.id === id) as Provider, l = r.list
      set({ settings: r.settings }); setP(q); setChat(q.chat.join(', ')); setFound(l); setGone(r.gone)
      const n = new Set([...l.names, ...l.media.map(m => m.name)]).size
      setNote({ t: n ? `${n} modèles trouvés.${l.checked ? ' La clé répond.' : ''}${l.media.length ? ` Dont ${l.media.length} pour créer : cochez ceux que vous voulez.` : ''}${r.gone.length ? ` Plus proposés : ${r.gone.join(', ')}.` : ''}` : 'Le serveur répond, mais ne liste aucun modèle : écrivez leurs noms à la main.' })
    } catch (e: any) { setNote({ bad: true, t: e.message }) }
  }
  const once = useRef(false); useEffect(() => { if (update && !once.current) { once.current = true; void read() } }, [])
  return <div className="providers form" data-humain>
    <Field label="Nom" value={p.label} onChange={v => up({ label: v })} placeholder="Mon fournisseur" />
    <Field label="Adresse de l’API" value={p.url} onChange={v => up({ url: v })} placeholder="https://api.exemple.com/v1" />
    <Field label="Clé" type="password" focus={!start.id && !!start.url} value={secret} onChange={setSecret} placeholder={had ? 'Clé enregistrée, coller pour la remplacer' : 'Vide si le serveur n’en demande pas'} />
    <details><summary>En-tête de la clé</summary><p>Par défaut : <code>Authorization: Bearer</code>. Certains services en veulent un autre.</p><Field label="Nom de l’en-tête" value={p.header ?? ''} onChange={v => up({ header: v })} placeholder="x-api-key" /></details>
    <div className="rowf"><button type="button" className="btn" disabled={!p.url.trim() || !p.label.trim()} onClick={read}>{p.id ? 'Mettre à jour les modèles' : 'Lire ses modèles'}</button></div><p role="status" className={note?.bad ? 'wrong' : 'hint'}>{note?.t}</p>
    <datalist id="own-models">{[...new Set([...found.media.map(m => m.name), ...found.names])].map(x => <option key={x} value={x} />)}</datalist>
    <Toggle label="Peut piloter le montage (modèle de langage qui sait appeler des outils)" on={p.agent} onChange={v => up({ agent: v })} />
    {p.agent && <Field label="Modèles de langage, facultatif" value={chat} onChange={setChat} placeholder="Vide : la liste du serveur" />}
    <Offered media={found.media} chosen={p.models} set={models => up({ models })} />
    <h4>Modèles de création</h4>
    {p.models.map((m, i) => <div className="rowf" key={i}><span>{m.name}</span><small className="dim">{KINDS[m.kind].toLowerCase()}, {m.recipe ? 'requête sur mesure' : 'format OpenAI'}{m.usd !== undefined ? `, ${m.usd} $` : ''}{gone.includes(m.name) ? ', n’est plus proposé' : ''}</small><button type="button" className="txt" onClick={() => up({ models: p.models.filter((_, k) => k !== i) })}>Retirer</button></div>)}
    <NewModel add={m => up({ models: [...p.models.filter(x => x.name !== m.name || x.kind !== m.kind), m] })} media={found.media} router={isRouter(p.url)} />
    <div className="rowf"><button type="button" className="btn pri" onClick={() => attempt(async () => { await save(); toast('Fournisseur enregistré'); close() })}>Enregistrer</button><button type="button" className="btn" onClick={close}>Fermer</button>{p.id && <button type="button" className="txt" onClick={() => attempt(async () => { set({ settings: await call('providers.remove', p.id) }); close() })}>Supprimer ce fournisseur</button>}</div>
  </div>
}

/** Ce que le fournisseur propose pour créer : cocher ajoute le modèle, décocher le retire. */
function Offered({ media, chosen, set }: { media: OwnModel[]; chosen: OwnModel[]; set: (l: OwnModel[]) => void }) {
  const [q, setQ] = useState(''), same = (a: OwnModel, b: OwnModel) => a.name === b.name && a.kind === b.kind
  if (!media.length) return null
  const shown = media.filter(m => m.name.toLowerCase().includes(q.trim().toLowerCase()))
  return <div className="offered"><h4>Modèles proposés</h4><Field label="Chercher" value={q} onChange={setQ} placeholder="veo, seedream, lyria…" />
    <div className="pick">{Object.entries(KINDS).map(([kind, label]) => { const l = shown.filter(m => m.kind === kind); return l.length ? <fieldset key={kind}><legend className="dim">{label}</legend>{l.map(m => <label key={m.name}><input type="checkbox" checked={chosen.some(x => same(x, m))} onChange={e => set(e.target.checked ? [...chosen, m] : chosen.filter(x => !same(x, m)))} />{m.name}</label>)}</fieldset> : null })}</div></div>
}

/** Un serveur ComfyUI : son adresse, et les workflows que Contrechamp sait remplir. */
function ComfyForm({ p: start, close }: { p: Provider; close: () => void }) {
  const [p, setP] = useState(start), [secret, setSecret] = useState(''), [note, setNote] = useState<{ bad?: boolean; t: string }>(), had = useStore(s => !!s.settings.keys?.[`fournisseur:${p.id}`]), up = (x: Partial<Provider>) => setP(o => ({ ...o, ...x }))
  const take = (r: any, id: string) => { set({ settings: r.settings }); setP(r.settings.providers.find((x: Provider) => x.id === id)) }, save = async () => { const r = await call<any>('providers.save', p, secret); setSecret(''); take(r, r.id); return r.id as string }, tell = (f: () => Promise<string>) => async () => { setNote({ t: 'Un instant' }); try { setNote({ t: await f() }) } catch (e: any) { setNote({ bad: true, t: e.message }) } }
  const add = tell(async () => { const file = await call<string | undefined>('dialog.workflow'); if (!file) return ''; const id = await save(), r = await call<any>('comfy.add', file, { to: id }); take(r, id); const w = workflow(r); return [`« ${w.label} » ajouté. ${w.understood}`, ...(w.notes ?? [])].join(' ') })
  const check = tell(async () => { const r = await call<any>('comfy.check', await save()); return r.online ? `Le serveur répond${r.gpu ? `, carte ${r.gpu}` : ''}.${r.missing.length ? ` Il lui manque ces nœuds : ${r.missing.join(', ')}.` : ''}` : 'Le serveur ne répond pas. Lancez ComfyUI, puis réessayez.' })
  return <div className="providers form" data-humain>
    <p>Vos workflows ComfyUI deviennent des modèles de Contrechamp : il y branche le plan, le détourage et la consigne, puis reprend le résultat dans le montage.</p>
    <Field label="Nom" value={p.label} onChange={v => up({ label: v })} placeholder="ComfyUI" /><Field label="Adresse du serveur" value={p.url} onChange={v => up({ url: v })} placeholder="http://127.0.0.1:8188" />
    <details><summary>Serveur protégé par une clé</summary><Field label="Clé" type="password" value={secret} onChange={setSecret} placeholder={had ? 'Clé enregistrée, coller pour la remplacer' : 'Envoyée en Authorization: Bearer'} /></details>
    <h4>Workflows</h4>{p.models.map(m => <div className="rowf" key={m.name}><span>{m.name}</span><small className="dim">{m.comfy && about(m.comfy, m.kind as 'video')}</small><button type="button" className="txt" onClick={() => up({ models: p.models.filter(x => x !== m) })}>Retirer</button></div>)}
    <p className="hint">Dans ComfyUI, ouvrez le workflow puis « Exporter (API) ». Pour désigner une entrée vous-même, donnez à son nœud le titre « Consigne », « Plan », « Masque » ou « Image de fin ».</p>
    <div className="rowf"><button type="button" className="btn" disabled={!p.url.trim() || !p.label.trim()} onClick={add}>Ajouter un workflow</button><button type="button" className="btn" disabled={!p.url.trim() || !p.label.trim()} onClick={check}>Vérifier le serveur</button></div><p role="status" className={note?.bad ? 'wrong' : 'hint'}>{note?.t}</p>
    <div className="rowf"><button type="button" className="btn pri" onClick={() => attempt(async () => { await save(); toast('Serveur enregistré'); close() })}>Enregistrer</button><button type="button" className="btn" onClick={close}>Fermer</button>{p.id && <button type="button" className="txt" onClick={() => attempt(async () => { set({ settings: await call('providers.remove', p.id) }); close() })}>Supprimer ce serveur</button>}</div>
  </div>
}

const BODY = '{\n  "model": "{model}",\n  "prompt": "{prompt}",\n  "duration": "{seconds}"\n}'
function NewModel({ add, media, router }: { add: (m: OwnModel) => void; media: OwnModel[]; router: boolean }) {
  const [name, setName] = useState(''), [kind, setKind] = useState<Kind>('image'), [own, setOwn] = useState(false), [usd, setUsd] = useState(''), [r, setR] = useState<Record<string, string>>({ path: '', body: BODY })
  const sound = kind === 'sound' || kind === 'music' && !router, custom = own || sound, known = media.find(m => m.name === name.trim()),
    pickName = (v: string) => { setName(v); const k = media.find(m => m.name === v.trim()); if (k) { setKind(k.kind); setOwn(false); setUsd(k.usd === undefined ? '' : String(k.usd)) } }, F = (k: string, label: string, placeholder: string) => <Field label={label} value={r[k] ?? ''} onChange={v => setR(o => ({ ...o, [k]: v }))} placeholder={placeholder} />
  const put = () => { const { usd: _, ...listed } = known?.kind === kind && !custom ? known : {} as Partial<OwnModel>; add({ ...listed, name: name.trim(), kind, ...(usd.trim() ? { usd: +usd.replace(',', '.') } : {}), ...(custom ? { recipe: Object.fromEntries(Object.entries(r).filter(([, v]) => v.trim())) as any } : {}) }); setName(''); setUsd('') }
  return <details><summary>Ajouter un modèle de création</summary>
    <label className="field"><span>Nom du modèle</span><input list="own-models" value={name} onChange={e => pickName(e.target.value)} onKeyDown={stop} placeholder="comme chez le fournisseur" /></label>
    <div className="rowf"><Select label="Crée" value={kind} options={Object.entries(KINDS).map(([value, label]) => ({ value, label }))} onChange={v => setKind(v as Kind)} />{!sound && <Select label="Format" value={own ? 'own' : 'openai'} options={[{ value: 'openai', label: 'Compatible OpenAI' }, { value: 'own', label: 'Requête sur mesure' }]} onChange={v => setOwn(v === 'own')} />}</div>
    <Field label="Prix par création en dollars, facultatif" value={usd} onChange={setUsd} placeholder="Pour le budget du projet" />
    {custom && <><p className="hint">Recopiez l’exemple de la documentation du service. Contrechamp remplace "&#123;prompt&#125;", "&#123;model&#125;", "&#123;seconds&#125;", "&#123;image&#125;" et "&#123;image_end&#125;".</p>
      {F('path', 'Chemin de la requête', '/generate')}
      <label className="field"><span>Corps de la requête (JSON)</span><textarea className="ttl" rows={6} spellCheck={false} value={r.body} onChange={e => setR(o => ({ ...o, body: e.target.value }))} onKeyDown={stop} /></label>
      {F('result', 'Où lire le résultat, facultatif', 'data.0.url')}
      <details><summary>Le service rend d’abord un numéro de travail</summary>{F('poll', 'Chemin de suivi', '/jobs/{id}')}{F('id', 'Champ du numéro', 'id')}{F('status', 'Champ de l’état', 'status')}{F('file', 'Chemin du fichier fini, si à part', '/jobs/{id}/content')}</details></>}
    <button type="button" className="btn" disabled={!name.trim() || custom && !r.path.trim()} onClick={put}>Ajouter ce modèle</button></details>
}
