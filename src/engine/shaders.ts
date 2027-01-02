import { COLOR_GLSL, gamutMatrix } from './color'

const g3 = (m: number[]) => `mat3(${[0, 3, 6, 1, 4, 7, 2, 5, 8].map(i => m[i].toFixed(10)).join(',')})`
export const HEAD = `#version 300 es
precision highp float;precision highp int;precision highp sampler3D;
in vec2 vUv;out vec4 o;
${COLOR_GLSL}
const mat3 AP1_709=${g3(gamutMatrix('ap1', 'rec709'))};
const mat3 R709_AP1=${g3(gamutMatrix('rec709', 'ap1'))};
vec3 toCode(vec3 v){v=AP1_709*v;return sign(v)*pow(abs(v),vec3(1./2.4));}
vec3 fromCode(vec3 v){return R709_AP1*(sign(v)*pow(abs(v),vec3(2.4)));}
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float hash3(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float noise(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(mix(hash3(i),hash3(i+vec3(1,0,0)),f.x),mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x),mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*noise(p);p=p*2.03+vec3(11.3,7.1,3.7);a*=.5;}return s/.96875;}
float gn(vec2 p,float s){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  #define G_(q) (hash(q+s*17.13)+hash(q*1.7+s*31.7+9.)+hash(q*2.3+s*7.9+21.)-1.5)
  return mix(mix(G_(i),G_(i+vec2(1,0)),f.x),mix(G_(i+vec2(0,1)),G_(i+vec2(1,1)),f.x),f.y);}
`
/** Source → linéaire AP1 prémultiplié, avec réduction filtrée en lumière linéaire. */
export const DECODE = HEAD + `
uniform sampler2D uTex,uCb,uCr;uniform int uSpace;uniform mat3 uM;uniform vec2 uRatio;uniform bool uStack;uniform bool uPremul;uniform bool uYuv;uniform vec4 uK;uniform int uRot,uNx,uNy;uniform vec2 uSrc;
// Image en trois plans : luminance pleine, couleur à demi. uK : zéro et étendue de la luminance, puis coefficients rouge et bleu ; l'étendue de la couleur s'en déduit.
vec4 px4(vec2 p){if(!uYuv)return texture(uTex,p);float c=uK.x>0.?255./224.:1.,y=(texture(uTex,p).r-uK.x)*uK.y,u=(texture(uCb,p).r-128./255.)*c,v=(texture(uCr,p).r-128./255.)*c,r=y+2.*(1.-uK.z)*v,b=y+2.*(1.-uK.w)*u;return vec4(clamp(vec3(r,(y-uK.z*r-uK.w*b)/(1.-uK.z-uK.w),b),0.,1.),1.);}
vec4 one(vec2 uv){
  vec2 q=uRot==90?vec2(uv.y,1.-uv.x):uRot==180?1.-uv:uRot==270?vec2(1.-uv.y,uv.x):uv; float a=1.; vec4 v;
  if(uStack){float hp=.5/uSrc.y; v=px4(vec2(q.x,clamp(q.y*.5,hp,.5-hp))); a=px4(vec2(q.x,clamp(.5+q.y*.5,.5+hp,1.-hp))).g;}
  else {v=px4(q); a=v.a; if(uPremul&&a>0.)v.rgb/=a;}
  return vec4(uM*decodeRGB(uSpace,v.rgb)*a,a);}
void main(){
  vec2 r=max(uRatio,1.); if(uNx==1&&uNy==1){o=one(vUv);return;}
  vec2 px=r/(uSrc*(uRot==90||uRot==270?vec2(1.):vec2(1.))); vec4 a=vec4(0.);float w=0.;
  for(int y=0;y<uNy;y++)for(int x=0;x<uNx;x++){vec2 d=(vec2(float(x),float(y))+.5)/vec2(float(uNx),float(uNy))*2.-1.; float k=(1.-.8*abs(d.x))*(1.-.8*abs(d.y)); a+=one(vUv+d*px*.75)*k; w+=k;} o=a/w;}`

export const TITLE_IN = HEAD + `uniform sampler2D uTex;void main(){vec4 v=texture(uTex,vUv);o=vec4(fromCode(v.rgb)*v.a,v.a);}`

