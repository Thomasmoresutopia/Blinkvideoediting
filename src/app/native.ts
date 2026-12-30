export interface Job { id: string; label: string; progress: number; message: string; state: 'run' | 'done' | 'error'; error?: string; at: number }
export interface Native {
  call: <T = any>(name: string, ...a: any[]) => Promise<T>; pathOf: (f: File) => string; closed: () => void; /** L'enregistrement a échoué : ne pas fermer tant que l'utilisateur n'a pas choisi. */ hold: () => void; frame: (f: Float32Array) => void
  on: Record<'job' | 'media' | 'tool' | 'toolAbort' | 'agent' | 'ask' | 'open' | 'closing' | 'library' | 'voice' | 'notice', (f: (...a: any[]) => void) => () => void>
}
export const native: Native = (window as any).native
export const call = <T = any>(name: string, ...a: any[]): Promise<T> => native.call<T>(name, ...a)
/** Adresse interne d'un fichier du projet. */
export const url = (p: string) => 'cut://fichier/' + encodeURIComponent(p)
