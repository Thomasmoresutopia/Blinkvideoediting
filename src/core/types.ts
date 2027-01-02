// Modèle de projet : la seule source de vérité, partagée par l'interface, l'agent et le rendu.
import type { Brand, Comp } from '../comp/types'
import type { Solve } from '../engine/space'
import type { Relief } from './relief'

export type Ease = 'linear' | 'in' | 'out' | 'inout' | 'hold' | [number, number, number, number]
export interface Key<T> { t: number; v: T; e?: Ease }
/** Valeur fixe, ou courbe d'images clés (t en images depuis le début du plan). */
export type Anim<T = number> = T | { k: Key<T>[] }

export type InputSpace =
  | 'rec709' | 'srgb' | 'linear' | 'slog3' | 'logc3' | 'logc4' | 'vlog' | 'clog3' | 'log3g10' | 'bmdfilm5' | 'flog2' | 'nlog' | 'applelog' | 'dlog' | 'pq' | 'hlg' | 'p3d65' | 'acescct' | 'acescct0' | 'acescct2' | 'cineon'
export type OutputSpace = 'rec709' | 'p3d65' | 'pq' | 'hlg'

export interface Word { t: number; d: number; w: string }
export interface Segment { t: number; d: number; text: string; words: Word[] }
export interface Transcript { language: string; model: string; segments: Segment[] }

/** Pulsation d'une musique, en secondes du fichier. */
export interface Rhythm { bpm: number; beats: number[]; /** Rangs des premiers temps de mesure, supposés. */ bars: number[]; meter: number; sure: number; sections: { from: number; to: number; bpm: number; level: number }[]; hits: number[] }
export interface MediaAnalysis {
  /** Changements de plan, en secondes. */
  scenes?: number[]
  silences?: { t: number; d: number }[]
  loudness?: { integrated: number; range: number; peak: number }
}

export interface Media {
  id: string
  name: string
  kind: 'video' | 'audio' | 'image'
  path: string
  duration: number
  width: number
  height: number
  fps: number
  vfr?: boolean
  rotation?: number
  hasAudio: boolean
  hasAlpha?: boolean
  codec: string
  audioCodec?: string
  bitDepth: number
  colorTags?: { primaries?: string; transfer?: string; matrix?: string; range?: string }
  space: InputSpace
  size: number
  /** Fichier de lecture fluide, valeurs de code préservées. */
  proxy?: string
  /** PCM 48 kHz stéréo. */
  /** Voix distinctes entendues dans ce rush, avec leurs passages. */ voices?: import('./find').Voice[]
  pcm?: string
  peaks?: string
  strip?: string
  status: 'pending' | 'ready' | 'error'
  error?: string
  tags?: string[]
  notes?: string
  transcript?: Transcript
  analysis?: MediaAnalysis
  rhythm?: Rhythm
  /** Heure de tournage du début du fichier, en secondes depuis minuit : timecode de la caméra ou de l'enregistreur. */
  tc?: number
  /** Son enregistré à part : temps dans ce son = temps dans le rush × (1 + drift) + offset. */
  sync?: Sync
  /** Prise de voix faite dans l'application : même groupe, même texte. */
  take?: { group: string; n: number }
  /** Suite d'images numérotées dont `path` est la copie sans perte. */
  seq?: { files: string; from: number; to: number; layer?: string; layers?: string[]; notes?: string[] }
  /** Origine d'un média produit par l'IA ou dérivé d'un autre. */
  origin?: { by: 'ai' | 'derived'; from?: string; at?: number; prompt?: string; model?: string }
  /** Composition animée : le fichier de `path` en est le rendu, refait dès que ses pages changent. */
  comp?: Comp & { duration: number }
  /** Clé de la composition que montre `path`. */
  rendered?: string
  /** Remarques du dernier rendu : fichiers absents, erreurs de script. */
  remarks?: string[]
}

export interface Sync { media: string; offset: number; drift?: number; by: 'son' | 'timecode' | 'main'; score?: number }
/** Plusieurs prises d'une même scène. `at` : instant de la scène où commence le fichier. */
export interface Angle { media: string; label: string; at: number; /** Horloge de la caméra par rapport à celle de la scène. */ drift?: number }
export interface Multicam { id: string; name: string; angles: Angle[]; /** Son de toute la scène, quel que soit l'angle montré. */ sound?: { media: string; at: number } }

