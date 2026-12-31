// Fiches de plans : ce qu'on sait d'un passage de rush, chaque information avec son origine.
import type { Source } from './film'
/** Valeur, origine, et confiance de 0 à 1 quand elle se calcule. */
export interface Known<T = string> { v: T; by: Source; sure?: number }
export type Size = 'tres-gros-plan' | 'gros-plan' | 'rapproche' | 'americain' | 'moyen' | 'ensemble' | 'general'
export type Move = 'fixe' | 'panoramique-gauche' | 'panoramique-droite' | 'panoramique-haut' | 'panoramique-bas' | 'avant' | 'arriere' | 'roulis' | 'portee' | 'mobile'
export interface Card {
  from: number; to: number
  size?: Known<Size>; move?: Known<Move>; faces?: Known<number>; look?: Known<'gauche' | 'droite' | 'camera'>; light?: Known<'jour' | 'nuit' | 'sombre' | 'clair'>
  /** Netteté 0-1, exposition moyenne 0-1, tenue (1 = stable), quantité de mouvement 0-1. */
  sharp?: number; luma?: number; steady?: number; motion?: number; warm?: number; clipped?: number
  /** Lieux, sujets et actions reconnus dans les images : des suppositions. Vide : cherché, rien de sûr. */ seen?: import('./labels').Label[]
  silent?: boolean; speech?: number; /** Description écrite par un modèle ou par l'utilisateur. */ text?: Known; tags?: string[]
  /** Heure de lecture et version du calcul : une fiche ancienne se refait. */ v: number
}