/** Un nœud d'étalonnage. Le domaine de travail place le gris moyen vers 0,48 et le blanc à 1, que la source soit log ou Rec.709. */
export const GRADE = HEAD + `
uniform sampler2D uTex,uMask,uCurves,uUnder,uWarp,uSoftY;uniform sampler3D uLut;
uniform bool uLog,uHasMask,uHasCurves,uHasHue,uKeyShow,uHasLut,uHasZones,uHasLogW,uHasWarp,uHasDetail;uniform int uJoin,uLutSpace,uSrcSpace;uniform mat3 uSrcM,uSrcMi,uWB;uniform float uLutN,uLutMix;uniform vec3 uLutMin,uLutMax;
uniform float uMix,uExp,uCon,uPiv,uSat,uVib,uHue,uSh,uHi;uniform vec4 uLift,uGam,uGain,uOff,uLs,uLm,uLh,uZa[6],uZb[6];uniform vec2 uLr;uniform float uDetail;
vec3 enc(vec3 v){ if(!uLog) return toCode(v); return (vec3(encode1(16,v.r),encode1(16,v.g),encode1(16,v.b))-.0729055)/.7103; }
vec3 dec(vec3 g){ if(!uLog) return fromCode(g); g=g*.7103+.0729055; return vec3(decode1(16,g.r),decode1(16,g.g),decode1(16,g.b)); }
float Y(vec3 g){return dot(g,vec3(.2126,.7152,.0722));}
vec3 hsl(vec3 c){float mx=max(c.r,max(c.g,c.b)),mn=min(c.r,min(c.g,c.b)),d=mx-mn,h=0.; if(d>1e-5){h=mx==c.r?mod((c.g-c.b)/d,6.):mx==c.g?(c.b-c.r)/d+2.:(c.r-c.g)/d+4.; h/=6.;} return vec3(h,d,Y(c));}
float cv(int row,float x){return texture(uCurves,vec2((clamp(x,0.,1.)*1023.+.5)/1024.,(float(row)+.5)/9.)).r;}
float cx(int row,float x){float c=clamp(x,0.,1.);return cv(row,c)+(x-c);}
vec3 rotHue(vec3 c,float a){float y=Y(c);vec3 k=vec3(.57735);float s=sin(a),co=cos(a);vec3 r=c*co+cross(k,c)*s+k*dot(k,c)*(1.-co);return r+(y-Y(r));}
vec3 lutF(ivec3 p){return texelFetch(uLut,p,0).rgb;}
vec3 tetra(vec3 c){vec3 q=clamp((c-uLutMin)/(uLutMax-uLutMin),0.,1.)*(uLutN-1.);ivec3 i=ivec3(min(floor(q),vec3(uLutN-2.)));vec3 f=q-vec3(i);vec3 a=lutF(i),h=lutF(i+1);
  if(f.r>f.g){if(f.g>f.b)return a*(1.-f.r)+lutF(i+ivec3(1,0,0))*(f.r-f.g)+lutF(i+ivec3(1,1,0))*(f.g-f.b)+h*f.b;if(f.r>f.b)return a*(1.-f.r)+lutF(i+ivec3(1,0,0))*(f.r-f.b)+lutF(i+ivec3(1,0,1))*(f.b-f.g)+h*f.g;return a*(1.-f.b)+lutF(i+ivec3(0,0,1))*(f.b-f.r)+lutF(i+ivec3(1,0,1))*(f.r-f.g)+h*f.g;}
  if(f.b>f.g)return a*(1.-f.b)+lutF(i+ivec3(0,0,1))*(f.b-f.g)+lutF(i+ivec3(0,1,1))*(f.g-f.r)+h*f.r;if(f.b>f.r)return a*(1.-f.g)+lutF(i+ivec3(0,1,0))*(f.g-f.b)+lutF(i+ivec3(0,1,1))*(f.b-f.r)+h*f.r;return a*(1.-f.g)+lutF(i+ivec3(0,1,0))*(f.g-f.r)+lutF(i+ivec3(1,1,0))*(f.r-f.b)+h*f.b;}
void main(){
  // Lecture au pixel près : un échantillonnage filtré mêlerait un peu des voisins à chaque nœud.
  ivec2 px=ivec2(gl_FragCoord.xy); vec4 s=texelFetch(uTex,px,0); if(s.a<=0.){o=s;return;} vec3 lin=s.rgb/s.a, g0=enc(lin);
  float k=uMix; if(uHasMask)k*=texture(uMask,vUv).r;
  if(uKeyShow){o=vec4(mix(vec3(Y(lin))*.35,lin,uHasMask?texture(uMask,vUv).r:1.)*s.a,s.a);return;}
  vec3 v=uWB*lin*exp2(uExp);
  // Zones d'exposition, en diaphragmes autour du gris moyen : uZa couleur et exposition, uZb seuil, douceur, saturation, sens.
  if(uHasZones){float ev=log2(max(dot(v,LUM),1e-7)/.18),zs=1.; vec3 e=vec3(0.); for(int i=0;i<6;i++){float w=smoothstep(uZb[i].x-uZb[i].y,uZb[i].x+uZb[i].y,ev); if(uZb[i].w<0.)w=1.-w; e+=w*(uZa[i].rgb+uZa[i].a); zs*=mix(1.,uZb[i].z,w);} v*=exp2(e); float y0=dot(v,LUM); v=y0+(v-y0)*zs;}
  // L'aller-retour vers l'espace de réglage n'est jamais exact en simple précision : son erreur est retirée, vingt nœuds neutres rendent l'image intacte.
  vec3 g=enc(v),er=v-dec(g);
  g=(g-uPiv)*uCon+uPiv;
  float y=clamp(Y(g),0.,1.); float ny=y+uSh*.9*y*pow(1.-y,3.)*1.6+uHi*.7*(1.-pow(1.-y,2.))*y*y*.8; if(y>1e-4)g*=max(0.,ny/y); 
  vec3 L=uLift.rgb+uLift.a,G=1.+uGain.rgb+uGain.a,M=uGam.rgb+uGam.a;
  g=g*G+L*(1.-g); if(M!=vec3(0.))g=mix(g,sign(g)*pow(abs(g),1./max(vec3(.05),1.+M)),step(0.,g)); g+=uOff.rgb+uOff.a;
  if(uHasLogW){float yl=Y(g),ws=1.-smoothstep(uLr.x-.17,uLr.x+.17,yl),wh=smoothstep(uLr.y-.17,uLr.y+.17,yl),wm=max(0.,1.-ws-wh); g+=ws*(uLs.rgb+uLs.a)+wm*(uLm.rgb+uLm.a)+wh*(uLh.rgb+uLh.a);}
  if(uHasCurves){g=vec3(cx(0,g.r),cx(0,g.g),cx(0,g.b)); g=vec3(cx(1,g.r),cx(2,g.g),cx(3,g.b));}
  if(uHue!=0.)g=rotHue(g,radians(uHue));
  // Maillage de couleur : chaque teinte et saturation se déplace vers une autre, le voisinage suit.
  if(uHasWarp){vec3 h=hsl(g); float a=h.x*6.2831853; vec4 d=texture(uWarp,vec2((h.x*64.+.5)/65.,clamp(h.y,0.,1.)*63./64.+.5/64.)); vec2 p=h.y*vec2(cos(a),sin(a))+d.xy; if(h.y>1e-4&&(d.x!=0.||d.y!=0.||d.z!=0.)){float b=length(p)>1e-5?atan(p.y,p.x):a; g=rotHue(g,b-a); float y1=Y(g); g=(y1+(g-y1)*length(p)/max(hsl(g).y,1e-4))*(1.+d.z);}}
  float st=uSat;
  if(uHasHue){vec3 h=hsl(g); float w=smoothstep(.01,.12,h.y); g=rotHue(g,(cv(4,h.x)-.5)*2.0944*w); st*=mix(1.,cv(5,h.x)*2.,w)*(cv(7,h.z)*2.)*(cv(8,h.y)*2.); g*=mix(1.,.35+cv(6,h.x)*1.3,w);}
  if(uVib!=0.){float c=hsl(g).y; st*=1.+uVib*(1.-smoothstep(0.,.6,c));}
  float yy=Y(g); g=yy+(g-yy)*st;
  if(uHasDetail){float y2=Y(g0),dl=y2-texture(uSoftY,vUv).r; g+=dl/(1.+abs(dl)*5.)*uDetail*1.6*clamp(4.*y2*(1.-y2),0.,1.);}
  vec3 r=dec(g)+er;
  if(uHasLut){vec3 a; if(uLutSpace==0)a=toCode(r); else if(uLutSpace==1)a=vec3(encode1(16,r.r),encode1(16,r.g),encode1(16,r.b)); else a=encodeRGB(uSrcSpace,uSrcMi*r); vec3 t=tetra(a); t=uLutSpace==1?vec3(decode1(16,t.r),decode1(16,t.g),decode1(16,t.b)):fromCode(t); r=mix(r,t,uLutMix);}
  vec3 z=mix(lin,r,k); if(uJoin>0){vec4 u=texelFetch(uUnder,px,0); vec3 w=u.a>0.?u.rgb/u.a:vec3(0.); z=uJoin==1?w+z-lin:mix(w,r,k);} o=vec4(z*s.a,s.a);}`


