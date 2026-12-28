import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, AudioLines, Check, ListVideo, Plus, Search, Sparkles, Square, Trash2 } from 'lucide-react'
import { ask } from '../agent/session'
import { transcribe } from '../agent/tools'
import { url } from '../app/native'
import type { Media } from '../core/types'
import { player } from '../app/player'
import { dispatch, get, seek, set, toast, useStore } from '../app/store'
import { RATE } from '../audio/graph'
import { mediaClip } from '../core/ops'
import { soundFor } from '../core/post'
import { conflicts, matchScript, type ScriptLine, type ScriptPlan, type Take } from '../core/script'
import { active, fpsOf, tc } from '../core/util'
import { Dialog } from './kit'
import './script.css'

export function ScriptButton() {
  const script = useStore(s => s.script)
  return <button type="button" className="script-open" onClick={() => set({ dialog: 'script', playing: false })}>
    <ListVideo size={16} /><b>Conducteur</b><span>{script ? script.plan.lines.length + ' à revoir' : 'Prémontage par répliques'}</span>
  </button>
}

const fresh = (): ScriptPlan => ({ name: 'Prémontage', margin: 0.12, lines: [] })
const seconds = (n: number) => n.toLocaleString('fr', { maximumFractionDigits: 2 }) + ' s'
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const keyOf = (t: Take) => t.media + '/' + t.from

function Frame({ media, at }: { media: Media; at: number }) {
  if (!media.strip || media.kind !== 'video') return null
  const n = Math.min(120, Math.max(1, Math.ceil(media.duration)))
  const frame = Math.min(n - 1, Math.floor(n * at / media.duration))
  return <span aria-hidden className="sc-frame" style={{
    backgroundImage: `url("${url(media.strip)}")`, backgroundSize: n * 100 + '% 100%',
    aspectRatio: media.width / media.height, backgroundPosition: (n === 1 ? 0 : frame * 100 / (n - 1)) + '% 0'
  }}/>
}

