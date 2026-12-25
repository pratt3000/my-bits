import {ss,cx,GX,GZ,CELL,X0} from './course.mjs';import fs from 'fs';import zlib from 'zlib';
let sd=1337;const rnd=()=>{sd=(sd*1664525+1013904223)>>>0;return sd/4294967296;};
const P=new Uint8Array(512);{const p=[...Array(256).keys()];for(let i=255;i>0;i--){const j=Math.floor(rnd()*(i+1));[p[i],p[j]]=[p[j],p[i]];}for(let i=0;i<512;i++)P[i]=p[i&255];}
const gr=(h,x,y)=>{const a=(h&15)/16*6.28318;return Math.cos(a)*x+Math.sin(a)*y;};const fd=t=>t*t*t*(t*(t*6-15)+10);
const pn=(x,y)=>{const X=Math.floor(x),Y=Math.floor(y),fx=x-X,fy=y-Y,u=fd(fx),v=fd(fy),a=P[(X&255)+P[Y&255]],b=P[((X+1)&255)+P[Y&255]],c=P[(X&255)+P[(Y+1)&255]],d=P[((X+1)&255)+P[(Y+1)&255]];return 1.5*((gr(a,fx,fy)*(1-u)+gr(b,fx-1,fy)*u)*(1-v)+(gr(c,fx,fy-1)*(1-u)+gr(d,fx-1,fy-1)*u)*v);};
const fbm=(x,y,o)=>{let s=0,a=.5;for(let i=0;i<o;i++){s+=a*pn(x,y);x=x*2.03+17.1;y=y*2.03+9.7;a*=.5;}return s;};
const ridged=(x,y,o)=>{let s=0,a=.5,w=1;for(let i=0;i<o;i++){let n=1-Math.abs(pn(x,y));n*=n*w;w=Math.min(1,Math.max(0,n*1.6));s+=a*n;x=x*2.07+31.7;y=y*2.07+4.1;a*=.5;}return s;};
const H=new Float32Array(GX*GZ),L=(a,b,t)=>a+(b-a)*t;
const lakeC=[cx(9400),9400];
const halfW=z=>L(L(L(330,240,ss(4500,6700,z)),1000,ss(7000,8600,z)*(1-ss(10300,11500,z))),L(1250,L(150,900,ss(23300,24400,z)),ss(18350,18900,z)),ss(12200,12700,z));
const amp=z=>L(L(860,1050,ss(5200,7200,z)),L(420,620,ss(18500,19600,z)),ss(12000,13200,z))*(1-ss(23600,25000,z)*.93);
for(let j=0;j<GZ;j++)for(let i=0;i<GX;i++){const x=X0+i*CELL,z=j*CELL,wx=x+90*fbm(x/700+3,z/700,3),wz=z+90*fbm(x/700+40,z/700+8,3),c=cx(z),d=Math.abs(wx-c),w=halfW(z)*(1+.35*fbm(z/900+(x>c?20:0),x>c?3.3:7.7,2));
 const r=ridged(wx/1750+5,wz/1750+2,7),steep=z>18400?420:L(1500,900,ss(7000,8800,z));const wall=ss(w,w+steep,d);let h=14+10*fbm(x/420,z/420,4)+ss(w*.8,w+900,d)*55*fbm(x/260+7,z/260,5)+wall*amp(z)*(.12+1.45*r)+ss(w+500,w+3200,d)*260*r;
 // river and lake and sea
 const riv=1-ss(7000,7700,z);h-=riv*(1-ss(16,70,Math.abs(x-c-70*Math.sin(z/330))))*26;
 const lk=Math.hypot((x-lakeC[0])/1.0,(z-lakeC[1])/1.75),lb=1-ss(560,1080,lk+130*fbm(x/500+9,z/500,3));h=L(h,-34,lb);
 if(z>18300){const f=1-ss(halfW(z)*.55,halfW(z)*1.02,d);h=L(h,-30,f*ss(18420,18800,z));}
 h=L(h,-40,ss(23900,25000,z)*(1-.0*wall));
 // the tunnel ridge
 const rg=ss(11150,11650,z)*(1-ss(12350,12800,z));h=Math.max(h,rg*(400+260*r+60*fbm(x/300,z/300,3)));
 H[j*GX+i]=h;}