const QUAL_HEAD = HEAD + `uniform sampler2D uTex,uIn,uPrevK;uniform bool uLog;
vec3 enc(vec3 v){ if(!uLog) return toCode(v); return (vec3(encode1(16,v.r),encode1(16,v.g),encode1(16,v.b))-.0729055)/.7103; }
vec3 dec(vec3 g){ if(!uLog) return fromCode(g); g=g*.7103+.0729055; return vec3(decode1(16,g.r),decode1(16,g.g),decode1(16,g.b)); }
float Y(vec3 g){return dot(g,vec3(.2126,.7152,.0722));}
vec3 hsl(vec3 c){float mx=max(c.r,max(c.g,c.b)),mn=min(c.r,min(c.g,c.b)),d=mx-mn,h=0.; if(d>1e-5){h=mx==c.r?mod((c.g-c.b)/d,6.):mx==c.g?(c.b-c.r)/d+2.:(c.r-c.g)/d+4.; h/=6.;} return vec3(h,d,Y(c));}
`
/** Ce qu'un nœud garde de l'image : une plage de teinte, de rouge, vert et bleu, de lumière, ou des couleurs prélevées. uKp : couleurs prélevées, w = 1 ajoute, -1 retire. */
export const QUALIFY = QUAL_HEAD + `uniform int uMode,uKn;uniform bool uInv;uniform vec3 uKa,uKb,uKc;uniform vec4 uKp[32];uniform vec2 uTol,uClean;uniform float uDen,uPx;uniform vec2 uRes;
float band(float x,vec3 k){return smoothstep(k.x-k.z-1e-4,k.x,x)*(1.-smoothstep(k.y,k.y+k.z+1e-4,x));}

vec3 at(vec2 p){vec4 t=texture(uTex,p);return enc(t.a>0.?t.rgb/t.a:vec3(0.));}
vec3 uvy(vec3 g){float y=Y(g);return vec3((g.b-y)/1.8556,(g.r-y)/1.5748,y*.4);}
void main(){vec3 g=at(vUv);
  // Débruitage de la couleur, guidé par la lumière : le grain ne troue plus la sélection et les contours restent en place.
  if(uDen>0.){float y0=Y(g),w=1.;vec3 a=g;for(int i=1;i<=28;i++){float t=float(i)*2.39996,r=sqrt(float(i)/28.)*uDen*14.*uPx;vec3 q=at(vUv+vec2(cos(t),sin(t))*r/uRes);float k=exp(-abs(Y(q)-y0)*18.);a+=q*k;w+=k;}g=a/w;}
  float q=1.;
  if(uMode==0){vec3 h=hsl(g);float dh=abs(fract(h.x-uKa.x+.5)-.5);q=uKa.y>=.999?1.:(1.-smoothstep(uKa.y*.5,uKa.y*.5+uKa.z+1e-4,dh))*smoothstep(.004,.03,h.y);q*=band(h.y,uKb)*band(h.z,uKc);}
  else if(uMode==1)q=band(g.r,uKa)*band(g.g,uKb)*band(g.b,uKc);
  else if(uMode==2)q=band(Y(g),uKc);
  else{vec3 p=uvy(g);float da=1e3,ds=1e3;for(int i=0;i<uKn;i++){float d=length(p-uKp[i].xyz);if(uKp[i].w>0.)da=min(da,d);else ds=min(ds,d);}q=(1.-smoothstep(uTol.x,uTol.x+uTol.y+1e-4,da))*smoothstep(-uTol.y*.5-1e-4,uTol.y*.5+1e-4,ds-da);}
  if(uInv)q=1.-q; o=vec4(clamp((q-uClean.x)/max(uClean.y-uClean.x,1e-3),0.,1.));}`
