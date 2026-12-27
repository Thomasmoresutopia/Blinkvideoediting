// Toutes les caméras d'une scène, au même instant : on choisit à la voix, au clavier ou d'un clic.
import { useEffect, useRef } from 'react'
import { anglesAt } from '../agent/post-tools'
import { url } from '../app/native'
import { attempt, dispatch, get, set, useStore } from '../app/store'
import type { Angle, Media } from '../core/types'

/** Pendant la lecture, change ce qui suit ; à l'arrêt, change le plan affiché. */
export const showCam = (n: number, at?: number) => { const s = get(), q = anglesAt(at ?? s.playhead); dispatch('switch_angle', at !== undefined && q ? { angle: n, from: Math.max(q.clip.start, at) } : { angle: n, clips: q ? [q.clip.id] : undefined }, { by: 'voice', select: false }) }
function Cam({ a, n, m, on }: { a: Angle; n: number; m: Media; on: boolean }) {
  const ref = useRef<HTMLVideoElement>(null), playing = useStore(s => s.playing), src = m.proxy ?? ''
  useEffect(() => {
    const v = ref.current; if (!v) return; let id: any
    const want = () => { const q = anglesAt(get().playhead); return q ? (q.t - a.at) * (1 + (a.drift ?? 0)) : -1 }
    const tick = () => { const t = want(), out = t < 0 || t >= m.duration; v.style.visibility = out ? 'hidden' : ''; if (out) { v.pause(); return } if (Math.abs(v.currentTime - t) > (playing ? 0.12 : 0.02)) v.currentTime = t; if (playing && v.paused) void v.play().catch(() => {}); if (!playing) v.pause() }
    tick(); if (playing) { id = setInterval(tick, 250); return () => { clearInterval(id); v.pause() } } return useStore.subscribe((s, o) => { if (s.playhead !== o.playhead || s.project !== o.project) tick() })
  }, [playing, src, a, m.duration])
  return <button type="button" className={`cam ${on ? 'on' : ''}`} aria-pressed={on} aria-label={`Caméra ${n}, ${a.label}`} onClick={() => attempt(() => showCam(n, get().playing ? get().playhead : undefined))}>{src && <video ref={ref} src={url(src)} muted playsInline preload="auto" />}<span><b>{n}</b>{a.label}</span></button>
}
export function Cams() {
  const open = useStore(s => s.cams), cam = useStore(s => open ? anglesAt(s.playhead)?.clip.id : undefined), media = useStore(s => s.project.media); if (!open || !cam) return null
  const q = anglesAt(get().playhead); if (!q) return null
  return <div className="cams" role="group" aria-label="Caméras">{q.mc.angles.map((a, i) => media[a.media] && <Cam key={a.media} a={a} n={i + 1} m={media[a.media]} on={q.clip.media === a.media} />)}<button type="button" className="txt" onClick={() => set({ cams: false })}>Masquer</button></div>
}