// spire wall
for(let j=0;j<GZ;j++){const z=j*CELL;const b=ss(6480,6700,z)*(1-ss(6900,7120,z));if(b<=0)continue;for(let i=0;i<GX;i++){const x=X0+i*CELL,c=cx(6800),d=Math.abs(x-c);const fl=.5+.5*Math.cos(x/46+2*pn(x/160,3)),fl2=.5+.5*Math.sin(x/101+1);const top=(470+330*fl*fl+180*fl2)*(1+.25*pn(x/400,9));const t=b**.5*top*ss(34,64,d);H[j*GX+i]=Math.max(H[j*GX+i]*(d<64?ss(0,64,d)*.6:1),t);}}
const B=H.slice();
// ---- hydraulic erosion: water droplets carry and drop sediment
const N=620000,R=3;const br=[];{let s=0;for(let y=-R;y<=R;y++)for(let x=-R;x<=R;x++){const w=Math.max(0,R-Math.hypot(x,y));if(w>0){br.push([x,y,w]);s+=w;}}br.forEach(b=>b[2]/=s);}
const hg=(x,y)=>{const X=x|0,Y=y|0,u=x-X,v=y-Y,o=Y*GX+X,a=H[o],b=H[o+1],c=H[o+GX],d=H[o+GX+1];return[a*(1-u)*(1-v)+b*u*(1-v)+c*(1-u)*v+d*u*v,(b-a)*(1-v)+(d-c)*v,(c-a)*(1-u)+(d-b)*u];};
const flow=new Float32Array(GX*GZ);const S=1/CELL;
for(let n=0;n<N;n++){let x=4+rnd()*(GX-9),y=4+rnd()*(GZ-9),dx=0,dy=0,v=1,w=1,s=0;for(let k=0;k<56;k++){const X=x|0,Y=y|0,o=Y*GX+X,u=x-X,q=y-Y,[h,gx,gy]=hg(x,y);if(h<-12)break;dx=dx*.08-gx*S*.92;dy=dy*.08-gy*S*.92;const l=Math.hypot(dx,dy);if(l<1e-6)break;dx/=l;dy/=l;x+=dx;y+=dy;if(x<4||y<4||x>GX-5||y>GZ-5)break;flow[o]+=w;const nh=hg(x,y)[0],dh=(nh-h)*S,cap=Math.max(-dh,.004)*v*w*3.2;
 if(s>cap||dh>0){const dep=(dh>0?Math.min(dh,s):(s-cap)*.10)*CELL;s-=dep*S;H[o]+=dep*(1-u)*(1-q);H[o+1]+=dep*u*(1-q);H[o+GX]+=dep*(1-u)*q;H[o+GX+1]+=dep*u*q;}
 else{const e=Math.min((cap-s)*.16,-dh)*CELL;for(const [bx,by,bw] of br){const p=o+by*GX+bx;H[p]=Math.max(H[p]-e*bw,Math.min(H[p],B[p]-170,1e9),Math.min(H[p],3));}s+=e*S;}
 v=Math.sqrt(Math.max(.05,v*v-dh*5));w*=.985;}}
// thermal slump softens single-cell spikes
for(let it=0;it<3;it++)for(let j=1;j<GZ-1;j++)for(let i=1;i<GX-1;i++){const o=j*GX+i,m=(H[o-1]+H[o+1]+H[o-GX]+H[o+GX])/4;if(Math.abs(H[o]-m)>26)H[o]=L(H[o],m,.45);}
// ---- put the flyable shapes back
for(let j=0;j<GZ;j++)for(let i=0;i<GX;i++){const x=X0+i*CELL,z=j*CELL,o=j*GX+i,d=Math.abs(x-cx(z));
 if(z<7600){const k=(1-ss(80,620,d))*(1-ss(6350,6500,z));H[o]=L(H[o],Math.min(H[o],9+d*.05+5*fbm(x/90,z/90,3)),k);const rx=Math.abs(x-cx(z)-70*Math.sin(z/330)),rk=(1-ss(18,64,rx));H[o]=L(H[o],Math.min(H[o],-8),rk*(z<6500||z>7100?1:0));}
 {const lk=Math.hypot(x-lakeC[0],(z-lakeC[1])/1.75),lb=1-ss(620,1120,lk+150*fbm(x/500+9,z/500,3)+30*fbm(x/90,z/90,3));H[o]=L(H[o],-24,lb);}
 if(z>18450){const hw=halfW(z),fl=.5+.5*Math.cos(z/47+x/80+3*pn(x/130,z/130)),wl=ss(hw*.80,hw*1.02+90+50*fl,d+34*fbm(x/110,z/110,3))*(1-ss(22900,23900,z))*ss(18450,18800,z);H[o]=Math.max(H[o],wl*(205+120*fl+90*fbm(x/300,z/300,3)));}
 const ct=ss(12780,12950,z)*(1-ss(18330,18450,z))*(1-ss(1050,1300,Math.abs(x)));H[o]=L(H[o],6,ct); // city plain
 const w=z>18450?halfW(z)*.5:z<6450?95:z<7200?40:z<7700?70:0;if(w){const lim=z>18450?-14:Math.min(B[o],26);const k=1-ss(w*.7,w*1.35,d);if(H[o]>lim)H[o]=L(H[o],lim,k);}
 const rg=ss(11300,11600,z)*(1-ss(12420,12700,z));if(rg>0&&d<260)H[o]=Math.max(H[o],rg*330);}
let lo=1e9,hi=-1e9;for(const h of H){lo=Math.min(lo,h);hi=Math.max(hi,h);}
// ---- quantise + predict + deflate
const Q=.5,q=new Int32Array(H.length);for(let i=0;i<H.length;i++)q[i]=Math.round((Math.max(-60,H[i])+60)/Q);const a=Buffer.alloc(q.length),b=Buffer.alloc(q.length);for(let j=0;j<GZ;j++)for(let i=0;i<GX;i++){const o=j*GX+i,W=i?q[o-1]:0,Nn=j?q[o-GX]:0,NW=i&&j?q[o-GX-1]:0;let p=!j?W:!i?Nn:W+Nn-NW;p=(j&&i)?Math.max(Math.min(W,Nn)-20,Math.min(Math.max(W,Nn)+20,p)):p;let d=q[o]-p;d=d<0?-2*d-1:2*d;a[o]=d&255;b[o]=d>>8;}
const z1=zlib.deflateRawSync(Buffer.concat([a,b]),{level:9});console.log('range',lo.toFixed(0),hi.toFixed(0),'packed',z1.length);
fs.writeFileSync('height.f32',Buffer.from(H.buffer));fs.writeFileSync('height.q',Buffer.concat([a,b]));const fl=new Float32Array(flow);fs.writeFileSync('flow.f32',Buffer.from(fl.buffer));
