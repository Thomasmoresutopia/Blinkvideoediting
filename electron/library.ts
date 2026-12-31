// Index des vidéos, sons et images de l'ordinateur. SQLite garde tout sur disque ; la recherche se fait en mémoire.
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { paced, type Wish } from '../src/core/ask'
import { KINDS, terms, TextIndex, Top, type FileKind, type Filters, type Found, type Hit, type Moment, type Query, type Where } from '../src/core/search'
import { packRow, vectorOf, Vectors } from '../src/core/vectors'
import { kindOf, type Card } from './meta'

/** Dossiers sans intérêt pour un monteur, ou qui déclencheraient une demande d'accès du système. */
const SKIP = /^(node_modules|\$recycle\.bin|system volume information|windows|program files( \(x86\))?|programdata|appdata|library|__pycache__|venv|lost\+found|proc|sys|dev|snap)$|\.(app|photoslibrary|framework|bundle|xcodeproj)$/i
/** Certains disques réseau annoncent toujours zéro bloc : l'indice ne vaut que là où un service en ligne range ses fichiers. */
const CLOUD = (p: string) => p.startsWith(os.homedir()) || /onedrive|icloud|dropbox|google ?drive|cloudstorage|nextcloud/i.test(p)
export const PARTS = ['image', 'sound', 'speech'] as const; export type PartName = (typeof PARTS)[number]
const TODO = 0, DONE = 1, NONE = 2, LAG = 1.2
const wide = <T extends Float64Array | Float32Array | Int32Array | Uint8Array | Uint16Array>(x: T, n: number): T => { const y = new (x.constructor as any)(n); y.set(x); return y }
export interface Entry { id: number; path: string; kind: FileKind; duration: number; size: number; mtime: number; codec: string; audio: boolean }

