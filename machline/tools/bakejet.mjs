// Bake a source GLB into a compact game model: node bake.mjs <key>
import {read,bbox} from '../tool/read.mjs';import * as THREE from 'three';import {MeshBVH} from 'three-mesh-bvh';import {MeshoptSimplifier,MeshoptEncoder} from 'meshoptimizer';import fs from 'fs';import sharp from 'sharp';
await MeshoptSimplifier.ready;await MeshoptEncoder.ready;MeshoptSimplifier.useExperimentalFeatures=true;
const key=process.argv[2],C={};const RAW=JSON.parse(fs.readFileSync(`raw_${key}.json`));const V=(o,i)=>new THREE.Vector3(o[i],o[i+1],o[i+2]);const T={b:[]};for(const q of RAW)for(let i=0;i<q.x.length;i+=9)T.b.push({p:q.p,x:q.x.slice(i,i+9),n:q.n.slice(i,i+9),u:[0,0,0,0,0,0]});
const geoOf=(A)=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(A.flatMap(t=>t.x)),3));return g;};
function dirs(n){const o=[];for(let i=0;i<n;i++){const y=1-2*(i+.5)/n,r=Math.sqrt(1-y*y),a=i*2.39996323;o.push(new THREE.Vector3(Math.cos(a)*r,y,Math.sin(a)*r));}return o;}
function process_(A,tgt,lod,isBody){
 const g=geoOf(A);let bvh=new MeshBVH(g);const ray=new THREE.Ray(),D=dirs(40);
 const cast=(o,d,far)=>{ray.origin.copy(o);ray.direction.copy(d);const h=bvh.raycastFirst(ray,THREE.DoubleSide);return h&&h.distance<far?h.distance:0;};
 const seen=A.filter(t=>{const c0=new THREE.Vector3((t.x[0]+t.x[3]+t.x[6])/3,(t.x[1]+t.x[4]+t.x[7])/3,(t.x[2]+t.x[5]+t.x[8])/3);const a=V(t.x,0),fn=V(t.x,3).sub(a).cross(V(t.x,6).sub(a)).normalize();if(!fn.lengthSq())return false;const pts=[c0];if(C.pack)for(let k=0;k<9;k+=3)pts.push(V(t.x,k).lerp(c0,.15));for(const c of pts){let k=0;for(const d of D){const s=Math.sign(d.dot(fn))||1;if(!cast(c.clone().addScaledVector(fn,s*.0015),d,99))if(++k>=(C.pack?1:2))return true;}}return false;});
 // weld
 const map=new Map(),pos=[],nor=[],prt=[],uv=[],idx=[];const Q=isBody?5e3:4e3;
 for(const t of seen)for(let k=0;k<3;k++){const tx=t.p===30||t.p===31,s=[...t.x.slice(k*3,k*3+3).map(v=>Math.round(v*Q)),...t.n.slice(k*3,k*3+3).map(v=>Math.round(v*24)),t.p,...(tx?t.u.slice(k*2,k*2+2).map(v=>Math.round(v*2048)):[])].join();let i=map.get(s);if(i==null){i=pos.length/3;map.set(s,i);pos.push(...t.x.slice(k*3,k*3+3));nor.push(...t.n.slice(k*3,k*3+3));prt.push(t.p);uv.push(...(tx?t.u.slice(k*2,k*2+2):[0,0]));}idx.push(i);}
 const P=new Float32Array(pos),I=new Uint32Array(idx);const at=new Float32Array(prt.length*6);for(let i=0;i<prt.length;i++){at[i*6]=nor[i*3];at[i*6+1]=nor[i*3+1];at[i*6+2]=nor[i*3+2];at[i*6+3]=prt[i];at[i*6+4]=uv[i*2]*3;at[i*6+5]=uv[i*2+1]*3;}
 const sim=(I0,t,e)=>MeshoptSimplifier.simplifyWithAttributes(I0,P,3,at,6,[.35,.35,.35,.4,.5,.5],null,Math.min(t*3,I0.length),e,[]);
 let [I1,e1]=sim(I,tgt,.02);if(I1.length>tgt*3*1.15){const [s,e]=MeshoptSimplifier.simplifySloppy?[I1,e1]:[I1,e1];I1=s;}let [I2,e2]=sim(I1,lod,.12);if(I2.length>lod*3*1.6){[I2,e2]=MeshoptSimplifier.simplifySloppy(I1,P,3,null,lod*3,.05);}
 I1=new Uint32Array(I1);I2=new Uint32Array(I2);const [rm,uq]=MeshoptEncoder.reorderMesh(I1,true,true);const N=uq;const o={n:N,pos:new Float32Array(N*3),nor:new Float32Array(N*3),part:new Uint8Array(N),uv:new Float32Array(N*2),ao:new Uint8Array(N)};
 for(let i=0;i<rm.length;i++){const j=rm[i];if(j===0xffffffff)continue;o.pos.set(P.subarray(i*3,i*3+3),j*3);o.nor.set(nor.slice(i*3,i*3+3),j*3);o.part[j]=prt[i];o.uv[j*2]=uv[i*2];o.uv[j*2+1]=uv[i*2+1];}
 for(let i=0;i<I2.length;i++)I2[i]=rm[I2[i]];
 const U=dirs(120);for(let i=0;i<N;i++){const n=V(o.nor,i*3).normalize(),p=V(o.pos,i*3).addScaledVector(n,.006);let a=0,w=0;for(const d of U){const c=d.dot(n);if(c<.05)continue;w+=c;let h=cast(p,d,1.3);a+=c*(h?Math.min(1,Math.max(0,h/1.3))*.75:1);}o.ao[i]=Math.round(255*a/w);}
 o.idx=I1;o.lod=I2;console.log(key,isBody?'body':'wheel',A.length,'->seen',seen.length,'->',I1.length/3,'verts',N,'lod',I2.length/3,'err',e1.toFixed(4),e2.toFixed(4));return o;}
const N={wasp:[6000,1200]}[key]||[15000,2600];const body=process_(T.b,N[0],N[1],false);const ser=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,v.length!=null?Array.from(v):v]));fs.mkdirSync('../baked',{recursive:true});fs.writeFileSync(`../baked/${key}.json`,JSON.stringify({meta:{tex:0},body:ser(body)}));
