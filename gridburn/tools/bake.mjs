// Bake a source GLB into a compact game model: node bake.mjs <key>
import {read,bbox} from './read.mjs';import * as THREE from 'three';import {MeshBVH} from 'three-mesh-bvh';import {MeshoptSimplifier,MeshoptEncoder} from 'meshoptimizer';import fs from 'fs';import sharp from 'sharp';
await MeshoptSimplifier.ready;await MeshoptEncoder.ready;MeshoptSimplifier.useExperimentalFeatures=true;
const UF={body_color:0,Material:5,plasticShiny:15,plasticBlur:2,plasticMatte:2,blockers:2,'chrome.001':3,chrome:3,metal:3,rims:'w6',rubber:'w10',tireProtector:'w10','metal_1':'w11',brakeCalipers:12,headlightCovers:-1};
const CFG={
 moth:{f:'obj/cc038',L:4.15,sx:1.1,m:{...UF,'Material.002':4,'Material.001':5},t:15000,l:3200},
 kestrel:{f:'obj/cc002',L:4.35,m:{carpaint:0,glass1:1,glass2:-1,glass3:5,plastic:2,blocker:2,metal1:3,chrome:3,taillights:5,metal2:'w6',rubber:'w10'},t:13500,l:3000},
 brawler:{f:'obj/cc040',L:4.5,m:{...UF,'Material.002':-1,chrome_StopLight:5,chrome_turnlight:16},t:15000,l:3200},
 sable:{f:'concept/car',L:4.6,m:{Mechanical:2,Glass:1,None:2,'Paint 2':15,'Paint 1':0,Signallight:16,Brakelight:5,Headlight:4,Mirror:3,Rim2:'w3',Rim1:'w6',Brake:12,Disc:'w11',Tireside:'w10',Tiretread:'w10',Interior:-1,Floormat:-1,'Panel Sides':-1,Hardware:-1,Dashboard:-1,License:-1},skip:/^(Interior|Engine|License|BodyWindshieldWipers$|BodyHoodInterior)/,t:15000,l:3200},
 vanta:{f:'obj/goblin',L:4.5,m:{car_tire:'w10',car_body:30,car_glass:1,clearcoat:-1,car_shadow:-1},wn:/^car_wheel/,bn:/^car_brake/,tex:1,t:16000,l:3400},
 halo:{f:'obj/cc039',L:4.62,m:{...UF,'Material.001':5,chrome_turnlight:16},t:16000,l:3400}};
for(const [k,n,w,L] of [['sedan','Sedan','Wheel_A',4.6],['wagon','Wagon','Wheel_A',4.6],['hatch','Hatchback','Wheel_B',4.2],['van','minivan','Wheel_D',5.0],['suv','SUV','Wheel_E',5.05]])CFG[k]={f:'obj/pack',L,pack:n,w,t:5200,l:1300,tex:1,m:{Body:30,Glass:1,Optics:31,Wheel:'w32',Wheek:'w32'}};
const key=process.argv[2],C=CFG[key];let L=await read('../dl/'+C.f+'.glb');
const V=(o,i)=>new THREE.Vector3(o[i],o[i+1],o[i+2]);
if(C.pack){const B=L.filter(q=>q.node.startsWith(C.pack+' ')),b=bbox(B),cx=(b[0][0]+b[1][0])/2,cz=(b[0][2]+b[1][2])/2;let W=L.filter(q=>q.node.startsWith('Wheel_')&&q.mat.startsWith('Whee'));W=W.filter(q=>{const w=bbox([q]);return Math.hypot((w[0][0]+w[1][0])/2-cx,(w[0][2]+w[1][2])/2-cz)<2.6;}).sort((a,b)=>{const d=q=>{const w=bbox([q]);return Math.hypot((w[0][0]+w[1][0])/2-cx,(w[0][2]+w[1][2])/2-cz)};return d(a)-d(b)}).slice(0,4);
 // yaw: body long axis from the wheel rectangle
 const P=W.map(q=>{const w=bbox([q]);return[(w[0][0]+w[1][0])/2,(w[0][2]+w[1][2])/2]});const o=P.slice(1).map(p=>[p[0]-P[0][0],p[1]-P[0][1]]).sort((a,b)=>Math.hypot(...a)-Math.hypot(...b));const ax=o[1];L=[...B,...W];const a=Math.atan2(ax[0],ax[1]);C.yaw=-a;C.ctr=[cx,cz];}
