// Gestion des couleurs. Espace de travail : linéaire ACEScg (AP1), blanc de référence SDR = 1,0 (203 nits en HDR).
import { inv3, mul3 } from '../core/util'
import type { InputSpace, OutputSpace } from '../core/types'

type XY = [number, number]
const D65: XY = [0.3127, 0.329], ACES_W: XY = [0.32168, 0.33767]
const PRIM: Record<string, [XY, XY, XY, XY]> = {
  rec709: [[0.64, 0.33], [0.3, 0.6], [0.15, 0.06], D65],
  p3d65: [[0.68, 0.32], [0.265, 0.69], [0.15, 0.06], D65],
  rec2020: [[0.708, 0.292], [0.17, 0.797], [0.131, 0.046], D65],
  ap1: [[0.713, 0.293], [0.165, 0.83], [0.128, 0.044], ACES_W],
  sgamut3cine: [[0.766, 0.275], [0.225, 0.8], [0.089, -0.087], D65],
  awg3: [[0.684, 0.313], [0.221, 0.848], [0.0861, -0.102], D65],
  awg4: [[0.7347, 0.2653], [0.1424, 0.8576], [0.0991, -0.0308], D65],
  vgamut: [[0.73, 0.28], [0.165, 0.84], [0.1, -0.03], D65],
  cinemagamut: [[0.74, 0.27], [0.17, 1.14], [0.08, -0.1], D65],
  rwg: [[0.780308, 0.304253], [0.121595, 1.493994], [0.095612, -0.084589], D65],
  bmdwg5: [[0.7177215, 0.3171181], [0.228041, 0.861569], [0.1005841, -0.0820452], [0.312717, 0.3290312]],
  dgamut: [[0.71, 0.31], [0.21, 0.88], [0.09, -0.08], D65],
}
const xyz = ([x, y]: XY) => [x / y, 1, (1 - x - y) / y]
const mv = (m: number[], v: number[]) => [0, 1, 2].map(r => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2])
export function rgbToXyz(name: string) {
  const [r, g, b, w] = PRIM[name], c = [xyz(r), xyz(g), xyz(b)]
  const m = [c[0][0], c[1][0], c[2][0], c[0][1], c[1][1], c[2][1], c[0][2], c[1][2], c[2][2]]
  const s = mv(inv3(m), xyz(w))
  return m.map((v, i) => v * s[i % 3])
}
const BRAD = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296]
export function cat(from: number[], to: number[]) {
  const a = mv(BRAD, from), b = mv(BRAD, to)
  return mul3(inv3(BRAD), mul3([b[0] / a[0], 0, 0, 0, b[1] / a[1], 0, 0, 0, b[2] / a[2]], BRAD))
}
/** Primaires écrites dans un fichier (rouge, vert, bleu, blanc) → AP1. */
export function fromPrimaries(c: number[]) { const w: XY = [c[6], c[7]], P = PRIM; P.fichier = [[c[0], c[1]], [c[2], c[3]], [c[4], c[5]], w]; return gamutMatrix('fichier', 'ap1') }
/** Primaires d'un espace, dans l'ordre d'un en-tête OpenEXR. */
export const primariesOf = (name: string) => PRIM[name].flat()
export function gamutMatrix(from: string, to: string) {
  if (from === to) return [1, 0, 0, 0, 1, 0, 0, 0, 1]
  return mul3(inv3(rgbToXyz(to)), mul3(cat(xyz(PRIM[from][3]), xyz(PRIM[to][3])), rgbToXyz(from)))
}