export interface Shape {
  type: 'ellipse' | 'rect' | 'poly' | 'gradient'
  op?: 'add' | 'sub' | 'inter'
  /** Centre et demi-axes en coordonnées normalisées de l'image (0-1, origine en haut à gauche). */
  x?: Anim; y?: Anim; w?: Anim; h?: Anim; rot?: Anim
  /** Sommets normalisés : [x, y], puis au besoin les poignées de Bézier entrante et sortante [dx, dy, dx, dy], puis l'adoucissement propre au point, en pixels pour 1080 lignes. */
  pts?: Anim<number[][]>
  soft?: Anim
  opacity?: Anim
}
export interface Mask {
  shapes: Shape[]
  matte?: string
  tracker?: string
  invert?: boolean
  /** Contracte (−) ou étend (+) le matte. */
  grow?: number
  feather?: number
}

/** Un nœud de composition. `in` : entrée → nœud branché. `mask` : contenu d'une rotoscopie, ou zone qui limite l'action du nœud. */
export interface GraphNode { id: string; type: string; name?: string; on?: boolean; in: Record<string, string>; params: Record<string, Anim<any>>; mask?: Mask; mix?: Anim; /** Place dans le graphe. */ x?: number; y?: number }
/** Composition par nœuds d'un plan, calculée avant ses effets et son étalonnage. Le nœud de type « sortie » en donne le résultat. */
export interface Graph { on?: boolean; nodes: GraphNode[] }

export interface Effect { id: string; type: string; on: boolean; params: Record<string, Anim<any>>; mask?: Mask; mix?: Anim }

export type RGBM = [number, number, number, number]
export type Zone = 'noir' | 'sombre' | 'ombre' | 'clair' | 'haut' | 'speculaire'
type Band = [number, number, number]
export interface GradeKey {
  on: boolean; mode?: 'hsl' | 'rgb' | 'lum' | 'points'; h: Band; s: Band; l: Band; r?: Band; g?: Band; b?: Band
  /** Couleurs prélevées, en vidéo 0-1 dans l'espace du nœud. */
  add?: number[][]; sub?: number[][]; tol?: number; soft?: number
  denoise?: number; clean?: [number, number]; grow?: number; blur?: number
  invert?: boolean; show?: boolean
}
export interface GradeNode {
  id: string
  name: string
  on: boolean
  mix?: Anim
  exposure?: Anim; temp?: Anim; tint?: Anim; contrast?: Anim; pivot?: Anim
  sat?: Anim; vib?: Anim; hue?: Anim; shadows?: Anim; highlights?: Anim
  /** Roues : [rouge, vert, bleu, maître], neutre = 0. */
  lift?: Anim<RGBM>; gamma?: Anim<RGBM>; gain?: Anim<RGBM>; offset?: Anim<RGBM>
  curves?: {
    m?: number[][]; r?: number[][]; g?: number[][]; b?: number[][]
    hh?: number[][]; hs?: number[][]; hl?: number[][]; ls?: number[][]; ss?: number[][]
  }
  /** Roues logarithmiques, entre deux seuils réglables ; maître compris. */
  logLow?: Anim<RGBM>; logMid?: Anim<RGBM>; logHigh?: Anim<RGBM>; logRange?: [number, number]
  /** Zones d'exposition : [rouge, vert, bleu, exposition], en diaphragmes. */
  noir?: Anim<RGBM>; sombre?: Anim<RGBM>; ombre?: Anim<RGBM>; clair?: Anim<RGBM>; haut?: Anim<RGBM>; speculaire?: Anim<RGBM>
  /** Par zone : [seuil en diaphragmes, douceur, saturation]. */
  zones?: Partial<Record<Zone, [number, number, number]>>
  detail?: Anim
  /** Maillage de couleur : [teinte, saturation, déplacement de teinte, de saturation, de lumière]. */
  warp?: { pts: number[][]; size?: number }
  key?: GradeKey
  /** Comment le nœud reçoit et rend l'image : à la suite, en parallèle du précédent, posé par-dessus lui, ou sur tout ce que sa sélection a laissé. */
  join?: 'serie' | 'parallele' | 'calque' | 'exterieur'
  mask?: Mask
  lut?: { path: string; mix?: number; space?: 'rec709' | 'acescct' | 'source' }
}
export interface Grade { nodes: GradeNode[]; rolloff?: number }

