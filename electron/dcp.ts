// Copie cinéma : images JPEG 2000 et son 24 bits rangés dans deux fichiers MXF, avec les listes que lisent les serveurs de salle.
// Normes suivies : SMPTE 429-3 et 429-4 (image), 429-2 et 377-4 (son), 429-7, 429-8, 429-9 et 429-16 (listes).
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const hex = (s: string) => Buffer.from(s.replace(/[^0-9a-f]/g, ''), 'hex')
const id = () => hex(randomUUID())
const u8 = (v: number) => Buffer.from([v]), u16 = (v: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(v); return b }, u32 = (v: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b }, u64 = (v: number) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(v)); return b }
const ratio = (a: number, b: number) => Buffer.concat([u32(a), u32(b)]), utf16 = (s: string) => Buffer.from(s, 'utf16le').swap16()
const list = (l: Buffer[], size = 16) => Buffer.concat([u32(l.length), u32(size), ...l])
const stamp = (d: Date) => Buffer.concat([u16(d.getUTCFullYear()), Buffer.from([d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds() >> 2])])
/** Identifiant de paquet : celui du fichier, derrière un préfixe fixe. Les listes doivent citer exactement le même. */
const umid = (u: Buffer) => Buffer.concat([hex('060a2b340101010501010f2013000000'), u])
const klv = (key: Buffer, v: Buffer) => Buffer.concat([key, u8(0x83), u32(v.length).subarray(1), v])
const set = (kind: string, items: [string, Buffer][]) => klv(hex(`060e2b34025301010d010101010${kind}00`), Buffer.concat(items.flatMap(([t, v]) => [hex(t), u16(v.length), v])))

/** Étiquette courte et nom universel de chaque champ, tels que les attend un lecteur MXF. */
const PRIMER = '0201010101020407010000000000 0202010101020702020101030000 1001010101020601010406090000 1101010101020601010301000000 1102010101020601010302000000 1201010101020702010301040000 1501010101020702010301050000 1502010101020404010102060000 1503010101010404010105000000 1901010101020601010405010000 1902010101020601010405020000 2701010101020601010601000000 3001010101010406010100000000 3002010101010406010200000000 3004010101020601010401020000 3006010101050601010305000000 3201010101020401060100000000 3202010101010401050201000000 3203010101010401050202000000 320c010101010401030104000000 320e010101010401010101000000 3401010101020401050306000000 340601010105040105030b000000 340701010105040105030c000000 3b02010101020702011002040000 3b03010101020601010402010000 3b05010101020301020105000000 3b06010101020601010406040000 3b07010101020301020104000000 3b08010101040601010401080000 3b09010101050102020300000000 3b0a010101050102021002010000 3b0b010101050102021002020000 3c01010101020520070102010000 3c02010101020520070103010000 3c03010101020520070104000000 3c04010101020520070105010000 3c05010101020520070107000000 3c06010101020702011002030000 3c0701010102052007010a000000 3c08010101020520070106010000 3c09010101020520070101000000 3c0a010101010101150200000000 3d01010101040402030304000000 3d02010101040402030104000000 3d03010101050402030101010000 3d07010101050402010104000000 3d09010101050402030305000000 3d0a010101050402030201000000 3d32010101070402010105000000 3f05010101040406020100000000 3f06010101040103040500000000 3f07010101040103040400000000 3f08010101040404040101000000 3f09010101050404040106000000 3f0a010101050404040205000000 3f0b010101050530040600000000 3f0c0101010507020103010a0000 3f0d010101050702020101020000 3f0e010101050404040107000000 4401010101010101151000000000 4402010101010103030201000000 4403010101020601010406050000 4404010101020702011002050000 4405010101020702011001030000 4701010101020601010402030000 4801010101020107010100000000 4802010101020107010201000000 4803010101020601010402040000 4804010101020104010300000000 4b01010101020530040500000000 4b02010101020702010301030000 ffe00101010e0103070106000000 ffe10101010e0103040a00000000 ffe20101010e0103070101000000 ffe30101010e0103070105000000 ffe40101010e0103070103000000 ffe50101010e0103070102000000 ffe60101010d0301010203150000 fff20101010a040106030d000000 fff30101010a040106030c000000 fff40101010a040106030b000000 fff50101010a040106030a000000 fff60101010a0401060309000000 fff70101010a0401060308000000 fff80101010a0401060307000000 fff90101010a0401060306000000 fffa0101010a0401060305000000 fffb0101010a0401060304000000 fffc0101010a0401060303000000 fffd0101010a0401060302000000 fffe0101010a0401060301000000 ffff010101090601010406100000'.split(' ')
const OP = hex('060e2b34040101020d01020110000000'), GENERIC = hex('060e2b34040101030d010301027f0100'), TIMECODE = hex('060e2b34040101010103020101000000')
const PICTURE = { box: hex('060e2b34040101070d010301020c0100'), data: hex('060e2b34040101010103020201000000'), key: hex('060e2b34010201010d01030115010801'), track: 0x15010801, name: 'Picture Track', pack: 'File Package: SMPTE 429-4 frame wrapping of JPEG 2000 codestreams' }
const SOUND = { box: hex('060e2b34040101010d01030102060100'), data: hex('060e2b34040101010103020202000000'), key: hex('060e2b34010201010d01030116010101'), track: 0x16010101, name: 'Sound Track', pack: 'File Package: SMPTE 382M frame wrapping of wave audio' }
/** Le 5.1 du cinéma, dans l'ordre des canaux du fichier. */
export const CHANNELS = [['chL', 'Left'], ['chR', 'Right'], ['chC', 'Center'], ['chLFE', 'LFE'], ['chLs', 'Left Surround'], ['chRs', 'Right Surround']]
const HEADER = 16384, APP = hex('b3a1c06e5d1f4c0e9a7a2c1e5f0d4b71')

