// Tout ce qui se touche à l'écran, vu par la voix : boutons, onglets, choix, valeurs, champs, plans. Chaque élément visible reçoit un numéro et garde son nom.
import { get, set } from '../app/store'
import { fmt } from '../ui/kit'
export type Kind = 'bouton' | 'choix' | 'valeur' | 'texte' | 'case' | 'plan'
export interface Control { n: number; kind: Kind; name: string; value?: string; x: number; y: number; w: number; h: number; el: HTMLElement; clip?: string; options?: string[] }
const SEL = 'button:not(:disabled), select:not(:disabled), input:not(:disabled):not([type=hidden]), textarea:not(:disabled), [role=spinbutton], summary, a[href]'
export const plain = (s: string) => s.toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9%]+/g, ' ').trim()
const nameOf = (e: HTMLElement) => (e.getAttribute('aria-label') || (e instanceof HTMLInputElement && e.type === 'checkbox' ? e.closest('label')?.innerText : '') || (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement ? e.placeholder : '') || e.innerText || e.title || '').replace(/\s+/g, ' ').trim().slice(0, 80)
/** Seule la couche du dessus répond : une fenêtre ouverte cache le reste. */
const layer = (): ParentNode => [...document.querySelectorAll('.menu')].pop() ?? [...document.querySelectorAll('dialog[open]')].pop() ?? document
export function controls(): Control[] {
  const top = layer(), out: Omit<Control, 'n'>[] = [], W = innerWidth, H = innerHeight
  for (const e of top.querySelectorAll<HTMLElement>(SEL)) {
    if (e.closest('.numeros, .aide')) continue; const box = e instanceof HTMLInputElement && e.type === 'checkbox' ? e.closest('label') ?? e : e, r = box.getBoundingClientRect(); if (r.width < 4 || r.height < 4 || r.right < 4 || r.bottom < 4 || r.left > W - 4 || r.top > H - 4) continue
    const x = Math.min(W - 2, Math.max(1, r.left + r.width / 2)), y = Math.min(H - 2, Math.max(1, r.top + r.height / 2)), hit = document.elementFromPoint(x, y); if (hit && !box.contains(hit) && !hit.contains(box)) continue // caché par autre chose, ou défilé hors de sa liste
    const name = nameOf(e); if (!name) continue; const at = { x: r.left, y: r.top, w: r.width, h: r.height, el: e, name }
    if (e instanceof HTMLSelectElement) out.push({ ...at, kind: 'choix', value: e.selectedOptions[0]?.text, options: [...e.options].map(o => o.text) }); else if (e.getAttribute('role') === 'spinbutton') out.push({ ...at, kind: 'valeur', value: fmt(+(e.getAttribute('aria-valuenow') ?? 0)) }); else if (e instanceof HTMLInputElement && e.type === 'checkbox') out.push({ ...at, kind: 'case', value: e.checked ? 'oui' : 'non' }); else if (e instanceof HTMLInputElement && e.type === 'range') out.push({ ...at, kind: 'valeur', value: e.value }); else if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) out.push({ ...at, kind: 'texte', value: e.type === 'password' ? undefined : e.value }); else out.push({ ...at, kind: 'bouton', ...(e.getAttribute('aria-pressed') === 'true' || e.getAttribute('aria-selected') === 'true' || e.getAttribute('aria-current') ? { value: 'actif' } : {}) })
  }
  if (top === document) { const t = document.querySelector<HTMLElement>('.tl-cv'), b = t?.getBoundingClientRect(), l = (t as any)?.pieces?.(); if (b && l) for (const p of l) out.push({ kind: 'plan', name: p.name, x: b.left + Math.max(0, p.x), y: b.top + p.y, w: p.w, h: p.h, el: t!, clip: p.id }) }
  return out.sort((a, b) => Math.round(a.y / 14) - Math.round(b.y / 14) || a.x - b.x).map((c, i) => ({ n: i + 1, ...c }))
}
/** Numéros affichés : ils restent ceux que l'utilisateur lit, même si l'écran a bougé entre-temps. */
let shown: Control[] = []
export const show = (l: Control[]) => { shown = l }
export const byNumber = (n: number) => { const c = shown.find(c => c.n === n); return c && c.el.isConnected ? c : undefined }
export function byName(q: string, kinds?: Kind[], l = controls()): Control | undefined {
  const s = plain(q), k = l.filter(c => !kinds || kinds.includes(c.kind)).map(c => ({ c, p: plain(c.name) })); if (!s) return
  return (k.find(x => x.p === s) ?? k.filter(x => x.p.startsWith(s + ' ') || x.p.startsWith(s) && s.length > 3).sort((a, b) => a.p.length - b.p.length)[0] ?? k.filter(x => s.length > 3 && x.p.split(' ').some(w => w === s) || s.includes(' ') && s.split(' ').every(w => x.p.includes(w))).sort((a, b) => a.p.length - b.p.length)[0])?.c
}
const native = (e: HTMLElement, v: string) => { const P = e instanceof HTMLSelectElement ? HTMLSelectElement : e instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(P.prototype, 'value')!.set!.call(e, v); e.dispatchEvent(new Event(e instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })) }
/** Appuie, coche, ou choisit l'option suivante. */
export function press(c: Control): string { if (c.clip) { set({ selection: [c.clip] }); return c.name } if (c.kind === 'choix') { const e = c.el as HTMLSelectElement; e.selectedIndex = (e.selectedIndex + 1) % e.options.length; e.dispatchEvent(new Event('change', { bubbles: true })); return `${c.name} : ${e.selectedOptions[0]?.text}` } if (c.kind === 'valeur' || c.kind === 'texte') { c.el.focus(); return `${c.name}${c.value ? ` : ${c.value}` : ''}` } c.el.click(); return c.name }
/** Donne une valeur : nombre, texte, ou l'une des options. */
export function give(c: Control, v: string | number): string {
  if (c.kind === 'choix') { const e = c.el as HTMLSelectElement, s = plain(String(v)), o = [...e.options].find(o => plain(o.text) === s) ?? [...e.options].find(o => plain(o.text).includes(s)) ?? [...e.options][typeof v === 'number' ? v - 1 : -1]; if (!o) throw new Error(`« ${c.name} » ne propose pas « ${v} ». Choix : ${c.options!.slice(0, 12).join(', ')}.`); native(e, o.value); return `${c.name} : ${o.text}` }
  if (c.kind === 'case') { const on = !/^(0|non|faux|false|off|arret)/i.test(String(v)); if ((c.el as HTMLInputElement).checked !== on) c.el.click(); return `${c.name} : ${on ? 'oui' : 'non'}` }
  if (c.kind === 'valeur') { const x = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.')); if (isNaN(x)) throw new Error(`« ${c.name} » attend un nombre.`); if (c.el instanceof HTMLInputElement) native(c.el, String(x)); else c.el.dispatchEvent(new CustomEvent('regler', { detail: x })); return `${c.name} : ${fmt(x)}` }
  if (c.kind === 'texte') { c.el.focus(); native(c.el, String(v)); c.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); if (c.el instanceof HTMLInputElement) c.el.blur(); return `${c.name} : ${v}` }
  throw new Error(`« ${c.name} » n’a pas de valeur à régler.`)
}
/** Fait défiler ce que l'on regarde : la fenêtre ouverte, la liste du panneau, ou la conversation. */
export function scroll(dir: 1 | -1) { const top = layer(), l = [...top.querySelectorAll<HTMLElement>('*')].filter(e => e.scrollHeight > e.clientHeight + 20 && e.clientHeight > 80 && /auto|scroll/.test(getComputedStyle(e).overflowY)); const e = top === document ? l.find(e => e.closest('.side, .finder')) ?? l[0] : l[0]; e?.scrollBy({ top: dir * e.clientHeight * 0.8, behavior: 'smooth' }); return !!e }
/** Ferme la couche du dessus. */
export function closeTop(): boolean { const s = get(); if (s.help) { set({ help: false }); return true } if (s.numbers) { set({ numbers: false }); return true } const m = document.querySelector('.menu'); if (m) { dispatchEvent(new Event('blur')); return true } const d = [...document.querySelectorAll('dialog[open]')].pop(); if (d) { d.dispatchEvent(new Event('cancel', { cancelable: true })); return true } if (s.finder.open) { set({ finder: { open: false, n: s.finder.n } }); return true } if (document.fullscreenElement) { void document.exitFullscreen(); return true } if (s.compare) { set({ compare: null }); return true } return false }
