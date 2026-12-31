// Une demande dite naturellement : « vidéos verticales de la mer, cet été, plus de dix secondes ». Ce qui se mesure devient un filtre, le reste décrit ce qu'on cherche.
import { fold, type FileKind, type Filters } from './search'

export interface Wish extends Filters { /** Ce qui reste à chercher, dans les mots de la personne. */ text: string; /** Battements par minute. */ bpm?: [number, number]; /** Allure ou force demandée sans chiffre. */ pace?: 'lent' | 'rapide'; force?: 'calme' | 'fort'; /** On cherche une musique, pas un bruit. */ music?: boolean; /** Filtres compris, à montrer tels quels. */ said: string[] }
const NUM: Record<string, number> = { une: 1, un: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, douze: 12, quinze: 15, vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60 }
const MONTH = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'], NAMES = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const N = `(\\d+(?:[.,]\\d+)?|${Object.keys(NUM).join('|')})`, U = '(secondes?|s|sec|minutes?|min|mn|heures?|h)', num = (s: string) => NUM[s] ?? +s.replace(',', '.'), secs = (n: string, u: string) => num(n) * (u[0] === 'h' ? 3600 : u[0] === 'm' ? 60 : 1)
const long = (s: number) => s >= 3600 ? `${+(s / 3600).toFixed(1)} h` : s >= 60 ? `${+(s / 60).toFixed(1)} min` : `${s} s`
const MUSIC = /\b(?:musiques?|morceaux?|chansons?|melodies?|instrumental(?:e|es|aux)?|bande son|bo|beats?|jingles?|tubes?|playlist|(?:lo ?-?fi|techno|house|jazz|blues|rock|metal|punk|funk|soul|disco|reggae|rap|hip ?-?hop|trap|electro|ambient|classique|orchestral[es]*|symphoni\w+|bossa|salsa|folk|country|pop|gospel|drum and bass|dubstep|r ?n ?b))\b/

