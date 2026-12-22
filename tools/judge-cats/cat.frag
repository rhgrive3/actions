#version 300 es
precision highp float; precision highp int;
uniform vec2 uOff,uRes; uniform int uKind,uPose; uniform float uYaw; out vec4 O;
#define FUR .125
float h31(vec3 p){p=fract(p*vec3(.1031,.1030,.0973));p+=dot(p,p.yxz+33.33);return fract((p.x+p.y)*p.z);}
float vn(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z);}
float smin(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float smax(float a,float b,float k){return -smin(-a,-b,k);}
float ell(vec3 p,vec3 r){float k0=length(p/r),k1=length(p/(r*r));return k0*(k0-1.)/k1;}
float cap(vec3 p,vec3 a,vec3 b,float r1,float r2){vec3 pa=p-a,ba=b-a;float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.);return length(pa-ba*h)-mix(r1,r2,h);}
mat2 R(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
// ---- pose
struct P{vec3 head;float hx,hy,hz;vec3 armL,armR,elL,elR;float body;};
vec3 gHL; // head-local point
bool big(){return uKind==0;}
vec3 headC(){return uPose==2?(big()?vec3(0.,.98,.95):vec3(0.,.86,.8)):(big()?vec3(0.,2.22,.12):vec3(0.,1.68,.1));}
vec3 headR(){return big()?vec3(1.24,.96,.96):vec3(1.12,.93,.9);}
vec3 toHead(vec3 p){p-=headC();
 if(uPose==0){p.xy*=R(.06);p.yz*=R(-.05);} if(uPose==1){p.xy*=R(-.13);p.yz*=R(.2);} if(uPose==2){p.xy*=R(.2);p.yz*=R(-.16);} return p;}
float eyeX(){return big()?.47:.45;} float eyeY(){return big()?.12:.02;}
vec3 eyeC(float s){vec3 r=headR();float x=eyeX()*s,y=eyeY();float z=r.z*sqrt(max(0.,1.-x*x/(r.x*r.x)-y*y/(r.y*r.y)));return vec3(x,y,z-.1);}
float eyeR(){return big()?.285:.3;}
// fur distance; writes material tint coords
float furD(vec3 p){
 vec3 q=toHead(p),r=headR();float d=ell(q,r);
 d=smin(d,ell(q-vec3(0.,-.32,.1),vec3(r.x*.96,.5,r.z*.86)),.3);                 // cheeks
 float ax=abs(q.x);vec3 a=vec3(ax,q.yz);
 d=smin(d,ell(a-vec3(.17,-.2,r.z*.9),vec3(.25,.2,.2)),.16);                      // muzzle
 d=smin(d,ell(q-vec3(0.,-.4,r.z*.8),vec3(.24,.16,.2)),.14);                       // chin
 vec3 e=a-vec3(r.x*.6,r.y*.78,-.05);e.xy*=R(uPose==2?.95:.42);                    // ears
 float ear=max(ell(e-vec3(0.,.12,0.),vec3(.33,.5,.17)),-e.y-.35);
 ear=smax(ear,-(ell(e-vec3(0.,.12,.17),vec3(.2,.36,.13))),.06);
 d=smin(d,ear,.12);
 // brow and lids
 float ly=uPose==1?.27:(uPose==2?-.5:.09); if(!big()&&uPose==0)ly=.24;
 for(int i=-1;i<=1;i+=2){vec3 c=q-eyeC(float(i));vec3 cc=c;cc.xy*=R((big()?-.22:.12)*float(i));
  float lid=smax(length(c)-eyeR()-.035,-(cc.y-ly)+0.,.03);
  float low=smax(length(c)-eyeR()-.03,(cc.y+(uPose==2?.35:.22)),.03);
  d=smin(d,min(lid,uPose==2?9.:low),.03);}
 float s=big()?1.:.72;
 if(uPose!=2){
  vec3 bc=vec3(0.,.98*s+(big()?.0:.02),0.);
  d=smin(d,ell(p-bc,vec3(.86,1.,.74)*s),.28);
  d=smin(d,ell(p-bc-vec3(0.,-.28*s,.1),vec3(.95,.72,.82)*s),.25);                // belly
  vec3 l=vec3(abs(p.x),p.yz);
  d=smin(d,cap(l,vec3(.44,.42,.1)*s,vec3(.5,.02,.16)*s,.32*s,.25*s),.16);
  d=smin(d,ell(l-vec3(.5,-.1,.34)*s,vec3(.3,.2,.42)*s),.12);                     // feet
  if(uPose==0){float da=cap(l,vec3(.74,1.42,.1)*s,vec3(1.02,.86,.34)*s,.26*s,.24*s);da=smin(da,length(l-vec3(1.,.78,.4)*s)-.29*s,.1);d=smin(d,da,.09);}
  else{ // win: his right arm (screen left when facing us is -x) raised, the other on the hip
   vec3 ua=vec3(.7,1.42,.05)*s,ub=big()?vec3(1.6,1.82,.3):vec3(1.3,1.16,.25),uc=big()?vec3(1.86,2.5,.42):vec3(1.52,1.72,.35);
   float up=cap(p,ua,ub,.28*s,.24*s);up=smin(up,cap(p,ub,uc,.24*s,.23*s),.1);
   up=smin(up,length(p-uc-vec3(.03,.16,.04)*s)-.32*s,.1);
   float dn=cap(p,vec3(-.72,1.42,.1)*s,vec3(-1.16,1.05,.12)*s,.26*s,.23*s);dn=smin(dn,cap(p,vec3(-1.16,1.05,.12)*s,vec3(-.82,.72,.52)*s,.23*s,.24*s),.1);
   d=smin(d,min(up,dn),.09);}
  // tail
  vec3 t0=vec3(-.5,.35,-.6)*s,t1=vec3(-1.35,.35,-.75)*s,t2=vec3(-1.75,1.,-.75)*s,t3=vec3(-1.5,1.55,-.7)*s;
  float t=smin(cap(p,t0,t1,.2*s,.2*s),smin(cap(p,t1,t2,.2*s,.2*s),cap(p,t2,t3,.2*s,.24*s),.1),.1);
  d=smin(d,t,.14);
 }else{ // face-down flop: the body is a low loaf behind the chin
  d=smin(d,ell(p-vec3(0.,.62,-.35)*s,vec3(1.02,.74,1.15)*s),.3);
  d=smin(d,ell(p-vec3(0.,.72,-1.05)*s,vec3(.92,.86,.8)*s),.3);
  vec3 l=vec3(abs(p.x),p.yz);
  float da=cap(l,vec3(.72,.35,.35)*s,vec3(1.42,.12,1.05)*s,.27*s,.23*s);da=smin(da,ell(l-vec3(1.55,.1,1.2)*s,vec3(.3,.2,.33)*s),.1);
  d=smin(d,da,.1);
  vec3 t0=vec3(.5,.35,-1.5)*s,t1=vec3(1.5,.16,-1.2)*s,t2=vec3(2.15,.16,-.5)*s;
  d=smin(d,smin(cap(p,t0,t1,.2*s,.2*s),cap(p,t1,t2,.2*s,.23*s),.1),.14);
 }
 return d;}
vec3 neckP(vec3 p){float s=big()?1.:.72;return uPose==2?p-vec3(0.,.66,.35)*s:p-vec3(0.,big()?1.5:1.36,.04)*s;}
vec2 hardD(vec3 p){ // d, id
 vec3 q=toHead(p),r=headR();vec2 o=vec2(9.,0.);float d;
 if(uPose!=2){for(int i=-1;i<=1;i+=2){d=length(q-eyeC(float(i)))-eyeR();if(d<o.x)o=vec2(d,i<0?1.:2.);}}
 vec3 nz=q-vec3(0.,-.04,r.z*1.13);d=ell(nz,vec3(.115,.075,.07));d=smin(d,ell(nz-vec3(0.,-.05,0.),vec3(.04,.06,.05)),.05);if(d<o.x)o=vec2(d,3.);
 if(uPose==2){for(int i=-1;i<=1;i+=2){vec3 c=q-eyeC(float(i));vec2 k=c.xy-vec2(0.,.12);float a=atan(k.x,-k.y);a=clamp(a,-1.1,1.1);vec3 on=vec3(sin(a)*.25,.06-cos(a)*.25,0.);float br=eyeR()+.035+FUR;on.z=sqrt(max(0.,br*br-dot(on.xy,on.xy)));vec3 h=eyeC(float(i))+on;d=length(q-h)-.045;if(d<o.x)o=vec2(d,7.);}}
 if(uPose==1){d=ell(q-vec3(0.,-.42,r.z*.98),vec3(.2,.2,.13));if(d<o.x)o=vec2(d,4.);d=ell(q-vec3(0.,-.5,r.z*1.03),vec3(.12,.08,.1));if(d<o.x)o=vec2(d,5.);}
 // striped referee scarf
 float s=big()?1.:.72;vec3 n=neckP(p);if(uPose==2)n.yz*=R(-.9);else n.yz*=R(.12);
 vec2 tq=vec2(length(n.xz*vec2(.82,.96))-(uPose==2?.9:.86)*s,n.y);d=length(tq*vec2(1.,.72))-.21*s;d*=.75;
 if(uPose!=2){vec3 k=n-vec3(.36,-.1,1.06)*s;d=smin(d,length(k)-.2*s,.05);
  vec3 m=k-vec3(.05,-.4,.03)*s;m.xy*=R(.2);m.yz*=R(-.12);vec3 b=abs(m)-vec3(.2,.4,.05)*s;float t1=length(max(b,0.))+min(max(b.x,max(b.y,b.z)),0.)-.03;d=min(d,t1);}
 if(d<o.x)o=vec2(d,6.);
 return o;}
vec3 nrmF(vec3 p){vec2 e=vec2(.004,0.);return normalize(vec3(furD(p+e.xyy)-furD(p-e.xyy),furD(p+e.yxy)-furD(p-e.yxy),furD(p+e.yyx)-furD(p-e.yyx)));}
vec3 nrmH(vec3 p){vec2 e=vec2(.003,0.);return normalize(vec3(hardD(p+e.xyy).x-hardD(p-e.xyy).x,hardD(p+e.yxy).x-hardD(p-e.yxy).x,hardD(p+e.yyx).x-hardD(p-e.yyx).x));}
vec3 coat(vec3 p){
 vec3 q=toHead(p),r=headR();float s=big()?1.:.72;float w=(vn(p*7.)-.5)*.1;
 bool head=ell(q,r*1.18)<.02||q.y>.7&&uPose!=2;
 if(big()){
  vec3 dark=vec3(.036,.034,.05),lite=vec3(.9,.87,.82);float k=0.;
  if(head){float blaze=.07+.2*smoothstep(.75,-.15,q.y);k=smoothstep(.05,-.05,abs(q.x)-blaze+w)*step(0.,q.z);
   k=max(k,smoothstep(.06,-.06,length((q-vec3(0.,-.46,r.z*.95))/vec3(.74,.5,.8))-1.+w));
   vec3 e=vec3(abs(q.x),q.yz)-vec3(r.x*.6,r.y*.78,-.05);e.xy*=R(uPose==2?.95:.42);float in_=ell(e-vec3(0.,.12,.17),vec3(.23,.4,.17));if(in_<.0)return vec3(.75,.42,.4);}
  else if(uPose!=2){k=smoothstep(.06,-.06,length((p-vec3(0.,.86,.75))/vec3(.56,.82,.5))-1.+w);
   k=max(k,smoothstep(.05,-.05,p.y-.12+w)*step(.0,p.z+.2));
   if(uPose==0)k=max(k,smoothstep(.05,-.05,length(vec3(abs(p.x),p.yz)-vec3(1.,.74,.42))-.33+w));
   else{k=max(k,smoothstep(.05,-.05,length(p-vec3(1.89,2.7,.46))-.37+w));k=max(k,smoothstep(.05,-.05,length(p-vec3(-.8,.7,.55))-.3+w));}
   k=max(k,smoothstep(.05,-.05,length(p-vec3(-1.5,1.6,-.7))-.32+w));}
  else{k=smoothstep(.05,-.05,length(vec3(abs(p.x),p.yz)-vec3(1.55,.1,1.2))-.42+w);k=max(k,smoothstep(.05,-.05,length(p-vec3(2.2,.16,-.45))-.3+w));}
  return mix(dark,lite,k);
 }
 vec3 base=vec3(.78,.33,.09),str=vec3(.42,.12,.03),lite=vec3(.95,.82,.66);float k=0.,st;
 if(head){st=sin(q.x*21.)*smoothstep(.12,.4,q.y)*step(abs(q.x),.42)*step(0.,q.z);st=max(st,sin(q.y*19.+abs(q.x)*4.)*smoothstep(.55,.8,abs(q.x)));
  k=smoothstep(.06,-.06,length((q-vec3(0.,-.4,r.z*1.))/vec3(.6,.42,.8))-1.+w);
  vec3 e=vec3(abs(q.x),q.yz)-vec3(r.x*.6,r.y*.78,-.05);e.xy*=R(uPose==2?.95:.42);if(ell(e-vec3(0.,.12,.17),vec3(.23,.4,.17))<0.)return vec3(.9,.5,.42);}
 else{st=sin(p.y*17.+p.x*2.+w*8.);if(uPose==2)st=sin(p.z*15.+w*8.);k=smoothstep(.06,-.06,length((p-vec3(0.,.86,.75)*s)/(vec3(.5,.8,.5)*s))-1.+w);if(uPose==2)k=0.;
  k=max(k,smoothstep(.05,-.05,p.y-.06+w)*(uPose==2?0.:1.));}
 return mix(mix(base,str,smoothstep(.35,.75,st+w*2.)*.85),lite,k);}
float map(vec3 p){return min(furD(p),hardD(p).x);}
float ao(vec3 p,vec3 n){float o=0.,k=1.;for(int i=1;i<=4;i++){float h=.09*float(i);o+=(h-map(p+n*h))*k;k*=.6;}return clamp(1.-1.5*o,.0,1.);}
float shad(vec3 p,vec3 l){float r=1.,t=.12;for(int i=0;i<14;i++){float d=map(p+l*t);r=min(r,7.*d/t);t+=clamp(d,.07,.3);if(r<.01||t>4.)break;}return clamp(r,0.,1.);}
const vec3 L=normalize(vec3(.45,.95,.75)),RM=normalize(vec3(-.7,.45,-.75)),RM2=normalize(vec3(.9,.3,-.5));
vec3 lit(vec3 c,vec3 n,vec3 v,float o,float s,float wrap){float d=clamp((dot(n,L)+wrap)/(1.+wrap),0.,1.);
 vec3 r=c*(d*mix(.35,1.,s)*vec3(2.35,2.2,2.0)+(.5+.5*n.y)*o*vec3(.62,.68,.85)+.16*o*vec3(1.,.75,.6));
 float f=pow(1.-clamp(dot(n,v),0.,1.),2.5);r+=(c*.7+.05)*f*(clamp(dot(n,RM),0.,1.)*1.5+clamp(dot(n,RM2),0.,1.)*1.1)*vec3(.9,.95,1.15);return r;}
vec3 hardC(vec3 p,float id,vec3 v){vec3 n=nrmH(p);float o=ao(p,n);vec3 q=toHead(p);
 if(id<2.5){float s=id<1.5?-1.:1.;vec3 c=normalize(q-eyeC(s));vec3 look=normalize(vec3(s*.12+(uPose==1?0.:.1),uPose==1?.05:-.02,1.));
  float a=acos(clamp(dot(c,look),-1.,1.));vec3 e=c-look*dot(c,look);float sl=length(e*vec3(big()?1.5:1.15,1.,1.));
  vec3 iris=big()?mix(vec3(.55,.78,.12),vec3(.95,.82,.1),smoothstep(.2,.75,a)):mix(vec3(.1,.55,.62),vec3(.35,.85,.75),smoothstep(.2,.75,a));
  vec3 col=mix(iris,vec3(.93,.94,.9),smoothstep(.78,.86,a));col=mix(col,vec3(.02,.05,.03),smoothstep(.72,.78,a)*(1.-smoothstep(.8,.87,a))*.9);
  col=mix(vec3(.008),col,smoothstep(big()?.3:.42,big()?.34:.46,sl));
  vec3 r=lit(col,n,v,max(o,.45),.9,.3);vec3 h=normalize(L+v);r+=pow(max(dot(n,h),0.),240.)*3.;r+=smoothstep(.985,.992,dot(n,normalize(vec3(-.35,.5,.8))))*1.2;r+=smoothstep(.985,.99,dot(n,normalize(vec3(.35,-.35,.87))))*.25;return r;}
 if(id<3.5){vec3 r=lit(vec3(.72,.2,.22),n,v,o,1.,.2);r+=pow(max(dot(n,normalize(L+v)),0.),50.)*.7;return r;}
 if(id<4.5)return lit(vec3(.17,.02,.04),n,v,o,.7,.2);
 if(id>6.5)return lit(big()?vec3(.85,.82,.75):vec3(.06,.02,.01),n,v,1.,1.,.3);
 if(id<5.5)return lit(vec3(.85,.25,.3),n,v,1.,1.,.3);
 float sc=big()?1.:.72;vec3 k=neckP(p);if(uPose==2)k.yz*=R(-.9);else k.yz*=R(.12);float a=atan(k.x,k.z);float st=sin(a*11.);
 vec3 kn=k-vec3(.36,-.1,1.06)*sc;if(uPose!=2&&length(kn.xy)<1.1*sc&&k.z>.8*sc&&kn.y<-.17*sc&&abs(kn.x)<.42*sc)st=sin(kn.y/sc*21.);
 vec3 c=mix(vec3(.025,.024,.035),vec3(.93,.93,.96),smoothstep(-.12,.12,st));c*=.9+.2*vn(p*vec3(90.,30.,90.));return lit(c,n,v,o,shad(p+n*.03,L),.25);}
void main(){
 vec2 uv=(gl_FragCoord.xy+uOff-.5*uRes)/uRes.y;
 float sc=big()?4.2:3.4;vec3 c=big()?vec3(.16,1.62,0.):vec3(.1,1.28,0.);if(uPose==2){sc=big()?4.4:3.5;c=vec3(.1,big()?.9:.75,0.);}
 float pit=uPose==2?.42:.06;vec3 ro=vec3(uv*sc,14.),rd=normalize(vec3(uv*sc*.035,-1.));
 ro.yz*=R(-pit);rd.yz*=R(-pit);ro.xz*=R(uYaw);rd.xz*=R(uYaw);ro+=c;
 float t=9.;vec3 col=vec3(0.);float A=0.;bool hit=false;
 for(int i=0;i<150;i++){vec3 p=ro+rd*t;float f=furD(p)-FUR;vec2 h=hardD(p);
  if(h.x<.0015){col=hardC(p,h.y,-rd);A=1.;hit=true;break;}
  if(f<.002){ // inside the coat: walk through it
   vec3 n0=nrmF(p);
   for(int j=0;j<64;j++){p=ro+rd*t;float d=furD(p);vec2 hh=hardD(p);
    if(hh.x<.003){col+=(1.-A)*hardC(p,hh.y,-rd);A=1.;break;}
    if(d>FUR+.01)break;
    float hgt=clamp(d/FUR,0.,1.);vec3 n=j%6==0?nrmF(p):n0;n0=n;
    vec3 g=normalize(vec3(0.,-1.,.15)-n*dot(vec3(0.,-1.,.15),n)+1e-4);vec3 root=p-n*d-g*hgt*hgt*.13;
    float s=big()?1.:1.15;float len=.55+.45*vn(root*9.*s);float str=vn(root*62.*s)*.6+vn(root*118.*s)*.4;float cl=vn(root*17.*s);
    float den=smoothstep(hgt*.62/len+.16,hgt*.62/len+.3,str*.75+cl*.25);if(d<.012)den=1.;
    if(den>.01){vec3 b=coat(p-n*d);vec3 c2=b*(.38+.75*hgt)*(.72+.56*str);vec3 nn=normalize(n+(vec3(vn(root*40.),vn(root*40.+7.),vn(root*40.+13.))-.5)*.9);
     float o=ao(p-n*d+n*.02,n);float sh=j%5==0||A<.01?1.:1.;c2=lit(c2,nn,-rd,o,mix(.35,1.,shad(p+n*.1,L)),.35);
     float a=clamp(den*(d<.012?1.:.42),0.,1.);col+=(1.-A)*a*c2;A+=(1.-A)*a;if(A>.985)break;}
    t+=.0085;}
   if(A>.985){hit=true;break;}
   t+=.02;continue;}
  t+=max(min(f,h.x)*.8,.004);if(t>20.)break;}
 col=col/max(A,1e-3);col=col/(1.+col*.32);col=pow(max(col,0.),vec3(1./2.2));O=vec4(col,A);}