/** Étend (uR > 0) ou contracte la sélection, en pixels. */
export const KEY_GROW = HEAD + `uniform sampler2D uTex;uniform vec2 uRes;uniform float uR;void main(){float m=texture(uTex,vUv).r;for(int i=0;i<40;i++){float t=float(i)*2.39996,r=sqrt((float(i)+.5)/40.)*abs(uR);float q=texture(uTex,vUv+vec2(cos(t),sin(t))*r/uRes).r;m=uR>0.?max(m,q):min(m,q);}o=vec4(m);}`
export const KEY_JOIN = HEAD + `uniform sampler2D uTex,uB,uC;uniform bool uHasA,uHasB,uHasC;void main(){o=vec4((uHasA?texture(uTex,vUv).r:1.)*(uHasB?texture(uB,vUv).r:1.)*(uHasC?1.-texture(uC,vUv).r:1.));}`
/** Couleurs moyennes autour de points, dans l'espace où le nœud les verra. */
export const PROBE = QUAL_HEAD + `uniform vec2 uPt[32],uRes;void main(){vec2 p=uPt[int(gl_FragCoord.x)];vec4 a=vec4(0.);for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++)a+=texture(uTex,p+vec2(x,y)*max(vec2(1.)/uRes,vec2(.0008)));o=vec4(enc(a.a>0.?a.rgb/a.a:vec3(0.)),1.);}`
export const SOFT_Y = QUAL_HEAD + `void main(){vec4 s=texture(uTex,vUv);o=vec4(Y(enc(s.a>0.?s.rgb/s.a:vec3(0.))));}`

/** Rendu d'affichage. 1 : référé à la scène (courbe à pied et épaule) ; 2 : épaule seule ; les valeurs SDR sous le genou restent exactes. */
export const DRT = HEAD + `uniform sampler2D uTex;uniform int uMode;uniform float uPeak,uWhite;
float scene(float x){const float p=1.22,g=.11;float w=pow(uWhite,p),q=pow(.18,p);float k=q*(g/uPeak-1.)/(q/w-g/uPeak);float A=uPeak*(w+k)/w;if(x<=0.)return x*.3;float z=pow(x,p);return A*z/(z+k);}
float sh(float x){float n=.75*uPeak;if(x<=n)return x;float w=max(uWhite,uPeak*1.01);float t=(min(x,w)-n)/(w-n),r=(w-n)/(uPeak-n);return n+(uPeak-n)*(1.-pow(1.-t,r));}
void main(){vec4 s=texture(uTex,vUv);if(s.a<=0.){o=s;return;}vec3 v=s.rgb/s.a;
 if(uMode==1){vec3 c=vec3(scene(v.r),scene(v.g),scene(v.b));float y=dot(v,LUM);float d=smoothstep(2.,uWhite,y)*.6;c=mix(c,vec3(dot(c,LUM)),d);v=c;}else v=vec3(sh(v.r),sh(v.g),sh(v.b));o=vec4(v*s.a,s.a);}`

export const FX_HEAD = HEAD + `
uniform sampler2D uSrc,uPrev,uMatte,uDepth;uniform bool uHasDepth;uniform vec2 uRes;uniform float uTime,uFrame,uDur,uPx,uScale,uI;uniform mat3 uTrack,uRef;
vec4 S(vec2 u){return texture(uSrc,u);}
vec4 P(vec2 u){return texture(uPrev,u);}
float M(vec2 u){vec3 q=uRef*vec3(u,1.);return texture(uMatte,q.xy/q.z).r;}
float D(vec2 u){vec3 q=uRef*vec3(u,1.);return texture(uDepth,q.xy/q.z).r;}
vec2 trackP(vec2 p){vec3 q=uTrack*vec3(p,1.);return q.xy/q.z;}
vec2 trackF(vec2 p){return trackP(p);}
`
/** Passe de relief, lue par les effets qui la demandent. N(u) : vers où regarde la surface (x à droite, y en bas, z au fond). Z(u) : sa distance, celle du sujet valant 1. pos(u, z) : sa place dans l'espace, pour une focale normale. */
export const RELIEF_HEAD = `uniform sampler2D uRelief;uniform bool uHasRelief;uniform vec3 uSpan,uSun;
float tile(vec2 u,float k){vec3 q=uRef*vec3(u,1.);vec2 p=clamp(q.xy/q.z,0.,1.);float h=float(textureSize(uRelief,0).y)/3.;return texture(uRelief,vec2(p.x,(clamp(p.y*h,.5,h-.5)+k*h)/(3.*h))).r;}
vec3 N(vec2 u){vec2 a=vec2(tile(u,0.),tile(u,1.))*2.-1.;return normalize(vec3(a,-sqrt(max(.0025,1.-dot(a,a)))));}
float Z(vec2 u){return 1./(max(1e-6,mix(uSpan.y,uSpan.x,tile(u,2.)))*uSpan.z);}
const float FL=1.4;
vec3 pos(vec2 u,float z){return vec3((u-.5)*vec2(1.,uRes.y/uRes.x)/FL*z,z);}
vec2 seen(vec3 p){return p.xy/p.z*FL/vec2(1.,uRes.y/uRes.x)+.5;}
/** Ce que la lumière du tournage a donné à une surface, face à la caméra valant 1. */
float shot(vec3 n){return clamp(exp(dot(uSun,n)+uSun.z),.3,3.5);}
`