/** `now` : pour les dates relatives. */
export function wish(q: string, now = new Date()): Wish {
  const w: Wish = { text: q, said: [] }, quotes: string[] = []; let raw = q.replace(/-?[«"“][^»"”]*[»"”]?/g, m => { quotes.push(m); return ` \u0001${quotes.length - 1} ` })
  // Le texte replié garde la longueur du texte écrit : ce qu'on y repère se retire du vrai.
  const flat = () => { const s = [...raw].map(c => { const f = fold(c); return f.length === 1 ? f : c === '’' ? "'" : f[0] ?? ' ' }).join(''); return s.length === raw.length ? s : fold(raw).padEnd(raw.length).slice(0, raw.length) }
  const eat = (r: RegExp) => { const m = flat().match(r); if (m) raw = raw.slice(0, m.index!) + ' ' + raw.slice(m.index! + m[0].length); return m }
  let m: RegExpMatchArray | null
  // Allure d'une musique.
  if (m = eat(new RegExp(`\\b(?:entre |de )?${N} (?:et|a) ${N} ?bpm\\b`))) w.bpm = [num(m[1]), num(m[2])]; else if (m = eat(/\b(?:a |autour de |environ |vers )*(\d{2,3}) ?(?:bpm|battements?(?: par minute)?)\b/)) w.bpm = [+m[1] - 3, +m[1] + 3]
  if (w.bpm) { w.bpm.sort((a, b) => a - b); w.said.push(`${w.bpm[0]} à ${w.bpm[1]} battements par minute`) }
  w.music = !!w.bpm || MUSIC.test(flat())
  if (w.music) { if (/\b(?:lente?s?|slow|posee?s?|tranquilles?)\b/.test(flat())) w.pace = 'lent'; else if (/\b(?:rapides?|rythmee?s?|entrainante?s?|dansante?s?|vite|soutenue?s?|energiques?|dynamiques?)\b/.test(flat())) w.pace = 'rapide' }
  if (/\b(?:calmes?|douce?s?|doux|apaisante?s?|discrete?s?|legere?s?|tranquilles?)\b/.test(flat())) w.force = 'calme'; else if (/\b(?:puissante?s?|fortes?|violente?s?|epiques?|energiques?|intenses?)\b/.test(flat())) w.force = 'fort'
  // Durée.
  const D = '(?:qui durent? |d\'une duree |de |d\')?'
  if (m = eat(new RegExp(`\\b(?:entre |de )${N} ?${U}? (?:et|a) ${N} ?${U}\\b`))) { w.min_duration = secs(m[1], m[2] ?? m[4]); w.max_duration = secs(m[3], m[4]) }
  else if (m = eat(new RegExp(`${D}\\b(?:plus de|au moins|minimum) ${N} ?${U}\\b`))) w.min_duration = secs(m[1], m[2]); else if (m = eat(new RegExp(`${D}\\b(?:moins de|au plus|maximum) ${N} ?${U}\\b`))) w.max_duration = secs(m[1], m[2])
  if (w.min_duration !== undefined || w.max_duration !== undefined) w.said.push(w.max_duration === undefined ? `plus de ${long(w.min_duration!)}` : w.min_duration === undefined ? `moins de ${long(w.max_duration)}` : `${long(w.min_duration)} à ${long(w.max_duration)}`)
  // Cadre et définition.
  const SHOT = '(?<=\\b(?:videos?|photos?|rushe?s?|images?|plans?|clips?|sequences?) )'
  if (eat(new RegExp(`${SHOT}verticale?s?\\b|${SHOT}verticaux\\b|\\b(?:a la verticale|(?:en |au )?(?:format|mode) (?:vertical|portrait)|en portrait|9[:/]16)\\b`))) { w.shape = 'vertical'; w.said.push('vertical') } else if (eat(new RegExp(`${SHOT}horizontale?s?\\b|${SHOT}horizontaux\\b|\\b(?:a l'horizontale|(?:en |au )?(?:format|mode) (?:horizontal|paysage)|16[:/]9)\\b`))) { w.shape = 'horizontal'; w.said.push('horizontal') } else if (eat(/\b(?:au )?format carree?s?\b/)) { w.shape = 'carre'; w.said.push('carré') }
  if (m = eat(/\b(?:en )?(8k|4k|uhd|2160p|1080p|full ?hd)\b/)) { w.min_height = /8k/.test(m[1]) ? 4000 : /4k|uhd|2160/.test(m[1]) ? 2000 : 1080; w.said.push(w.min_height === 4000 ? '8K' : w.min_height === 2000 ? '4K' : '1080p au moins') }
  // Date de tournage.
  const Y = now.getFullYear(), M = now.getMonth(), day = (y: number, m: number, d = 1) => new Date(y, m, d).getTime(), today = day(Y, M, now.getDate()), week = day(Y, M, now.getDate() - (now.getDay() + 6) % 7), when = (a: number, b: number | undefined, s: string) => { w.after = a; if (b !== undefined) w.before = b; w.said.push(s) }
  const season = (s: string, past: boolean) => { const k = { printemps: 2, ete: 5, automne: 8, hiver: 11 }[s]!, y = past ? (now.getTime() >= day(Y, k + 3) ? Y : Y - 1) : now.getTime() >= day(Y, k) ? Y : Y - 1; when(day(y, k), day(y, k + 3), `${{ printemps: 'printemps', ete: 'été', automne: 'automne', hiver: 'hiver' }[s]} ${y}`) }
  const P = "(?:filmee?s? |tournee?s? |prises? |faite?s? |enregistree?s? |datee?s? )?(?:d'|de |du |depuis )?"
  if (eat(new RegExp(`${P}\\baujourd'?hui\\b`))) when(today, undefined, 'aujourd’hui'); else if (eat(new RegExp(`${P}\\bavant-hier\\b`))) when(day(Y, M, now.getDate() - 2), day(Y, M, now.getDate() - 1), 'avant-hier'); else if (eat(new RegExp(`${P}\\bhier\\b(?: soir| matin)?`))) when(day(Y, M, now.getDate() - 1), today, 'hier')
  else if (eat(new RegExp(`${P}\\bcette semaine\\b`))) when(week, undefined, 'cette semaine'); else if (eat(new RegExp(`${P}(?:\\bla )?\\bsemaine (?:derniere|passee)\\b`))) when(week - 7 * 864e5, week, 'la semaine dernière')
  else if (eat(new RegExp(`${P}\\bce mois(?:[- ]ci)?\\b`))) when(day(Y, M), undefined, 'ce mois-ci'); else if (eat(new RegExp(`${P}(?:\\ble )?\\bmois (?:dernier|passe)\\b`))) when(day(Y, M - 1), day(Y, M), 'le mois dernier')
  else if (eat(new RegExp(`${P}\\bcette annee\\b`))) when(day(Y, 0), undefined, 'cette année'); else if (eat(new RegExp(`${P}(?:\\bl')?\\b(?:annee (?:derniere|passee)|an dernier)\\b`))) when(day(Y - 1, 0), day(Y, 0), `${Y - 1}`)
  else if (m = eat(new RegExp(`${P}(?:\\bces )?\\b${N} derniers (jours|semaines|mois)\\b`)) ?? eat(new RegExp(`${P}\\bles ${N} derniers (jours|semaines|mois)\\b`))) { const n = num(m[1]); when(m[2] === 'mois' ? day(Y, M - n, now.getDate()) : today - n * (m[2] === 'jours' ? 1 : 7) * 864e5, undefined, `${n} derniers ${m[2]}`) }
  else if (m = eat(new RegExp(`${P}\\b(?:cet|cette|ce) (ete|hiver|automne|printemps)\\b`))) season(m[1], false); else if (m = eat(new RegExp(`${P}(?:\\bl'|\\ble )?\\b(ete|hiver|automne|printemps) dernier\\b`))) season(m[1], true)
  else if (m = eat(new RegExp(`${P}(?:\\bl'|\\ble )?(?:\\ben )?\\b(ete|hiver|automne|printemps) (20\\d\\d)\\b`))) { const k = { printemps: 2, ete: 5, automne: 8, hiver: 11 }[m[1]]!, y = +m[2]; when(day(y, k), day(y, k + 3), `${{ printemps: 'printemps', ete: 'été', automne: 'automne', hiver: 'hiver' }[m[1]]} ${y}`) }
  else if (m = eat(new RegExp(`${P}(?:\\ben |\\bau mois de |\\bmois d')?\\b(${MONTH.join('|')}) (20\\d\\d)\\b`))) { const k = MONTH.indexOf(m[1]), y = +m[2]; when(day(y, k), day(y, k + 1), `${NAMES[k]} ${y}`) }
  else if (m = eat(new RegExp(`${P}(?:\\ben |\\bau mois de |\\bau mois d'|\\bdepuis )(${MONTH.join('|')})\\b`))) { const k = MONTH.indexOf(m[1]), y = k <= M ? Y : Y - 1, since = /depuis/.test(m[0]); when(day(y, k), since ? undefined : day(y, k + 1), `${since ? 'depuis ' : ''}${NAMES[k]} ${y}`) }
  else if (m = eat(new RegExp(`${P}\\b(?:en |annee )(20\\d\\d)\\b`))) when(day(+m[1], 0), day(+m[1] + 1, 0), m[1])
  // Le type en tête de demande : « photos de… », « un rush où… ». Ailleurs, le mot fait partie de la scène.
  const HEAD = "^\\s*(?:(?:cherche|trouve|montre|donne|retrouve|affiche)(?:[- ]moi)?\\s+)?(?:toute?s? )?(?:(?:les?|la|l'|des?|une?|mes|nos|quelques) ?)?", kinds = (r: string, k: FileKind[], s: string, more = '') => { const x = flat().match(new RegExp(`${HEAD}(?:${r})\\b${more}(?:\\s*(?:de la|de l'|des|de|du|d'|avec|ou (?:l'on|on) (?:voit|entend)|ou|sur)(?=\\s|\\w|$))?`)); if (!x) return false; raw = raw.slice(x[0].length); w.kind = k; w.said.push(s); return true }
  if (!kinds('photos?|photographies?|images? fixes?', ['image'], 'photos') && !kinds('videos?|rushe?s?|sequences? video', ['video'], 'vidéos') && !kinds('bruitages?|bruits?|effets? sonores?|ambiances? sonores?', ['audio', 'video'], 'sons')) { if (w.music && /^\s*(?:(?:cherche|trouve|montre|donne)(?:[- ]moi)?\s+)?(?:(?:les?|la|l'|des?|une?|mes) ?)?(?:musiques?|morceaux?|chansons?)\b/.test(flat())) { w.kind = ['audio']; w.said.push('musiques') } }
  // Politesses de tête et mots de liaison restés seuls au bout.
  raw = raw.replace(/^\s*(?:(?:cherche|trouve|montre|donne|retrouve|affiche)(?:[- ]moi)?\s+)/i, ' ').replace(/\s+/g, ' ').trim(); for (let k = 0; k < 3; k++) raw = raw.replace(/(?:^|\s)(?:de|du|des|d['’]|le|la|les|l['’]|en|au|à|a|et|qui|qui durent?|avec|,|;|\.)$/i, '').replace(/^(?:de la|de l['’]|du|des|de|d['’]|et|qui|,|;|\.)(?:\s+|(?<=['’]))/i, '').trim()
  w.text = raw.replace(/\u0001(\d+)/g, (_, i) => quotes[+i]).replace(/\s+([,.;])/g, '$1').trim(); if (!w.said.length) { w.text = q } if (!w.music) delete w.music; return w
}
/** Une musique à 70 battements s'entend aussi à 140 : la moitié et le double comptent, un peu moins. */
export function paced(bpm: number, [a, b]: [number, number]): number { const near = (x: number) => x >= a && x <= b ? 1 : Math.max(0, 1 - Math.min(Math.abs(x - a), Math.abs(x - b)) / (0.08 * (a + b) / 2)); return Math.max(near(bpm), 0.7 * near(bpm * 2), 0.7 * near(bpm / 2)) }
