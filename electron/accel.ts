// Puce vidéo de la machine : ce qu'elle sait vraiment décoder et encoder, vérifié une fois par un court essai, jamais supposé.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as F from './ffmpeg'

export interface Chip { /** Options à mettre avant l'entrée pour décoder sur la puce. */ dec?: string[]; /** Codecs que la puce décode au bit près et plus vite que le processeur. */ reads: string[]; enc?: { kind: 'vaapi' | 'nvenc' | 'qsv' | 'amf'; /** Options globales. */ pre: string[]; /** Fin de la chaîne de filtres : l'image monte sur la puce. */ up: string; h264?: string; h265?: string; /** Le H.265 ne passe qu'en 8 bits. */ eight?: boolean }; label: string }
export const NONE: Chip = { reads: [], label: 'processeur' }
const go = (args: string[], ms = 9000) => new Promise<{ ok: boolean; ms: number; out: string }>(ok => { const t = performance.now(), c = spawn(F.ffmpegPath(), ['-hide_banner', '-nostdin', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }); let e = ''; const stop = setTimeout(() => c.kill('SIGKILL'), ms); c.stderr.on('data', d => { e = (e + d).slice(-20000) }); c.on('error', () => ok({ ok: false, ms: 0, out: '' })); c.on('close', x => { clearTimeout(stop); ok({ ok: x === 0, ms: performance.now() - t, out: e }) }) })
const nodes = () => { try { return fs.readdirSync('/dev/dri').filter(f => /^renderD\d+$/.test(f)).map(f => '/dev/dri/' + f) } catch { return [] } }
const routes = (): (NonNullable<Chip['enc']> & { dec: string[] })[] => [
  { kind: 'nvenc', pre: [], up: '', h264: 'h264_nvenc', h265: 'hevc_nvenc', dec: ['-hwaccel', 'cuda'] },
  ...(process.platform === 'win32' ? [{ kind: 'qsv' as const, pre: [], up: '', h264: 'h264_qsv', h265: 'hevc_qsv', dec: ['-hwaccel', 'd3d11va'] }, { kind: 'amf' as const, pre: [], up: '', h264: 'h264_amf', h265: 'hevc_amf', dec: ['-hwaccel', 'd3d11va'] }]
    : nodes().map(d => ({ kind: 'vaapi' as const, pre: ['-init_hw_device', `vaapi=puce:${d}`, '-filter_hw_device', 'puce'], up: 'hwupload', h264: 'h264_vaapi', h265: 'hevc_vaapi', dec: ['-init_hw_device', `vaapi=puce:${d}`, '-hwaccel', 'vaapi', '-hwaccel_device', 'puce'] }))),
]
/** Réglages d'encodage à qualité constante. `q` : 0 haute, 1 moyenne, 2 légère ; `work` : copie de travail. */
export function settings(e: NonNullable<Chip['enc']>, codec: 'h264' | 'h265', q: number, work = false): string[] {
  const n = e[codec]!, v = work ? 20 : (codec === 'h264' ? [15, 21, 26] : [16, 22, 27])[q], gop = work ? ['-g', '12', '-bf', '0'] : ['-g', '250']
  if (e.kind === 'vaapi') return ['-c:v', n, '-rc_mode', 'CQP', '-qp', String(v), ...gop, ...(work ? [] : ['-bf', '2']), ...(work ? ['-compression_level', '7'] : codec === 'h264' ? ['-compression_level', '2'] : [] /* le pilote d'Intel refuse ce niveau en H.265 */)]
  if (e.kind === 'nvenc') return ['-c:v', n, '-preset', work ? 'p2' : 'p5', '-tune', 'hq', '-rc', 'constqp', '-qp', String(v), ...gop, ...(work ? [] : ['-bf', '2'])]
  if (e.kind === 'qsv') return ['-c:v', n, '-preset', work ? 'veryfast' : 'slow', '-global_quality', String(v), ...gop, ...(work ? [] : ['-bf', '2'])]
  return ['-c:v', n, '-quality', work ? 'speed' : 'quality', '-rc', 'cqp', '-qp_i', String(v), '-qp_p', String(v), ...(work ? ['-qp_b', String(v)] : []), ...gop.slice(0, 2)]
}
const form = (e: NonNullable<Chip['enc']>, c: 'h264' | 'h265') => c === 'h264' || e.eight ? 'nv12' : 'p010le'
/** Chaîne à placer après les filtres habituels, avant l'encodeur de la puce. */
export const lift = (e: NonNullable<Chip['enc']>, codec: 'h264' | 'h265') => [`format=${form(e, codec)}`, e.up].filter(Boolean).join(',')

