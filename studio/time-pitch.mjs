// Bounded 44.1 kHz offline WSOLA + band-limited resampling. Intended for
// moderate creative edits; complex transients and polyphony may show artifacts.
const RATE=44100,MAX=RATE*60,W=1764,H=W/2,SEARCH=441;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export function timePitch(channels,timeScale=1,semitones=0){
  if(!Array.isArray(channels)||channels.length<1||channels.length>2||!(channels[0] instanceof Float32Array)||!channels[0].length||channels[0].length>MAX||!channels.every(c=>c instanceof Float32Array&&c.length===channels[0].length)||!Number.isFinite(timeScale)||timeScale<.5||timeScale>2||!Number.isInteger(semitones)||Math.abs(semitones)>12)throw Error('Invalid time/pitch settings');
  const n=channels[0].length,target=Math.round(n*timeScale),pitch=2**(semitones/12),intermediate=Math.round(target*pitch),factor=intermediate/n;
  if(target<1||target>MAX)throw Error('Edited audio must be at most 60 seconds');
  if(factor<.5-1/n||factor>2+1/n)throw Error('Combined stretch and pitch shift must stay between 0.5x and 2x');
  if(target===n&&semitones===0)return channels.map(c=>c.slice());
  if(n<2*W||target<W||intermediate<W)throw Error('Choose at least 80 ms of audio for time or pitch editing');
  const stretched=intermediate===n?channels:stretch(channels,intermediate);
  return semitones===0?stretched:resample(stretched,target);
}
function stretch(channels,target){
  const n=channels[0].length,factor=target/n,out=channels.map(()=>new Float32Array(target)),limit=Math.max(0,n-W);
  for(let c=0;c<channels.length;c++)out[c].set(channels[c].subarray(0,Math.min(W,target)));
  const cross=Float32Array.from({length:H},(_,i)=>(1-Math.cos(Math.PI*i/H))*.5);
  for(let pos=H;pos<target;pos+=H){
    const overlap=Math.min(H,target-pos),nominal=clamp(Math.round(pos/factor),0,limit);
    // Correlate the previous output overlap against candidate source positions.
    // Score both channels jointly to preserve stereo phase and localization.
    function score(at,stride){let dot=0,a=0,b=0;
      for(let c=0;c<channels.length;c++){const input=channels[c],dest=out[c];for(let j=0;j<overlap;j+=stride){const x=dest[pos+j],y=input[at+j];dot+=x*y;a+=x*x;b+=y*y}}
      return a<1e-12||b<1e-12?-2:dot/Math.sqrt(a*b)-Math.abs(at-nominal)*1e-5/SEARCH;
    }
    const lo=Math.max(0,nominal-SEARCH),hi=Math.min(limit,nominal+SEARCH);let best=nominal,bestScore=score(nominal,8);
    for(let at=lo;at<=hi;at+=8){const s=score(at,8);if(s>bestScore){best=at;bestScore=s}}
    if(bestScore>-2){const a=Math.max(lo,best-8),b=Math.min(hi,best+8);bestScore=score(best,4);for(let at=a;at<=b;at++){const s=score(at,4);if(s>bestScore){bestScore=s;best=at}}}
    const length=Math.min(W,target-pos);
    for(let c=0;c<channels.length;c++){const src=channels[c],dst=out[c];for(let j=0;j<length;j++){const x=src[best+j];dst[pos+j]=j<H?dst[pos+j]*(1-cross[j])+x*cross[j]:x}}
  }
  return out;
}
// Windowed sinc resampling with a low-pass cutoff for downsampling, and a
// fractional-phase coefficient table. Same kernel for both channels.
function resample(channels,target){
  const n=channels[0].length,ratio=n/target,cutoff=Math.min(1,1/ratio)*.94,radius=Math.ceil(12/cutoff),phases=512,taps=2*radius+1,kernels=[];
  for(let phase=0;phase<phases;phase++){
    const frac=phase/phases,k=new Float64Array(taps);for(let j=-radius;j<=radius;j++){const x=j-frac,t=Math.PI*x*cutoff;k[j+radius]=Math.abs(x)<radius?cutoff*(Math.abs(t)<1e-10?1:Math.sin(t)/t)*(.5+.5*Math.cos(Math.PI*x/radius)):0}kernels.push(k);
  }
  const out=channels.map(()=>new Float32Array(target));
  for(let i=0;i<target;i++){
    const pos=(i+.5)*ratio-.5,base=Math.floor(pos),k=kernels[Math.min(phases-1,Math.floor((pos-base)*phases))];
    const lo=Math.max(-radius,-base),hi=Math.min(radius,n-1-base);let sum=0,l=0,r=0;
    for(let j=lo;j<=hi;j++){const w=k[j+radius];sum+=w;l+=channels[0][base+j]*w;if(channels.length===2)r+=channels[1][base+j]*w}
    out[0][i]=Math.abs(sum)>1e-12?l/sum:0;if(channels.length===2)out[1][i]=Math.abs(sum)>1e-12?r/sum:0;
  }
  return out;
}
