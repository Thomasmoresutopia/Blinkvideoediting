// Voix de l'agent : synthèse du système, phrase par phrase, coupée dès que l'utilisateur parle.
import { get } from '../app/store'
let buf = '', speaking = 0
const clean = (s: string) => s.replace(/```[\s\S]*?```/g, '').replace(/[*_`#>]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim()
function say(t: string) {
  const s = clean(t); if (!s || !get().settings.speak || !('speechSynthesis' in window)) return; const u = new SpeechSynthesisUtterance(s), lang = get().settings.language || 'fr', vs = speechSynthesis.getVoices(), v = vs.find(x => x.name === get().settings.voice) ?? vs.find(x => x.lang.startsWith(lang) && x.localService) ?? vs.find(x => x.lang.startsWith(lang)); if (v) u.voice = v; u.lang = v?.lang ?? lang; u.rate = 1.08
  speaking++; u.onend = u.onerror = () => { speaking = Math.max(0, speaking - 1) }; speechSynthesis.speak(u)
}
export function speakChunk(t: string) { buf += t; let m; while ((m = buf.match(/^([\s\S]*?[.!?…:]["»]?)(\s+)/))) { say(m[1]); buf = buf.slice(m[0].length) } }
export function speakEnd() { if (buf.trim()) say(buf); buf = '' }
export function hush() { buf = ''; speaking = 0; if ('speechSynthesis' in window) speechSynthesis.cancel() }
export const isSpeaking = () => speaking > 0
