// Plateau de lumières : le plan filmé est rééclairé d'après son relief (analyze_surface). Rien n'est redessiné : chaque pixel garde sa matière, seule la lumière qu'il reçoit change.
import type { ParamDef } from '../core/types'
import { b, c, e, f, main, pt, type Pass } from './define'
import type { EffectDef } from './effects'

/** Les trois lampes d'un plateau : principale, débouchage, contre-jour. */
export const LAMPS = [
  { id: 'key', label: 'Principale', at: [0.18, 0.2], front: 0.45, power: 1.6, color: '#ffe3c2', soft: 0.35 },
  { id: 'fill', label: 'Débouchage', at: [0.88, 0.45], front: 0.55, power: 0.3, color: '#c4d8ff', soft: 0.9 },
  { id: 'rim', label: 'Contre-jour', at: [0.82, 0.14], front: -0.45, power: 0.9, color: '#ffffff', soft: 0.25 },
] as const
const lamps: ParamDef[] = LAMPS.flatMap(l => [f(l.id, `${l.label} : puissance`, 0, 12, l.power), pt(`${l.id}_at`, `${l.label} : position`, [...l.at]), f(`${l.id}_front`, `${l.label} : derrière / devant`, -1, 1, l.front), c(`${l.id}_color`, `${l.label} : couleur`, l.color), f(`${l.id}_soft`, `${l.label} : douceur`, 0, 1, l.soft)])
/** Une lampe posée sur l'image. À la distance du sujet, elle est exactement là où on la voit ; devant ou derrière, elle s'écarte de l'axe. */
const LAMP = `vec3 lamp(vec2 at,float front){float z=front>0.?mix(1.,.12,front):mix(1.,2.4,-front);return vec3((at-.5)*vec2(1.,uRes.y/uRes.x)/FL*(1.+1.8*abs(front)),z);}
vec3 wide(vec2 n){return vec3(n,-sqrt(max(.0025,1.-dot(n,n))));}
`
const GEO = `uniform sampler2D u_geo;`
const march = (i: number) => `${'rgb'[i]}`
const on = (v: (id: string) => number) => LAMPS.some(l => v(l.id) > 0.001)

const SHADOW = GEO + LAMP + `
/** Marche de la surface vers la lampe : si l'image montre quelque chose de plus près en chemin, la lampe est cachée. */
float open(vec3 a,vec3 l,float j){vec3 r=l-a;vec2 z=vec2(textureSize(u_geo,0));for(int i=1;i<=26;i++){float t=(float(i)-j)/26.;t=t*t*.97+.004;vec3 q=a+r*t;if(q.z<.02)break;vec2 u=seen(q);if(u.x<0.||u.y<0.||u.x>=1.||u.y>=1.)break;float d=q.z-texelFetch(u_geo,ivec2(u*z),0).z,k=.012*q.z+.02*t+q.z*q.z*uSpan.z*(uSpan.x-uSpan.y)*.012;if(d>k&&d<k+.1+.4*t)return 0.;}return 1.;}
/** Liseré : vu de la lampe de derrière, le bord du sujet s'allume. C'est le bord dont le voisin, du côté de la lampe, est bien plus loin. */
float rim(vec2 u,float z,vec2 to){vec2 d=normalize((to-u)*uRes+1e-3)*1.7*uPx/uRes,s=vec2(textureSize(u_geo,0));float a=0.;for(int i=1;i<=9;i++){vec2 q=u+d*float(i);if(q.x<0.||q.y<0.||q.x>=1.||q.y>=1.)break;a=max(a,smoothstep(.06,.16,texelFetch(u_geo,ivec2(q*s),0).z/z-1.)*(1.-float(i-1)/9.));}return a;}
` + main(`vec4 g=texture(u_geo,uv); vec3 n=wide(g.xy),a=pos(uv,g.z)+n*.014*g.z; vec2 px=floor(gl_FragCoord.xy); float j=fract(52.9829189*fract(dot(px,vec2(.06711056,.00583715)))),th=6.2831853*fract(j*7.13+.37); vec3 dz=vec3(cos(th),sin(th),0.)*sqrt(fract(j*3.7+.11)); vec3 v=vec3(1.); float e=0.;
  ${LAMPS.map((l, i) => `if(p_${l.id}>.001) v.${march(i)}=open(a,lamp(p_${l.id}_at,p_${l.id}_front)+dz*p_${l.id}_soft*.28,j);`).join('\n  ')}
  ${LAMPS.map(l => `if(p_${l.id}>.001&&p_${l.id}_front<0.) e=max(e,rim(uv,g.z,seen(lamp(p_${l.id}_at,p_${l.id}_front))));`).join('\n  ')}
  o=vec4(v,e);`)
