export interface Format { id: string; label: string; ext: string; doc: string; alpha?: boolean; hdr?: boolean; audio?: 'aac' | 'pcm' | 'none' | 'only' }
export const FORMATS: Format[] = [
  { id: 'h264', label: 'H.264', ext: 'mp4', doc: 'Web, clients, réseaux sociaux', audio: 'aac' },
  { id: 'h265', label: 'H.265 10 bits', ext: 'mp4', doc: 'Web haute qualité et HDR', hdr: true, audio: 'aac' },
  { id: 'prores422hq', label: 'ProRes 422 HQ', ext: 'mov', doc: 'Master, diffusion', hdr: true, audio: 'pcm' },
  { id: 'prores4444', label: 'ProRes 4444', ext: 'mov', doc: 'Master avec transparence', alpha: true, hdr: true, audio: 'pcm' },
  { id: 'dnxhr', label: 'DNxHR HQX', ext: 'mov', doc: 'Master pour Avid', hdr: true, audio: 'pcm' },
  { id: 'png', label: 'Suite PNG 16 bits', ext: 'png', doc: 'Échange VFX', alpha: true, hdr: true, audio: 'none' },
  { id: 'exr', label: 'Suite OpenEXR', ext: 'exr', doc: 'Trucage : lumière linéaire ACEScg, 16 bits flottants', alpha: true, hdr: true, audio: 'none' },
  { id: 'dpx', label: 'Suite DPX 10 bits', ext: 'dpx', doc: 'Laboratoire, restauration', hdr: true, audio: 'none' },
  { id: 'tiff', label: 'Suite TIFF 16 bits', ext: 'tif', doc: 'Archivage, retouche', alpha: true, hdr: true, audio: 'none' },
  { id: 'dcp', label: 'Copie cinéma', ext: 'dcp', doc: 'DCP 2K pour la salle, son 5.1', hdr: true, audio: 'pcm' },
  { id: 'gif', label: 'GIF', ext: 'gif', doc: 'Aperçu animé', audio: 'none' },
  { id: 'wav', label: 'WAV 24 bits', ext: 'wav', doc: 'Mixage seul', audio: 'only' },
  { id: 'stems', label: 'Pistes séparées', ext: 'wav', doc: 'Dialogues, musique, effets, ambiances, version internationale', audio: 'only' },
]
export interface ExportOpts { timeline: string; format: string; out: string; from?: number; to?: number; scale?: number; quality?: 'haute' | 'moyenne' | 'légère'; /** Encodage H.264 ou H.265 par la puce vidéo quand elle existe (« puce », par défaut), ou par le processeur : plus lent, fichier plus léger. */ encoder?: 'puce' | 'processeur'; loudness?: number | null; alpha?: boolean; /** 5.1 : dialogues au centre, musique et effets devant, ambiances tout autour. */ layout?: 'stereo' | '5.1'; /** Copie cinéma : nom du film, langue des dialogues, et 25 i/s ramenées à 24 pour les salles qui ne lisent que 24. */ title?: string; lang?: string; fps24?: boolean; /** Suites d'images : nom des fichiers et numéro de la première. */ name?: string; first?: number; /** Rushes tels que tournés, sans étalonnage ni effets : plaques de trucage. */ raw?: boolean }
export const SEQS = ['png', 'exr', 'dpx', 'tiff']