export class Library {
  db: DatabaseSync; n = 0; count = 0; private cap = 1024
  // Une colonne par propriété : balayer un million de fiches ne crée aucun objet.
  name: string[] = []; dir = new Int32Array(1024); kind = new Uint8Array(1024); size = new Float64Array(1024); mtime = new Float64Array(1024); date = new Float64Array(1024); dur = new Float32Array(1024); w = new Uint16Array(1024); h = new Uint16Array(1024); fps = new Float32Array(1024); row = new Int32Array(1024); live = new Uint8Array(1024); away = new Uint8Array(1024); card = new Uint8Array(1024); audio = new Uint8Array(1024)
  state = { image: new Uint8Array(1024), sound: new Uint8Array(1024), speech: new Uint8Array(1024) }
  dirs: string[] = []; private dirId = new Map<string, number>(); private byPath = new Map<string, number>(); private tags = new Map<number, string>(); private codec = new Map<number, string>()
  text = new TextIndex(); seen = new Vectors(); heard = new Vectors(); /** Sens des paroles, par passage. */ sense = new Vectors(); private read = new Set<number>(); /** Allure et force des musiques. */ tones = new Map<number, { bpm: number; sure: number; force: number }>(); said = new TextIndex(); private line: { id: number; t: number; to: number; s: string }[] = []
  private q: Record<string, StatementSync> = {}; private gone = new Set<number>(); private mute = new Set<number>()
  constructor(file: string) {
    this.db = new DatabaseSync(file); this.db.exec(`pragma journal_mode=wal; pragma synchronous=normal; pragma temp_store=memory; pragma foreign_keys=off;
      create table if not exists file(id integer primary key, path text unique not null, kind int, size int, mtime real, date real, dur real, w int, h int, fps real, audio int, codec text, tags text, card int default 0, image int default 0, sound int default 0, speech int default 0);
      create table if not exists moment(file int, part int, t real, to_ real, vec blob); create index if not exists moment_file on moment(file);
      create table if not exists line(file int, t real, to_ real, s text); create index if not exists line_file on line(file); create table if not exists tone(file integer primary key, bpm real, sure real, force real); create table if not exists meta(k text primary key, v text)`)
    const p = (k: string, s: string) => { this.q[k] = this.db.prepare(s) }
    p('add', 'insert into file(path,kind,size,mtime,date) values(?,?,?,?,?)'); p('del', 'delete from file where id=?'); p('delM', 'delete from moment where file=?'); p('delMP', 'delete from moment where file=? and part=?'); p('delL', 'delete from line where file=?'); p('delT', 'delete from tone where file=?'); p('addT', 'insert or replace into tone values(?,?,?,?)'); p('move', 'update file set path=? where id=?'); p('fresh', 'update file set size=?,mtime=?,date=?,card=0,image=0,sound=0,speech=0 where id=?')
    p('card', 'update file set date=?,dur=?,w=?,h=?,fps=?,audio=?,codec=?,tags=?,card=1,image=?,sound=?,speech=? where id=?'); p('addM', 'insert into moment values(?,?,?,?,?)'); p('addL', 'insert into line values(?,?,?,?)'); for (const k of PARTS) p('st' + k, `update file set ${k}=? where id=?`)
    this.load()
  }
  getMeta(k: string) { return (this.db.prepare('select v from meta where k=?').get(k) as any)?.v as string | undefined }
  setMeta(k: string, v: string) { this.db.prepare('insert or replace into meta values(?,?)').run(k, v) }
  tx<T>(f: () => T): T { this.db.exec('begin'); try { const r = f(); this.db.exec('commit'); return r } catch (e) { this.db.exec('rollback'); throw e } }
  close() { this.db.close() }
  private load() {
    for (const r of this.db.prepare('select * from file').iterate() as Iterable<any>) {
      this.put(r.id, r.path, r.kind, r.size, r.mtime, r.date); this.dur[r.id] = r.dur ?? 0; this.w[r.id] = r.w ?? 0; this.h[r.id] = r.h ?? 0; this.fps[r.id] = r.fps ?? 0; this.audio[r.id] = r.audio ?? 0; this.card[r.id] = r.card; for (const k of PARTS) this.state[k][r.id] = r[k]; if (r.tags) this.tags.set(r.id, r.tags); if (r.codec) this.codec.set(r.id, r.codec); this.index(r.id)
    }
    const n = (this.db.prepare('select part, count(*) c from moment group by part').all() as any[]); for (const x of n) this.bank(x.part).reserve(x.c)
    for (const m of this.db.prepare('select * from moment order by file, t').iterate() as Iterable<any>) if (this.live[m.file]) { this.bank(m.part).add(m.file, m.t, m.to_, m.vec); if (m.part === 2) this.read.add(m.file) }
    for (const t of this.db.prepare('select * from tone').iterate() as Iterable<any>) if (this.live[t.file]) this.tones.set(t.file, { bpm: t.bpm, sure: t.sure, force: t.force })
    for (const l of this.db.prepare('select * from line order by file, t').iterate() as Iterable<any>) if (this.live[l.file]) this.say(l.file, l.t, l.to_, l.s)
  }
  private bank(part: number) { return part === 2 ? this.sense : part ? this.heard : this.seen }
  private grow(n: number) { if (n < this.cap) return; this.cap = Math.max(n + 1, this.cap * 2); for (const k of ['dir', 'kind', 'size', 'mtime', 'date', 'dur', 'w', 'h', 'fps', 'row', 'live', 'away', 'card', 'audio'] as const) (this as any)[k] = wide(this[k] as any, this.cap); for (const k of PARTS) this.state[k] = wide(this.state[k], this.cap) }
  private put(id: number, p: string, kind: number, size: number, mtime: number, date: number) {
    this.grow(id); this.n = Math.max(this.n, id + 1); const d = path.dirname(p); let k = this.dirId.get(d); if (k === undefined) { k = this.dirs.push(d) - 1; this.dirId.set(d, k) }
    this.name[id] = path.basename(p); this.dir[id] = k; this.kind[id] = kind; this.size[id] = size; this.mtime[id] = mtime; this.date[id] = date; if (!this.live[id]) this.count++; this.live[id] = 1; this.away[id] = 0; this.byPath.set(p, id)
  }
  /** Le nom prime ; les trois derniers dossiers et les étiquettes du fichier servent aussi. */
  private index(id: number) { this.row[id] = this.text.add(id, this.name[id], this.dirs[this.dir[id]].split(/[\\/]/).slice(-3).join('/') + ' ' + (this.tags.get(id) ?? '')) }
  private say(id: number, t: number, to: number, s: string) { this.said.add(this.line.push({ id, t, to, s }) - 1, s) }
  private hush(ids: Set<number>) { for (let r = 0; r < this.said.rows; r++) { const l = this.said.ref[r]; if (l >= 0 && ids.has(this.line[l].id)) this.said.kill(r) } }
  path(id: number) { return path.join(this.dirs[this.dir[id]], this.name[id]) }
  find(p: string) { return this.byPath.get(p) }
  under(root: string): number[] { const pre = root.endsWith(path.sep) ? root : root + path.sep, hit = this.dirs.map(d => d === root || d.startsWith(pre)), out: number[] = []; for (let i = 0; i < this.n; i++) if (this.live[i] && hit[this.dir[i]]) out.push(i); return out }
  /** Nombre de fichiers sous chaque racine. */
  countUnder(roots: string[]) { const pre = roots.map(r => r.endsWith(path.sep) ? r : r + path.sep), at = this.dirs.map(d => roots.map((r, k) => k).filter(k => d === roots[k] || d.startsWith(pre[k]))), n = roots.map(() => 0); for (let i = 0; i < this.n; i++) if (this.live[i]) for (const k of at[this.dir[i]]) n[k]++; return n }
  /** Ajoute ou met à jour ; renvoie vrai si le fichier a changé. */
  upsert(p: string, size: number, mtime: number): boolean {
    const id = this.byPath.get(p), away = (id !== undefined && this.away[id]) || 0; if (id !== undefined) { this.away[id] = 0; if (this.size[id] === size && Math.abs(this.mtime[id] - mtime) < LAG) return !!away; this.q.fresh.run(size, mtime, mtime, id); this.wipe(id, true); this.size[id] = size; this.mtime[id] = this.date[id] = mtime; this.card[id] = 0; for (const k of PARTS) this.state[k][id] = TODO; return true }
    const k = kindOf(p); if (!k) return false; const r = this.q.add.run(p, KINDS.indexOf(k), size, mtime, mtime), n = Number(r.lastInsertRowid); this.put(n, p, KINDS.indexOf(k), size, mtime, mtime); this.dur[n] = this.w[n] = this.h[n] = this.fps[n] = this.card[n] = this.audio[n] = 0; for (const s of PARTS) this.state[s][n] = TODO; this.index(n); return true
  }
  private wipe(id: number, keepFile = false) { this.q.delM.run(id); this.q.delL.run(id); if (this.tones.delete(id)) this.q.delT.run(id); if (this.state.image[id] === DONE || this.state.sound[id] === DONE) this.gone.add(id); if (this.state.speech[id] === DONE) this.mute.add(id); this.tags.delete(id); this.codec.delete(id); if (keepFile) { this.text.kill(this.row[id]); this.index(id) } }
  remove(ids: Iterable<number>) { for (const id of ids) { if (!this.live[id]) continue; this.wipe(id); this.q.del.run(id); this.text.kill(this.row[id]); this.byPath.delete(this.path(id)); this.live[id] = 0; this.count--; this.name[id] = '' } this.tidy() }
  /** Fichier déplacé ou renommé : l'analyse déjà faite le suit. */
  move(id: number, p: string) { this.q.move.run(p, id); this.byPath.delete(this.path(id)); this.text.kill(this.row[id]); this.put(id, p, this.kind[id], this.size[id], this.mtime[id], this.date[id]); this.index(id) }
  tidy() { if (this.gone.size) { this.seen.forget(this.gone); this.heard.forget(this.gone); this.gone.clear() } if (this.mute.size) { this.hush(this.mute); this.sense.forget(this.mute); for (const i of this.mute) this.read.delete(i); this.mute.clear() } if (this.text.dead > 500 && this.text.dead > this.text.rows / 4) this.text.pack((id, r) => { this.row[id] = r }); if (this.said.dead > 500 && this.said.dead > this.said.rows / 4) this.said.pack(() => {}) }
  /** Parcourt un dossier. Un dossier illisible ou débranché garde ses fiches. */
  async scan(root: string, o: { stop: () => boolean; onDir?: (d: string) => void; skip?: string[] } = { stop: () => false }): Promise<number> {
    let changed = 0; const known = new Set(this.under(root)), blind: string[] = []; try { if (!(await fs.promises.stat(root)).isDirectory()) throw 0; await fs.promises.readdir(root) } catch { for (const i of known) this.away[i] = 1; return known.size }
    const fresh: { p: string; size: number; mtime: number; away: boolean }[] = [], flush = () => { const b = fresh.splice(0); if (b.length) this.tx(() => { for (const f of b) if (this.upsert(f.p, f.size, f.mtime)) changed++; else if (f.away !== !!this.away[this.byPath.get(f.p)!]) changed++ }); for (const f of b) { const i = this.byPath.get(f.p); if (i !== undefined) this.away[i] = f.away ? 1 : 0 } }
    const stack = [root], added: string[] = [], maybe = new Map<string, { p: string; size: number; mtime: number; away: boolean }>(); let busy = 0
    await new Promise<void>((ok, no) => {
      const next = () => { if (o.stop()) stack.length = 0; if (!stack.length && !busy) return ok(); while (busy < 24 && stack.length) { busy++; one(stack.pop()!).then(() => { busy--; next() }, no) } }
      const one = async (d: string) => {
        let list: fs.Dirent[]; try { list = await fs.promises.readdir(d, { withFileTypes: true }) } catch { blind.push(d); return } o.onDir?.(d)
        await Promise.all(list.map(async e => {
          if (e.name.startsWith('.')) return; const p = path.join(d, e.name); if (e.isDirectory()) { if (!SKIP.test(e.name) && !o.skip?.includes(p)) stack.push(p); return } if (!e.isFile() || !kindOf(e.name)) return
          let s; try { s = await fs.promises.stat(p) } catch { return } if (!s.size || /\.m?ts$/i.test(e.name) && s.size < 1e6) return
          // Zéro bloc sur le disque : le fichier est resté dans le nuage, l'ouvrir le téléchargerait.
          const f = { p, size: s.size, mtime: s.mtimeMs, away: s.blocks === 0 && s.size > 4096 && CLOUD(p) }, i = this.byPath.get(p); if (i !== undefined) { known.delete(i); fresh.push(f) } else { maybe.set(p, f); added.push(p) }
        })); if (fresh.length > 2000) flush()
        // Premier parcours : les fichiers deviennent cherchables au fil de l'eau.
        if (!known.size && maybe.size > 500) { fresh.push(...maybe.values()); maybe.clear(); flush() }
      }; next()
    }); if (o.stop()) { fresh.push(...maybe.values()); flush(); return changed }
    const inBlind = (p: string) => blind.some(b => p.startsWith(b + path.sep)), lost = [...known].filter(i => !inBlind(this.path(i))), bySig = new Map(lost.map(i => [`${this.size[i]}:${Math.round(this.mtime[i])}:${this.kind[i]}`, i]))
    for (const f of maybe.values()) { const k = `${f.size}:${Math.round(f.mtime)}:${KINDS.indexOf(kindOf(f.p)!)}`, i = bySig.get(k); if (i !== undefined) { this.move(i, f.p); known.delete(i); bySig.delete(k); changed++ } else fresh.push(f) } flush()
    const dead = lost.filter(i => known.has(i)); if (dead.length) this.tx(() => this.remove(dead)); this.tidy(); return changed + dead.length
  }
  /** Un événement du système : le chemin a pu apparaître, changer ou disparaître. */
  async touch(p: string, stop: () => boolean, skip: string[] = []): Promise<number> {
    if (p.split(/[\\/]/).some(x => x.startsWith('.') && x.length > 1 || SKIP.test(x))) return 0; let s; try { s = await fs.promises.stat(p) } catch { const i = this.byPath.get(p), ids = i !== undefined ? [i] : this.under(p); if (ids.length) this.tx(() => this.remove(ids)); return ids.length }
    if (s.isDirectory()) return this.scan(p, { stop, skip }); if (!kindOf(p) || !s.size || /\.m?ts$/i.test(p) && s.size < 1e6) return 0; return +this.upsert(p, s.size, s.mtimeMs)
  }
  // ——— Fiches et contenu
  /** Prochains fichiers à traiter, les plus récents d'abord. */
  todo(what: 'card' | PartName, max: number, first?: Set<string>): Entry[] {
    const st = what === 'card' ? this.card : this.state[what], lead = new Set([...first ?? []].map(p => this.byPath.get(p))), top = new Top(max), now = Date.now(); for (let i = 0; i < this.n; i++) if (this.live[i] && !this.away[i] && st[i] === TODO && (what === 'card' || this.card[i] === DONE) && now - this.mtime[i] > 4000) top.add(i, this.mtime[i] + (lead.has(i) ? 1e15 : 0)); return top.list().map(([i]) => this.entry(i))
  }
  entry(i: number): Entry { return { id: i, path: this.path(i), kind: KINDS[this.kind[i]], duration: this.dur[i], size: this.size[i], mtime: this.mtime[i], codec: this.codec.get(i) ?? '', audio: !!this.audio[i] } }
  describe(e: Entry, c: Card | null) {
    const i = e.id; if (!this.live[i] || this.path(i) !== e.path || this.mtime[i] !== e.mtime) return
    const st = !c ? [NONE, NONE, NONE] : [e.kind === 'audio' ? NONE : TODO, c.audio && e.kind !== 'image' ? TODO : NONE, c.audio && e.kind !== 'image' ? TODO : NONE], date = c?.date || e.mtime
    this.q.card.run(date, c?.duration ?? 0, c?.width ?? 0, c?.height ?? 0, c?.fps ?? 0, +!!c?.audio, c?.codec ?? '', c?.tags ?? '', st[0], st[1], st[2], i); this.date[i] = date; this.dur[i] = c?.duration ?? 0; this.w[i] = Math.min(65535, c?.width ?? 0); this.h[i] = Math.min(65535, c?.height ?? 0); this.fps[i] = c?.fps ?? 0; this.audio[i] = +!!c?.audio; this.card[i] = DONE; PARTS.forEach((k, n) => { this.state[k][i] = st[n] }); if (c?.codec) this.codec.set(i, c.codec); if (c?.tags) { this.tags.set(i, c.tags); this.text.kill(this.row[i]); this.index(i) }
  }
  private stale(e: Entry) { return !this.live[e.id] || this.mtime[e.id] !== e.mtime || this.path(e.id) !== e.path }
  learn(part: 'image' | 'sound', e: Entry, m: { t: number; to: number; v: Float32Array }[] | null) {
    if (this.stale(e)) return; if (this.gone.has(e.id)) this.tidy(); const V = part === 'image' ? this.seen : this.heard, p = part === 'image' ? 0 : 1; if (this.state[part][e.id] === DONE) { V.forget(new Set([e.id])); this.q.delMP.run(e.id, p) }
    this.tx(() => { for (const x of m ?? []) { const b = packRow(x.v); this.q.addM.run(e.id, p, x.t, x.to, b); V.add(e.id, x.t, x.to, b) } this.q['st' + part].run(m ? DONE : NONE, e.id) }); this.state[part][e.id] = m ? DONE : NONE
  }
  speech(e: Entry, lines: { t: number; to: number; s: string }[] | null) { if (this.stale(e)) return; if (this.mute.has(e.id)) this.tidy(); if (this.state.speech[e.id] === DONE) { const x = new Set([e.id]); this.hush(x); this.sense.forget(x); this.read.delete(e.id) } this.tx(() => { this.q.delMP.run(e.id, 2); this.q.delL.run(e.id); for (const l of lines ?? []) { this.q.addL.run(e.id, l.t, l.to, l.s); this.say(e.id, l.t, l.to, l.s) } this.q.stspeech.run(lines ? DONE : NONE, e.id) }); this.state.speech[e.id] = lines ? DONE : NONE }
  /** Musiques entendues dont l'allure n'est pas encore mesurée. */
  untoned(max: number): Entry[] { const top = new Top(max); for (let i = 0; i < this.n; i++) if (this.live[i] && !this.away[i] && this.kind[i] === 1 && this.dur[i] >= 8 && this.state.sound[i] === DONE && !this.tones.has(i)) top.add(i, this.mtime[i]); return top.list().map(([i]) => this.entry(i)) }
  pitch(e: Entry, t: { bpm: number; sure: number; force: number } | null) { if (this.stale(e)) return; const x = t ?? { bpm: 0, sure: 0, force: 0 }; this.q.addT.run(e.id, x.bpm, x.sure, x.force); this.tones.set(e.id, x) }
  /** Ce que la mesure ajoute à une demande de musique : allure demandée, calme ou énergie. Rien si la musique n'est pas mesurée. */
  private suits(i: number, w: Partial<Wish>): number | null {
    const t = this.tones.get(i); if (w.bpm) { const k = t && t.sure > 0.15 ? paced(t.bpm, w.bpm) : 0; if (k < 0.3) return null; return k * 0.05 } if (!t?.bpm && !t?.force) return 0
    const up = (w.pace === 'rapide' ? 1 : w.pace === 'lent' ? -1 : 0) + (w.force === 'fort' ? 1 : w.force === 'calme' ? -1 : 0); return up ? Math.max(-0.07, Math.min(0.07, 0.05 * Math.sign(up) * (t.force + (up < 0 ? 0.2 : 0)))) : 0
  }
  /** Musiques d'une allure ou d'une force données, sans autre description. */
  byTone(q: Query, w: Partial<Wish>): Found { const t0 = performance.now(), ok = this.pass(q), r = this.sorted(null, add => { for (const i of this.tones.keys()) { if (!ok(i)) continue; const s = this.suits(i, w); if (s !== null && s > 0) add(i, s) } }, q, q.limit ?? 60); return { where: 'sound', hits: r.list.map(([i, s]) => this.hit(i, s)), total: r.total, ms: performance.now() - t0 } }
  /** Fichiers transcrits dont le sens n'est pas encore calculé, les plus récents d'abord. */
  unread(max: number): number[] { const top = new Top(max); for (let i = 0; i < this.n; i++) if (this.live[i] && this.state.speech[i] === DONE && !this.read.has(i)) top.add(i, this.mtime[i]); return top.list().map(([i]) => i) }
  /** Répliques réunies en passages d'une quarantaine de mots, coupés aux silences. */
  passages(id: number): { t: number; to: number; s: string }[] {
    const out: { t: number; to: number; s: string }[] = []; let words = 0; for (const l of this.db.prepare('select t, to_, s from line where file=? order by t').iterate(id) as Iterable<any>) { const n = l.s.split(/\s+/).length, p = out[out.length - 1]; if (p && words + n <= 40 && l.t - p.to < 1.5 && l.to_ - p.t < 25) { p.s += ' ' + l.s; p.to = l.to_; words += n } else { out.push({ t: l.t, to: l.to_, s: l.s }); words = n } } return out
  }
  mean(id: number, m: { t: number; to: number; v: Float32Array }[]) { if (!this.live[id] || this.state.speech[id] !== DONE || this.read.has(id)) return; this.tx(() => { for (const x of m) { const b = packRow(x.v); this.q.addM.run(id, 2, x.t, x.to, b); this.sense.add(id, x.t, x.to, b) } }); this.read.add(id) }
  /** Repart de zéro pour une partie, quand le modèle change. */
  forgetPart(part: PartName | 'sense') { if (part === 'sense' || part === 'speech') { this.db.exec('delete from moment where part=2'); this.sense = new Vectors(); this.read.clear(); if (part === 'sense') return } this.db.exec(part === 'speech' ? 'delete from line' : `delete from moment where part=${part === 'image' ? 0 : 1}`); this.db.exec(`update file set ${part}=0 where ${part}=1`); for (let i = 0; i < this.n; i++) if (this.state[part][i] === DONE) this.state[part][i] = TODO; if (part === 'image') this.seen = new Vectors(); if (part === 'sound') this.heard = new Vectors(); if (part === 'speech') { this.said = new TextIndex(); this.line = [] } }
  tally() { const kinds = [0, 0, 0], done = { image: 0, sound: 0, speech: 0 }, total = { image: 0, sound: 0, speech: 0 }; let cards = 0, bytes = 0; for (let i = 0; i < this.n; i++) { if (!this.live[i]) continue; kinds[this.kind[i]]++; bytes += this.size[i]; if (this.card[i]) cards++; for (const k of PARTS) if (this.card[i] ? this.state[k][i] !== NONE : k === 'image' ? this.kind[i] !== 1 : this.kind[i] !== 2) { total[k]++; if (this.state[k][i] === DONE) done[k]++ } } return { kinds: { video: kinds[0], audio: kinds[1], image: kinds[2] }, done, total, cards, bytes } }