/** Lisse les ombres sans traverser les contours : ni ceux de la distance, ni ceux de l'orientation. */
const smooth = (d: 'x' | 'y') => GEO + LAMP + main(`vec4 g=texture(u_geo,uv); vec3 n=wide(g.xy); vec2 h=${d === 'x' ? 'vec2(1.,0.)' : 'vec2(0.,1.)'}/uRes*max(1.,uPx*2.2); vec4 a=vec4(0.); float t=0.; for(int i=-5;i<=5;i++){vec2 u=uv+h*float(i); vec4 q=texture(u_geo,u); float w=exp(-float(i*i)*.07-abs(q.z-g.z)/g.z*45.)*pow(max(0.,dot(n,wide(q.xy))),4.)+1e-5; a+=P(u)*w; t+=w;} o=vec4(a.rgb/t,P(uv).a);`)

const FINAL = GEO + 'uniform sampler2D u_open;' + LAMP + main(`vec4 s=S(uv); if(!uHasRelief){o=s;return;} const vec3 W=vec3(.2126,.7152,.0722); float l=dot(toCode(s.a>0.?s.rgb/s.a:s.rgb),W);
  // Le relief est plus petit que l'image : il se recale sur ses contours.
  vec2 t=1./vec2(textureSize(u_geo,0)); vec4 g=vec4(0.),c=vec4(0.); vec3 v; float w=0.; bool sh=p_shadows>.001; for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 u=uv+vec2(x,y)*t; vec4 q=texture(u_geo,u); float k=exp(-abs(q.w-l)*22.-float(x*x+y*y)*.45)+1e-4; g+=q*k; c+=texture(u_open,u)*k; w+=k;} g/=w; c/=w; v=sh?mix(vec3(1.),c.rgb,p_shadows):vec3(1.);
  vec3 n=normalize(wide(g.xy)),p=pos(uv,g.z),V=normalize(-p),E=vec3(0.),H=vec3(0.); float edge=pow(1.-max(0.,dot(n,V)),3.);
  ${LAMPS.map((q, i) => `if(p_${q.id}>.001){vec3 L=lamp(p_${q.id}_at,p_${q.id}_front)-p; float d=length(L); L/=d; float r=p_${q.id}_soft*.45,k=max(0.,(dot(n,L)+r)/(1.+r)); vec3 e=p_${q.id}_color*p_${q.id}*v.${march(i)}*mix(1.,min(5.,.36/(d*d+.02)),p_falloff); E+=e*k; if(p_${q.id}_front<0.)E+=p_${q.id}_color*p_${q.id}*c.a*(.25+.75*edge+.35*max(0.,dot(n.xy,L.xy)))*1.1; H+=e*pow(max(0.,dot(n,normalize(L+V))),mix(70.,10.,p_${q.id}_soft))*(1.+5.*edge)*smoothstep(0.,.15,dot(n,L));}`).join('\n  ')}
  if(p_view==1){o=vec4(fromCode(vec3(n.x,-n.y,-n.z)*.5+.5),1.);return;} if(p_view==2){o=vec4(fromCode(vec3(clamp(1.15-.5*g.z,0.,1.))),1.);return;} if(p_view==3){o=vec4((p_ambient+E)*.18+H*p_shine*.05,1.);return;}
  vec3 m=s.rgb/mix(1.,shot(n),p_flatten); if(p_view==4){o=vec4(m,s.a);return;}
  o=vec4(m*(p_ambient+E)+H*p_shine*(.03*s.a+.3*dot(m,LUM)),s.a);`)