/** Taille du codage et réglages, lus dans l'en-tête d'une image JPEG 2000. */
export function j2kHeader(b: Buffer) {
  if (b.readUInt32BE(0) !== 0xff4fff51) throw new Error('Image JPEG 2000 illisible.'); const s = 4 + 2; let cod: Buffer | undefined, qcd: Buffer | undefined
  for (let p = 2; b.readUInt16BE(p) !== 0xff90;) { const m = b.readUInt16BE(p), l = b.readUInt16BE(p + 2), v = b.subarray(p + 4, p + 2 + l); if (m === 0xff52) cod = v; if (m === 0xff5c) qcd = v; p += 2 + l }
  if (!cod || !qcd) throw new Error('Image JPEG 2000 incomplète.'); const n = b.readUInt16BE(s + 34); return { rsize: b.readUInt16BE(s), size: Array.from({ length: 8 }, (_, i) => b.readUInt32BE(s + 2 + i * 4)), n, comps: Buffer.from(b.subarray(s + 36, s + 36 + 3 * n)), cod: Buffer.from(cod), qcd: Buffer.from(qcd) }
}
/** Découpe le flux de l'encodeur en images : chaque morceau annonce sa longueur, on saute de l'un à l'autre jusqu'à la marque de fin. */
export class Frames {
  private b: Buffer = Buffer.alloc(0); private parts: Buffer[] = []; private held = 0; private p = 0
  constructor(private out: (frame: Buffer) => void) {}
  push(d: Buffer) { this.parts.push(d); this.held += d.length; if (this.held + this.b.length < this.p + 12) return; this.b = Buffer.concat([this.b, ...this.parts]); this.parts = []; this.held = 0; while (this.step()); }
  private step(): boolean {
    const b = this.b; if (b.length < this.p + 12) return false
    if (!this.p) { if (b.readUInt16BE(0) !== 0xff4f) throw new Error('Flux JPEG 2000 illisible.'); this.p = 2; return true }
    const m = b.readUInt16BE(this.p)
    if (m === 0xffd9) { this.out(Buffer.from(b.subarray(0, this.p + 2))); this.b = Buffer.from(b.subarray(this.p + 2)); this.p = 0; return this.b.length >= 12 }
    this.p += m === 0xff90 ? b.readUInt32BE(this.p + 6) : 2 + b.readUInt16BE(this.p + 2); return true
  }
  /** La dernière image n'a rien derrière elle : elle attend ici. */
  end() { this.b = Buffer.concat([this.b, ...this.parts]); this.parts = []; if (this.b.length) { if (this.b.readUInt16BE(this.b.length - 2) !== 0xffd9) throw new Error('Dernière image JPEG 2000 incomplète.'); this.out(this.b); this.b = Buffer.alloc(0) } }
}