/** Le pilote employé : un changement refait l'essai. Le dossier de l'application changeant à chaque lancement, seul compte le fait que ce soit le sien. */
const drivers = () => { const own = process.env.LIBVA_DRIVERS_PATH ?? ''; return process.platform !== 'linux' ? '' : own.includes('pilote') ? 'pilote' : [own, ...['/usr/lib64/dri-nonfree', '/usr/lib64/dri-freeworld', '/usr/lib64/dri', '/usr/lib/x86_64-linux-gnu/dri', '/usr/lib/dri'].map(d => { try { return fs.statSync(d + '/iHD_drv_video.so').size } catch { return '' } })].join() }
/** Essai réel, moins de trois secondes, gardé sur le disque tant que la machine et FFmpeg ne changent pas. */
export async function find(home: string): Promise<Chip> {
  if (process.env.CONTRECHAMP_PUCE === 'non') return NONE
  const cache = path.join(home, 'puce.json'), ff = F.ffmpegPath(), st = fs.existsSync(ff) ? fs.statSync(ff) : undefined, key = ['3', st?.size, st?.mtimeMs, os.release(), os.cpus()[0]?.model, nodes().join(), drivers()].join('|')
  try { const c = JSON.parse(fs.readFileSync(cache, 'utf8')); if (c.key === key) return c.chip } catch { /* premier essai */ }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'puce-')); let chip = NONE
  try {
    const src = path.join(tmp, 'essai.mp4'), SRC = ['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=25:d=1.2,noise=alls=6:allf=t'], base = await go(['-loglevel', 'error', ...SRC, '-c:v', 'libx264', '-preset', 'veryfast', '-x264-params', 'rc-lookahead=5', '-threads', '2', '-crf', '14', '-pix_fmt', 'yuv420p', src], 30000)
    if (base.ok) for (const r of routes()) {
      const e = { ...r } as NonNullable<Chip['enc']> & { dec?: string[] }; delete e.dec; const out = path.join(tmp, 'sortie.mp4')
      const test = async (c: 'h264' | 'h265') => { const t = await go(['-loglevel', 'error', ...r.pre, '-i', src, '-vf', lift(e, c), ...settings(e, c, 0), out]); if (!t.ok) return false; const m = await go(['-i', out, '-i', src, '-lavfi', 'psnr', '-f', 'null', '-']), db = +(m.out.match(/average:([\d.]+|inf)/)?.[1] ?? 0); return db > 38 || /average:inf/.test(m.out) }
      const a = await test('h264'); let b = await test('h265'); if (!b) { e.eight = true; b = await test('h265'); if (!b) delete e.eight } if (!a) delete e.h264; if (!b) delete e.h265; if (!a && !b) continue
      // Le décodage doit rendre exactement les mêmes images que le processeur.
      const reads: string[] = [], hash = async (pre: string[], f: string) => { const o = path.join(tmp, 'h.txt'), t = await go(['-loglevel', 'verbose', ...pre, '-i', f, '-an', '-vf', 'format=yuv420p', '-f', 'md5', o]); return { ...t, md5: t.ok ? fs.readFileSync(o, 'utf8') : '' } }
      { const soft = await hash([], src), hard = await hash(r.dec, src); if (hard.ok && hard.md5 === soft.md5 && !/falling back|failed setup|No support for codec/i.test(hard.out)) reads.push('h264') }
      if (reads.length) { const h = path.join(tmp, 'h.mp4'); for (const [k, pix] of [['hevc', 'yuv420p'], ['hevc10', 'yuv420p10le']]) { const m = await go(['-loglevel', 'error', '-i', src, '-t', '0.6', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-pix_fmt', pix, h]); if (!m.ok) continue; const o = (p: string[]) => ['-loglevel', 'verbose', ...p, '-i', h, '-an', '-vf', `format=${pix}`, '-f', 'md5', path.join(tmp, 'x.txt')], s = await go(o([])), x = fs.existsSync(path.join(tmp, 'x.txt')) ? fs.readFileSync(path.join(tmp, 'x.txt'), 'utf8') : '', y = await go(o(r.dec)); if (s.ok && y.ok && fs.readFileSync(path.join(tmp, 'x.txt'), 'utf8') === x && !/falling back|failed setup|No support for codec/i.test(y.out)) reads.push(k) } }
      chip = { ...(reads.length ? { dec: r.dec } : {}), reads, enc: e, label: { vaapi: 'puce vidéo (VA-API)', nvenc: 'puce vidéo NVIDIA', qsv: 'puce vidéo Intel', amf: 'puce vidéo AMD' }[r.kind] }; break
    }
    fs.writeFileSync(cache, JSON.stringify({ key, chip }))
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
  return chip
}
