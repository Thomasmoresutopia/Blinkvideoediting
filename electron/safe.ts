// Sauvegardes sûres : un fichier de projet n'est jamais à moitié écrit, plusieurs copies de secours s'échelonnent dans le temps, et un projet abîmé s'ouvre depuis sa dernière copie saine.
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { heal, type Healed } from '../src/core/heal'
import type { Project } from '../src/core/types'

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
/** Dit une panne de disque en français, avec de quoi agir. */
export function diskError(e: any, f: string): Error {
  const n = path.basename(f), d = path.dirname(f), m: Record<string, string> = {
    ENOSPC: `Le disque est plein : « ${n} » n’a pas pu être enregistré. Libérez de la place, ou enregistrez ailleurs.`, EDQUOT: `Votre quota de disque est atteint : « ${n} » n’a pas pu être enregistré.`,
    EACCES: `Contrechamp n’a pas le droit d’écrire dans ${d}. Enregistrez ailleurs.`, EPERM: `Le système refuse d’écrire « ${n} ». Le fichier est peut-être ouvert ailleurs, ou protégé.`, EROFS: `Ce disque est en lecture seule : « ${n} » n’a pas pu être enregistré.`,
    ENOENT: `Le dossier ${d} n’existe plus. Rebranchez le disque, ou enregistrez ailleurs.`, EIO: `Le disque a refusé l’écriture de « ${n} ». Il est peut-être défaillant : enregistrez ailleurs au plus vite.`, EBUSY: `« ${n} » est occupé par un autre programme.`,
  }; const x: any = new Error(m[e?.code] ?? `« ${n} » n’a pas pu être enregistré : ${e?.message ?? e}`); x.code = e?.code; return x
}
/** Écritures d'un même fichier l'une après l'autre. */
const queue = new Map<string, Promise<unknown>>()
/** Écrit à côté, vide sur le disque, puis remplace d'un coup : une coupure laisse l'ancien fichier ou le nouveau, jamais un mélange. */
export function writeSafe(f: string, data: string | Uint8Array): Promise<void> {
  const run = async () => {
    const t = `${f}.${process.pid}-${randomBytes(3).toString('hex')}.tmp`
    try {
      const h = await fs.promises.open(t, 'w'); try { await h.writeFile(data); await h.sync() } finally { await h.close() }
      // Sous Windows, un antivirus tient parfois le fichier une fraction de seconde.
      for (let i = 0; ; i++) try { await fs.promises.rename(t, f); break } catch (e: any) { if (i > 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e; await wait(40 * 2 ** i) }
      if (process.platform !== 'win32') { const d = await fs.promises.open(path.dirname(f), 'r').catch(() => null); await d?.sync().catch(() => {}); await d?.close().catch(() => {}) }
    } catch (e) { await fs.promises.rm(t, { force: true }).catch(() => {}); throw diskError(e, f) }
  }, p = (queue.get(f) ?? Promise.resolve()).then(run, run); queue.set(f, p); p.finally(() => { if (queue.get(f) === p) queue.delete(f) }).catch(() => {}); return p
}

export interface Copy { id: string; at: number; name: string; clips: number; media: number; bytes: number; path: string }
/** Copies à garder : tout ce qui a moins de dix minutes à raison d'une par minute, puis une par heure sur un jour, puis une par jour sur trente. */
export function thin(at: number[], now: number): Set<number> {
  const keep = new Set<number>(), seen = new Set<string>(), M = 60e3, H = 60 * M, D = 24 * H; const l = [...at].sort((a, b) => b - a); if (l.length) keep.add(l[0])
  for (const t of l) { const age = now - t, k = age < 10 * M ? 'm' + Math.floor(t / M) : age < D ? 'h' + Math.floor(t / H) : age < 30 * D ? 'd' + Math.floor(t / D) : ''; if (k && !seen.has(k)) { seen.add(k); keep.add(t) } } return keep
}
const ID = /^[\w-]{1,80}$/, safeId = (id: string) => { if (!ID.test(id)) throw new Error('Identifiant de projet inattendu.'); return id }
/** Copies de secours, un dossier par projet. */
export class Vault {
  private last = new Map<string, string>()
  constructor(private root: string) {}
  private dir(id: string) { return path.join(this.root, safeId(id)) }
  /** Garde l'état courant, et une copie datée dès qu'il s'est écoulé une minute depuis la précédente. */
  async keep(p: Project, file: string | null, now = Date.now()): Promise<{ at: number }> {
    const s = JSON.stringify(p), h = createHash('sha1').update(s).digest('hex'), d = this.dir(p.id); await fs.promises.mkdir(d, { recursive: true }).catch(e => { throw diskError(e, d) })
    if (this.last.get(p.id) !== h) {
      await writeSafe(path.join(this.root, `${p.id}.contrechamp`), s); const l = await this.stamps(p.id); if (!l.length || now - l[0] >= 60e3) { await writeSafe(path.join(d, `${now}.contrechamp`), s); const k = thin([...l, now], now); for (const t of l) if (!k.has(t)) await fs.promises.rm(path.join(d, `${t}.contrechamp`), { force: true }) } this.last.set(p.id, h)
    }
    await writeSafe(path.join(this.root, 'dernier.json'), JSON.stringify({ id: p.id, file, at: now })); if (file) await this.link(file, p.id); return { at: now }
  }
  private async stamps(id: string) { const l = await fs.promises.readdir(this.dir(id)).catch(() => [] as string[]); return l.map(f => +(/^(\d+)\.contrechamp$/.exec(f)?.[1] ?? 0)).filter(Boolean).sort((a, b) => b - a) }
  /** Se souvient du projet que porte un fichier : quand le fichier est illisible, il ne peut plus le dire. */
  private async link(file: string, id: string) { const f = path.join(this.root, 'fichiers.json'); const m = await this.files(); if (m[file] === id) return; m[file] = id; await writeSafe(f, JSON.stringify(Object.fromEntries(Object.entries(m).slice(-400)))) }
  private async files(): Promise<Record<string, string>> { try { return JSON.parse(await fs.promises.readFile(path.join(this.root, 'fichiers.json'), 'utf8')) } catch { return {} } }
  async list(id: string): Promise<Copy[]> {
    const d = this.dir(id), out: Copy[] = [], now = this.where(id), at = (await fs.promises.stat(now).catch(() => null))?.mtimeMs, l: [string, number, string][] = (await this.stamps(id)).map(t => [`${id}/${t}`, t, path.join(d, `${t}.contrechamp`)]); if (at && !(l[0]?.[1] >= at - 1500)) l.unshift([id, at, now])
    for (const [k, t, f] of l) { try { const s = await fs.promises.readFile(f, 'utf8'), p = JSON.parse(s) as Project; out.push({ id: k, at: t, name: p.name, media: Object.keys(p.media).length, clips: Object.keys(p.timelines[p.active]?.clips ?? {}).length, bytes: s.length, path: f }) } catch { /* copie illisible : ignorée */ } } return out
  }
  /** Dernier état de chaque projet gardé, du plus récent au plus ancien. */
  async projects(): Promise<(Copy & { file?: string })[]> {
    const back = Object.fromEntries(Object.entries(await this.files()).map(([f, i]) => [i, f])), out: (Copy & { file?: string })[] = []
    for (const f of await fs.promises.readdir(this.root).catch(() => [] as string[])) { const id = /^([\w-]+)\.contrechamp$/.exec(f)?.[1]; if (!id) continue; const x = path.join(this.root, f); try { const s = await fs.promises.readFile(x, 'utf8'), p = JSON.parse(s) as Project, st = await fs.promises.stat(x), n = Object.keys(p.media).length, c = Object.keys(p.timelines[p.active]?.clips ?? {}).length; if (n || c) out.push({ id, at: st.mtimeMs, name: p.name, media: n, clips: c, bytes: s.length, path: x, file: back[id] }) } catch { /* illisible */ } }
    return out.sort((a, b) => b.at - a.at).slice(0, 60)
  }
  /** Chemin d'une copie désignée par « projet/date » ou « projet ». */
  where(id: string) { const [a, b] = id.split('/'); safeId(a); if (b && !/^\d+$/.test(b)) throw new Error('Copie inconnue.'); return b ? path.join(this.root, a, `${b}.contrechamp`) : path.join(this.root, `${a}.contrechamp`) }
  /** Copie saine la plus récente du projet que portait un fichier abîmé. */
  async rescue(file: string): Promise<{ at: number; read: Healed } | null> { const id = (await this.files())[file]; if (!id) return null; for (const f of [this.where(id), ...(await this.stamps(id)).map(t => this.where(`${id}/${t}`))]) try { const r = heal(JSON.parse(await fs.promises.readFile(f, 'utf8'))); return { at: (await fs.promises.stat(f)).mtimeMs, read: r } } catch { /* copie suivante */ } return null }
  async last_(): Promise<{ id: string; file: string | null; at: number } | null> { try { return JSON.parse(await fs.promises.readFile(path.join(this.root, 'dernier.json'), 'utf8')) } catch { return null } }
}
/** Lit un projet, le remet d'aplomb, ou rend la dernière copie saine s'il est abîmé. Le fichier abîmé n'est jamais touché. */
export async function readProject(f: string, v: Vault): Promise<Healed & { rescued?: { at: number } }> {
  let raw: string; try { raw = await fs.promises.readFile(f, 'utf8') } catch (e: any) { throw new Error(e.code === 'ENOENT' ? `« ${path.basename(f)} » est introuvable.` : `« ${path.basename(f)} » n’a pas pu être lu : ${e.message}`) }
  let data: any; try { data = JSON.parse(raw) } catch { const r = await v.rescue(f); if (r) return { ...r.read, rescued: { at: r.at } }; throw new Error(`« ${path.basename(f)} » est abîmé (${raw.length ? 'fichier incomplet' : 'fichier vide'}), et aucune copie de secours n’existe sur cet ordinateur.`) }
  return heal(data)
}