const passes: Pass[] = [
  { scale: 0.5, tag: 'geo', glsl: main(`if(!uHasRelief){o=vec4(0.,0.,1.,0.);return;} vec2 h=1./uRes; float z=Z(uv),w=0.; vec3 n=vec3(0.),l=vec3(0.); for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 u=uv+vec2(x,y)*h*1.3; float k=exp(-abs(Z(u)-z)/z*30.); n+=N(u)*k; w+=k;} n=normalize(n); n=normalize(vec3(n.xy*p_relief,n.z)); for(int i=0;i<4;i++){vec4 s=S(uv+(vec2(i&1,i>>1)-.5)*h*.5); l+=toCode(s.a>0.?s.rgb/s.a:s.rgb)*.25;} o=vec4(n.xy,z,dot(l,vec3(.2126,.7152,.0722)));`) },
  { scale: 0.5, when: on, glsl: SHADOW }, { scale: 0.5, when: on, glsl: smooth('x') }, { scale: 0.5, when: on, tag: 'open', glsl: smooth('y') },
  { glsl: FINAL },
]
export const STUDIO: EffectDef = {
  id: 'studio', label: 'Plateau de lumières', cat: 'Lumière', needs: ['relief'],
  doc: 'Rééclaire un plan filmé avec trois lampes qui épousent les volumes et portent des ombres, sans rien redessiner (analyze_surface obligatoire ; relight_shot fait tout d’un coup). Puissance 1 : autant que la lumière du tournage ; 0 : lampe éteinte. position se voit dans l’image ; derrière / devant : −1 loin derrière le sujet, 0 à sa hauteur, 1 près de la caméra. ambient garde la lumière du tournage, flatten en gomme les ombres sur les volumes. view montre les normales, la distance, la lumière seule ou l’image sans ses ombres. Un masque limite l’effet au sujet.',
  params: [...lamps, f('ambient', 'Lumière du tournage', 0, 2, 0.45), f('flatten', 'Gommer ses ombres', 0, 1, 0.6), f('shadows', 'Ombres portées', 0, 1, 0.75), f('falloff', 'Atténuation avec la distance', 0, 1, 0.5), f('shine', 'Brillance', 0, 1, 0.2), f('relief', 'Relief', 0, 2, 1), e('view', 'Affichage', ['résultat', 'normales', 'distance', 'lumière', 'sans ombres'], 'résultat')], passes,
}
/** La passe elle-même : pour la composition, ou pour la livrer à un autre logiciel. */
export const RELIEF_PASS: EffectDef = {
  id: 'relief-pass', label: 'Passe de relief', cat: 'Lumière', needs: ['relief'], doc: 'Remplace l’image par son relief (analyze_surface obligatoire) : normales (x à droite en rouge, y en haut en vert, z vers la caméra en bleu), distance (blanc au plus près), ou données brutes pour le nœud env-light. Une passe à exporter pour Nuke, Blender ou Resolve, en EXR de préférence.',
  params: [e('view', 'Affichage', ['normales', 'distance', 'données'], 'normales'), b('linear', 'Valeurs brutes, sans courbe', false)], passes: [{ glsl: main(`if(!uHasRelief){o=vec4(.5,.5,.5,1.);return;} vec3 n=N(uv); float z=tile(uv,2.); if(p_view==2){o=vec4(n.xy*.5+.5,clamp(1./(Z(uv)*2.),0.,1.),1.);return;} vec3 v=p_view==0?vec3(n.x,-n.y,-n.z)*.5+.5:vec3(z); o=vec4(p_linear?v:fromCode(v),1.);`) }],
}

