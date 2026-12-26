// La page reçue est-elle le site, ou un contrôle anti-robot, une erreur, une page vide ? Une charte tirée d'autre chose que du site serait fausse sans qu'on le voie.
export interface Seen { status: number; headers: Record<string, string>; title: string; text: string; pictures: number; marks: string[] }
export type Doubt = { kind: 'robot' | 'erreur' | 'vide' | 'absente'; why: string }

/** Relevé fait dans la page elle-même. */
export function peek() {
  const w = window as any, has = (s: string) => !!document.querySelector(s), marks: string[] = []
  if (w._cf_chl_opt || has('#challenge-form,#challenge-running,#cf-challenge-running,#cf-error-details')) marks.push('cloudflare')
  if (has('iframe[src*="captcha-delivery.com"]')) marks.push('datadome'); if (has('#px-captcha')) marks.push('human'); if (w.awsWafCookieDomainList && has('#captcha-container,#challenge-container')) marks.push('aws'); if (has('iframe[src*="_Incapsula_Resource"]')) marks.push('imperva'); if (has('#anubis_challenge,script[src*="/.within.website/x/cmd/anubis"]')) marks.push('anubis')
  if (has('iframe[src*="recaptcha"],iframe[src*="hcaptcha.com"],iframe[src*="challenges.cloudflare.com"],iframe[src*="funcaptcha"],iframe[src*="geetest"]')) marks.push('captcha')
  return { title: document.title.slice(0, 200), text: (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 4000), pictures: document.querySelectorAll('img,svg,canvas,video').length, marks }
}
const WAIT = /^(just a moment|un instant|one moment,? please|einen moment|un momento|um momento|attendere prego)[\s.…!]*$/i
const ASKS = /attention required|checking (your|the) browser|checking if the site connection|v[ée]rif\w* (que )?(vous|que vous) [êe]tes (bien )?(un |une )?(humain|personne)|verify(ing)? (that )?you are (a )?human|are you (a )?(human|robot)|not a (ro)?bot|pas un robot|security (check|checkpoint|verification)|v[ée]rification de s[ée]curit[ée]|ddos protection|unusual traffic|trafic inhabituel|bot (detection|verification)|access (to this page has been )?denied|acc[èe]s refus[ée]|you have been blocked|pardon our interruption|enable javascript and cookies to continue/i

/** Ce qui empêche de se fier à la page, ou rien si c'est bien le site. */
export function doubt(p: Seen): Doubt | undefined {
  const h = (k: string) => p.headers[k]?.toLowerCase() ?? '', short = p.text.length < 700, refused = [401, 403, 405, 429, 503].includes(p.status)
  // Un captcha posé dans un formulaire ne dit rien : il ne compte que si la page n'a presque rien d'autre, ou si elle a été refusée.
  const wall = h('cf-mitigated') === 'challenge' || /captcha|challenge/.test(h('x-amzn-waf-action')) || h('x-vercel-mitigated') === 'challenge' || p.marks.some(m => m !== 'captcha') || p.marks.includes('captcha') && (refused || p.text.length < 250)
  if (wall || (WAIT.test(p.title.trim()) || ASKS.test(p.title)) && (short || refused) || ASKS.test(p.text) && (refused || p.text.length < 250)) return { kind: 'robot', why: 'vérifie que ses visiteurs ne sont pas des robots' }
  if (p.status === 404 || p.status === 410) return { kind: 'absente', why: 'n’a pas de page à cette adresse' }
  if (p.status >= 400) return { kind: 'erreur', why: `a répondu par une erreur ${p.status}` }
  if (p.text.length < 20 && !p.pictures) return { kind: 'vide', why: 'n’a montré qu’une page vide' }
}
