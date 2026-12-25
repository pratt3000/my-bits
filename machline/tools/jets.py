import numpy as np, json, sys
from skimage.measure import marching_cubes
from scipy.interpolate import PchipInterpolator as PC
smin=lambda a,b,k:(lambda h:b*(1-h)+a*h-k*h*(1-h))(np.clip(.5+.5*(b-a)/k,0,1))
def body(T):
    T=np.array(T[::-1],float);z=T[:,0];f=[PC(z,T[:,i]) for i in range(1,5)]
    def s(X,Y,Z):
        zz=np.clip(Z,z[0],z[-1]);yc,a,b,n=[g(zz) for g in f];a=np.maximum(a,.012);b=np.maximum(b,.012)
        q=(np.abs(X/a)**n+np.abs((Y-yc)/b)**n)**(1/n);d=(q-1)*np.minimum(a,b);return np.maximum(d,np.maximum(Z-z[-1],z[0]-Z))
    return s
ell=lambda c,r:lambda X,Y,Z:(np.sqrt(((X-c[0])/r[0])**2+((Y-c[1])/r[1])**2+((Z-c[2])/r[2])**2)-1)*min(r)
def box(c,h,r,rake=0,taper=0):
    def s(X,Y,Z):
        Z=Z-rake*(Y-c[1]);k=1-taper*np.clip((c[2]+h[2]-Z)/(2*h[2]),0,1);q=[np.abs(X-c[0])-h[0]*k+r,np.abs(Y-c[1])-h[1]*k+r,np.abs(Z-c[2])-h[2]+r]
        return np.sqrt(sum(np.maximum(v,0)**2 for v in q))+np.minimum(np.maximum(np.maximum(q[0],q[1]),q[2]),0)-r
    return s
def cyl(x,y,z0,z1,r0,r1):
    return lambda X,Y,Z:np.maximum(np.hypot(X-x,Y-y)-(r0+(r1-r0)*np.clip((z1-Z)/(z1-z0),0,1)),np.maximum(z0-Z,Z-z1))
def plate(P,y,t,dy=0):
    P=np.array(P,float)
    def s(X,Y,Z):
        d=np.full(X.shape,1e9);sg=np.ones(X.shape);n=len(P)
        for i in range(n):
            a=P[i];b=P[(i+1)%n];ex,ez=b-a;wx,wz=X-a[0],Z-a[1];h=np.clip((wx*ex+wz*ez)/(ex*ex+ez*ez),0,1);d=np.minimum(d,np.hypot(wx-ex*h,wz-ez*h))
            c1=Z>=a[1];c2=Z<b[1];c3=ex*wz>ez*wx;sg=np.where((c1&c2&c3)|(~c1&~c2&~c3),-sg,sg)
        d=d*sg;return np.maximum(d,np.abs(Y-y-dy*X)-t*np.clip(-d/.5,.12,1))
    return s
A=[]
def tri(p,n,part): A.append((np.asarray(p,np.float32).reshape(-1,9),np.asarray(n,np.float32).reshape(-1,9),part))
def wing(root,tip,part=0,t=.05,tt=.035,mir=True,ns=10,cut=None):
    # root/tip: (x,y,zLE,chord); airfoil thickness is normal to the span
    r,q=np.array(root,float),np.array(tip,float);u=(1-np.cos(np.linspace(0,np.pi,13)))/2;th=5*(.2969*np.sqrt(u)-.126*u-.3516*u**2+.2843*u**3-.1036*u**4)
    sp=q[:2]-r[:2];L=np.hypot(*sp);nrm=np.array([-sp[1],sp[0]])/L
    if nrm[1]<0 or (abs(nrm[1])<1e-3 and nrm[0]<0): nrm=-nrm
    S=[]
    for i in range(ns+1):
        k=i/ns;c=r+(q-r)*k;ch=c[3];tk=(t+(tt-t)*k)*ch*(1 if i<ns else .35);
        up=[(c[0]+nrm[0]*a*tk,c[1]+nrm[1]*a*tk,c[2]-b*ch) for a,b in zip(th,u)];dn=[(c[0]-nrm[0]*a*tk*.8,c[1]-nrm[1]*a*tk*.8,c[2]-b*ch) for a,b in zip(th,u)];S.append((up,dn))
    F=[]
    for side in(0,1):
        G=np.array([s[side] for s in S])
        for i in range(ns):
            for j in range(12): F+= [[G[i,j],G[i+1,j],G[i+1,j+1]],[G[i,j],G[i+1,j+1],G[i,j+1]]]
    up,dn=map(np.array,S[-1]);
    for j in range(12): F+=[[up[j],dn[j],dn[j+1]],[up[j],dn[j+1],up[j+1]]]
    F=np.array(F);cn=np.concatenate([np.array(root[:2])+0,[root[2]-root[3]/2]]);flat(F,part,center=None,nr=nrm,mir=mir)
