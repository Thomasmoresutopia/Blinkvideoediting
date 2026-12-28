import { useState } from 'react'
import { call } from '../app/native'
import { set, useStore } from '../app/store'
import { analyze, automatic, consent, useAnalysis } from '../app/analysis'
import { ask, askSpend } from '../agent/session'
import type { Media } from '../core/types'

type Hit={id:string;start:number;end:number;audio:boolean}
export function Gemini({media}:{media:Media[]}) {
  const [step,interval]=useState(3), [audio,sound]=useState(false), [secret,key]=useState('')
  const [q,query]=useState(''), [msg,note]=useState(''), [hits,show]=useState<Hit[]>([])
  const [busy,wait]=useState(false), [confirm,review]=useState(false)
  const analysis = useAnalysis()
  const all = useStore(s=>s.project.media)
  async function enable() {
    const project = analysis.project
    if (await askSpend('Analyse automatique du projet',consent(audio)) && project===useAnalysis.getState().project)
      automatic(audio?'audio':'silent')
  }
  const stored=useStore(s=>s.settings.keys?.gemini)
  const jobs = useStore(s=>s.jobs)
  const playing = useStore(s=>s.playing)
  const active = Object.values(jobs).filter(j=>j.label.startsWith('Gemini ·') && j.state==='run')
  const indexing = active.some(j=>j.label==='Gemini · Indexation')
  const job = active.find(j=>j.label!=='Gemini · Indexation')
  const [indexStatus, setIndexStatus] = useState('')
  const [plan,preview]=useState<{shots:number;images:number}>()
  const images=plan?.images ?? media.reduce((n,m)=>n+Math.ceil(m.duration/(step||3)),0)
  const seconds=media.reduce((n,m)=>n+(audio&&m.hasAudio?m.duration:0),0)
  const cost=images*0.00012+seconds*0.00016
  function reset(){preview(undefined);review(false); show([]); note('')}
  async function save(v:string){
    try {if(!v) automatic('off'); set({settings:await call('settings.key','gemini',v.trim())});key('');reset()}
    catch {note('Impossible de modifier la clé.')}
  }
  async function run(search:boolean,scan=false){
    if(search && !q.trim()) return
    const index = !search && !scan
    reset()
    if (index) setIndexStatus('')
    else wait(true)
    try {
      const r=await call('gemini.run',media.map(({id,path})=>({id,path})),step,audio,search?q.trim():'',scan)
      if(scan){preview(r); review(true);return}
      if(index) {
        setIndexStatus(r.uploaded+' envoi(s) · '+(r.total-r.uploaded)+' déjà en cache')
        return
      }
      show(r.hits)
      note(r.missing===r.total ? (indexing?'Premiers résultats en préparation':'Indexez cette sélection avec ces options.') :
        r.missing?'Index partiel · '+r.missing+' extraits manquants':'Passages les plus proches')
    } catch(e:any){if(index) setIndexStatus(e.message); else note(e.message)} finally {if(!index) wait(false)}
  }
  const [detail, describe] = useState('')
  const [pending, choose] = useState<{m:Media;from:number;to:number}>()
  function pick(m:Media, at:number) {
    const from=Math.min(Math.max(0,at-4), Math.max(0,m.duration-12))
    choose({m,from,to:Math.min(m.duration,from+12)})
    describe('')
  }
  async function understand(){
    if(!pending || busy || job) return
    const {m,from,to}=pending
    choose(undefined); wait(true)
    try {describe(await analyze(m,from,to,audio))}
    catch(e:any){note(e.message)} finally {wait(false)}
  }
  return <details data-humain className="gem" onKeyDown={e=>e.stopPropagation()}>
    <summary>Gemini · {analysis.mode==='off'?'Analyse et recherche':'Analyse automatique'}</summary>
    {stored && <label><input type="checkbox" checked={audio} onChange={e=>{sound(e.target.checked); reset()}}/> Inclure le son et les fichiers audio</label>}
    {stored && (analysis.mode==='off' ?
      <button className="btn pri" onClick={enable}>Analyser automatiquement les médias du projet</button> :
      <div><p>Analyse automatique · {analysis.mode==='audio'?'avec son':'sans son'} · {analysis.error||analysis.status}</p>
        <button className="btn" onClick={()=>automatic('off')}>Désactiver l’analyse automatique</button>
        {analysis.error && <button className="btn" onClick={()=>automatic(analysis.mode)}>Reprendre</button>}
      </div>)}
    {analysis.notes.length>0 && <details>
      <summary>{analysis.notes.length} passage(s) pour le montage</summary>
      {analysis.notes.slice(0,20).map(n=><div className="gem-hit" key={JSON.stringify([n.media,n.from,n.to,n.audio])}>
        <b>{all[n.media]?.name??n.media} · {n.to===0?'Image':n.from+'–'+n.to+' s'}</b>
        <p>{n.description}</p>
        <button className="btn" onClick={()=>ask(n.to===0?'Ajoute à la suite l’image '+n.media+' pendant 5 secondes. Utilise video_notes pour identifier son sujet.':'Monte les moments forts du média '+n.media+' entre '+n.from+' et '+n.to+' secondes à partir de video_notes. Ajoute les extraits à la suite avec add_clips.')}>Monter avec l’agent</button>
      </div>)}
    </details>}
    <p>Google Gemini Embedding 2 · Cloud</p>
    {!stored ? <>
      <input type="password" autoComplete="off" placeholder="Clé API Google AI Studio" aria-label="Clé API Google AI Studio" value={secret} onChange={e=>key(e.target.value)}/>
      <button className="btn" onClick={()=>call('open.url','https://aistudio.google.com/apikey')}>Créer une clé</button>
      <button className="btn pri" disabled={!secret.trim()} onClick={()=>save(secret)}>Enregistrer la clé</button>
    </> : <>
      <small>Clé · {stored==='session'?'cette session':'trousseau'}</small> <button disabled={busy||indexing} onClick={()=>save('')}>Retirer la clé</button>
      <fieldset disabled={busy||!!job||media.length===0}>
        <select aria-label="Fréquence Gemini" value={step} onChange={e=>{interval(+e.target.value);reset()}}>
          <option value={3}>Équilibré · 1 image / 3 s</option><option value={10}>Éco · 1 image / 10 s</option><option value={0}>Par plan · 3 s maximum</option>
        </select>

        {step===0 && !plan ? <p>Repérage local des coupes et estimation avant envoi. Images de 640 px maximum.</p> : <p>{!step && plan && plan.shots+' plans · '}{images} images · {Math.ceil(seconds)} s de son<br/>≈ {cost.toFixed(4)} $ US hors cache, au tarif payant indicatif</p>}
        <p>Les plans courts peuvent manquer. Google peut utiliser les contenus de l’offre gratuite pour améliorer ses produits.</p>
        {indexing ? <p>Indexation en arrière-plan · recherche disponible sur les passages prêts.</p> : confirm ? <>
          <p>Envoyer les extraits manquants à Google pour ces vidéos ?</p>
          <div className="gem-list">{media.map(m=><div key={m.id}>{m.name}</div>)}</div>
          <button className="btn pri" onClick={()=>run(false)}>Envoyer à Google</button>
          <button className="btn" onClick={()=>review(false)}>Annuler</button>
        </> : <button className="btn" onClick={()=>step?review(true):run(false,true)}>Indexer la sélection…</button>}
        <input aria-label="Description Gemini" placeholder="Ex. mer agitée au coucher du soleil" value={q} maxLength={500} onChange={e=>{query(e.target.value);reset()}}/>
        <button className="btn pri" disabled={!q.trim()} onClick={()=>run(true)}>Rechercher via Google</button>
        <p>Seul le texte de la recherche est envoyé. Les résultats restent sur cet ordinateur.</p>
      </fieldset>
    </>}
    {stored && media.length===1 && <button className="btn" disabled={busy||!!job} onClick={()=>pick(media[0],0)}>Comprendre le début du rush</button>}
    {pending && <div>
      <p>Gemini 3.8 Flash · extrait de {+pending.from.toFixed(2)} à {+pending.to.toFixed(2)} s · {audio?'avec son':'muet'}. Facturation selon le tarif d’analyse vidéo Google.</p>
      <button className="btn pri" disabled={busy||!!job} onClick={understand}>Analyser avec Gemini</button>
      <button className="btn" onClick={()=>choose(undefined)}>Annuler l’analyse</button>
    </div>}
    {detail && <div style={{whiteSpace:'pre-wrap'}}>{detail}</div>}
    {active.map(task=><div key={task.id}>
      <small>{task.label} · {playing && task.label==='Gemini · Indexation'?'Priorité à la lecture':task.message}</small>
      <button className="btn" onClick={()=>call('jobs.cancel',task.id)}>Arrêter</button>
    </div>)}
    {indexStatus && <div role="status">{indexStatus}</div>}
    <div role="status">{msg}</div>
    {hits.map(h=>{
      const m=media.find(x=>x.id===h.id)!
      return <div key={h.id+'-'+h.start+'-'+h.audio} className="gem-hit">{m.name} · {h.audio?'Son':'Image'} · {+h.start.toFixed(2)}–{+h.end.toFixed(2)} s
        <button className="btn" disabled={busy||!!job} onClick={()=>pick(m,h.start)}>Comprendre ce passage</button>
        <button className="btn" onClick={()=>ask('Utilise understand_video pour comprendre le passage du média '+h.id+' entre '+h.start+' et '+h.end+' secondes pour vérifier sa pertinence. Critère de recherche : '+JSON.stringify(q)+'. Ne modifie pas le montage.')}>Vérifier avec l’agent</button>
      </div>
    })}
  </details>
}
