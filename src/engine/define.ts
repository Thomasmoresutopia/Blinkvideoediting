// Vocabulaire commun aux effets et aux transitions : réglages, passes, flou gaussien.
import type { ParamDef } from '../core/types'

export interface Pass { glsl: string; /** Passe sautée quand elle ne changerait rien avec ces réglages. */ when?: (v: (id: string) => number) => boolean; scale?: number; /** Répète la passe, uI donne le tour. */ n?: number; /** Garde le résultat : Q(uv) le relit dans toutes les passes suivantes. */ keep?: boolean; /** Garde le résultat sous ce nom : les passes suivantes le lisent dans l'échantillonneur `u_<nom>`. */ tag?: string }

export const f = (id: string, label: string, min: number, max: number, def: number, unit?: string): ParamDef => ({ id, label, type: 'float', min, max, def, unit })
export const c = (id: string, label: string, def: string): ParamDef => ({ id, label, type: 'color', def })
export const b = (id: string, label: string, def: boolean): ParamDef => ({ id, label, type: 'bool', def })
export const e = (id: string, label: string, opts: string[], def: string): ParamDef => ({ id, label, type: 'enum', opts, def })
export const pt = (id: string, label: string, def: [number, number]): ParamDef => ({ id, label, type: 'point', def })
export const an = (id: string, label: string, def: number): ParamDef => ({ id, label, type: 'angle', min: -360, max: 360, def, unit: '°' })
/** Position, angles ou dimensions dans l'espace. */
export const v3 = (id: string, label: string, def: [number, number, number], unit?: string): ParamDef => ({ id, label, type: 'vec', def, unit })
export const amt = (d = 1) => f('amount', 'Intensité', 0, 1, d)

export const main = (body: string) => `void main(){vec2 uv=vUv;${body}}`
export const gauss = (dir: 'x' | 'y', r: string, src = 'P') => main(`
  float r=${r}; vec2 d=${dir === 'x' ? 'vec2(1.,0.)' : 'vec2(0.,1.)'}/uRes; if(r<.3){o=${src}(uv);return;}
  float st=max(1.,r*3./24.),w=0.; vec4 a=vec4(0.); for(int i=-24;i<=24;i++){float x=float(i)*st; float g=exp(-x*x/(2.*r*r)); a+=${src}(uv+d*x)*g; w+=g;} o=a/w;`)

/** Flou gaussien dont l'écart type vaut `k` fois le réglage `id`, en pixels d'une image de 1080 lignes. Un rayon large se calcule au quart ou à la moitié de la définition, puis remonte par une spline : le même flou, à un pixel de moins de 0,4 % près, pour le vingtième du travail. */
export const blur = (id: string, k: number, src = 'P'): Pass[] => {
  const r = `p_${id}*uPx*${k}`, tiers: [number, number, number][] = [[0.25, 12, 1e9], [0.5, 6, 12]]
  return [
    ...tiers.flatMap(([scale, lo, hi]): Pass[] => { const when = (v: (id: string) => number) => v(id) * k >= lo && v(id) * k < hi, s = `sqrt(max(${r}*(${r})-.4,.01))`; return [
      { scale, when, glsl: main(`vec2 h=.25/uRes; o=.25*(${src}(uv+h)+${src}(uv-h)+${src}(uv+vec2(h.x,-h.y))+${src}(uv+vec2(-h.x,h.y)));`) }, { scale, when, glsl: gauss('x', s) }, { scale, when, glsl: gauss('y', s) }] }),
    { when: v => v(id) * k >= 6, glsl: main(`vec2 z=vec2(textureSize(uPrev,0)),q=uv*z-.5,i=floor(q),f=q-i,g=1.-f; vec2 w0=g*g*g/6.,w1=(4.-6.*f*f+3.*f*f*f)/6.,w3=f*f*f/6.,w2=1.-w0-w1-w3; vec2 a=w0+w1,c=w2+w3,l=(i-.5+w1/a)/z,m=(i+1.5+w3/c)/z; o=(P(l)*a.x+P(vec2(m.x,l.y))*c.x)*a.y+(P(vec2(l.x,m.y))*a.x+P(m)*c.x)*c.y;`) },
    { when: v => v(id) * k < 6, glsl: gauss('x', r, src) }, { when: v => v(id) * k < 6, glsl: gauss('y', r) },
  ]
}

const LUMAS = 'vec2 L4(vec2 u,vec2 h){return .25*(Q(u+h*vec2(.22,.22)).xy+Q(u+h*vec2(-.22,.22)).xy+Q(u+h*vec2(.22,-.22)).xy+Q(u-h*vec2(.22,.22)).xy);}\n'
/** Flot optique symétrique entre deux images, du grossier au fin : v tel que A(x − v/2) = B(x + v/2). Q contient les deux luminances ; p_smooth règle la souplesse. */
export const FLOW: Pass[] = [
  ...[1 / 48, 1 / 48, 1 / 24, 1 / 24, 1 / 12, 1 / 12, 1 / 8].map((s, i): Pass => ({ scale: s, n: 3, glsl: LUMAS + main(`vec2 v0=vec2(0.); ${i ? '' : 'if(uI>0)'}{vec4 z=vec4(0.);float w=0.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec4 q=P(uv+vec2(x,y)/uRes);float k=(x==0?2.:1.)*(y==0?2.:1.)*(q.z+.02);z+=q*k;w+=k;}v0=z.xy/w;} vec2 h=1./uRes; float a11=0.,a12=0.,a22=0.,b1=0.,b2=0.; for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){vec2 u=uv+vec2(x,y)*h*.8,p=u-v0*.5,q=u+v0*.5; float g=exp(-float(x*x+y*y)*.22); vec2 e1=vec2(h.x*.5,0.),e2=vec2(0.,h.y*.5); float gx=(L4(p+e1,h).x-L4(p-e1,h).x+L4(q+e1,h).y-L4(q-e1,h).y)*.5,gy=(L4(p+e2,h).x-L4(p-e2,h).x+L4(q+e2,h).y-L4(q-e2,h).y)*.5,d=L4(q,h).y-L4(p,h).x; a11+=g*gx*gx;a12+=g*gx*gy;a22+=g*gy*gy;b1+=g*gx*d;b2+=g*gy*d;} float l=mix(.0004,.006,p_smooth),D=(a11+l)*(a22+l)-a12*a12; vec2 dv=-vec2((a22+l)*b1-a12*b2,(a11+l)*b2-a12*b1)/D; float m=length(dv);if(m>1.)dv/=m; vec2 v=clamp(v0+dv*h,-.3,.3); o=vec4(v,min(1.,(a11+a22)*40.),1.);`) })),
  // Ce qui n'a pas bougé reste en place : le décor n'est pas entraîné par le sujet.
  { scale: 1 / 8, glsl: LUMAS + main(`vec2 h=1./uRes; vec3 v=P(uv).xyz; float m=0.,z=0.; for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){vec2 u=uv+vec2(x,y)*h*.7; float g=exp(-float(x*x+y*y)*.25); m+=g*abs(L4(u+v.xy*.5,h).y-L4(u-v.xy*.5,h).x); vec2 s=L4(u,h).xy; z+=g*abs(s.y-s.x);} o=vec4(v.xy*smoothstep(.42,.62,(z+1e-4)/(z+m+2e-4)),v.z,1.);`) },
  { scale: 1 / 8, glsl: gauss('x', '.5+p_smooth*1.6') }, { scale: 1 / 8, glsl: gauss('y', '.5+p_smooth*1.6') },
]