/** Éclairages de départ. Chacun se règle ensuite lampe par lampe. */
export const LIGHTS: { id: string; label: string; doc: string; params: Record<string, any> }[] = [
  { id: 'portrait', label: 'Portrait doux', doc: 'Une grande source de côté, un débouchage léger, un liseré.', params: {} },
  { id: 'dramatique', label: 'Dramatique', doc: 'Une seule lampe dure de côté, le reste dans le noir.', params: { key: 2.6, key_at: [0.04, 0.16], key_front: 0.34, key_soft: 0.15, falloff: 0.3, key_color: '#ffe9cf', fill: 0.06, rim: 0.5, ambient: 0.1, flatten: 0.75, shadows: 0.95 } },
  { id: 'contre-jour', label: 'Contre-jour', doc: 'Une forte lumière derrière le sujet, son visage dans la pénombre.', params: { key: 0.35, key_front: 0.6, key_soft: 0.9, key_color: '#dfe8ff', fill: 0, rim: 3.5, rim_at: [0.7, 0.05], rim_front: -0.45, rim_color: '#fff1da', ambient: 0.35, flatten: 0.5 } },
  { id: 'soleil-couchant', label: 'Soleil couchant', doc: 'Un soleil bas et orangé, un ciel bleu en face.', params: { key: 2.4, key_at: [-0.05, 0.3], key_front: 0.3, key_color: '#ff9a4a', key_soft: 0.15, fill: 0.4, fill_color: '#8fb4ff', rim: 1.1, rim_at: [0.1, 0.25], rim_color: '#ffb066', ambient: 0.32, flatten: 0.65, falloff: 0.1 } },
  { id: 'nuit', label: 'Clair de lune', doc: 'Une lumière froide venue d’en haut, des ombres profondes.', params: { key: 0.6, key_at: [0.86, -0.05], key_front: 0.34, falloff: 0.2, key_color: '#8fb0ff', key_soft: 0.3, fill: 0.04, fill_color: '#6b86c9', rim: 0.7, rim_at: [0.2, 0.05], rim_color: '#a9c4ff', ambient: 0.07, flatten: 0.8, shadows: 0.9 } },
  { id: 'neon', label: 'Néons', doc: 'Rose d’un côté, bleu de l’autre.', params: { key: 1.6, key_at: [0, 0.4], key_front: 0.3, key_color: '#ff3ea5', key_soft: 0.5, fill: 1.5, fill_at: [1, 0.4], fill_front: 0.3, fill_color: '#25b6ff', fill_soft: 0.5, rim: 0.6, rim_color: '#b18cff', ambient: 0.12, flatten: 0.8, shine: 0.45 } },
  { id: 'fenetre', label: 'Lumière de fenêtre', doc: 'Une grande source très douce, froide, sur le côté.', params: { key: 1.6, key_at: [-0.05, 0.3], key_front: 0.34, key_color: '#e6efff', key_soft: 0.85, fill: 0.15, fill_color: '#ffe8cf', rim: 0.25, ambient: 0.3, flatten: 0.6 } },
  { id: 'studio', label: 'Studio', doc: 'Une lumière de face, large et égale.', params: { key: 1.1, key_at: [0.32, 0.12], key_front: 0.6, key_soft: 0.9, key_color: '#ffffff', fill: 0.7, fill_at: [0.72, 0.2], fill_color: '#ffffff', rim: 0.8, ambient: 0.25, flatten: 0.9, shadows: 0.5 } },
]
/** Tous les réglages d'un éclairage, lampes passées de l'autre côté si on le demande. */
export function lighting(id: string, mirror = false): Record<string, any> | undefined {
  const l = LIGHTS.find(x => x.id === id); if (!l) return; const o = { ...Object.fromEntries(STUDIO.params.filter(p => p.id !== 'view').map(p => [p.id, p.def])), ...l.params }
  return mirror ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k.endsWith('_at') ? [+(1 - v[0]).toFixed(4), v[1]] : v])) : o
}
/** D'où venait la lumière au tournage, en mots. `sun` : voir sunOf. */
export function sunWords(sun: number[], sure: number): { from: string; contrast: number; sure: number } {
  const n = Math.hypot(...sun), [x, y, z] = sun.map(v => v / Math.max(1e-6, n)); if (n < 0.12 || sure < 0.08) return { from: 'lumière sans direction nette', contrast: +Math.exp(2 * n).toFixed(1), sure }
  const l = [Math.abs(x) > 0.3 ? (x > 0 ? 'de la droite' : 'de la gauche') : '', y < -0.35 ? 'd’en haut' : y > 0.35 ? 'd’en bas' : '', z < -0.6 ? 'de face' : z > 0.3 ? 'de derrière' : ''].filter(Boolean); return { from: l.join(', ') || 'de face', contrast: +Math.exp(2 * n).toFixed(1), sure }
}