export const TR_HEAD = HEAD + `uniform sampler2D uA,uB,uPrev,uKeep;uniform int uI;uniform float uT,uTime,uPx;uniform vec2 uRes;vec4 A(vec2 u){return texture(uA,u);}vec4 B(vec2 u){return texture(uB,u);}vec4 P(vec2 u){return texture(uPrev,u);}vec4 Q(vec2 u){return texture(uKeep,u);}
const float PI=3.14159265;
/** Hors du cadre, l'image continue en miroir : aucun bord ne se voit pendant un mouvement. */
vec2 mir(vec2 q){return 1.-abs(1.-mod(q,2.));}
bool inside(vec2 q){return q.x>=0.&&q.x<=1.&&q.y>=0.&&q.y<=1.;}
/** Rayon de la caméra à travers le point p de l'écran, contre un rectangle de centre c et de côtés X, Y : u reçoit la position dans l'image, z la distance. */
bool hit(vec2 p,vec3 c,vec3 X,vec3 Y,out vec2 u,out float z){vec3 e=vec3(0.,0.,-1.8),r=vec3(p,1.8),n=cross(X,Y);float k=dot(r,n);z=1e9;u=vec2(0.);if(abs(k)<1e-6)return false;float t=dot(c-e,n)/k;if(t<=.02)return false;vec3 h=e+r*t-c;u=vec2(dot(h,X)/dot(X,X),dot(h,Y)/dot(Y,Y))+.5;z=t;return inside(u);}
`

export const MASK_SHAPE = HEAD + `uniform sampler2D uAcc,uPts;uniform int uType,uOp,uN;uniform bool uFirst;uniform vec4 uBox;uniform float uRot,uSoft,uAsp,uOpa;uniform mat3 uInv;uniform vec4 uBounds;
void main(){vec3 z=uInv*vec3(vUv,1.);vec2 p=z.xy/z.z;vec2 as=vec2(uAsp,1.);float d;
 if(uType==3){vec2 a=uBox.xy*as,b=uBox.zw*as,v=b-a;float t=dot(p*as-a,v)/max(dot(v,v),1e-6);d=0.;float m=(1.-smoothstep(0.,1.,t))*uOpa;float acc=uFirst?(uOp==1?1.:0.):texture(uAcc,vUv).r;o=vec4(uOp==1?acc*(1.-m):uOp==2?acc*m:max(acc,m));return;}
 vec2 q=(p-uBox.xy)*as;float c=cos(-uRot),s=sin(-uRot);q=mat2(c,s,-s,c)*q;vec2 h=uBox.zw*as;
 if(uType==0){float k0=length(q/h),k1=length(q/(h*h));d=k0<1e-4?-min(h.x,h.y):k0*(k0-1.)/k1;}
 else if(uType==1){vec2 e=abs(q)-h;d=length(max(e,0.))+min(max(e.x,e.y),0.);}
 else{vec2 pp=p*as;float acc=uFirst?(uOp==1?1.:0.):texture(uAcc,vUv).r;
  if(pp.x<uBounds.x||pp.y<uBounds.y||pp.x>uBounds.z||pp.y>uBounds.w){o=vec4(uOp==2?0.:acc);return;}
  d=1e9;float sg=1.,fe=0.,pw=.7*length(vec2(length(dFdx(pp)),length(dFdy(pp))));vec3 prev=texelFetch(uPts,ivec2(uN-1,0),0).xyz;prev.xy*=as;
  for(int i=0;i<uN;i++){vec3 v=texelFetch(uPts,ivec2(i,0),0).xyz;v.xy*=as;vec2 e=prev.xy-v.xy,w=pp-v.xy;float k=clamp(dot(w,e)/max(dot(e,e),1e-9),0.,1.);vec2 b=w-e*k;float z=dot(b,b);if(z<d){d=z;fe=mix(v.z,prev.z,k);}bvec3 cc=bvec3(pp.y>=v.y,pp.y<prev.y,e.x*w.y>e.y*w.x);if(all(cc)||all(not(cc)))sg=-sg;prev=v;}
  d=sg*sqrt(d);float sf=max(uSoft+fe,1.5*pw);float m=(1.-smoothstep(-sf*.5,sf*.5,d))*uOpa;o=vec4(uOp==1?acc*(1.-m):uOp==2?acc*m:max(acc,m));return;}
 float sf=max(uSoft,1.5*fwidth(d));float m=(1.-smoothstep(-sf*.5,sf*.5,d))*uOpa;float acc=uFirst?(uOp==1?1.:0.):texture(uAcc,vUv).r;o=vec4(uOp==1?acc*(1.-m):uOp==2?acc*m:max(acc,m));}`
