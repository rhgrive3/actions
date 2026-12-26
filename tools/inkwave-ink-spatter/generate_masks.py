# Generates RUNS in patches/splatoon3/runtime/ink-spatter-masks.mjs.
# Original procedural silhouettes (domain-warped noise). No Nintendo pixels are used.
# Usage: python3 generate_masks.py profile-bytes.json runs.json  (numpy, scipy)
# AREA: the four shapes overlap less than one repeated outline, so sustained fire
# would cover more turf at equal area; .93 returns it to the measured old coverage.
import numpy as np,math,json,sys
from scipy import ndimage as nd
# Row 0 (ink-shot) of INK_PROFILE_BYTES dumped as JSON: every new shape is matched to its area.
prof=np.array(json.load(open(sys.argv[1])),dtype=np.uint8).reshape(16,128,4)[0]/255.
W,H=256,128;E=1.22;AREA=.93                      # along x across, stored bits
a1=(np.arange(W)+.5)/W*2-1;c1=(np.arange(H)+.5)/H*2-1
def oldarea(sa):
    x=(a1+1)*.5*127;i=np.minimum(x.astype(int),126);t=x-i;w=(prof[i,0]+prof[i,1])*(1-t)+(prof[i+1,0]+prof[i+1,1])*t
    return (w*np.where(a1>0,1+sa,1+.25*sa)).sum()*2/W
def fields(q,sa,S,shape):
    F=1+sa;Rr=1+.25*sa;px=60          # working grid: px per R
    n0=int(Rr*px*E);n1=int(F*px*E);A=np.arange(-n0,n1)/px+.5/px;m0=int(px*E);C=np.arange(-m0,m0)/px+.5/px
    AA,CC=np.meshgrid(A,C,indexing='ij')
    def gn(s0,s1):
        n=nd.gaussian_filter(q.standard_normal((AA.shape[0]+80,AA.shape[1]+80)),(s0*px,s1*px),mode='wrap');n/=n.std();return n[40:-40,40:-40]
    def warp(f,amp,sm):
        I,J=np.mgrid[:AA.shape[0],:AA.shape[1]];return nd.map_coordinates(f,[I+gn(sm,sm)*amp*px*.6,J+gn(sm,sm)*amp*px],order=1,mode='nearest')
    return AA,CC,gn,warp,F,Rr,px
def tidy(m,keep,small):
    lab,n=nd.label(m)
    if n<2:return m
    sz=nd.sum(m,lab,range(1,n+1));o=np.argsort(-sz);return np.isin(lab,[o[0]+1]+[k+1 for k in o[1:keep+1] if sz[k]>small])
def solve(f,area,px,keep,small):
    lo,hi=-1.2,1.2
    for _ in range(26):
        t=(lo+hi)/2;m=tidy(f+t>0,keep,small)
        if m.sum()/px/px<area:lo=t
        else:hi=t
    return m
def spray(seed,sa=1.4):
    q=np.random.default_rng(seed);A,C,gn,warp,F,Rr,px=fields(q,sa,None,None)
    f=1.0-np.hypot(np.where(A>-.1,(A+.1)/(1.02*F),(A+.1)/(Rr-.12)),C/(1.0+.10*np.clip(A/F,0,1)))
    fr=np.clip((A-.12*F)/(.42*F),0,1)
    f=f*1.05-.5*np.clip((A-1.02*F)/(.2*F),0,2)+fr*(.30*warp(gn(.34,.085),.12,.28)+.15*warp(gn(.7,.18),.12,.3))-.10*fr+(1-fr)*.045*warp(gn(.10,.10),.05,.1)+.03*gn(.045,.045)
    edge=np.minimum(np.minimum(1.10-abs(C),(E*F-A)),(E*Rr+A));f=f-2.2*np.clip(.10-edge,0,1)/.05*.2
    m=solve(nd.gaussian_filter(f,1.0),AREA*oldarea(sa),px,5,26);return back(m,sa,px,n0=int(Rr*px*E))
def drip(seed,sa=.32):
    q=np.random.default_rng(seed);A,C,gn,warp,F,Rr,px=fields(q,sa,None,None)
    a=np.where(A>0,A/F,A/Rr)+gn(.25,.25)*.05;c=C+gn(.25,.25)*.05;R0=np.hypot(a,c);th=np.arctan2(c,a);n=1440
    k=lambda s:(lambda v:v/v.std())(nd.gaussian_filter1d(q.standard_normal(n),s,mode='wrap'));v1=k(20);v2=k(75);ix=((th+math.pi)/(2*math.pi)*n).astype(int)%n
    box=1/np.maximum(np.abs(np.cos(th)),np.abs(np.sin(th)))          # room toward the corners
    e=.80+.03*v2[ix]+.075*np.maximum(v1[ix],-.6)+.15*np.maximum(v1[ix]-.8,0)+.10*(box-1)
    f=e-R0+.02*gn(.045,.045)
    for h in q.choice(4,int(q.integers(2,4)),replace=False)*math.pi/2+math.pi/4+q.uniform(-.17,.17,4)[:1]:
        w=q.uniform(.04,.065);rr=1.30;f=np.maximum(f,(w-np.hypot((a-rr*math.cos(h)),(c-rr*.85*math.sin(h))/1.25))*1.5+.0)
    edge=np.minimum(np.minimum(1.15-abs(C),(E*F-A)),(E*Rr+A));f=f-2.2*np.clip(.04-edge,0,1)/.04*.25
    m=solve(nd.gaussian_filter(f,1.0),AREA*oldarea(sa),px,5,8);return back(m,sa,px,n0=int(Rr*px*E))
def back(m,sa,px,n0):
    I=n0+E*np.where(a1>0,a1*(1+sa),a1*(1+.25*sa))*px-.5;J=c1*E*px+int(px*E)-.5
    g=nd.map_coordinates(nd.gaussian_filter(m.astype(float),.8),np.meshgrid(I,J,indexing='ij'),order=1);b=g>.5
    b[:2]=b[-2:]=False;b[:,:1]=b[:,-1:]=False;return b
S=[('spray',spray,s) for s in (8,12,20,22)]+[('drip',drip,s) for s in (2,12,17,22)]
D='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';out=[]
for n,f,s in S:
    b=f(s);v=b.reshape(-1);ch=np.flatnonzero(np.diff(np.r_[0,v.astype(int),0]));runs=np.diff(np.r_[0,ch]) # starts with empty run
    r=''
    for k in runs:
        k=int(k)
        while k>=32: r+=D[32+(k&31)];k>>=5
        r+=D[k]
    out.append(r);print(n,s,b.mean().round(3),len(runs),len(r))
json.dump(out,open(sys.argv[2],'w'))