export interface Spec { kind: 'image' | 'son'; /** Images par seconde, entières. */ fps: number; /** Nombre d'images, connu d'avance : il est écrit en tête. */ frames: number; lang?: string }
/** Un fichier MXF de copie cinéma, écrit au fil de l'eau. */
export class Track {
  readonly id = randomUUID(); private fd: number; private at = HEADER; private n = 0; private index: number[] = []; private w: typeof PICTURE; private foot = 0; private unit = 0
  constructor(readonly file: string, private s: Spec) { this.w = s.kind === 'image' ? PICTURE : SOUND; this.fd = fs.openSync(file, 'w') }
  private partition(kind: string, me: number, prev: number, foot: number, headBytes: number, indexBytes: number, body: boolean) {
    const boxes = [GENERIC, this.w.box].sort(Buffer.compare); return klv(hex(`060e2b34020501010d010201010${kind}00`), Buffer.concat([u16(1), u16(2), u32(1), u64(me), u64(prev), u64(foot), u64(headBytes), u64(indexBytes), u32(indexBytes ? 129 : 0), u64(0), u32(body ? 1 : 0), OP, list(boxes)]))
  }
  private head(first: Buffer) {
    const { fps, frames, lang = 'fr' } = this.s, w = this.w, now = stamp(new Date()), pkg = umid(hex(this.id)), rate = ratio(fps, 1), N = u64(frames), parts: Buffer[] = []
    const add = (kind: string, items: [string, Buffer][], me: Buffer = id()) => { parts.push(set(kind, [['3c0a', me], ...items])); return me }, U = Array.from({ length: 5 }, id), [ident, store, essence, material, source] = U
    const track = (n: number, no: number, name: string, seq: Buffer, me: Buffer) => add('13b', [['4801', u32(n)], ['4804', u32(no)], ['4802', utf16(name)], ['4803', seq], ['4b01', rate], ['4b02', u64(0)]], me)
    const two = (file: boolean) => {
      const [t1, s1, c1, t2, s2, c2] = Array.from({ length: 6 }, id); return { tracks: list([t1, t2]), write: () => {
        track(1, 0, 'Timecode Track', s1, t1); add('10f', [['0201', TIMECODE], ['0202', N], ['1001', list([c1])]], s1); add('114', [['0201', TIMECODE], ['0202', N], ['1502', u16(fps)], ['1501', u64(0)], ['1503', u8(0)]], c1)
        track(2, file ? w.track : 0, w.name, s2, t2); add('10f', [['0201', w.data], ['0202', N], ['1001', list([c2])]], s2); add('111', [['0201', w.data], ['0202', N], ['1201', u64(0)], ['1101', file ? Buffer.alloc(32) : pkg], ['1102', u32(file ? 0 : 2)]], c2)
      } }
    }
    add('12f', [['3b02', now], ['3b05', u16(0x0102)], ['3b07', u32(1)], ['3b08', source], ['3b06', list([ident])], ['3b03', store], ['3b09', OP], ['3b0a', list([w.box])], ['3b0b', list([])]])
    add('130', [['3c09', id()], ['3c01', utf16('Contrechamp')], ['3c02', utf16('Contrechamp')], ['3c03', Buffer.concat([1, 8, 0, 0, 1].map(u16))], ['3c04', utf16('1.8')], ['3c05', APP], ['3c06', now], ['3c07', Buffer.concat([1, 8, 0, 0, 1].map(u16))], ['3c08', utf16(process.platform)]], ident)
    add('118', [['1901', list([source, material])], ['1902', list([essence])]], store); add('123', [['2701', pkg], ['3f06', u32(129)], ['3f07', u32(1)]], essence)
    const m = two(false); add('136', [['4401', umid(id())], ['4402', utf16('Material Package')], ['4405', now], ['4404', now], ['4403', m.tracks]], material); m.write()
    const f = two(true), desc = id(); add('137', [['4401', pkg], ['4402', utf16(w.pack)], ['4405', now], ['4404', now], ['4403', f.tracks], ['4701', desc]], source); f.write()
    const base: [string, Buffer][] = [['3006', u32(2)], ['3001', rate], ['3002', N], ['3004', w.box]]
    if (this.s.kind === 'image') {
      const j = j2kHeader(first), sub = id(), [X, Y] = j.size
      add('129', [['ffff', list([sub])], ...base, ['320c', u8(0)], ['3203', u32(X)], ['3202', u32(Y)], ['320e', ratio(X, Y)], ['3201', hex('060e2b34040101090401020203010103')], ['3406', u32(4095)], ['3407', u32(0)], ['3401', Buffer.alloc(16)]], desc)
      add('15a', [['fffe', u16(j.rsize)], ...j.size.map((v, i): [string, Buffer] => [(0xfffd - i).toString(16), u32(v)]), ['fff5', u16(j.n)], ['fff4', Buffer.concat([u32(j.n), u32(3), j.comps])], ['fff3', j.cod], ['fff2', j.qcd]], sub)
    } else {
      const subs = Array.from({ length: 7 }, id), field = id(), label = (a: string) => hex('060e2b340401010d0302' + a + '00000000')
      add('148', [['ffff', list(subs)], ...base, ['3d03', ratio(48000, 1)], ['3d02', u8(0)], ['3d07', u32(6)], ['3d01', u32(24)], ['3d0a', u16(18)], ['3d09', u32(864000)], ['3d32', hex('060e2b340401010d0402021003020000')]], desc)
      add('16c', [['ffe2', label('0201')], ['ffe3', field], ['ffe5', utf16('sg51')], ['ffe4', utf16('5.1')], ['ffe6', Buffer.from(lang)]], subs[0])
      CHANNELS.forEach(([sym, name], i) => add('16b', [['ffe2', label('010' + (i + 1))], ['ffe3', id()], ['ffe5', utf16(sym)], ['ffe4', utf16(name)], ['ffe1', u32(i + 1)], ['ffe6', Buffer.from(lang)], ['ffe0', field]], subs[i + 1]))
    }
    const primer = klv(hex('060e2b34020501010d01020101050100'), list(PRIMER.map(p => Buffer.concat([hex(p.slice(0, 4)), hex('060e2b34' + p.slice(4))])), 18)), body = Buffer.concat([primer, ...parts]), room = HEADER - 140 - body.length - 20; if (room < 0) throw new Error('En-tête trop grand.')
    return Buffer.concat([this.partition('204', 0, 0, this.foot, HEADER - 140, 0, false), body, klv(hex('060e2b34010101020301021001000000'), Buffer.alloc(room)), this.partition('304', HEADER, 0, 0, 0, 0, true)])
  }
  private write(b: Buffer) { let p = 0; while (p < b.length) p += fs.writeSync(this.fd, b, p, b.length - p, this.at + p); this.at += b.length }
  frame(b: Buffer) { if (!this.n) { this.at = 0; this.write(this.head(b)); this.unit = b.length } this.index.push(this.at - HEADER - 140); this.write(Buffer.concat([this.w.key, u8(0x83), u32(b.length).subarray(1)])); this.write(b); this.n++ }
  /** Ferme le fichier : index, pied, et l'adresse du pied reportée en tête. */
  close() {
    if (this.n !== this.s.frames) { this.drop(); throw new Error(`Copie cinéma incomplète : ${this.n} images sur ${this.s.frames}.`) }
    const foot = this.foot = this.at, SPAN = 5000, cbr = this.s.kind === 'son', segs: Buffer[] = []
    for (let i = 0; i < (cbr ? 1 : this.n); i += SPAN) { const l = this.index.slice(i, i + SPAN); segs.push(klv(hex('060e2b34025301010d01020101100100'), Buffer.concat(([['3c0a', id()], ['3f0b', ratio(this.s.fps, 1)], ['3f0c', u64(i)], ['3f0d', u64(cbr ? this.n : l.length)], ['3f05', u32(cbr ? this.unit + 20 : 0)], ['3f06', u32(129)], ['3f07', u32(1)], ['3f08', u8(0)], ['3f0e', u8(0)], ...(cbr ? [] : [['3f09', list([Buffer.alloc(6)], 6)], ['3f0a', list(l.map(v => Buffer.concat([Buffer.from([0, 0, 0x80]), u64(v)])), 11)]])] as [string, Buffer][]).flatMap(([t, v]) => [hex(t), u16(v.length), v])))) }
    const ix = Buffer.concat(segs); this.write(this.partition('404', foot, HEADER, foot, 0, ix.length, false)); this.write(ix); const rip = Buffer.concat([[0, 0], [1, HEADER], [0, foot]].flatMap(([s, o]) => [u32(s), u64(o)])); this.write(klv(hex('060e2b34020501010d01020101110100'), Buffer.concat([rip, u32(rip.length + 24)])))
    fs.writeSync(this.fd, u64(foot), 0, 8, 20 + 24); fs.fsyncSync(this.fd); fs.closeSync(this.fd); this.fd = -1; return { id: this.id, file: this.file, size: this.at, frames: this.n }
  }
  drop() { if (this.fd >= 0) fs.closeSync(this.fd); this.fd = -1; fs.rmSync(this.file, { force: true }) }
}