def flat(F,part,center=None,nr=None,mir=True,crease=.6):
    N=np.cross(F[:,1]-F[:,0],F[:,2]-F[:,0]);ar=np.linalg.norm(N,axis=1);ok=ar>1e-9;F=F[ok];N=N[ok]/ar[ok][:,None]
    key={};K=np.round(F.reshape(-1,3)*2e3).astype(int);
    for i,k in enumerate(map(tuple,K)): key.setdefault(k,[]).append(i//3)
    # orient outward from the local mean of coplanar pairs
    c=F.mean((0,1));s=np.sign(((F.mean(1)-c)*N).sum(1)) if nr is None else None
    if nr is not None:
        n3=np.array([nr[0],nr[1],0]);d=N@n3;s=np.where(np.abs(d)>.12,0,1);mid=[]
        half=len(F)
        s=np.ones(len(F));m=F.mean(1)
        # upper surfaces point along +nr, lower along -nr: decide by which side of the chord plane
        pl=(m-F.reshape(-1,3).mean(0))@n3;ch={}
        s=np.sign(d);s[s==0]=1;up=np.zeros(len(F),bool);up[:len(F)//2]=True;s=np.where(np.arange(len(F))<UPN[0],np.sign(d+1e-9),-np.sign(d-1e-9));tip=np.arange(len(F))>=UPN[1];tv=np.array([nr[1],-nr[0],0]);tv=tv if tv[0]>=0 or abs(nr[1])<.3 else -tv
        if nr[0]!=0 and abs(nr[1])<.5: tv=np.array([0,1,0])
        s=np.where(tip,np.sign(N@tv+1e-9),s)
    N=N*s[:,None];O=np.zeros_like(F)
    for i in range(len(F)):
        for j in range(3):
            q=[f for f in key[tuple(K[i*3+j])] if N[f]@N[i]>crease];v=N[q].sum(0);O[i,j]=v/np.linalg.norm(v)
    tri(F,O,part)
    if mir: M=np.array([-1,1,1]);tri(F*M,O*M,part)
UPN=[0,0]
_w=wing
def wing(*a,**k):
    ns=k.get('ns',10);UPN[0]=ns*24;UPN[1]=ns*48;_w(*a,**k)
def lathe(P,x,y,part,seg=36,fl=0,inn=False):
    P=np.array(P,float);F=[];Nn=[];an=np.linspace(0,2*np.pi,seg+1)
    for i in range(len(P)-1):
        dz,dr=P[i+1]-P[i];n=np.array([-dz,dr])/max(1e-9,np.hypot(dz,dr))
        for j in range(seg):
            q=[];m=[]
            for (ii,jj) in((i,j),(i+1,j),(i+1,j+1),(i,j+1)):
                z,r=P[ii];r=r*(1-fl*(1-abs(np.cos(an[jj]*seg/4)))*.5);q.append((x+np.cos(an[jj])*r,y+np.sin(an[jj])*r,z));s=-1 if inn else 1;m.append((np.cos(an[jj])*abs(n[0])*s,np.sin(an[jj])*abs(n[0])*s,n[1]*s*np.sign(-dz)))
            F+=[[q[0],q[1],q[2]],[q[0],q[2],q[3]]];Nn+=[[m[0],m[1],m[2]],[m[0],m[2],m[3]]]
    F=np.array(F);Nn=np.array(Nn);tri(F,Nn,part)
    if x: M=np.array([-1,1,1]);tri(F*M,Nn*M,part)
def nozzle(x,y,z,r,l=.85):
    lathe([(z+.25,r*1.04),(z,r*1.05),(z-l*.45,r*.97),(z-l,r*.78)],x,y,3,seg=40,fl=.05);lathe([(z-l,r*.78),(z-l*.98,r*.72),(z-l*.4,r*.80),(z-.05,r*.80)],x,y,6,seg=28,inn=True);lathe([(z-.02,r*.82),(z-.03,.01)],x,y,4,seg=28)
def solid(parts,sub,canopy,dark,rng,h=.03):
    xs=np.arange(-.09,rng[0],h);ys=np.arange(rng[1],rng[2],h);zs=np.arange(rng[3],rng[4],h);X,Y,Z=np.meshgrid(xs,ys,zs,indexing='ij');X_=np.abs(X)
    d=None
    for f,k in parts: v=f(X_,Y,Z);d=v if d is None else smin(d,v,k)
    for f in sub: d=np.maximum(d,-f(X_,Y,Z))
    c=canopy(X_,Y,Z) if canopy else None
    if c is not None: d=np.minimum(d,c)
    v,f,n,_=marching_cubes(d.astype(np.float32),0,spacing=(h,h,h));v+=[xs[0],ys[0],zs[0]];
    g=np.stack(np.gradient(d,h),-1);ij=np.clip(((v-[xs[0],ys[0],zs[0]])/h).round().astype(int),0,np.array(d.shape)-1);n=g[ij[:,0],ij[:,1],ij[:,2]];n/=np.linalg.norm(n,axis=1)[:,None]+1e-9
    keep=v[f][:,:,0].max(1)>0;f=f[keep];v[:,0]=np.maximum(v[:,0],0);n[v[:,0]<1e-6,0]=0
    P=v[f];N=n[f];m=P.mean(1);pt=np.zeros(len(f),int)
    if canopy is not None:
        cc=canopy(m[:,0],m[:,1],m[:,2]);b=None
        for q,k in parts: w=q(m[:,0],m[:,1],m[:,2]);b=w if b is None else np.minimum(b,w)
        pt[(cc<.008)&(b>.012)]=1
    for q in dark: pt[q(m[:,0],m[:,1],m[:,2])<.012]=2
    for p in np.unique(pt):
        s=pt==p;tri(P[s],N[s],int(p));M=np.array([-1,1,1]);tri(P[s]*M,N[s]*M,int(p))
def missile(x,y,z,l=2.9,r=.075):
    lathe([(z,.004),(z-.18,r*.75),(z-.4,r),(z-l,r),(z-l-.01,.01)],x,y,5,seg=12)
def harrow():
    b=body([(8.1,-.14,.02,.02,2),(7.3,-.09,.25,.22,2),(6.3,-.02,.43,.40,2),(5,.04,.57,.55,2.1),(3.6,.08,.64,.62,2.2),(2,.08,.74,.62,2.5),(0,.06,1.0,.56,2.8),(-2.5,.04,1.2,.50,3),(-5,.04,1.2,.40,3),(-6.6,.05,.95,.22,3),(-7.5,.05,.55,.05,2.5)])
    ik=box((1.10,-.16,-.3),(.40,.45,2.7),.13,rake=-.35,taper=.12);duct=box((1.10,-.16,2.1),(.325,.37,1.0),.08,rake=-.35)
    solid([(b,.1),(ell((0,.50,.9),(.36,.42,3.6)),.25),(ik,.16),(cyl(.70,.04,-7.25,-1.5,.56,.62),.22),(plate([(.45,4.6),(.95,2.6),(1.75,.9),(2.0,-1.5),(.4,-1.5)],.20,.10),.16)],[duct,cyl(.70,.04,-7.6,-6.9,.47,.47)],ell((0,.52,4.05),(.41,.50,1.85)),[box((1.10,-.16,2.1),(.335,.38,1.0),.08,rake=-.35),lambda X,Y,Z:np.maximum(np.maximum(7.25-Z,Z-9),-1)],(2.3,-1.0,1.4,-7.8,8.4))
    wing((1.3,.16,.75,5.0),(6.1,.0,-2.35,1.55));wing((1.10,.40,-3.2,2.75),(1.95,2.55,-5.15,1.15),t=.045);wing((1.15,.02,-5.0,2.5),(3.6,-.06,-6.75,1.05),t=.045);nozzle(.70,.04,-7.15,.52);missile(6.16,.0,-1.5)
def stiletto():
    b=body([(8.6,-.06,.02,.02,2),(7.6,-.03,.22,.20,2),(6.2,.02,.40,.38,2),(4.6,.06,.52,.52,2.1),(3,.06,.62,.62,2.3),(1,.02,.78,.68,2.5),(-2,.0,.80,.68,2.4),(-5,.02,.70,.64,2.1),(-6.9,.02,.60,.58,2)])
    ik=box((.80,-.30,.6),(.34,.40,2.2),.12,rake=.30,taper=.25);duct=box((.80,-.30,2.6),(.27,.32,1.0),.08,rake=.30)
    solid([(b,.1),(ell((0,.55,1.2),(.32,.42,3.9)),.25),(ik,.18),(plate([(.4,3.0),(1.2,1.4),(1.6,-5.8),(.4,-6.3)],.02,.09),.14)],[duct,cyl(0,.02,-7.2,-6.5,.50,.50)],ell((0,.50,4.4),(.37,.47,1.9)),[box((.80,-.30,2.6),(.28,.33,1.0),.08,rake=.30),lambda X,Y,Z:np.maximum(7.7-Z,-1)],(1.9,-1.1,1.4,-7.2,8.9))
    wing((.9,.0,1.5,7.2),(4.9,-.08,-4.3,1.25),t=.036);wing((.62,.28,4.3,1.7),(2.4,.42,2.9,.7),t=.045);wing((0,.55,-2.4,3.9),(0,3.0,-5.5,1.3),t=.045,mir=False);nozzle(0,.02,-6.75,.60,1.0);missile(4.96,-.08,-3.3)
def monsoon():
    b=body([(8.0,-.10,.02,.02,2),(7.1,-.05,.28,.23,2),(6,.02,.47,.40,2.1),(4.6,.06,.62,.54,2.2),(3,.06,.74,.58,2.5),(1,.04,1.0,.54,2.8),(-2,.03,1.32,.46,3.2),(-5,.03,1.35,.36,3.4),(-6.8,.04,1.05,.16,3),(-7.4,.04,.8,.05,3)])
    ik=box((1.18,-.18,-.2),(.44,.38,2.5),.14,rake=-.55,taper=.10);duct=box((1.18,-.18,2.0),(.36,.30,1.0),.08,rake=-.55)
    solid([(b,.1),(ell((0,.44,1.4),(.40,.40,3.4)),.25),(ik,.18),(cyl(.80,.03,-7.1,-1.5,.52,.58),.22),(plate([(.5,5.2),(1.35,2.4),(1.7,.2),(2.1,-5.6),(.4,-6.4)],.16,.11),.16)],[duct,cyl(.80,.03,-7.5,-6.8,.44,.44)],ell((0,.50,4.2),(.43,.47,1.75)),[box((1.18,-.18,2.0),(.37,.31,1.0),.08,rake=-.55),lambda X,Y,Z:np.maximum(7.2-Z,-1)],(2.4,-1.0,1.4,-7.7,8.3))
    wing((1.5,.14,-1.7,3.7),(6.3,.20,.15,1.5),t=.05);wing((.95,.24,4.0,2.1),(3.0,.38,2.8,.95),t=.045);wing((1.45,.32,-3.6,2.6),(2.5,2.2,-5.5,1.05),t=.045);nozzle(.80,.03,-7.0,.48);missile(6.36,.20,1.2)
def wasp():
    b=body([(3.4,0,.02,.02,2),(2.4,.03,.5,.24,2.2),(1,.06,.85,.42,2.3),(-1,.05,.85,.38,2.5),(-2.4,.0,.6,.14,3)])
    solid([(b,.1),(ell((0,.30,.7),(.40,.30,1.5)),.3),(plate([(0,2.6),(2.0,.2),(2.2,-1.6),(1.1,-2.0),(0,-2.4)],.02,.13),.2)],[box((0,.55,2.0),(.26,.10,.9),.05,rake=-.6)],None,[box((0,.55,2.0),(.27,.11,.9),.05,rake=-.6)],(2.5,-.6,.8,-2.7,3.6),h=.02)
    wing((1.2,.02,1.1,2.9),(4.7,.06,-1.9,.8),t=.055);wing((1.0,.12,-.8,1.4),(1.6,.95,-1.9,.6),t=.05);nozzle(0,.02,-2.2,.26,.35)
for n in sys.argv[1:]:
    A.clear();globals()[n]();o=[{"p":p,"x":[round(float(v),5) for v in P.ravel()],"n":[round(float(v),4) for v in N.ravel()]} for P,N,p in A];json.dump(o,open(f"raw_{n}.json","w"));print(n,sum(len(P) for P,_,_ in A))
