// Ajouter n'importe quel fournisseur d'IA : son adresse, sa clé, ses modèles. Réservé à la personne devant l'écran.
import { useState } from 'react'
import { call } from '../app/native'
import { attempt, set, toast, useStore } from '../app/store'
import { KINDS, type Kind } from '../core/catalog'
import type { OwnModel, Provider } from '../core/providers'
import { Select, Toggle } from './kit'

const KNOWN: [string, string][] = [['OpenAI', 'https://api.openai.com/v1'], ['OpenRouter', 'https://openrouter.ai/api/v1'], ['Mistral', 'https://api.mistral.ai/v1'], ['Anthropic', 'https://api.anthropic.com/v1'], ['Google (format OpenAI)', 'https://generativelanguage.googleapis.com/v1beta/openai'], ['Groq', 'https://api.groq.com/openai/v1'], ['Together', 'https://api.together.xyz/v1'], ['DeepSeek', 'https://api.deepseek.com/v1'], ['xAI', 'https://api.x.ai/v1'], ['Sur cet ordinateur', 'http://127.0.0.1:8000/v1']]
const EMPTY: Provider = { id: '', label: '', url: '', agent: false, chat: [], models: [] }
const stop = (e: React.KeyboardEvent) => e.stopPropagation()
function Field({ label, value, onChange, placeholder, type }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string }) { return <label className="field"><span>{label}</span><input type={type} autoComplete="off" value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} onKeyDown={stop} /></label> }

export function Providers({ onSaved }: { onSaved?: () => void }) {
  const list = (useStore(s => s.settings.providers) ?? []) as Provider[], keys = useStore(s => s.settings.keys), [edit, setEdit] = useState<Provider | null>(null)
  if (edit) return <Form p={edit} close={() => { setEdit(null); onSaved?.() }} />
  return <div className="providers" data-humain><ul className="agents">{list.map(p => <li key={p.id}><div><b>{p.label}</b><small>{p.url}</small><small>{[p.agent && 'Peut piloter le montage', p.models.length && `${p.models.length} modèle${p.models.length > 1 ? 's' : ''} de création`, keys?.[`fournisseur:${p.id}`] ? 'clé enregistrée' : 'sans clé'].filter(Boolean).join(', ')}</small></div><button type="button" className="btn" onClick={() => setEdit(p)}>Modifier</button></li>)}</ul>
    <button type="button" className="btn" onClick={() => setEdit(EMPTY)}>Ajouter un fournisseur</button></div>
}

function Form({ p: start, close }: { p: Provider; close: () => void }) {
  const [p, setP] = useState(start), [secret, setSecret] = useState(''), [chat, setChat] = useState(start.chat.join(', ')), [found, setFound] = useState<string[]>([]), [note, setNote] = useState<{ bad?: boolean; t: string }>(), had = useStore(s => !!s.settings.keys?.[`fournisseur:${p.id}`]), up = (x: Partial<Provider>) => setP(o => ({ ...o, ...x }))
  const save = async () => { const r = await call<any>('providers.save', { ...p, chat: chat.split(',') }, secret); set({ settings: r.settings }); setSecret(''); setP(r.settings.providers.find((x: Provider) => x.id === r.id)); return r.id as string }
  const read = async () => { setNote({ t: 'Lecture de ses modèles' }); try { const l = await call<string[]>('providers.models', await save()); setFound(l); setNote({ t: l.length ? `${l.length} modèles trouvés. La clé répond.` : 'Le serveur répond, mais ne liste aucun modèle : écrivez leurs noms à la main.' }) } catch (e: any) { setNote({ bad: true, t: e.message }) } }
  return <div className="providers form" data-humain>
    {!p.id && <Select label="Partir de" value="" options={[{ value: '', label: 'Autre service' }, ...KNOWN.map(([label]) => ({ value: label, label }))]} onChange={v => { const k = KNOWN.find(x => x[0] === v); if (k) up({ label: k[0], url: k[1] }) }} />}
    <Field label="Nom" value={p.label} onChange={v => up({ label: v })} placeholder="Mon fournisseur" />
    <Field label="Adresse de l’API" value={p.url} onChange={v => up({ url: v })} placeholder="https://api.exemple.com/v1" />
    <Field label="Clé" type="password" value={secret} onChange={setSecret} placeholder={had ? 'Clé enregistrée, coller pour la remplacer' : 'Vide si le serveur n’en demande pas'} />
    <details><summary>En-tête de la clé</summary><p>Par défaut : <code>Authorization: Bearer</code>. Certains services en veulent un autre.</p><Field label="Nom de l’en-tête" value={p.header ?? ''} onChange={v => up({ header: v })} placeholder="x-api-key" /></details>
    <div className="rowf"><button type="button" className="btn" disabled={!p.url.trim() || !p.label.trim()} onClick={read}>Lire ses modèles</button></div><p role="status" className={note?.bad ? 'wrong' : 'hint'}>{note?.t}</p>
    <datalist id="own-models">{found.map(x => <option key={x} value={x} />)}</datalist>
    <Toggle label="Peut piloter le montage (modèle de langage qui sait appeler des outils)" on={p.agent} onChange={v => up({ agent: v })} />
    {p.agent && <Field label="Modèles de langage, facultatif" value={chat} onChange={setChat} placeholder="Vide : la liste du serveur" />}
    <h4>Modèles de création</h4>
    {p.models.map((m, i) => <div className="rowf" key={i}><span>{m.name}</span><small className="dim">{KINDS[m.kind].toLowerCase()}, {m.recipe ? 'requête sur mesure' : 'format OpenAI'}{m.usd !== undefined ? `, ${m.usd} $` : ''}</small><button type="button" className="txt" onClick={() => up({ models: p.models.filter((_, k) => k !== i) })}>Retirer</button></div>)}
    <NewModel add={m => up({ models: [...p.models, m] })} />
    <div className="rowf"><button type="button" className="btn pri" onClick={() => attempt(async () => { await save(); toast('Fournisseur enregistré'); close() })}>Enregistrer</button><button type="button" className="btn" onClick={close}>Fermer</button>{p.id && <button type="button" className="txt" onClick={() => attempt(async () => { set({ settings: await call('providers.remove', p.id) }); close() })}>Supprimer ce fournisseur</button>}</div>
  </div>
}

