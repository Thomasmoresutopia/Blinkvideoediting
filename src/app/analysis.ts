import { create } from 'zustand'
import { call } from './native'
import { get, useStore } from './store'
import type { Media } from '../core/types'

export type Note = { media:string; from:number; to:number; audio:boolean; description:string }
type Mode = 'off' | 'silent' | 'audio'
type State = { mode:Mode; notes:Note[]; status:string; error:string; project:string }
export const useAnalysis = create<State>(()=>({mode:'off',notes:[],status:'',error:'',project:''}))
const update = useAnalysis.setState
const setting = (id:string) => 'automatic-media-v2:'+id
const sources = new Map<string,string>()
let working = false
let generation = 0

export const consent = (audio:boolean) => 'Google Gemini 3.5 Flash-Lite recevra les images et vidéos présentes et futures du projet (jusqu’à 180 secondes par extrait, une image toutes les deux secondes ou chaque seconde pour les extraits de 15 s ou moins), '+(audio?'avec leurs pistes son et les fichiers audio séparés':'sans les pistes son ni les fichiers audio')+'. Ces appels peuvent être facturés. Google peut utiliser les contenus de l’offre gratuite pour améliorer ses produits. Les descriptions seront accessibles à l’agent de montage. Vous pouvez désactiver cette option à tout moment.'

export function automatic(mode:Mode) {
  const id = get().project.id
  localStorage.setItem(setting(id),mode)
  generation++
  update({mode,error:'',status:''})
  void call('gemini.stopAuto')
  schedule()
}

export function remember(note:Note) {
  const notes=useAnalysis.getState().notes.filter(n=>n.media!==note.media || n.from!==note.from || n.to!==note.to || n.audio!==note.audio)
  update({notes:[note,...notes]})
}

export async function analyze(m:Media,from:number,to:number,audio:boolean,background=false) {
  const project=get().project.id
  audio=audio && m.kind!=='image' && m.hasAudio
  const description=await call<string>('gemini.understand',m.id,m.path,from,to,audio,background)
  if (get().project.id!==project || get().project.media[m.id]?.path!==m.path) throw Error('Rush modifié.')
  remember({media:m.id,from,to,audio,description})
  return description
}

function schedule() {
  if (!working) queueMicrotask(()=>void drain())
}
async function drain() {
  if (working) return
  working=true
  const run=generation
  try {
    while (run===generation) {
      const {project,playing,settings,jobs}=get()
      const {mode,notes,error}=useAnalysis.getState()
      const files=Object.values(project.media).filter(m=>m.path && !m.comp && m.status!=='error' && (m.kind==='image'||m.duration>0))
      const fresh=files.filter(m=>sources.get(m.id)!==m.path)
      if (fresh.length) {
        const previous=await call<Note[]>('gemini.saved',fresh.map(({id,path})=>({id,path})))
        if (run!==generation) return
        for (const m of fresh) sources.set(m.id,m.path)
        const valid=previous.filter(n=>sources.get(n.media)===get().project.media[n.media]?.path)
        const current=useAnalysis.getState().notes
        update({notes:[...current,...valid.filter(n=>!current.some(c=>c.media===n.media && c.from===n.from && c.to===n.to && c.audio===n.audio))]})
        continue
      }
      if (mode==='off'||error||!settings.keys?.gemini) return
      if (playing || Object.values(jobs).some(j=>j.state==='run' && /^(Export|Gemini · Compréhension)/.test(j.label))) {
        update({status:'En attente de la fin de la lecture ou du calcul'})
        return
      }
      let next:{m:Media;from:number;to:number;audio:boolean}|undefined
      for (const m of files) {
        if (m.kind==='audio' && mode!=='audio') continue
        if (m.kind==='image') {
          if (notes.some(n=>n.media===m.id)) continue
          next={m,from:0,to:0,audio:false}
          break
        }
        const audio=mode==='audio' && m.hasAudio
        const seen=notes.filter(n=>n.media===m.id && (!audio||n.audio)).sort((a,b)=>a.from-b.from)
        let from=0
        for (const n of seen) {
          if (n.from>from) break
          from=Math.max(from,n.to)
        }
        if (from<m.duration) {
          const later=seen.find(n=>n.from>from)
          next={m,from,to:Math.min(from+(m.kind==='video'?180:120),later?.from??m.duration,m.duration),audio}
          break
        }
      }
      if (!next) { update({status:files.length?'Analyse terminée':'En attente de médias'}); return }
      const {m,from,to,audio}=next
      update({status:m.name+' · '+from.toFixed(1)+'–'+to.toFixed(1)+' s'})
      await analyze(m,from,to,audio,true)
    }
  } catch(e:any) {
    if(run===generation) update({error:e.message,status:''})
  } finally {
    working=false
    if(run!==generation) schedule()
  }
}

export function watchAnalysis() {
  useStore.subscribe((s,old)=>{
    if(s.project.id!==useAnalysis.getState().project){
      generation++
      sources.clear()
      void call('gemini.stopAuto')
      const mode=localStorage.getItem(setting(s.project.id))
      update({project:s.project.id,mode:mode==='audio'||mode==='silent'?mode:'off',notes:[],status:'',error:''})
    }
    if(s.project.media!==old.project.media){
      const changed=[...sources].filter(([id,path])=>s.project.media[id]?.path!==path)
      if(changed.length){
        for(const [id] of changed) sources.delete(id)
        update({notes:useAnalysis.getState().notes.filter(n=>sources.has(n.media))})
      }
    }
    if(s.project.media!==old.project.media||s.settings!==old.settings||s.playing!==old.playing||s.jobs!==old.jobs) schedule()
  })
}

// Classer sur l’ordinateur avant de joindre quelques extraits au dialogue.
export function rankedNotes(notes:Note[], query:string) {
  const fold=(s:string)=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'')
  const terms=[...new Set(fold(query).match(/[\p{L}\p{N}]{3,}/gu)??[])]
  const media=get().project.media
  const ranked=notes.map(note=>{
    const text=fold((media[note.media]?.name??'')+' '+note.description)
    const score=terms.filter(t=>text.includes(t)).length
    return {note,score}
  }).sort((a,b)=>b.score-a.score || a.note.media.localeCompare(b.note.media) || a.note.from-b.note.from)
  const seen=new Set<string>()
  const first:Note[]=[], rest:Note[]=[]
  for(const {note} of ranked){
    if (seen.has(note.media)) rest.push(note)
    else first.push(note)
    seen.add(note.media)
  }
  return first.concat(rest)
}