export interface Transform {
  x?: Anim; y?: Anim          // décalage du centre, en fraction de la largeur / hauteur de sortie
  scale?: Anim; sx?: Anim; sy?: Anim
  rot?: Anim                  // degrés
  ax?: number; ay?: number    // point d'ancrage normalisé
  opacity?: Anim
  crop?: Anim<[number, number, number, number]> // gauche, haut, droite, bas (0-1)
  fit?: 'fit' | 'fill' | 'stretch' | 'none'
  flipX?: boolean; flipY?: boolean
  motionBlur?: number
}

export interface AudioProps {
  gain?: Anim                 // dB
  pan?: Anim
  fadeIn?: number; fadeOut?: number // images
  low?: number; mid?: number; high?: number; hp?: number // dB, dB, dB, Hz
  comp?: number               // 0-1
  denoise?: number            // 0-1
  mute?: boolean
  /** Traitements insérés sur le plan, dans l'ordre. */
  fx?: AudioFx[]
}
export type AudioFxType = 'eq' | 'compresseur' | 'porte' | 'desesseur' | 'reverb' | 'echo' | 'saturation' | 'limiteur' | 'telephone'
/** Traitement du son. Les réglages absents prennent la valeur d'origine ; voir src/audio/fx.ts. */
export interface AudioFx { id: string; type: AudioFxType; on: boolean; params: Record<string, any> }

export type Blend = 'normal' | 'add' | 'screen' | 'multiply' | 'overlay' | 'softlight' | 'hardlight' | 'lighten' | 'darken' | 'difference' | 'color' | 'luminosity'

export interface TitleProps {
  text: string
  font?: string; size?: Anim; weight?: number; italic?: boolean; color?: string; align?: 'left' | 'center' | 'right'
  tracking?: Anim; leading?: number; upper?: boolean
  x?: number; y?: number; width?: number
  stroke?: { color: string; width: number }
  shadow?: { color: string; blur: number; x: number; y: number }
  box?: { color: string; pad: number; radius: number }
  in?: TitleAnim; out?: TitleAnim
  words?: Word[]; highlight?: string
  /** Générique : pixels par image pour 1080 lignes (0 : carton fixe), images d'arrêt sur le dernier paragraphe, images déjà passées après une coupe. */
  roll?: { step: number; hold?: number; from?: number }
}
export interface TitleAnim { type: 'none' | 'fade' | 'rise' | 'drop' | 'slide' | 'blur' | 'scale' | 'type' | 'track'; per?: 'all' | 'line' | 'word' | 'char'; dur?: number; stagger?: number }

export interface Transition { type: string; dur: number; params?: Record<string, any> }

export interface Clip {
  id: string
  /** nest : un autre montage du projet, joué comme un seul plan. Son image et son son sont deux plans liés. */
  kind: 'media' | 'title' | 'generator' | 'adjustment' | 'nest'
  name: string
  media?: string
  /** Timeline montrée par un sous-montage. */
  nest?: string
  track: string
  start: number      // image de timeline
  dur: number        // images
  in: number         // secondes dans la source
  speed?: number     // 1 = normal, négatif = à l'envers, 0 = image figée
  /** Vitesse variable : 1 = normale, t en images depuis le début du plan. Remplace `speed`. */
  ramp?: { k: Key<number>[] }
  on?: boolean
  link?: string
  tf?: Transform
  blend?: Blend
  /** Composition par nœuds. */
  graph?: Graph
  fx?: Effect[]
  grade?: Grade
  /** Groupe d'étalonnage : ses nœuds s'ajoutent avant et après ceux du plan. */
  group?: string
  /** Étalonnages de rechange gardés avec le plan. */
  versions?: { name: string; grade: Grade }[]
  mask?: Mask
  audio?: AudioProps
  title?: TitleProps
  gen?: { type: string; params: Record<string, Anim<any>> }
  tin?: Transition
  tout?: Transition
  /** Plaque envoyée aux trucages : nom, rush d'origine, instant de sa première image, marge en images du rush. */
  vfx?: { name: string; media: string; from: number; frames: number; handles: number; dir: string }
  follow?: { tracker: string; clip: string; mode: 'position' | 'full' }
  color?: string
  /** Scène à plusieurs caméras dont ce plan montre un angle. */
  cam?: string
  /** Plan protégé par l'utilisateur : l'agent peut le déplacer avec le montage, jamais le couper, le régler ni le retirer. */
  hold?: boolean
  /** Ligne du conducteur dont vient ce plan. */
  line?: string
}