// ——— Listes
export const sha1 = async (file: string, prog?: (n: number) => void) => { const h = createHash('sha1'); for await (const b of fs.createReadStream(file, { highWaterMark: 1 << 22 })) { h.update(b as Buffer); prog?.((b as Buffer).length) } return h.digest('base64') }
export interface Copy { title: string; /** Durée, en images. */ frames: number; fps: number; width: number; height: number; active: [number, number]; lang: string }
/** Nom de copie des usages de la profession : film, genre, format, langue, son, date. */
export function copyName(c: Copy, day = new Date()) {
  const plain = c.title.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), t = plain.split(/[^A-Za-z0-9]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join('').slice(0, 14) || 'Film', d = `${day.getFullYear()}${String(day.getMonth() + 1).padStart(2, '0')}${String(day.getDate()).padStart(2, '0')}`, kind = c.frames / c.fps < 3600 ? 'SHR' : 'FTR', wide = c.active[0] / c.active[1]
  return `${t}_${kind}-1${c.fps === 24 ? '' : '-' + c.fps}_${c.height === 858 ? 'S' : 'F'}${Math.abs(wide - c.width / c.height) > 0.03 ? '-' + Math.round(wide * 100) : ''}_${c.lang.slice(0, 2).toUpperCase()}-XX_INT_51_2K_CTCH_${d}_CTCH_SMPTE_OV`
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
type Part = ReturnType<Track['close']> & { hash: string }
/** Écrit la liste de lecture, la liste des fichiers avec leurs empreintes, et la carte du dossier. */
export function lists(dir: string, c: Copy, picture: Part, sound: Part) {
  const now = new Date().toISOString().replace(/\.\d+Z$/, '+00:00'), name = copyName(c), cpl = randomUUID(), pkl = randomUUID(), X = '<?xml version="1.0" encoding="UTF-8"?>\n', by = `<Issuer>Contrechamp</Issuer><Creator>Contrechamp 1.8</Creator>`, urn = (u: string) => `urn:uuid:${u}`, put = (f: string, s: string) => { fs.writeFileSync(path.join(dir, f), X + s + '\n'); return f }
  const span = `<EditRate>${c.fps} 1</EditRate><IntrinsicDuration>${c.frames}</IntrinsicDuration>`, whole = `<EntryPoint>0</EntryPoint><Duration>${c.frames}</Duration>`, cf = `cpl_${cpl}.xml`, pf = `pkl_${pkl}.xml`, box = (t: string, w: number, h: number) => `<${t}><meta:Width>${w}</meta:Width><meta:Height>${h}</meta:Height></${t}>`
  put(cf, `<CompositionPlaylist xmlns="http://www.smpte-ra.org/schemas/429-7/2006/CPL"><Id>${urn(cpl)}</Id><AnnotationText>${name}</AnnotationText><IssueDate>${now}</IssueDate>${by}<ContentTitleText>${name}</ContentTitleText><ContentKind>${c.frames / c.fps < 3600 ? 'short' : 'feature'}</ContentKind><ContentVersion><Id>${urn(randomUUID())}</Id><LabelText>${name}</LabelText></ContentVersion><RatingList/><ReelList><Reel><Id>${urn(randomUUID())}</Id><AssetList>`
    + `<MainMarkers><Id>${urn(randomUUID())}</Id>${span}<MarkerList><Marker><Label>FFOC</Label><Offset>1</Offset></Marker><Marker><Label>LFOC</Label><Offset>${c.frames - 1}</Offset></Marker></MarkerList></MainMarkers>`
    + `<MainPicture><Id>${urn(picture.id)}</Id>${span}${whole}<Hash>${picture.hash}</Hash><FrameRate>${c.fps} 1</FrameRate><ScreenAspectRatio>${c.width} ${c.height}</ScreenAspectRatio></MainPicture><MainSound><Id>${urn(sound.id)}</Id>${span}${whole}<Hash>${sound.hash}</Hash><Language>${c.lang}</Language></MainSound>`
    + `<meta:CompositionMetadataAsset xmlns:meta="http://www.smpte-ra.org/schemas/429-16/2014/CPL-Metadata"><Id>${urn(randomUUID())}</Id>${span}<meta:FullContentTitleText>${esc(c.title)}</meta:FullContentTitleText><meta:VersionNumber status="final">1</meta:VersionNumber><meta:Luminance units="foot-lambert">14</meta:Luminance><meta:MainSoundConfiguration>51/L,R,C,LFE,Ls,Rs</meta:MainSoundConfiguration><meta:MainSoundSampleRate>48000 1</meta:MainSoundSampleRate>${box('meta:MainPictureStoredArea', c.width, c.height)}${box('meta:MainPictureActiveArea', ...c.active)}</meta:CompositionMetadataAsset></AssetList></Reel></ReelList></CompositionPlaylist>`)
  const cb = fs.readFileSync(path.join(dir, cf)), item = (u: string, hash: string, size: number, type: string, f: string) => `<Asset><Id>${urn(u)}</Id><AnnotationText>${f}</AnnotationText><Hash>${hash}</Hash><Size>${size}</Size><Type>${type}</Type><OriginalFileName>${f}</OriginalFileName></Asset>`, F = (p: Part) => path.basename(p.file)
  put(pf, `<PackingList xmlns="http://www.smpte-ra.org/schemas/429-8/2007/PKL"><Id>${urn(pkl)}</Id><AnnotationText>${name}</AnnotationText><IssueDate>${now}</IssueDate>${by}<AssetList>${item(cpl, createHash('sha1').update(cb).digest('base64'), cb.length, 'text/xml', cf)}${item(picture.id, picture.hash, picture.size, 'application/mxf', F(picture))}${item(sound.id, sound.hash, sound.size, 'application/mxf', F(sound))}</AssetList></PackingList>`)
  const chunk = (u: string, f: string, list = false) => `<Asset><Id>${urn(u)}</Id>${list ? '<PackingList>true</PackingList>' : ''}<ChunkList><Chunk><Path>${f}</Path><VolumeIndex>1</VolumeIndex><Offset>0</Offset><Length>${fs.statSync(path.join(dir, f)).size}</Length></Chunk></ChunkList></Asset>`
  put('ASSETMAP.xml', `<AssetMap xmlns="http://www.smpte-ra.org/schemas/429-9/2007/AM"><Id>${urn(randomUUID())}</Id><AnnotationText>${name}</AnnotationText><Creator>Contrechamp 1.8</Creator><VolumeCount>1</VolumeCount><IssueDate>${now}</IssueDate><Issuer>Contrechamp</Issuer><AssetList>${chunk(pkl, pf, true)}${chunk(cpl, cf)}${chunk(picture.id, F(picture))}${chunk(sound.id, F(sound))}</AssetList></AssetMap>`)
  put('VOLINDEX.xml', '<VolumeIndex xmlns="http://www.smpte-ra.org/schemas/429-9/2007/AM"><Index>1</Index></VolumeIndex>'); return name
}
