// Conducteur : l'ordre du récit, écrit avant d'être monté. Il se garde dans le projet, se nomme, se décline en variantes.
import type { Source } from './film'
export interface BoardLine {
  id: string
  /** Réplique exacte, retrouvée dans la transcription. */ quote?: string
  /** Passage sans parole : rush et bornes en secondes, venus d'une fiche ou d'une recherche. */ media?: string; from?: number; to?: number
  near?: number; why?: string; scene?: string; person?: string
  /** Réplique verrouillée : ni coupée, ni déplacée, ni retirée par l'agent. */ lock?: boolean
  /** Images posées par-dessus la parole. */ cover?: { media: string; from: number; to: number; at?: number; why?: string }[]
  /** Prises comparées et écartées, avec la raison. */ rejected?: { media: string; from: number; why: string }[]
  by?: Source
}
export interface Board { id: string; name: string; at: number; by: 'user' | 'agent'; lines: BoardLine[]; margin: number; target?: number; style?: string; why?: string; /** Conducteur dont celui-ci est une variante. */ of?: string; /** Timeline montée à partir de lui. */ timeline?: string; /** Empreinte de cette timeline au moment du montage. */ sign?: string; doubts?: string[] }