const BODY = '{\n  "model": "{model}",\n  "prompt": "{prompt}",\n  "duration": "{seconds}"\n}'
function NewModel({ add }: { add: (m: OwnModel) => void }) {
  const [name, setName] = useState(''), [kind, setKind] = useState<Kind>('image'), [own, setOwn] = useState(false), [usd, setUsd] = useState(''), [r, setR] = useState<Record<string, string>>({ path: '', body: BODY })
  const sound = kind === 'music' || kind === 'sound', custom = own || sound, F = (k: string, label: string, placeholder: string) => <Field label={label} value={r[k] ?? ''} onChange={v => setR(o => ({ ...o, [k]: v }))} placeholder={placeholder} />
  const put = () => { add({ name: name.trim(), kind, ...(usd.trim() ? { usd: +usd.replace(',', '.') } : {}), ...(custom ? { recipe: Object.fromEntries(Object.entries(r).filter(([, v]) => v.trim())) as any } : {}) }); setName(''); setUsd('') }
  return <details><summary>Ajouter un modèle de création</summary>
    <label className="field"><span>Nom du modèle</span><input list="own-models" value={name} onChange={e => setName(e.target.value)} onKeyDown={stop} placeholder="comme chez le fournisseur" /></label>
    <div className="rowf"><Select label="Crée" value={kind} options={Object.entries(KINDS).map(([value, label]) => ({ value, label }))} onChange={v => setKind(v as Kind)} />{!sound && <Select label="Format" value={own ? 'own' : 'openai'} options={[{ value: 'openai', label: 'Compatible OpenAI' }, { value: 'own', label: 'Requête sur mesure' }]} onChange={v => setOwn(v === 'own')} />}</div>
    <Field label="Prix par création en dollars, facultatif" value={usd} onChange={setUsd} placeholder="Pour le budget du projet" />
    {custom && <><p className="hint">Recopiez l’exemple de la documentation du service. Contrechamp remplace "&#123;prompt&#125;", "&#123;model&#125;", "&#123;seconds&#125;", "&#123;image&#125;" et "&#123;image_end&#125;".</p>
      {F('path', 'Chemin de la requête', '/generate')}
      <label className="field"><span>Corps de la requête (JSON)</span><textarea className="ttl" rows={6} spellCheck={false} value={r.body} onChange={e => setR(o => ({ ...o, body: e.target.value }))} onKeyDown={stop} /></label>
      {F('result', 'Où lire le résultat, facultatif', 'data.0.url')}
      <details><summary>Le service rend d’abord un numéro de travail</summary>{F('poll', 'Chemin de suivi', '/jobs/{id}')}{F('id', 'Champ du numéro', 'id')}{F('status', 'Champ de l’état', 'status')}{F('file', 'Chemin du fichier fini, si à part', '/jobs/{id}/content')}</details></>}
    <button type="button" className="btn" disabled={!name.trim() || custom && !r.path.trim()} onClick={put}>Ajouter ce modèle</button></details>
}
