// Shared course geometry. The same function text is pasted into the game.
export const courseSrc=`
const ss=(a,b,v)=>{const t=v<=a?0:v>=b?1:(v-a)/(b-a);return t*t*(3-2*t);};
const cx=(z)=>{const v=ss(200,1600,z)*(1-ss(5600,6600,z)),f=ss(18500,19300,z)*(1-ss(23300,24300,z)),l=ss(7400,8600,z)*(1-ss(10200,11300,z));
return v*(430*Math.sin(z/760)+190*Math.sin(z/410+1.3))+l*260*Math.sin((z-7400)/1150)+f*(330*Math.sin((z-18500)/560)+78*Math.sin((z-18500)/290+0.5));};
`;
export const {ss,cx}=new Function(courseSrc+'return {ss,cx};')();
export const GX=512,GZ=1600,CELL=16,X0=-4096;