function xf(M){const NM=new THREE.Matrix3().getNormalMatrix(M),v=new THREE.Vector3();for(const q of L)for(let i=0;i<q.pos.length;i+=3){V(q.pos,i).applyMatrix4(M).toArray(q.pos,i);v.fromArray(q.nor,i).applyMatrix3(NM).normalize().toArray(q.nor,i);}}
const part=q=>{let best=null,bl=-1;for(const k in C.m)if(q.mat.startsWith(k)&&k.length>bl){best=C.m[k];bl=k.length;}if(C.skip&&C.skip.test(q.node))return -1;if(C.wn&&C.wn.test(q.node)&&q.mat!=='car_tire')return 'w6';if(C.bn&&C.bn.test(q.node))return 12;if(best==null)throw 'mat '+q.mat;return best;};
for(const q of L)q.part=part(q);L=L.filter(q=>q.part!==-1);
if(C.yaw!=null)xf(new THREE.Matrix4().makeRotationY(C.yaw).multiply(new THREE.Matrix4().makeTranslation(-C.ctr[0],0,-C.ctr[1])));
if(process.env.FLIP||{vanta:1}[key])xf(new THREE.Matrix4().makeRotationY(Math.PI));
{const b=bbox(L),s=C.L/(b[1][2]-b[0][2]);xf(new THREE.Matrix4().makeScale(s*(C.sx||1),s,s).multiply(new THREE.Matrix4().makeTranslation(-(b[0][0]+b[1][0])/2,-b[0][1],-(b[0][2]+b[1][2])/2)));}
// ---- wheels: cylinders found from the tyres
const tyre=L.filter(q=>q.part==='w10'||q.part==='w32');const tp=[];for(const q of tyre)for(let i=0;i<q.pos.length;i+=3)tp.push(V(q.pos,i));
const cyl=[];for(const sx of[1,-1])for(const sz of[1,-1]){const s=tp.filter(p=>p.x*sx>0&&p.z*sz>0),b=new THREE.Box3().setFromPoints(s),c=b.getCenter(new THREE.Vector3()),z=b.getSize(new THREE.Vector3());cyl.push({sx,sz,c,R:Math.max(z.y,z.z)/2,w:z.x});}
const cf=cyl[0],cr=cyl[1],wc=key==='sable'?cr:cf;const T={w:[],b:[]};
for(const q of L){const isW=typeof q.part==='string',pt=isW?+q.part.slice(1):q.part;for(let i=0;i<q.pos.length;i+=9){const t={p:pt,x:Array.from(q.pos.subarray(i,i+9)),n:Array.from(q.nor.subarray(i,i+9)),u:Array.from(q.uv.subarray(i/3*2,i/3*2+6))};const cx=(t.x[0]+t.x[3]+t.x[6])/3,cz=(t.x[2]+t.x[5]+t.x[8])/3;if(key==='moth'&&pt===3&&cz<-1.8&&(t.x[1]+t.x[4]+t.x[7])/3<.72&&Math.abs(cx)>.15)continue;let inW=false;if(isW)inW=true;else if(key==='kestrel'&&pt===3){for(const c of cyl)if((cx-c.c.x)*c.sx>-c.w*.6&&[0,3,6].every(k=>Math.hypot(t.x[k+1]-c.c.y,t.x[k+2]-c.c.z)<c.R*.98))inW=true;if(inW)t.p=3;}
 if(inW){if(cx>0&&(key==='sable'?cz<0:cz>0))T.w.push(t);}else T.b.push(t);}}