export function ScriptDialog() {
  const p = useStore(s => s.project), tl = active(p), fps = fpsOf(tl)
  const draft = useStore(s => s.script), [plan, setPlan] = useState(draft?.plan ?? fresh)
  const [query, search] = useState(''), [source, filter] = useState(''), [limit, more] = useState(60)
  const [paste, write] = useState(''), [brief, prompt] = useState(''), [busy, working] = useState('')
  const [error, fail] = useState(''), [subtitles, caption] = useState(draft?.subtitles ?? false), [markers, mark] = useState(draft?.markers ?? true)
  const [playing, listen] = useState(-1), session = useRef(0), sound = useRef<AudioBufferSourceNode | null>(null)
  const [choices, choose] = useState(draft?.choices ?? new Map<ScriptLine, string>())
  const sources = useMemo(() => Object.values(p.media).filter(m => m.hasAudio && m.status !== 'error' && !m.error), [p.media])
  const scope = sources.filter(m => !source || source === m.id), need = scope.filter(m => !m.transcript)
  const hits = useMemo(() => {
    const q = fold(query.trim()), out = []
    for (const m of sources) if (!source || m.id === source) for (const s of m.transcript?.segments ?? []) {
      if (!q || fold(s.text).includes(q)) out.push({ m, s })
    }
    return out
  }, [sources, source, query])
  const rows = useMemo(() => matchScript(p, tl, plan), [p.media, tl.fps, plan.lines, plan.margin])
  const selected = rows.map(r => choices.has(r.line) ? r.takes.find(t => keyOf(t) === choices.get(r.line)) : r.takes[0])
  const invalid = conflicts(selected), frames = selected.reduce((n, t) => n + (t?.frames ?? 0), 0)
  const stop = () => { session.current++; sound.current?.stop(); sound.current = null; listen(-1) }
  useEffect(() => () => { session.current++; sound.current?.stop() }, [])
  const close = () => set({ dialog: null, script: plan.lines.length
    ? { plan, choices, subtitles, markers, agent: draft?.agent } : undefined })
  const update = (patch: Partial<ScriptPlan>) => {
    stop(); fail('')
    if (patch.lines) {
      const keep = new Set(patch.lines)
      choose(new Map([...choices].filter(([line]) => keep.has(line))))
    }
    setPlan({ ...plan, ...patch })
  }
  const add = (lines: ScriptLine[]) => {
    if (plan.lines.length + lines.length > 200 || lines.some(l => l.quote.length > 1000)) {
      fail('Limite de 200 répliques et 1 000 caractères par ligne.'); return
    }
    update({ lines: [...plan.lines, ...lines] }); write('')
  }
  const move = (i: number, step: number) => {
    const lines = [...plan.lines], [line] = lines.splice(i, 1)
    if (step) lines.splice(i + step, 0, line)
    update({ lines })
  }
  const go = async () => {
    fail('')
    try {
      for (const m of need) {
        if (get().project.id !== p.id || get().dialog !== 'script') break
        working(m.name)
        await transcribe(m.id)
      }
    } catch (e: any) { fail(e.message) } finally { working('') }
  }
  // Même prise de son et même découpe que dans add_clips. Borner la mémoire
  // en chargeant seulement les cinq prochaines secondes à chaque lecture.
  const audition = async (i: number) => {
    stop()
    if (i === playing) return
    const token = session.current, t = selected[i]!
    listen(i); fail('')
    try {
      const m = p.media[t.media], alt = m.kind === 'video' && soundFor(p, m, t.start / fps, t.frames / fps)
      const audio = player.audio, ctx = audio.ctx
      const clip = mediaClip(alt ? alt.media : m, '', 0, t.frames, alt ? alt.in : t.start / fps)
      await ctx.resume()
      const n = Math.round(t.frames / fps * RATE), from = Math.round(clip.in * RATE)
      for (let k = 0; k < n && token === session.current; k += 5 * RATE) {
        const d = await audio.read(p, clip, from + k, Math.min(5 * RATE, n - k))
        if (session.current !== token) return
        if (!d.length) throw new Error('Son indisponible pour cette prise.')
        const buf = ctx.createBuffer(2, d.length / 2, RATE)
        for (let c = 0; c < 2; c++) {
          const channel = buf.getChannelData(c)
          for (let j = 0; j < channel.length; j++) channel[j] = d[2 * j + c]
        }
        const src = ctx.createBufferSource()
        sound.current = src; src.buffer = buf; src.connect(ctx.destination)
        await new Promise<void>(resolve => { src.onended = () => resolve(); src.start() })
      }
    } catch (e: any) { if (token === session.current) fail(e.message) }
    finally { if (token === session.current) { sound.current = null; listen(-1) } }
  }
  const apply = () => {
    stop()
    try {
      const lines = rows.map(({ line }, i) => ({ ...line, media: selected[i]!.media, near: selected[i]!.from }))
      const result = dispatch('assemble_script', { ...plan, lines, subtitles, markers })
      set({ dialog: null, script: undefined, page: 'montage', tab: 'texte', inOut: null, compare: null, playing: false })
      seek(0)
      toast(`« ${plan.name} » · ${result.plans} extrait(s) · ${tc(tl, result.frames)}`)
    } catch (e: any) { fail(e.message) }
  }
  const askAgent = () => {
    set({ dialog: null, script: undefined })
    ask(`Propose un conducteur à valider avec propose_script, sans modifier la timeline. ${source ? 'Utilise uniquement le média ' + source + '.' : 'Utilise les rushes parlés du projet.'} ${plan.target ? 'Vise ' + plan.target + ' secondes.' : ''} ${brief.trim()}`)
  }
  const over = plan.target && frames / fps > plan.target
  return <Dialog wide title="Conducteur" onClose={close}>
    <div className="script" data-humain>
      <section className="rushes">
        <div className="sc-row"><b>Paroles des rushes</b><small>{sources.length} source(s)</small></div>
        <select aria-label="Rush à parcourir" value={source} onChange={e => { filter(e.target.value); more(60) }}>
          <option value="">Tous les rushes parlés</option>{sources.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        {!!need.length && <button className="btn" disabled={!!busy} onClick={go}>{busy ? 'Transcription · ' + busy : 'Transcrire localement (' + need.length + ')'}</button>}
        <label className="sc-search"><Search size={14}/><input aria-label="Chercher une réplique" placeholder="Chercher une réplique" value={query} onChange={e => { search(e.target.value); more(60) }} /></label>
        <div className="sc-list">
          {!hits.length && <p>{!sources.length ? 'Importez un rush avec du son et attendez la fin de sa préparation.' : need.length ? 'La transcription locale fera apparaître les répliques ici.' : 'Aucune réplique trouvée.'}</p>}
          {hits.slice(0, limit).map(({ m, s }, k) => <button key={k} className="sc-hit" title="Ajouter à la suite" onClick={() => add([{ quote: s.text.trim(), media: m.id, near: s.t }])}>
            <small>{m.name} · {tc(tl, s.t * fps)}</small><span>{s.text.trim()}</span><Plus size={16}/>
          </button>)}
          {hits.length > limit && <button className="txt" onClick={() => more(limit + 60)}>Afficher la suite ({hits.length - limit})</button>}
        </div>
        <textarea aria-label="Répliques du scénario" placeholder="Collez le dialogue, une réplique par ligne" rows={3} value={paste} onChange={e => write(e.target.value)} />
        <button className="btn" disabled={!paste.trim()} onClick={() => add(paste.split(/\r?\n/).map(x => x.trim()).filter(Boolean).map(quote => ({ quote, media: source || undefined })))}><Plus size={14}/>Retrouver les prises</button>
      </section>
      <section className="sc-edit">
        <div className="sc-row">
          <input className="sc-name" aria-label="Nom de la nouvelle timeline" maxLength={120} value={plan.name} onChange={e => update({ name: e.target.value })} />
          <label>Cible <input type="number" aria-label="Durée cible en secondes" min={1} max={86400} placeholder="Libre" value={plan.target ?? ''} onChange={e => update({ target: Math.min(86400, Math.max(0, +e.target.value)) || undefined })}/> s</label>
          <label>Marge <select aria-label="Respiration de chaque côté" value={plan.margin} onChange={e => update({ margin: +e.target.value })}>
            {[...new Set([0, 0.08, 0.12, 0.25, 0.5, 1, plan.margin])].sort((a,b) => a-b).map(n => <option key={n} value={n}>{Math.round(n*1000)} ms</option>)}
          </select></label>
        </div>
        {!rows.length ? <div className="sc-empty">
          <Sparkles size={26}/><h3>Quel récit voulez-vous monter ?</h3>
          <p>Indiquez un angle à votre agent, choisissez les paroles à gauche ou collez votre dialogue. Chaque réplique sera vérifiée dans la transcription.</p>
          <textarea aria-label="Intention de montage" rows={3} placeholder="Ouvre sur le départ, puis fais dialoguer les deux témoins. Garde la révélation pour la fin." value={brief} onChange={e => prompt(e.target.value)} />
          <button className="btn pri" disabled={!brief.trim() || !scope.length || !!busy} onClick={askAgent}>Proposer avec l’agent</button>
          <small>L’agent choisi pourra lire les transcriptions des rushes concernés.</small>
        </div> : <>
          <div className="sc-row sc-totals"><b>{draft?.agent ? 'Proposition de l’agent' : 'Ordre du récit'} · {rows.length}</b>
            <button className="txt" onClick={() => set({ script: undefined, dialog: null })}>Abandonner la proposition</button>
            <span className={over ? 'sc-warning' : ''}>{tc(tl, frames)}{plan.target ? ' · ' + (over ? '+' : '−') + seconds(Math.abs(frames / fps - plan.target)) : ''}</span>
          </div>
          <div className="sc-strip">{selected.map((t, i) => <span key={i} style={{ flex: t?.frames ?? 1 }} className={invalid.has(i) ? 'sc-bad' : ''} title={rows[i].line.quote}>{i + 1}</span>)}</div>
          <div className="sc-list sc-rows">
            {rows.map(({ line, takes, total }, i) => {
              const t = selected[i]
              return <article key={i} className={invalid.has(i) ? 'sc-invalid' : ''}>
                <span className="sc-no">{String(i + 1).padStart(2, '0')}</span>
                <div className="sc-take">
                  {t && <Frame media={p.media[t.media]} at={t.from}/>}
                  <div>
                  <input aria-label={`Réplique ${i+1}`} title={line.quote} maxLength={1000} value={line.quote} onChange={e => update({ lines: plan.lines.map((l,j) => i === j ? { quote: e.target.value, why: l.why } : l) })}/>
                  {line.why && <p>{line.why}</p>}
                  {invalid.has(i) && <p className="sc-warning">{t ? 'Passage déjà utilisé. Changez de prise ou retirez cette ligne.' : 'Réplique introuvable. Vérifiez les mots et la transcription.'}</p>}
                  {takes.length > 0 && <div className="sc-row">
                    <select aria-label={`Prise de la réplique ${i+1}`} value={t ? keyOf(t) : ''} onChange={e => { stop(); choose(new Map(choices).set(line, e.target.value)) }}>
                      {!t && <option value="">Choisir une prise</option>}
                      {takes.map((q,j) => <option key={keyOf(q)} value={keyOf(q)}>{j+1}/{total} · {p.media[q.media].name} · {tc(tl, q.start)}</option>)}
                    </select>
                    {t && <><small>{seconds(t.frames / fps)}</small><button aria-label={`Écouter la prise ${i+1}`} aria-pressed={playing === i} onClick={() => audition(i)}>{playing === i ? <Square size={15}/> : <AudioLines size={16}/>}</button></>}
                  </div>}
                  {line.media && <button className="txt" onClick={() => update({ lines: plan.lines.map((l,j) => j === i ? { ...l, media: undefined } : l) })}>Chercher dans tous les rushes</button>}
                  {total > takes.length && <small>30 prises affichées. Précisez la réplique.</small>}
                  </div>
                </div>
                <div className="sc-actions">
                  <button disabled={!i} aria-label={`Monter la réplique ${i+1}`} onClick={() => move(i,-1)}><ArrowUp size={15}/></button>
                  <button disabled={i === rows.length-1} aria-label={`Descendre la réplique ${i+1}`} onClick={() => move(i,1)}><ArrowDown size={15}/></button>
                  <button aria-label={`Retirer la réplique ${i+1}`} onClick={() => move(i,0)}><Trash2 size={15}/></button>
                </div>
              </article>
            })}
          </div>
        </>}
        {error && <div role="alert" className="sc-warning">{error}</div>}
        <footer>
          <div className="sc-row">
            <label><input type="checkbox" checked={markers} onChange={e => mark(e.target.checked)}/> Repères source</label>
            <label><input type="checkbox" checked={subtitles} onChange={e => caption(e.target.checked)}/> Sous-titres</label>
            <button className="btn pri" disabled={!frames || !!invalid.size || !plan.name.trim() || !!busy} onClick={apply}><Check size={15}/>Créer la timeline</button>
          </div>
          <small>{invalid.size ? invalid.size + ' ligne(s) à vérifier. ' : ''}Le montage actuel reste intact. Le brouillon reste disponible jusqu’à la fermeture du projet.</small>
        </footer>
      </section>
    </div>
  </Dialog>
}
