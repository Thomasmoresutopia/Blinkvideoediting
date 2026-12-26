// Vocabulaire commun aux effets et aux transitions : réglages, passes, flou gaussien.
import type { ParamDef } from '../core/types'

export interface Pass { glsl: string; scale?: number; /** Répète la passe, uI donne le tour. */ n?: number; /** Garde le résultat : Q(uv) le relit dans toutes les passes suivantes. */ keep?: boolean }

export const f = (id: string, label: string, min: number, max: number, def: number, unit?: string): ParamDef => ({ id, label, type: 'float', min, max, def, unit })
export const c = (id: string, label: string, def: string): ParamDef => ({ id, label, type: 'color', def })
export const b = (id: string, label: string, def: boolean): ParamDef => ({ id, label, type: 'bool', def })
export const e = (id: string, label: string, opts: string[], def: string): ParamDef => ({ id, label, type: 'enum', opts, def })
export const pt = (id: string, label: string, def: [number, number]): ParamDef => ({ id, label, type: 'point', def })
export const an = (id: string, label: string, def: number): ParamDef => ({ id, label, type: 'angle', min: -360, max: 360, def, unit: '°' })
export const amt = (d = 1) => f('amount', 'Intensité', 0, 1, d)

export const main = (body: string) => `void main(){vec2 uv=vUv;${body}}`
export const gauss = (dir: 'x' | 'y', r: string, src = 'P') => main(`
  float r=${r}; vec2 d=${dir === 'x' ? 'vec2(1.,0.)' : 'vec2(0.,1.)'}/uRes; if(r<.3){o=${src}(uv);return;}
  float st=max(1.,r*3./24.),w=0.; vec4 a=vec4(0.); for(int i=-24;i<=24;i++){float x=float(i)*st; float g=exp(-x*x/(2.*r*r)); a+=${src}(uv+d*x)*g; w+=g;} o=a/w;`)