// normalise wheel
for(const t of T.w)for(let k=0;k<9;k+=3){t.x[k]=(t.x[k]-wc.c.x)/wc.w;t.x[k+1]=(t.x[k+1]-wc.c.y)/wc.R;t.x[k+2]=(t.x[k+2]-wc.c.z)/wc.R;}
const geoOf=(A)=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(A.flatMap(t=>t.x)),3));return g;};
function dirs(n){const o=[];for(let i=0;i<n;i++){const y=1-2*(i+.5)/n,r=Math.sqrt(1-y*y),a=i*2.39996323;o.push(new THREE.Vector3(Math.cos(a)*r,y,Math.sin(a)*r));}return o;}
function process_(A,tgt,lod,isBody){
 const g=geoOf(A);let bvh=new MeshBVH(g);const ray=new THREE.Ray(),D=dirs(40);
 const cast=(o,d,far)=>{ray.origin.copy(o);ray.direction.copy(d);const h=bvh.raycastFirst(ray,THREE.DoubleSide);return h&&h.distance<far?h.distance:0;};
 const seen=A.filter(t=>{const c0=new THREE.Vector3((t.x[0]+t.x[3]+t.x[6])/3,(t.x[1]+t.x[4]+t.x[7])/3,(t.x[2]+t.x[5]+t.x[8])/3);const a=V(t.x,0),fn=V(t.x,3).sub(a).cross(V(t.x,6).sub(a)).normalize();if(!fn.lengthSq())return false;const pts=[c0];if(C.pack)for(let k=0;k<9;k+=3)pts.push(V(t.x,k).lerp(c0,.15));for(const c of pts){let k=0;for(const d of D){if(isBody&&d.y<-.12)continue;const s=Math.sign(d.dot(fn))||1;if(!cast(c.clone().addScaledVector(fn,s*.0015),d,99))if(++k>=(C.pack?1:2))return true;}}return false;});
 // weld
 const map=new Map(),pos=[],nor=[],prt=[],uv=[],idx=[];const Q=isBody?5e3:4e3;
 for(const t of seen)for(let k=0;k<3;k++){const tx=t.p===30||t.p===31,s=[...t.x.slice(k*3,k*3+3).map(v=>Math.round(v*Q)),...t.n.slice(k*3,k*3+3).map(v=>Math.round(v*24)),t.p,...(tx?t.u.slice(k*2,k*2+2).map(v=>Math.round(v*2048)):[])].join();let i=map.get(s);if(i==null){i=pos.length/3;map.set(s,i);pos.push(...t.x.slice(k*3,k*3+3));nor.push(...t.n.slice(k*3,k*3+3));prt.push(t.p);uv.push(...(tx?t.u.slice(k*2,k*2+2):[0,0]));}idx.push(i);}
 const P=new Float32Array(pos),I=new Uint32Array(idx);const at=new Float32Array(prt.length*6);for(let i=0;i<prt.length;i++){at[i*6]=nor[i*3];at[i*6+1]=nor[i*3+1];at[i*6+2]=nor[i*3+2];at[i*6+3]=prt[i];at[i*6+4]=uv[i*2]*3;at[i*6+5]=uv[i*2+1]*3;}
 const sim=(I0,t,e)=>MeshoptSimplifier.simplifyWithAttributes(I0,P,3,at,6,[.35,.35,.35,.4,.5,.5],null,Math.min(t*3,I0.length),e,[]);
 let [I1,e1]=sim(I,tgt,.02);if(I1.length>tgt*3*1.15){const [s,e]=MeshoptSimplifier.simplifySloppy?[I1,e1]:[I1,e1];I1=s;}let [I2,e2]=sim(I1,lod,.12);if(I2.length>lod*3*1.6){[I2,e2]=MeshoptSimplifier.simplifySloppy(I1,P,3,null,lod*3,.05);}
 I1=new Uint32Array(I1);I2=new Uint32Array(I2);const [rm,uq]=MeshoptEncoder.reorderMesh(I1,true,true);const N=uq;const o={n:N,pos:new Float32Array(N*3),nor:new Float32Array(N*3),part:new Uint8Array(N),uv:new Float32Array(N*2),ao:new Uint8Array(N)};
 for(let i=0;i<rm.length;i++){const j=rm[i];if(j===0xffffffff)continue;o.pos.set(P.subarray(i*3,i*3+3),j*3);o.nor.set(nor.slice(i*3,i*3+3),j*3);o.part[j]=prt[i];o.uv[j*2]=uv[i*2];o.uv[j*2+1]=uv[i*2+1];}
 for(let i=0;i<I2.length;i++)I2[i]=rm[I2[i]];
 const U=dirs(120);for(let i=0;i<N;i++){const n=V(o.nor,i*3).normalize(),p=V(o.pos,i*3).addScaledVector(n,.006);let a=0,w=0;for(const d of U){const c=d.dot(n);if(c<.05)continue;w+=c;let h=cast(p,d,1.3);if(isBody&&d.y<0){const g=p.y/-d.y;if(g<1.3)h=h?Math.min(h,g):g;}a+=c*(h?Math.min(1,Math.max(0,h/1.3))*.75:1);}o.ao[i]=Math.round(255*a/w);}
 o.idx=I1;o.lod=I2;console.log(key,isBody?'body':'wheel',A.length,'->seen',seen.length,'->',I1.length/3,'verts',N,'lod',I2.length/3,'err',e1.toFixed(4),e2.toFixed(4));return o;}
const body=process_(T.b,C.t,C.l,true),wheel=process_(T.w,C.pack?460:2000,C.pack?150:380,false);
const bb=new THREE.Box3().setFromArray(Array.from(body.pos)),z=bb.getSize(new THREE.Vector3());
const meta={L:+z.z.toFixed(3),W:+z.x.toFixed(3),R:+wc.R.toFixed(3),Rr:+cr.R.toFixed(3),axF:+cf.c.z.toFixed(3),axR:+cr.c.z.toFixed(3),tk:+cf.c.x.toFixed(3),tkr:+cr.c.x.toFixed(3),tw:+wc.w.toFixed(3),H:+bb.max.y.toFixed(3),wy:+cf.c.y.toFixed(3),tex:C.tex?1:0};console.log(JSON.stringify(meta));
fs.mkdirSync('../baked',{recursive:true});const ser=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,v.length!=null?Array.from(v):v]));fs.writeFileSync(`../baked/${key}.json`,JSON.stringify({meta,body:ser(body),wheel:ser(wheel)}));
