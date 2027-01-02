// Workflows ComfyUI : trouver où entrent le plan, le détourage, les images et la consigne, les remplir, puis lire ce qui en sort.
export interface ComfyNode { class_type: string; inputs: Record<string, any>; _meta?: { title?: string } }
export type Graph = Record<string, ComfyNode>
/** Un réglage du workflow : [nœud, entrée]. */
export type Slot = [string, string]
export interface Slots { prompt?: Slot; video?: Slot; mask?: Slot; images: Slot[]; seeds: Slot[]; frames?: Slot; fps?: Slot }
export interface Comfy { graph: Graph; slots: Slots }

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''), title = (n: ComfyNode) => plain(n._meta?.title ?? ''), linked = (v: any): v is [string, number] => Array.isArray(v) && v.length === 2 && typeof v[1] === 'number' && (typeof v[0] === 'string' || typeof v[0] === 'number')
/** Lit un fichier de workflow. ComfyUI en écrit deux sortes : seul le format API se lance à distance. */
export function readGraph(x: any): Graph {
  const o = x?.prompt && typeof x.prompt === 'object' && !x.class_type ? x.prompt : x
  if (Array.isArray(o?.nodes) && Array.isArray(o?.links)) throw new Error('Ce fichier est au format de l’éditeur de ComfyUI. Dans ComfyUI, ouvre le workflow puis choisis « Exporter (API) » dans le menu, et donne ce fichier-là.')
  const l = o && typeof o === 'object' && !Array.isArray(o) ? Object.entries(o).filter(([, n]: any) => typeof n?.class_type === 'string' && n.inputs && typeof n.inputs === 'object') : []
  if (!l.length || l.length !== Object.keys(o).length) throw new Error('Ce fichier n’est pas un workflow ComfyUI au format API.')
  return Object.fromEntries(l.map(([id, n]: any) => [id, { class_type: n.class_type, inputs: n.inputs, ...(n._meta?.title ? { _meta: { title: String(n._meta.title) } } : {}) }]))
}
const VIDEO = /^(VHS_LoadVideo(FFmpeg)?|LoadVideo|LoadVideoUpload)$/, IMAGE = /^(LoadImage|LoadImageMask|LoadImageOutput)$/, UTIL = /mask|resize|scale|threshold|grow|blur|channel|components|invert|convert|crop|pad/i, OUT = /video|webm|animated|webp/i
const order = (a: string, b: string) => parseFloat(a) - parseFloat(b) || (a < b ? -1 : 1)
/** Trouve les entrées d'un workflow. Le titre d'un nœud l'emporte toujours : « Consigne », « Plan », « Masque », « Image de fin ». */
export function slotsOf(g: Graph): Slots {
  const ids = Object.keys(g).sort(order), to = (id: string) => ids.flatMap(k => Object.entries(g[k].inputs).filter(([, v]) => linked(v) && String(v[0]) === id).map(([name]) => ({ id: k, name })))
  const mask = (id: string, left = 4): boolean => { const l = to(id); return l.some(x => /mask/i.test(x.name)) || left > 0 && l.length > 0 && l.every(x => UTIL.test(g[x.id].class_type) && mask(x.id, left - 1)) }
  /** Côté de la consigne : le premier « positive » ou « negative » rencontré en descendant le courant. */
  const side = (id: string, seen = new Set<string>()): Set<string> => { const out = new Set<string>(); if (seen.has(id)) return out; seen.add(id); for (const x of to(id)) if (/^(positive|negative)/i.test(x.name)) out.add(x.name.slice(0, 8).toLowerCase()); else for (const y of side(x.id, seen)) out.add(y); return out }
  const field = (n: ComfyNode, l: string[]) => l.find(k => k in n.inputs && !linked(n.inputs[k])), isMask = (id: string) => /masque|mask|matte|detourage/.test(title(g[id])) || !/\bplan\b|source|original/.test(title(g[id])) && mask(id)
  const videos = ids.filter(id => VIDEO.test(g[id].class_type)).map(id => ({ id, k: field(g[id], ['video', 'file'])!, mask: isMask(id) })).filter(x => x.k), pics = ids.filter(id => IMAGE.test(g[id].class_type) && field(g[id], ['image'])).map(id => ({ id, mask: g[id].class_type === 'LoadImageMask' || /masque|mask|matte|detourage/.test(title(g[id])), end: /\bfin\b|end|last/.test(title(g[id])) || to(id).some(x => /end|last/i.test(x.name)) }))
  const texts = ids.flatMap(id => { const n = g[id]; if (!/text|prompt|string|encode|caption/i.test(n.class_type)) return []; return ['positive_prompt', 'prompt', 'text', 'text_positive', 'instruction', 'value', 'string', 'clip_l', 't5xxl'].filter(k => typeof n.inputs[k] === 'string').slice(0, 1).map(k => { const t = title(n), s = side(id); return { slot: [id, k] as Slot, rank: /negati/.test(t) || /negative/.test(k) ? -1 : /consigne|positi/.test(t) ? 4 : k === 'positive_prompt' ? 3 : s.has('positive') && !s.has('negative') ? 3 : s.has('negative') && !s.has('positive') ? -1 : /prompt/.test(t) ? 2 : /prompt|encode/i.test(n.class_type) ? 1 : 0 } }) }).filter(x => x.rank >= 0).sort((a, b) => b.rank - a.rank)
  const num = (names: RegExp, cls: RegExp): Slot | undefined => { for (const id of ids) if (cls.test(g[id].class_type)) for (const [k, v] of Object.entries(g[id].inputs)) if (typeof v === 'number' && names.test(k)) return [id, k] }
  const shot = videos.find(v => !v.mask) ?? (videos.length === 1 && !videos[0].mask ? videos[0] : undefined), resampled = videos.some(v => +g[v.id].inputs.force_rate > 0), m = videos.find(v => v.mask)
  return {
    ...(texts[0] ? { prompt: texts[0].slot } : {}), ...(shot ? { video: [shot.id, shot.k] as Slot } : {}), ...(m ? { mask: [m.id, m.k] as Slot } : {}),
    images: pics.filter(p => !p.mask).sort((a, b) => +a.end - +b.end).map(p => [p.id, 'image']), seeds: ids.flatMap(id => ['seed', 'noise_seed'].filter(k => typeof g[id].inputs[k] === 'number').map((k): Slot => [id, k])),
    ...((s?: Slot) => s ? { frames: s } : {})(num(/^(length|num_frames|video_frames|video_length)$/, /latent|video|vace|i2v|t2v|sampler/i)), ...((s?: Slot) => s && !resampled ? { fps: s } : {})(num(/^(frame_rate|fps)$/, /video|webm|animated/i)),
  }
}
/** Ce que fabrique le workflow, d'après son nœud de sortie. */
export const makes = (g: Graph): 'video' | 'image' | null => { const l = Object.values(g).filter(n => /save|combine|preview|export/i.test(n.class_type)); return l.some(n => OUT.test(n.class_type)) ? 'video' : l.some(n => /image|exr/i.test(n.class_type)) ? 'image' : null }
/** Les modèles vidéo comptent les images par paquets, 4 ou 8, plus une : on garde le pas du workflow, en arrondissant vers le haut pour couvrir tout le plan. */
export const stepped = (n: number, now: number) => { const s = now > 1 && (now - 1) % 8 === 0 ? 8 : now > 1 && (now - 1) % 4 === 0 ? 4 : 1; return s === 1 ? Math.ceil(n) : Math.ceil((n - 1) / s) * s + 1 }
export interface Given { prompt?: string; video?: string; mask?: string; images?: string[]; seed: number; frames?: number; fps?: number }
/** Copie du workflow, remplie. Rien d'autre que les entrées trouvées ne change. */
export function fillGraph({ graph, slots: s }: Comfy, v: Given): Graph {
  const g: Graph = structuredClone(graph), put = (x: Slot | undefined, y: any) => { if (x && y !== undefined && g[x[0]]) g[x[0]].inputs[x[1]] = y }
  put(s.prompt, v.prompt); put(s.video, v.video); put(s.mask, v.mask); s.images.forEach((x, i) => put(x, v.images?.[i])); s.seeds.forEach(x => put(x, v.seed)); if (s.frames && v.frames) put(s.frames, stepped(v.frames, +graph[s.frames[0]].inputs[s.frames[1]])); if (s.video) put(s.fps, v.fps); return g
}
export interface Made { filename: string; subfolder: string; type: string }
/** Les fichiers rendus, sauvegardes avant aperçus. */
export function outputsOf(h: any, kind: 'video' | 'image'): Made[] {
  const want = kind === 'video' ? /\.(mp4|mov|webm|mkv|gif)$/i : /\.(png|jpe?g|webp|tiff?|exr)$/i, l: Made[] = []
  for (const o of Object.values<any>(h?.outputs ?? {})) for (const v of Object.values<any>(o ?? {})) if (Array.isArray(v)) for (const f of v) if (typeof f?.filename === 'string' && want.test(f.filename)) l.push({ filename: f.filename, subfolder: String(f.subfolder ?? ''), type: String(f.type ?? 'output') })
  return l.some(f => f.type === 'output') ? l.filter(f => f.type === 'output') : l
}
/** Ce que ComfyUI reproche au workflow, en une phrase. */
export function refusal(r: any, g: Graph): string {
  const l = Object.entries<any>(r?.node_errors ?? {}).flatMap(([id, e]) => (e.errors ?? []).map((x: any) => `${g[id]?._meta?.title ?? g[id]?.class_type ?? id} : ${[x.message, x.details].filter(Boolean).join(', ')}`))
  return (l.length ? l.slice(0, 4).join(' ; ') : [r?.error?.message ?? r?.error, r?.error?.details].filter(x => typeof x === 'string' && x).join(', ')).slice(0, 500)
}
export function failure(h: any): string | null { if (h?.status?.status_str !== 'error') return null; const e = (h.status.messages ?? []).map((m: any) => m?.[1]).find((m: any) => m?.exception_message); return e ? `${e.node_type ?? 'Un nœud'} : ${String(e.exception_message).trim().slice(0, 400)}` : 'ComfyUI a interrompu le calcul.' }
/** Ce que le workflow attend et rend, en mots simples. */
export const about = (c: Comfy, kind: 'video' | 'image') => { const s = c.slots, l = [s.video && 'le plan', s.mask && 'son détourage', s.images.length && (s.images.length > 1 ? `${s.images.length} images` : 'une image'), s.prompt && 'la consigne'].filter(Boolean); return `Reçoit ${l.length ? l.join(', ') : 'rien : il tourne tel quel'} et rend ${kind === 'video' ? 'une vidéo' : 'une image'}.` }