export const MASK_MATTE = HEAD + `uniform sampler2D uAcc,uMatte;uniform bool uHas;uniform mat3 uRef;void main(){vec3 q=uRef*vec3(vUv,1.);vec2 u=q.xy/q.z;float m=texture(uMatte,u).r;if(u.x<0.||u.x>1.||u.y<0.||u.y>1.)m=0.;o=vec4(m*(uHas?texture(uAcc,vUv).r:1.));}`
export const MASK_GROW = HEAD + `uniform sampler2D uTex;uniform vec2 uR;uniform float uSign;void main(){float m=texture(uTex,vUv).r;for(int i=0;i<24;i++){float t=float(i)*.2618;float k=i%2==0?1.:.6;float q=texture(uTex,vUv+vec2(cos(t),sin(t))*uR*k).r;m=uSign>0.?max(m,q):min(m,q);}o=vec4(m);}`
export const BLUR = HEAD + `uniform sampler2D uTex;uniform vec2 uD;uniform float uR;uniform bool uInv;void main(){float st=max(1.,uR*3./24.),w=0.;vec4 a=vec4(0.);for(int i=-24;i<=24;i++){float x=float(i)*st;float g=exp(-x*x/(2.*uR*uR+1e-6));a+=texture(uTex,vUv+uD*x)*g;w+=g;}o=a/w;if(uInv)o=1.-o;}`
export const APPLY_MASK = HEAD + `uniform sampler2D uTex,uMask;void main(){o=texture(uTex,vUv)*texture(uMask,vUv).r;}`
export const MIX_MASK = HEAD + `uniform sampler2D uA,uB,uMask;uniform bool uHas;uniform float uK;void main(){o=mix(texture(uA,vUv),texture(uB,vUv),uK*(uHas?texture(uMask,vUv).r:1.));}`

/** Place le plan dans le cadre. uE : pixels de sortie par unité de source, pour adoucir les bords ; uFull : le plan couvre tout le cadre, sans bord à dessiner ; uAff : ni perspective ni suivi en homographie. */
export const TRANSFORM = HEAD + `uniform sampler2D uTex;uniform mat3 uInv[17];uniform int uN,uSS;uniform vec4 uCrop;uniform float uOp;uniform vec2 uRes,uIn,uE[17];uniform int uFilt;uniform bool uAff,uFull;
vec4 cub(vec2 uv){vec2 p=uv*uIn-.5,i=floor(p),f=p-i;vec2 w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f);vec2 w12=w1+w2,t0=(i-.5)/uIn,t3=(i+2.5)/uIn,t12=(i+.5+w2/w12)/uIn;
 vec4 r=texture(uTex,vec2(t12.x,t0.y))*w12.x*w0.y+texture(uTex,vec2(t0.x,t12.y))*w0.x*w12.y+texture(uTex,t12)*w12.x*w12.y+texture(uTex,vec2(t3.x,t12.y))*w3.x*w12.y+texture(uTex,vec2(t12.x,t3.y))*w12.x*w3.y;float w=w12.x*w0.y+w0.x*w12.y+w12.x*w12.y+w3.x*w12.y+w12.x*w3.y;return max(r/w,vec4(0.));}
/** Lanczos à trois lobes, le plus piqué ; cubique de Mitchell, sans rebond sur les contours. */
float kr(float x){x=abs(x);if(uFilt==2)return x<1e-4?1.:x>=3.?0.:3.*sin(3.14159265*x)*sin(1.04719755*x)/(9.8696044*x*x);return x<1.?((7.*x-12.)*x*x+16./3.)/6.:x<2.?(((-7./3.*x+12.)*x-20.)*x+32./3.)/6.:0.;}
vec4 wide(vec2 uv){vec2 p=uv*uIn-.5;ivec2 i=ivec2(floor(p));vec2 f=p-vec2(i);int R=uFilt==2?3:2;vec4 a=vec4(0.);float w=0.;for(int y=1-R;y<=R;y++)for(int x=1-R;x<=R;x++){float k=kr(float(x)-f.x)*kr(float(y)-f.y);a+=texelFetch(uTex,clamp(i+ivec2(x,y),ivec2(0),ivec2(uIn)-1),0)*k;w+=k;}return max(a/w,vec4(0.));}
vec4 smp(vec2 q){if(uFilt==0)return texture(uTex,q);if(uFilt==1)return cub(q);if(uFilt==4)return texelFetch(uTex,clamp(ivec2(floor(q*uIn)),ivec2(0),ivec2(uIn)-1),0);return wide(q);}
void main(){vec4 a=vec4(0.);for(int k=0;k<uN;k++)for(int y=0;y<uSS;y++)for(int x=0;x<uSS;x++){vec2 u=vUv;if(uSS>1)u+=((vec2(float(x),float(y))+.5)/float(uSS)-.5)/uRes;vec3 z=uInv[k]*vec3(u,1.);vec2 q=z.xy;if(!uAff){if(z.z<=0.)continue;q/=z.z;}
 if(uFull){a+=smp(q);continue;}
 vec2 c=clamp((q-uCrop.xy)*uE[k]+.5,0.,1.)*clamp((1.-uCrop.zw-q)*uE[k]+.5,0.,1.);if(c.x*c.y<=0.)continue;a+=smp(q)*c.x*c.y;}o=a/float(uN*uSS*uSS)*uOp;}`

export const BLEND = HEAD + `uniform sampler2D uA,uB;uniform int uMode;
vec3 bl(vec3 b,vec3 s){if(uMode==2)return 1.-(1.-b)*(1.-s);if(uMode==3)return b*s;if(uMode==4)return mix(2.*b*s,1.-2.*(1.-b)*(1.-s),step(.5,b));if(uMode==5)return mix(b-(1.-2.*s)*b*(1.-b),b+(2.*s-1.)*(mix(((16.*b-12.)*b+4.)*b,sqrt(max(b,0.)),step(.25,b))-b),step(.5,s));if(uMode==6)return mix(2.*b*s,1.-2.*(1.-b)*(1.-s),step(.5,s));if(uMode==7)return max(b,s);if(uMode==8)return min(b,s);if(uMode==9)return abs(b-s);const vec3 W=vec3(.2126,.7152,.0722);if(uMode==10)return s+(dot(b,W)-dot(s,W));if(uMode==11)return b+(dot(s,W)-dot(b,W));return s;}
void main(){vec4 a=texture(uA,vUv),b=texture(uB,vUv);if(uMode==0){o=b+a*(1.-b.a);return;}if(uMode==1){o=vec4(a.rgb+b.rgb,a.a+b.a*(1.-a.a));return;}if(b.a<=0.){o=a;return;}vec3 s=toCode(b.rgb/b.a),d=toCode(a.a>0.?a.rgb/a.a:vec3(0.));vec3 r=fromCode(bl(clamp(d,0.,1.),clamp(s,0.,1.)));o=vec4(mix(b.rgb,r*b.a,a.a)+a.rgb*(1.-b.a),b.a+a.a*(1.-b.a));}`

