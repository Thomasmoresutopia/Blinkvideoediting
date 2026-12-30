export interface Job { id: string; label: string; progress: number; message: string; state: 'run' | 'done' | 'error'; error?: string; at: number }
export interface Native {
  call: <T = any>(name: string, ...a: any[]) => Promise<T>; pathOf: (f: File) => string; closed: () => void; /** L'enregistrement a échoué : ne pas fermer tant que l'utilisateur n'a pas choisi. */ hold: () => void; frame: (f: Float32Array) => void
  on: Record<'job' | 'media' | 'tool' | 'toolAbort' | 'agent' | 'ask' | 'open' | 'closing' | 'library' | 'voice' | 'notice', (f: (...a: any[]) => void) => () => void>
}
export const native: Native = (window as any).native
export const call = <T = any>(name: string, ...a: any[]): Promise<T> => native.call<T>(name, ...a)
let tagged = 0
/** Le même appel, arrêté pour de bon quand le signal tombe : le calcul lancé derrière s'arrête, il ne continue pas dans le vide. */
export async function callUntil<T = any>(signal: AbortSignal | undefined, name: string, ...a: any[]): Promise<T> {
  if (!signal) return call<T>(name, ...a); if (signal.aborted) throw new Error('Annulé'); const tag = `outil-${++tagged}`, stop = () => void call('jobs.cancel', tag); signal.addEventListener('abort', stop, { once: true }); try { return await call<T>('job.tagged', tag, name, ...a) } finally { signal.removeEventListener('abort', stop) }
}
/** Adresse interne d'un fichier du projet. */
export const url = (p: string) => 'cut://fichier/' + encodeURIComponent(p)