export interface SpaceDef { id: number; label: string; gamut: string; /** Référé à la scène : reçoit le rendu d'affichage. 2 = HDR référé à l'écran. */ scene: 0 | 1 | 2 }
export const SPACES: Record<InputSpace, SpaceDef> = {
  rec709: { id: 0, label: 'Rec.709 (gamma 2.4)', gamut: 'rec709', scene: 0 },
  srgb: { id: 1, label: 'sRGB', gamut: 'rec709', scene: 0 },
  p3d65: { id: 0, label: 'P3-D65', gamut: 'p3d65', scene: 0 },
  linear: { id: 2, label: 'Linéaire Rec.709', gamut: 'rec709', scene: 2 },
  slog3: { id: 3, label: 'Sony S-Log3 / S-Gamut3.Cine', gamut: 'sgamut3cine', scene: 1 },
  logc3: { id: 4, label: 'ARRI LogC3 (EI 800)', gamut: 'awg3', scene: 1 },
  logc4: { id: 5, label: 'ARRI LogC4', gamut: 'awg4', scene: 1 },
  vlog: { id: 6, label: 'Panasonic V-Log', gamut: 'vgamut', scene: 1 },
  clog3: { id: 7, label: 'Canon Log 3 / Cinema Gamut', gamut: 'cinemagamut', scene: 1 },
  log3g10: { id: 8, label: 'RED Log3G10 / RWG', gamut: 'rwg', scene: 1 },
  bmdfilm5: { id: 9, label: 'Blackmagic Film Gen 5', gamut: 'bmdwg5', scene: 1 },
  flog2: { id: 10, label: 'Fujifilm F-Log2', gamut: 'rec2020', scene: 1 },
  nlog: { id: 11, label: 'Nikon N-Log', gamut: 'rec2020', scene: 1 },
  applelog: { id: 12, label: 'Apple Log', gamut: 'rec2020', scene: 1 },
  dlog: { id: 13, label: 'DJI D-Log / D-Gamut', gamut: 'dgamut', scene: 1 },
  pq: { id: 14, label: 'HDR10 / PQ (Rec.2100)', gamut: 'rec2020', scene: 2 },
  hlg: { id: 15, label: 'HLG (Rec.2100)', gamut: 'rec2020', scene: 2 },
  acescct: { id: 16, label: 'ACEScct', gamut: 'ap1', scene: 1 },
  /** Retours de trucage et images de synthèse : même codage, mais la mise en image du rush de départ. */
  acescct0: { id: 16, label: 'ACEScct, image déjà finie', gamut: 'ap1', scene: 0 },
  acescct2: { id: 16, label: 'ACEScct, image de synthèse', gamut: 'ap1', scene: 2 },
  cineon: { id: 17, label: 'Cineon, film numérisé', gamut: 'rec709', scene: 1 },
}
export const OUTPUTS: Record<OutputSpace, { id: number; label: string; gamut: string; hdr: boolean }> = {
  rec709: { id: 0, label: 'Rec.709 (SDR)', gamut: 'rec709', hdr: false },
  p3d65: { id: 0, label: 'P3-D65 (SDR)', gamut: 'p3d65', hdr: false },
  pq: { id: 14, label: 'Rec.2100 PQ (HDR10)', gamut: 'rec2020', hdr: true },
  hlg: { id: 15, label: 'Rec.2100 HLG', gamut: 'rec2020', hdr: true },
}

/** Valeur vidéo de sortie → lumière linéaire, 1 = blanc SDR. En HLG, exact pour un gris. */
export function decodeOut(o: OutputSpace, v: number) {
  v = Math.min(1, Math.max(0, v)); if (o === 'pq') { const p = v ** (1 / 78.84375); return 10000 / 203 * (Math.max(0, p - 0.8359375) / (18.8515625 - 18.6875 * p)) ** (1 / 0.1593017578125) }
  return o === 'hlg' ? (v <= 0.5 ? v * v / 3 : (Math.exp((v - 0.55991073) / 0.17883277) + 0.28466892) / 12) ** 1.2 * 1000 / 203 : v ** 2.4
}
/** Lumière linéaire → valeur vidéo de sortie. */
export function encodeOut(o: OutputSpace, l: number) { if (!OUTPUTS[o].hdr) return Math.max(0, l) ** (1 / 2.4); let a = 0, b = 1; for (let i = 0; i < 22; i++) { const m = (a + b) / 2; if (decodeOut(o, m) < l) a = m; else b = m } return b }
/** Matrice de balance des blancs en AP1. temp > 0 réchauffe, tint > 0 tire vers le magenta. */
export function whiteBalance(temp: number, tint: number) {
  if (!temp && !tint) return [1, 0, 0, 0, 1, 0, 0, 0, 1]
  // Déplacement en mireds le long du lieu des corps noirs, puis perpendiculairement pour la teinte.
  const m = 1e6 / 6504 + temp * 0.9, T = 1e6 / m
  const x = T > 7000 ? -4.607e9 / T ** 3 + 2.9678e6 / T ** 2 + 99.11 / T + 0.244063 : T > 4000 ? -4.607e9 / T ** 3 + 2.9678e6 / T ** 2 + 99.11 / T + 0.244063 : -0.2661239e9 / T ** 3 - 0.2343589e6 / T ** 2 + 877.6956 / T + 0.17991
  const y = T > 4000 ? -3 * x * x + 2.87 * x - 0.275 : -0.9549476 * x ** 3 - 1.37418593 * x * x + 2.09137015 * x - 0.16748867
  const x0 = (() => { const t = 6504; return -4.607e9 / t ** 3 + 2.9678e6 / t ** 2 + 99.11 / t + 0.244063 })(), y0 = -3 * x0 * x0 + 2.87 * x0 - 0.275
  const a = cat(xyz([x0, y0]), xyz([x, y - tint * 0.0006]))
  return mul3(inv3(rgbToXyz('ap1')), mul3(a, rgbToXyz('ap1')))
}