/** Encodage final. uPack : 16 bits par canal répartis sur deux texels 8 bits (octet faible, octet fort). */
// Fichier vidéo → image : la lumière dans une texture, les deux plans de couleur l'un sous l'autre dans une autre. La couleur est interpolée en cubique, à sa vraie place (entre deux lignes, sur la colonne de gauche). uK : échelle, rien, Kr, Kb.
const CUBIC = `vec4 cub(float t){float a=t*t,b=a*t;return vec4(-.5*t+a-.5*b,1.-2.5*a+1.5*b,.5*t+2.*a-1.5*b,-.5*a+.5*b);}`
/** Premier temps, en 4:2:0 : les deux couleurs prennent toute la hauteur. En deux temps, chaque point lit cinq fois moins de valeurs. */
export const UNPACK_V = `#version 300 es
precision highp float;precision highp int;uniform highp sampler2D uCol;uniform ivec2 uC;out vec4 o;
${CUBIC}vec2 ch(int x,int y){y=clamp(y,0,uC.y-1);return vec2(texelFetch(uCol,ivec2(x,y),0).r,texelFetch(uCol,ivec2(x,y+uC.y),0).r);}
void main(){ivec2 p=ivec2(gl_FragCoord.xy);float q=float(p.y)*.5-.25;int y=int(floor(q));vec4 v=cub(q-float(y));o=vec4(v.x*ch(p.x,y-1)+v.y*ch(p.x,y)+v.z*ch(p.x,y+1)+v.w*ch(p.x,y+2),0.,1.);}`
/** `sub` : les couleurs ont la moitié de la largeur. `tall` : elles sortent du premier temps ; sinon les deux plans sont l'un sous l'autre. */
export const UNPACK = (sub: boolean, tall: boolean) => `#version 300 es
precision highp float;precision highp int;uniform highp sampler2D uTex,uCol;uniform ivec2 uC;uniform vec4 uK;uniform bool uFull;out vec4 o;
vec2 ch(int x,int y){x=clamp(x,0,uC.x-1);return ${tall ? 'texelFetch(uCol,ivec2(x,y),0).rg' : 'vec2(texelFetch(uCol,ivec2(x,y),0).r,texelFetch(uCol,ivec2(x,y+uC.y),0).r)'};}
void main(){ivec2 p=ivec2(gl_FragCoord.xy);float m=uK.x;float y=texelFetch(uTex,p,0).r*m;vec2 c;
  ${sub ? 'int x=p.x>>1;if((p.x&1)==1)c=.5625*(ch(x,p.y)+ch(x+1,p.y))-.0625*(ch(x-1,p.y)+ch(x+2,p.y));else c=ch(x,p.y);' : 'c=ch(p.x,p.y);'}
  float u=c.x*m-128.,v=c.y*m-128.;
  if(uFull){y/=255.;u/=255.;v/=255.;}else{y=(y-16.)/219.;u/=224.;v/=224.;}
  float kr=uK.z,kb=uK.w,kg=1.-kr-kb;float r=y+2.*(1.-kr)*v,b=y+2.*(1.-kb)*u;o=vec4(clamp(vec3(r,(y-kr*r-kb*b)/kg,b),0.,1.),1.);}`
/** Image finie → ses deux couleurs, avant la réduction en hauteur. `sub` : moitié de la largeur, centrée sur la colonne de gauche. */
export const PACK_H = (sub: boolean) => `#version 300 es
precision highp float;precision highp int;uniform highp sampler2D uTex;uniform ivec2 uSize;uniform vec2 uK;out vec4 o;
vec3 px(int x,int y){return texelFetch(uTex,ivec2(clamp(x,0,uSize.x-1),y),0).rgb;}
void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec3 c;${sub ? 'int x=p.x*2;c=.5*px(x,p.y)+.28125*(px(x-1,p.y)+px(x+1,p.y))-.03125*(px(x-3,p.y)+px(x+3,p.y));' : 'c=px(p.x,p.y);'}
  float y=dot(c,vec3(uK.x,1.-uK.x-uK.y,uK.y));o=vec4((c.b-y)/(2.*(1.-uK.y)),(c.r-y)/(2.*(1.-uK.x)),0.,1.);}`