export interface Track { id: string; name: string; kind: 'video' | 'audio'; mute?: boolean; solo?: boolean; lock?: boolean; /** dB, ou courbe d'automation en images de timeline. */ gain?: Anim; pan?: Anim; fx?: AudioFx[]; /** Bus de destination ; sans lui, la sortie générale. */ bus?: string; /** Départs vers des bus, en dB. */ sends?: { bus: string; gain: number }[]; duck?: number; /** Ce que porte la piste : décide des pistes séparées à la livraison. */ role?: Role }
/** Bus de mixage : reçoit des pistes et des départs, et va à la sortie générale. */
export interface Bus { id: string; name: string; gain?: Anim; pan?: Anim; mute?: boolean; fx?: AudioFx[] }
export interface GradeGroup { id: string; name: string; before?: Grade; after?: Grade }
export type Role = 'dialogue' | 'musique' | 'effets' | 'ambiance'
export interface Marker { id: string; t: number; dur?: number; text: string; color?: string; by?: 'user' | 'agent' }

export interface Timeline {
  id: string; name: string
  width: number; height: number
  fps: [number, number]
  output: OutputSpace
  /** Pic de luminance visé en HDR (nits). */
  peak?: number
  tracks: Track[]
  clips: Record<string, Clip>
  markers: Marker[]
  grade?: Grade
  loudness?: number
  buses?: Bus[]
  /** Sortie générale du mixage. */
  master?: { gain?: Anim; fx?: AudioFx[] }
  groups?: GradeGroup[]
}

export interface Matte { id: string; media: string; label: string; kind: 'object' | 'depth' | 'relief'; /** Détourage dont celui-ci affine les bords. */ of?: string; path: string; from: number; to: number; fps: number; width: number; height: number; /** Passe de relief : trois tuiles empilées, et ce qu'il faut pour les lire. */ relief?: Relief }
export interface Tracker { id: string; media: string; label: string; from: number; fps: number; /** Homographies 3×3 (coordonnées normalisées) de l'image de référence vers chaque image. */ m: number[][]; ref: number; quality: number }
export interface CustomShader { id: string; label: string; kind: 'effect' | 'generator' | 'transition'; glsl: string; params: ParamDef[]; doc?: string }
export interface ParamDef { id: string; label: string; type: 'float' | 'color' | 'bool' | 'enum' | 'point' | 'vec' | 'angle' | 'text' | 'media' | 'matte' | 'tracker' | 'model' | 'solve'; min?: number; max?: number; def: any; opts?: string[]; unit?: string }
export interface Look { id: string; name: string; grade: Grade }

/** Objet 3D importé. `path` : le fichier d'origine, lu tel quel. */
export interface Model3D { id: string; name: string; path: string; /** Animations du fichier : nom et durée. */ anims: { name: string; s: number }[]; tris: number; size: [number, number, number]; cams?: number }
export interface Still { id: string; name: string; clip: Clip; /** Image dans le plan. */ f: number; width: number; height: number }
export interface Project {
  v: 1
  id: string
  name: string
  media: Record<string, Media>
  /** Objets 3D importés, et caméras retrouvées à partir d'un plan filmé. */
  models?: Record<string, Model3D>
  solves?: Record<string, Solve>
  timelines: Record<string, Timeline>
  active: string
  mattes: Record<string, Matte>
  trackers: Record<string, Tracker>
  shaders: Record<string, CustomShader>
  multicams?: Record<string, Multicam>
  looks: Look[]
  /** Références d'étalonnage : un plan tel qu'il était, recalculé à la demande. */
  stills?: Still[]
  brand?: Brand
  /** Mémoire du film : intention, décisions, propositions, conducteurs. */
  film?: import('./film').Film
}

export type Author = 'user' | 'agent' | 'voice'
