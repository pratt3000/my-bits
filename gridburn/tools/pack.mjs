// Pack baked models + textures: writes ../pack.json {b64, meta, off}
import fs from 'fs';import zlib from 'zlib';import sharp from 'sharp';
const K=['moth','kestrel','brawler','sable','vanta','halo','sedan','wagon','hatch','van','suv'];const out=[],meta={};
const u16=(a)=>{const lo=Buffer.alloc(a.length),hi=Buffer.alloc(a.length);a.forEach((v,i)=>{lo[i]=v&255;hi[i]=v>>8;});return[hi,lo];};
const zz=v=>v<0?-2*v-1:2*v, dl=(a)=>{let p=0;return a.map(v=>{const d=zz(v-p);p=v;return d&65535;});};
function enc(o,tex){const n=o.n,lo=[1e9,1e9,1e9],hi=[-1e9,-1e9,-1e9];for(let i=0;i<n*3;i++){lo[i%3]=Math.min(lo[i%3],o.pos[i]);hi[i%3]=Math.max(hi[i%3],o.pos[i]);}const q=Math.max(hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2])/8191;const S=[];
 for(let k=0;k<3;k++)S.push(...u16(dl(Array.from({length:n},(_,i)=>Math.round((o.pos[i*3+k]-lo[k])/q)))));
 const ox=[],oy=[];for(let i=0;i<n;i++){let [x,y,z]=o.nor.slice(i*3,i*3+3);const s=Math.abs(x)+Math.abs(y)+Math.abs(z)||1;x/=s;y/=s;z/=s;if(y<0){const a=(1-Math.abs(z))*(x<0?-1:1),b=(1-Math.abs(x))*(z<0?-1:1);x=a;z=b;}ox.push(Math.round((x*.5+.5)*254));oy.push(Math.round((z*.5+.5)*254));}
 const b8=a=>{let p=0;return Buffer.from(a.map(v=>{const d=(v-p)&255;p=v;return d;}));};S.push(b8(ox),b8(oy),b8(o.part),b8(o.ao.map(v=>v>>3<<3)));
 if(tex)for(let k=0;k<2;k++)S.push(...u16(dl(Array.from({length:n},(_,i)=>Math.round(Math.min(1,Math.max(0,o.uv[i*2+k]))*2047)))));
 let hw=0;S.push(...u16(o.idx.map(i=>{const c=hw-i;if(i===hw)hw++;return c;})));S.push(...u16(dl(o.lod)));out.push(...S);return[n,o.idx.length,o.lod.length,...lo.map(v=>+v.toFixed(5)),+q.toPrecision(7)];}
for(const k of K){const d=JSON.parse(fs.readFileSync(`../baked/${k}.json`));const t0=out.reduce((a,b)=>a+b.length,0);meta[k]={...d.meta,b:enc(d.body,d.meta.tex),w:enc(d.wheel,0)};}
const raw=Buffer.concat(out),def=zlib.deflateRawSync(raw,{level:9,memLevel:9});
// atlas 2048x1024: sedan wagon hatch van / suv optics goblin(2 wide)
const W=2048,H=1024,A=Buffer.alloc(W*H*3),M=Buffer.alloc(W*H);const get=async(f,w,h)=>(await sharp(f).resize(w,h).removeAlpha().toColourspace('srgb').raw().toBuffer());
const cells=[['sedan',0,0],['wagon',1,0],['hatch',2,0],['van',3,0],['suv',0,1]];
for(const [k,cx,cy] of cells){const d=await get(`../tex/${k}.png`,512,512);const v=[];for(let i=0;i<d.length;i+=3){const a=Math.max(d[i],d[i+1],d[i+2]),b=Math.min(d[i],d[i+1],d[i+2]);if(k==='suv'?(a<60&&a>9):(a-b>a*.35&&a>5))v.push(a);}v.sort((a,b)=>a-b);const mx=v[Math.floor(v.length*.93)];
 for(let y=0;y<512;y++)for(let x=0;x<512;x++){const i=(y*512+x)*3,o=((cy*512+y)*W+cx*512+x),a=Math.max(d[i],d[i+1],d[i+2]),b=Math.min(d[i],d[i+1],d[i+2]);const p=k==='suv'?a<60:(a-b>a*.35&&a>5);if(p){const g=Math.min(255,a/mx*255);A[o*3]=A[o*3+1]=A[o*3+2]=g;M[o]=255;}else{A[o*3]=d[i];A[o*3+1]=d[i+1];A[o*3+2]=d[i+2];}}}
{const d=await get('../dl/tex/pack_6.jpeg',512,512);for(let y=0;y<512;y++)d.copy(A,((512+y)*W+512)*3,y*512*3,(y+1)*512*3);}
{const d=await get('../dl/tex/goblin_3.png',1024,512),s=await get('../dl/tex/goblin_4.png',1024,512);for(let y=0;y<512;y++)for(let x=0;x<1024;x++){const i=(y*1024+x)*3,o=(512+y)*W+1024+x;const g=s[i+1]>s[i]*1.5&&s[i+1]>s[i+2]*1.5;if(g){A[o*3]=A[o*3+1]=A[o*3+2]=255;M[o]=255;}else{A[o*3]=d[i];A[o*3+1]=d[i+1];A[o*3+2]=d[i+2];}}}
for(let y=584;y<634;y++)A.fill(190,(y*W+1179)*3,(y*W+1257)*3);
const at=await sharp(A,{raw:{width:W,height:H,channels:3}}).webp({quality:68,effort:6}).toBuffer(),mk=await sharp(M,{raw:{width:W,height:H,channels:1}}).resize(1024,512).webp({quality:60,effort:6}).toBuffer();
await sharp(at).toFile('../shots/atlas.png');const all=Buffer.concat([def,at,mk]);
console.log('raw',raw.length,'deflate',def.length,'atlas',at.length,'mask',mk.length,'b64',all.toString('base64').length);
fs.writeFileSync('../pack.json',JSON.stringify({b64:all.toString('base64'),meta,seg:[def.length,at.length,mk.length,raw.length]}));