export const COLOR_GLSL = /* glsl */`
float lg2(float x){return log2(max(x,1e-10));}
float lg10(float x){return log(max(x,1e-10))*0.4342944819;}
float p10(float x){return exp(x*2.302585093);}
float spow(float x,float g){return sign(x)*pow(abs(x),g);}
float pqToNits(float v){float p=pow(clamp(v,0.,1.),1./78.84375);return 10000.*pow(max(p-.8359375,0.)/(18.8515625-18.6875*p),1./.1593017578125);}
float nitsToPq(float n){float y=pow(clamp(n/10000.,0.,1.),.1593017578125);return pow((.8359375+18.8515625*y)/(1.+18.6875*y),78.84375);}
float decode1(int s,float v){
  if(s==0) return spow(v,2.4);
  if(s==1) return v<=.04045? v/12.92 : pow((v+.055)/1.055,2.4);
  if(s==2) return v;
  if(s==3) return v>=171.2102946929/1023. ? p10((v*1023.-420.)/261.5)*(.18+.01)-.01 : (v*1023.-95.)*.01125/(171.2102946929-95.);
  if(s==4) return v>5.367655*.010591+.092809 ? (p10((v-.385537)/.247190)-.052272)/5.555556 : (v-.092809)/5.367655;
  if(s==5){ const float a=(262144.-16.)/117.45,b=(1023.-95.)/1023.,c=95./1023.; float sl=(7.*log(2.)*exp2(7.-14.*c/b))/(a*b); float t=(exp2(14.*(-c/b)+6.)-64.)/a; return v<0.? v*sl+t : (exp2(14.*((v-c)/b)+6.)-64.)/a; }
  if(s==6) return v<.181 ? (v-.125)/5.6 : p10((v-.598206)/.241514)-.00873;
  if(s==7){ float x = v<.097465473 ? -(p10((.12783901-v)/.36726845)-1.)/14.98325 : v<=.15277891 ? (v-.12512219)/1.9754798 : (p10((v-.12240537)/.36726845)-1.)/14.98325; return x*.9; }
  if(s==8) return (v<0. ? v/15.1927 : (p10(v/.224282)-1.)/155.975327)-.01;
  if(s==9) return v<.13388378343467 ? (v-.09246575342465753)/8.283605932402494 : exp((v-.5300133392291939)/.08692876065491224)-.005494072432257808;
  if(s==10) return v<.100686685370811 ? (v-.092864)/8.799461 : (p10((v-.384316)/.245281)-.064829)/5.555556;
  if(s==11) return v<452./1023. ? pow(v*1023./650.,3.)-.0075 : exp((v*1023.-619.)/150.);
  if(s==12){ const float R0=-.05641088,Rt=.01,c=47.28711236,b=.00964052,g=.08550479,d=.69336945; float Pt=c*(Rt-R0)*(Rt-R0); return v>=Pt ? exp2((v-d)/g)-b : v>=0. ? sqrt(v/c)+R0 : R0; }
  if(s==13) return v<=.14 ? (v-.0929)/6.025 : (p10(3.89616*v-2.27752)-.0108)/.9892;
  if(s==16) return v<=.155251141552511 ? (v-.0729055341958355)/10.5402377416545 : exp2(v*17.52-9.72);
  if(s==17) return (p10((v*1023.-685.)/300.)-.0107977516)/.9892022484;
  return v;
}
float encode1(int s,float x){
  if(s==0) return spow(x,1./2.4);
  if(s==1) return x<=.0031308 ? x*12.92 : 1.055*pow(x,1./2.4)-.055;
  if(s==2) return x;
  if(s==3) return x>=.01125 ? (420.+lg10((x+.01)/(.18+.01))*261.5)/1023. : (x*(171.2102946929-95.)/.01125+95.)/1023.;
  if(s==4) return x>.010591 ? .247190*lg10(5.555556*x+.052272)+.385537 : 5.367655*x+.092809;
  if(s==5){ const float a=(262144.-16.)/117.45,b=(1023.-95.)/1023.,c=95./1023.; float sl=(7.*log(2.)*exp2(7.-14.*c/b))/(a*b); float t=(exp2(14.*(-c/b)+6.)-64.)/a; return x>=t ? (lg2(a*x+64.)-6.)/14.*b+c : (x-t)/sl; }
  if(s==6) return x<.01 ? 5.6*x+.125 : .241514*lg10(x+.00873)+.598206;
  if(s==7){ x/=.9; return x<-.014 ? .12783901-.36726845*lg10(-x*14.98325+1.) : x<=.014 ? 1.9754798*x+.12512219 : .36726845*lg10(x*14.98325+1.)+.12240537; }
  if(s==8){ x+=.01; return x<0. ? x*15.1927 : .224282*lg10(x*155.975327+1.); }
  if(s==9) return x<.005 ? 8.283605932402494*x+.09246575342465753 : .08692876065491224*log(x+.005494072432257808)+.5300133392291939;
  if(s==10) return x<.000889 ? 8.799461*x+.092864 : .245281*lg10(5.555556*x+.064829)+.384316;
  if(s==11) return x<.328 ? 650./1023.*pow(max(x+.0075,0.),1./3.) : (150.*log(x)+619.)/1023.;
  if(s==12){ const float R0=-.05641088,Rt=.01,c=47.28711236,b=.00964052,g=.08550479,d=.69336945; return x>=Rt ? g*lg2(x+b)+d : x>=R0 ? c*(x-R0)*(x-R0) : 0.; }
  if(s==13) return x<=.0078 ? 6.025*x+.0929 : lg10(x*.9892+.0108)*.256663+.584555;
  if(s==16) return x<=.0078125 ? 10.5402377416545*x+.0729055341958355 : (lg2(x)+9.72)/17.52;
  if(s==17) return (685.+300.*lg10(max(x*.9892022484+.0107977516,1e-6)))/1023.;
  return x;
}
const vec3 L2020=vec3(.2627,.678,.0593);
vec3 decodeRGB(int s,vec3 v){
  if(s==14) return vec3(pqToNits(v.r),pqToNits(v.g),pqToNits(v.b))/203.;
  if(s==15){ vec3 e=vec3(0.); for(int i=0;i<3;i++){float x=max(v[i],0.); e[i]= x<=.5 ? x*x/3. : (exp((x-.55991073)/.17883277)+.28466892)/12.;} float Y=dot(e,L2020); return e*pow(max(Y,1e-6),.2)*1000./203.; }
  return vec3(decode1(s,v.r),decode1(s,v.g),decode1(s,v.b));
}
vec3 encodeRGB(int s,vec3 x){
  if(s==14) return vec3(nitsToPq(x.r*203.),nitsToPq(x.g*203.),nitsToPq(x.b*203.));
  if(s==15){ vec3 d=max(x*203./1000.,0.); float Y=dot(d,L2020); vec3 e=d*pow(max(Y,1e-6),-.2/1.2); vec3 o; for(int i=0;i<3;i++){float v=e[i]; o[i]= v<=1./12. ? sqrt(3.*v) : .17883277*log(12.*v-.28466892)+.55991073;} return o; }
  return vec3(encode1(s,x.r),encode1(s,x.g),encode1(s,x.b));
}
const vec3 LUM=vec3(.2722287,.6740818,.0536895);
`