  // ——— Recherche
  private pass(f: Filters): (i: number) => boolean {
    const kinds = f.kind?.length ? KINDS.map(k => f.kind!.includes(k)) : null, dirs = f.folder ? (() => { const r = path.resolve(f.folder!), pre = r.endsWith(path.sep) ? r : r + path.sep; return this.dirs.map(d => d === r || d.startsWith(pre)) })() : null, { min_duration: a, max_duration: b, min_height: mh, shape, after, before } = f
    return i => !!this.live[i] && (!kinds || kinds[this.kind[i]]) && (!dirs || dirs[this.dir[i]]) && (a === undefined || this.dur[i] >= a) && (b === undefined || this.dur[i] > 0 && this.dur[i] <= b) && (mh === undefined || Math.min(this.w[i], this.h[i]) >= mh) && (after === undefined || this.date[i] >= after) && (before === undefined || this.date[i] < before)
      && (!shape || this.w[i] > 0 && (shape === 'horizontal' ? this.w[i] > this.h[i] * 1.05 : shape === 'vertical' ? this.h[i] > this.w[i] * 1.05 : Math.abs(this.w[i] / this.h[i] - 1) <= 0.05))
  }
  private hit(i: number, score: number, moments?: Moment[]): Hit { return { id: i, path: this.path(i), name: this.name[i], dir: this.dirs[this.dir[i]], kind: KINDS[this.kind[i]], size: this.size[i], mtime: this.mtime[i], date: this.date[i], duration: this.dur[i], width: this.w[i], height: this.h[i], fps: this.fps[i], away: !!this.away[i] || undefined, bpm: this.kind[i] === 1 && (this.tones.get(i)?.sure ?? 0) > 0.3 ? Math.round(this.tones.get(i)!.bpm) : undefined, score, moments } }
  private key(sort: Query['sort']): ((i: number) => number) | null { return sort === 'recent' ? i => this.date[i] : sort === 'duration' ? i => this.dur[i] : sort === 'size' ? i => this.size[i] : null }
  private sorted(ids: Map<number, number> | null, all: (add: (i: number, s: number) => void) => void, q: Query, limit: number): { list: [number, number][]; total: number } {
    if (q.sort === 'name') { const x: [number, number][] = []; all((i, s) => x.push([i, s])); const c = new Intl.Collator('fr', { numeric: true }); return { list: x.sort((a, b) => c.compare(this.name[a[0]], this.name[b[0]])).slice(0, limit), total: x.length } }
    void ids; const top = new Top(limit), k = this.key(q.sort); all((i, s) => top.add(i, k ? k(i) : s)); return { list: top.list(), total: top.total }
  }
  byName(q: Query): Found {
    const t0 = performance.now(), T = terms(q.q), ok = this.pass(q), limit = q.limit ?? 60, now = Date.now(), run = (T: { all: string[]; not: string[] }) => this.sorted(null, add => this.text.scan(T, (i, s) => { if (ok(i)) add(i, s + (T.all.length ? 0.9 / (1 + (now - this.date[i]) / 2.6e9) : this.date[i] / 1e13)) }), q, limit)
    let r = run(T), corrected: string | undefined
    if (!r.total && T.all.length && this.text.rows) { const all = T.all.map(t => { let any = false; this.text.scan({ all: [t], not: [] }, () => { any = true }); return any ? [t] : this.text.close(t) }); if (all.every(a => a.length)) for (let k = 0; k < 3 && !r.total; k++) { const all2 = all.map(a => a[Math.min(k, a.length - 1)]); r = run({ all: all2, not: T.not }); if (r.total) corrected = all2.join(' ') } }
    return { where: 'name', hits: r.list.map(([i, s]) => this.hit(i, s)), total: r.total, corrected, ms: performance.now() - t0 }
  }
  /** `v` : le sens de la demande. Les répliques qui contiennent les mots passent devant. */
  bySpeech(q: Query, v?: Float32Array): Found {
    const t0 = performance.now(), T = terms(q.q), ok = this.pass(q), by = new Map<number, Moment[]>(); if (T.all.length) this.said.scan(T, (l, s) => { const x = this.line[l]; if (!ok(x.id)) return; const m = by.get(x.id), y = { t: x.t, to: x.to, score: s, text: x.s }; if (m) m.push(y); else by.set(x.id, [y]) })
    if (v && this.sense.n) {
      // Ces ressemblances se tassent toutes entre 0,75 et 0,92 : ce qui compte est de sortir nettement du lot.
      const S = this.sense, sc = new Float32Array(S.n), top = new Top(30); let a = 0, b = 0; S.search(v, (k, s) => { sc[k] = s; a += s; b += s * s }); a /= S.n; const sd = Math.sqrt(Math.max(1e-9, b / S.n - a * a)), cut = Math.max(0.8, a + (S.n < 30 ? 0.8 : 2) * sd); for (let k = 0; k < S.n; k++) if (sc[k] >= cut && ok(S.ref[k])) top.add(k, sc[k])
      for (const [k, s] of top.list()) { const i = S.ref[k], m = by.get(i), t = S.t[k], to = S.to[k]; if (m?.some(x => x.t < to && x.to > t)) continue; const text = (this.db.prepare('select s from line where file=? and t>=? and t<=? order by t').all(i, t - 0.01, to - 0.01) as any[]).map(x => x.s).join(' '), y = { t, to, score: (s - cut) / (1 - cut), text, sense: true }; if (m) m.push(y); else by.set(i, [y]) }
    }
    const r = this.sorted(null, add => { for (const [i, m] of by) add(i, Math.max(...m.map(x => x.score)) + Math.min(1, m.filter(x => !x.sense).length / 20)) }, q, q.limit ?? 60); return { where: 'speech', hits: r.list.map(([i, s]) => this.hit(i, s, by.get(i)!.sort((a, b) => +!!a.sense - +!!b.sense || (a.sense ? b.score - a.score : a.t - b.t)).slice(0, 12))), total: r.total, ms: performance.now() - t0, missing: this.said.rows ? undefined : 'empty' }
  }
  /** `floor` : ressemblance minimale ; `slack` : écart toléré avec le meilleur résultat. */
  byVector(where: 'image' | 'sound', v: Float32Array, q: Query, floor: number, slack: number, not?: number, w?: Partial<Wish>): Found {
    const t0 = performance.now(), V = where === 'image' ? this.seen : this.heard, ok = this.pass(q), best = new Map<number, number>(), sc = new Float32Array(V.n); let max = -1
    V.search(v, (k, s) => { sc[k] = s; if (s < floor) return; const i = V.ref[k]; if (s > max && i !== not && ok(i)) max = s }); const cut = Math.max(floor, max - slack), many = new Map<number, Moment[]>()
    for (let k = 0; k < V.n; k++) { if (sc[k] < cut) continue; const i = V.ref[k]; if (i === not || !best.has(i) && !ok(i)) continue; best.set(i, Math.max(best.get(i) ?? -1, sc[k])); const m = many.get(i), x = { t: V.t[k], to: V.to[k], score: sc[k] }; if (m) m.push(x); else many.set(i, [x]) }
    // Une musique se juge sur toute sa longueur, pas sur sa meilleure minute ; l'allure et la force mesurées départagent.
    if (w) { const sum = new Map<number, [number, number]>(); for (let k = 0; k < V.n; k++) { const i = V.ref[k]; if (!best.has(i)) continue; const d = Math.max(1, V.to[k] - V.t[k]), x = sum.get(i) ?? [0, 0]; x[0] += sc[k] * d; x[1] += d; sum.set(i, x) } for (const [i, [s, d]] of sum) { const more = this.suits(i, w); if (more === null) best.delete(i); else best.set(i, s / d + more) } }
    const r = this.sorted(null, add => { for (const [i, s] of best) add(i, s) }, q, q.limit ?? 60); return { where, hits: r.list.map(([i, s]) => this.hit(i, s, many.get(i)!.sort((a, b) => b.score - a.score).slice(0, 8))), total: r.total, ms: performance.now() - t0, missing: V.n ? undefined : 'empty' }
  }
  /** Vecteur déjà connu d'une image ou d'un instant. */
  vectorAt(p: string, t = 0): { v: Float32Array; id: number } | null { const i = this.byPath.get(p); if (i === undefined) return null; const r = this.db.prepare('select vec from moment where file=? and part=0 order by abs(t-?) limit 1').get(i, t) as any; return r ? { v: vectorOf(r.vec), id: i } : null }
}
export type { Where }
