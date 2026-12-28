// L'application entière, pour l'agent : projets, dossiers, réglages et tout ce qui s'affiche. L'utilisateur ne touche ni clavier ni souris.
import { z } from 'zod'
import { call } from '../app/native'
import { finder, fresh, get, open, saveAs, set, type Page } from '../app/store'
import { byName, closeTop, controls, give, press, scroll, type Control } from '../voice/controls'
import type { Tool } from './tools'
type Kit = { tool: (name: string, doc: string, shape: z.ZodRawShape, run: Tool['run'], ro?: boolean) => unknown }
const bad = (m: string): never => { throw new Error(m) }
/** Accords, clés et commandes à lancer : seul l'utilisateur y répond, à la voix ou à la main. */
const mine = (c: Control) => !c.el.closest('[data-humain]')
const line = (c: Control) => ({ name: c.name, kind: c.kind, ...(c.value !== undefined ? { value: c.value } : {}), ...(c.options ? { options: c.options.slice(0, 40) } : {}), ...(c.clip ? { clip: c.clip } : {}) })
export function appTools({ tool }: Kit) {
  tool('silence_reply', 'Coupe immédiatement la voix pour cette réponse. La suite reste lisible et le travail continue.', {}, async () => {
    const { silenceReply } = await import('../voice/speech')
    silenceReply()
    return { muted: true, scope: 'current_reply' }
  })
  tool('project', 'Projets, sans aucune fenêtre : new (projet vierge, le précédent est enregistré), open (chemin, ou nom d’un projet récent), save, save_as (nom, dossier facultatif ; par défaut Documents/Contrechamp), recent (liste).', { action: z.enum(['new', 'open', 'save', 'save_as', 'recent']), name: z.string().optional(), path: z.string().optional().describe('Chemin absolu du projet à ouvrir'), folder: z.string().optional().describe('Dossier absolu où enregistrer') }, async a => {
    const recent: string[] = get().settings.recent ?? [], short = (f: string) => f.split(/[\\/]/).pop()!.replace(/\.contrechamp$/i, '')
    if (a.action === 'recent') return { projects: recent.map(f => ({ name: short(f), path: f })) }; if (a.action === 'new') { const f = await fresh(a.name); return { project: get().project.name, file: f } } if (a.action === 'save') return { file: await saveAs(get().file ? undefined : a.name) }; if (a.action === 'save_as') return { file: await saveAs(a.name ?? get().project.name, a.folder) }
    const q = a.name?.toLowerCase(), f = a.path ?? recent.find(f => short(f).toLowerCase() === q) ?? recent.find(f => q && short(f).toLowerCase().includes(q)) ?? bad(`Projet introuvable. Récents : ${recent.map(short).join(', ') || 'aucun'}.`); if (get().project !== get().saved && Object.keys(get().project.media).length) await saveAs(); await open(f); return { project: get().project.name, file: f }
  })
  tool('browse_files', 'Parcourt l’ordinateur : sans folder, donne les dossiers usuels et les disques branchés ; avec folder, ses sous-dossiers et ses fichiers utiles (rushes, projets, LUT, sous-titres, listes de montage). Sert quand l’utilisateur dit où sont ses fichiers (« sur la carte », « dans Téléchargements »). Pour chercher par contenu : search_files.', { folder: z.string().optional() }, async a => call('files.browse', a.folder), true)
  tool('settings', 'Lit ou change les réglages : language (langue parlée), speak (répondre à voix haute), mouth (voix F1 à F5, M1 à M5), pace (débit 0.7 à 1.7), hands_free (écoute permanente), call (nom : répond à « Contrechamp » ; tout : à toute phrase), transcription (auto, base, small, turbo), agent_options (modèle ou mode de l’agent, clé et valeur). clear_cache supprime les copies de travail inutilisées.', { language: z.enum(['fr', 'en', 'es', 'de', 'it', 'pt', 'mg', '']).optional(), speak: z.boolean().optional(), mouth: z.string().regex(/^[FM][1-5]$/).optional(), pace: z.number().min(0.7).max(1.7).optional(), hands_free: z.boolean().optional(), call: z.enum(['nom', 'tout']).optional(), transcription: z.enum(['auto', 'base', 'small', 'turbo']).optional(), agent_options: z.record(z.string(), z.string()).optional(), clear_cache: z.boolean().optional() }, async a => {
    const x: any = {}; for (const k of ['language', 'speak', 'mouth', 'pace', 'call'] as const) if (a[k] !== undefined) x[k] = a[k]; if (a.transcription) x.speech = a.transcription; if (Object.keys(x).length) set({ settings: await call('settings.set', x) }); if (a.language !== undefined) await call('voice.lang')
    if (a.hands_free !== undefined) await (await import('../voice/mic')).handsFree(a.hands_free); for (const [k, v] of Object.entries(a.agent_options ?? {})) await call('agent.option', k, v); if (a.clear_cache) await call('cache.clear')
    const s = get().settings; return { language: s.language, speak: s.speak, mouth: s.mouth, pace: s.pace, hands_free: s.handsFree, call: s.call, transcription: s.speech, agent_options: get().agent.options.map((o: any) => ({ id: o.id, value: o.value, options: o.options?.map((q: any) => q.value) })) }
  })
  tool('interface', 'Ce que l’utilisateur a sous les yeux, et de quoi le toucher à sa place : list (boutons, onglets, choix, valeurs visibles), press (appuie sur name), set (donne value à name), scroll_down, scroll_up, close (ferme la fenêtre du dessus), open (panel : recherche, reglages, agent, versions, aide, ou une page). À réserver à ce qu’aucun autre outil ne fait. Les accords et les paiements restent à l’utilisateur.', { action: z.enum(['list', 'press', 'set', 'scroll_down', 'scroll_up', 'close', 'open']), name: z.string().optional(), value: z.union([z.string(), z.number(), z.boolean()]).optional(), panel: z.string().optional() }, async a => {
    const list = () => controls().filter(mine), find = (kinds?: Control['kind'][]) => byName(a.name ?? bad('Il manque name.'), kinds, list()) ?? bad(`Rien de visible ne s’appelle « ${a.name} ». Visible : ${list().map(c => c.name).slice(0, 60).join(', ')}.`), wait = () => new Promise(r => setTimeout(r, 120))
    if (a.action === 'press') { const c = find(); if (c.kind !== 'bouton' && c.kind !== 'case' && c.kind !== 'plan') bad(`« ${c.name} » attend une valeur : action set.`); press(c); await wait(); return { pressed: c.name, now: list().slice(0, 120).map(line) } } if (a.action === 'set') { const r = give(find(['choix', 'valeur', 'texte', 'case']), typeof a.value === 'boolean' ? (a.value ? 'oui' : 'non') : a.value ?? bad('Il manque value.')); await wait(); return { set: r } }
    if (a.action === 'scroll_down' || a.action === 'scroll_up') { scroll(a.action === 'scroll_down' ? 1 : -1); await new Promise(r => setTimeout(r, 450)) } if (a.action === 'close') { closeTop(); await wait() }
    if (a.action === 'open') { const p = a.panel ?? bad('Il manque panel.'); if (p === 'recherche') finder(); else if (p === 'aide') set({ help: true }); else if (['reglages', 'agent', 'versions'].includes(p)) set({ dialog: p === 'reglages' ? 'settings' : p as any }); else if (['montage', 'etalonnage', 'effets', 'composition', 'son', 'livraison'].includes(p)) set({ page: p as Page, overlay: 'none' }); else bad(`Panneau inconnu : ${p}.`); await wait() }
    return { page: get().page, visible: list().slice(0, 160).map(line) }
  })
}