/** Image finie → plans vidéo bout à bout, quatre valeurs par texel, prêts pour l'encodeur. En 8 bits, une trame régulière évite les bandes dans les dégradés. */
export const PACK = (sub: [number, number], bits: number) => `#version 300 es
precision highp float;precision highp int;uniform highp sampler2D uTex,uCol;uniform ivec2 uSize;uniform vec2 uK;out vec4 o;
float bayer(ivec2 p){int x=p.x^p.y,y=p.y;return (float(((x&1)<<5)|((y&1)<<4)|((x&2)<<2)|((y&2)<<1)|((x&4)>>1)|((y&4)>>2))+.5)/64.;}
const float z=${2 ** (bits - 8)}.;float fin(float v,ivec2 p){return ${bits === 8 ? 'floor(v+bayer(p))/255.' : 'floor(v+.5)/65535.'};}
float light(ivec2 p){return fin((16.+219.*dot(texelFetch(uTex,p,0).rgb,vec3(uK.x,1.-uK.x-uK.y,uK.y)))*z,p);}
vec2 at(int x,int y){return texelFetch(uCol,ivec2(x,clamp(y,0,uSize.y-1)),0).rg;}
float tint(ivec2 p){ivec2 C=uSize>>ivec2(${sub});${sub[0] ? 'p.y*=2;if(p.x>=C.x){p.x-=C.x;p.y++;}' : ''}bool r=p.y>=C.y;if(r)p.y-=C.y;
  vec2 c;${sub[1] ? 'int y=p.y*2;c=.43359375*(at(p.x,y)+at(p.x,y+1))+.11328125*(at(p.x,y-1)+at(p.x,y+2))-.03515625*(at(p.x,y-2)+at(p.x,y+3))-.01171875*(at(p.x,y-3)+at(p.x,y+4));' : 'c=at(p.x,p.y);'}
  return fin(clamp((128.+224.*(r?c.y:c.x))*z,16.*z,240.*z),p);}
void main(){ivec2 q=ivec2(gl_FragCoord.xy);q.x*=4;if(q.y<uSize.y)o=vec4(light(q),light(q+ivec2(1,0)),light(q+ivec2(2,0)),light(q+ivec2(3,0)));
  else{q.y-=uSize.y;o=vec4(tint(q),tint(q+ivec2(1,0)),tint(q+ivec2(2,0)),tint(q+ivec2(3,0)));}}`
/** Image finie → XYZ 12 bits de la projection en salle, six octets par point, centrée dans le cadre de la copie. Blanc à 48 cd/m² dans une échelle qui va à 52,37. */
export const XYZ = `#version 300 es
precision highp float;precision highp int;uniform highp sampler2D uTex;uniform ivec2 uSize,uBox;uniform mat3 uM;out vec4 o;
int code(int k){int n=k/6;ivec2 p=ivec2(n%uBox.x,n/uBox.x)-(uBox-uSize)/2;if(any(lessThan(p,ivec2(0)))||any(greaterThanEqual(p,uSize)))return 0;
  vec3 v=uM*pow(clamp(texelFetch(uTex,p,0).rgb,0.,1.),vec3(2.4));return int(floor(4095.*pow(clamp(v[(k%6)/2]*48./52.37,0.,1.),1./2.6)+.5))<<4;}
void main(){ivec2 q=ivec2(gl_FragCoord.xy);int k=(q.y*uBox.x*3/2+q.x)*4;int a=code(k),b=code(k+2);o=vec4(a&255,a>>8,b&255,b>>8)/255.;}`
export const OUTPUT = HEAD + `uniform sampler2D uTex,uCmp;uniform int uSpace,uPack,uView;uniform mat3 uM;uniform vec3 uBg;uniform bool uFlip,uAlpha,uTone,uDither,uHasCmp;uniform float uSplit,uFrame,uPeak;
vec3 enc(vec2 uv,sampler2D t,out float al){vec4 s=texture(t,uv);al=s.a;vec3 v=uAlpha?(s.a>0.?s.rgb/s.a:vec3(0.)):s.rgb+uBg*(1.-s.a);v=uM*v;if(uTone){float m=max(v.r,max(v.g,v.b));if(m>.75){float t=(min(m,uPeak)-.75)/(uPeak-.75);v*=(.75+.25*(1.-pow(1.-t,(uPeak-.75)/.25)))/m;}}return clamp(encodeRGB(uSpace,max(v,0.)),0.,1.);}
void main(){vec2 uv=uFlip?vec2(vUv.x,1.-vUv.y):vUv;float al;
 if(uPack==1){vec2 sz=vec2(textureSize(uTex,0));ivec2 p=ivec2(gl_FragCoord.xy);vec2 u=(vec2(float(p.x/2),float(p.y))+.5)/sz;vec3 c=enc(u,uTex,al);uvec4 q=uvec4(vec4(c,uAlpha?al:1.)*65535.+.5);uvec2 r=(p.x&1)==0?q.rg:q.ba;o=vec4(float(r.x&255u),float(r.x>>8),float(r.y&255u),float(r.y>>8))/255.;return;}
 if(uPack==2){vec3 c=enc(vUv,uTex,al);o=vec4(c,uAlpha?al:1.);return;}
 vec3 c=(uHasCmp&&uv.x<uSplit)?enc(uv,uCmp,al):enc(uv,uTex,al);
 if(uHasCmp&&abs(uv.x-uSplit)<1./float(textureSize(uTex,0).x))c=vec3(1.);
 if(uView==1){float y=dot(c,vec3(.2126,.7152,.0722));c=y<.02?vec3(.35,0.,.6):y<.1?vec3(0.,.2,.9):y>.985?vec3(1.,0.,0.):y>.92?vec3(1.,.9,0.):abs(y-.48)<.03?vec3(0.,.75,.2):abs(y-.62)<.03?vec3(1.,.55,.65):vec3(y);}
 if(uView==2)c=vec3(al);if(uView>2&&uView<6)c=vec3(uView==3?c.r:uView==4?c.g:c.b);if(uView==6)c=vec3(dot(c,vec3(.2126,.7152,.0722)));if(uView==7)c=mix(c,vec3(1.,.12,.08),.55*(1.-al));
 if(uDither)c+=(hash(gl_FragCoord.xy+uFrame)-hash(gl_FragCoord.yx+uFrame*1.7+3.))/255.*.5;o=vec4(c,1.);}`
