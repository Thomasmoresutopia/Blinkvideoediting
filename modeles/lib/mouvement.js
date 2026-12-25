/* Aides d'animation de Contrechamp. Tout passe par l'API d'animation du navigateur : le rendu peut aller à n'importe quelle image. */
(() => {
  const E = {
    lin: 'linear', sortie: 'cubic-bezier(.16,1,.3,1)', entree: 'cubic-bezier(.7,0,.84,0)', doux: 'cubic-bezier(.65,0,.35,1)', vif: 'cubic-bezier(.22,1,.36,1)', elan: 'cubic-bezier(.34,1.4,.5,1)',
    ressort: (() => { const p = []; for (let i = 0; i <= 40; i++) { const t = i / 40; p.push((1 - Math.exp(-6.5 * t) * Math.cos(11 * t)).toFixed(4)) } p[40] = '1'; return `linear(${p.join(',')})` })(),
  }
  const tous = c => typeof c === 'string' ? [...document.querySelectorAll(c)] : c instanceof Element ? [c] : [...(c ?? [])]
  /** Anime des éléments. `images` : images clés de l'API d'animation. at : début, pour : durée, pas : décalage entre éléments, en secondes. */
  function anime(cible, images, { at = 0, pour = 0.8, pas = 0, courbe = 'sortie', ordre } = {}) {
    const l = tous(cible); l.forEach((e, i) => { const k = ordre ? ordre(i, l.length) : i; e.animate(images, { delay: (at + k * pas) * 1000, duration: Math.max(1, pour * 1000), easing: E[courbe] ?? courbe, fill: 'both' }) }); return l
  }
  /** La sortie s'ajoute à l'entrée : elle ne prend la main qu'à son heure. */
  function sort(cible, images, o = {}) { const l = tous(cible); l.forEach((e, i) => { const a = e.animate(images, { delay: ((o.at ?? contrechamp.duree - 0.6) + i * (o.pas ?? 0)) * 1000, duration: (o.pour ?? 0.5) * 1000, easing: E[o.courbe] ?? o.courbe ?? E.entree, fill: 'forwards' }); void a }); return l }
  /** Découpe un texte en mots ou en lettres, chacun derrière un cache. */
  function decoupe(cible, en = 'mots') {
    return tous(cible).flatMap(e => {
      const t = e.textContent; e.textContent = ''; e.setAttribute('aria-label', t); const out = []
      for (const ligne of t.split('\n')) { if (e.childNodes.length) e.append(document.createElement('br')); ligne.split(/( +)/).forEach(m => { if (!m) return; if (/^ +$/.test(m)) { e.append(' '); return } const mot = document.createElement('span'); mot.className = 'pli'; mot.style.whiteSpace = 'nowrap'; e.append(mot); for (const x of en === 'lettres' ? [...new Intl.Segmenter('fr').segment(m)].map(s => s.segment) : [m]) { const s = document.createElement('span'); s.textContent = x; mot.append(s); out.push(s) } }) } return out
    })
  }
  /** Réduit la taille d'un texte jusqu'à ce qu'il tienne dans sa boîte. */
  function ajuste(cible, { l, h, min = 12 } = {}) { for (const e of tous(cible)) { const b = e.parentElement.getBoundingClientRect(), L = l ?? b.width, H = h ?? b.height; let t = parseFloat(getComputedStyle(e).fontSize); const R = document.createRange(), trop = () => { R.selectNodeContents(e); const r = R.getBoundingClientRect(); return r.width > L + 1 || r.height > H + 1 }; for (let i = 0; i < 60 && t > min && trop(); i++) { t *= 0.95; e.style.fontSize = t + 'px' } } }
  /** Appelle f(t) à chaque image, t en secondes. */
  const boucle = []; const image = f => { boucle.push(f) }
  window.__timelines ??= {}; const nom = document.currentScript?.closest?.('[data-composition-id]')?.dataset.compositionId ?? 'main'; window.__timelines[nom] ??= t => { for (const f of boucle) f(t) }
  const borne = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), part = (t, a, d) => borne((t - a) / d), adouci = x => 1 - Math.pow(1 - x, 4)
  /** Nombre écrit à la française, avec le nombre de décimales demandé. */
  const nombre = (v, d = 0) => v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: 'always' }).replace(/\u202f/g, '\u00a0')
  /** Noir ou blanc, selon ce qui se lit le mieux sur une couleur. */
  const lisible = (c, clair = '#ffffff', fonce = '#111111') => { const m = /^#?([0-9a-f]{6})/i.exec(c ?? ''); if (!m) return clair; const [r, g, b] = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.36 ? fonce : clair }
  window.mv = { anime, sort, decoupe, ajuste, image, part, borne, adouci, nombre, lisible, tous, courbes: E, get v() { return contrechamp.reglages() }, get fin() { return contrechamp.duree }, lignes: s => String(s ?? '').split(/\r?\n|\s*\|\s*/).map(x => x.trim()).filter(Boolean) }
})()
