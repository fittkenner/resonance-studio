import {validateArrangement} from './arrangement.mjs';

// Explicit stem export ignores mute/solo but preserves the track's mix.
export function stemProject(input){
  const p=validateArrangement(input),track=p.tracks[p.active];
  if(!track.notes.length||track.volume===0)throw Error('Active track has no audible notes');
  return {...p,active:0,tracks:[{...track,muted:false,solo:false}]};
}
const RATE=44100, TARGET=10**(-1/20), dbGain=db=>10**(db/20);
const between=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max;
export function masterSettings(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid mastering settings');
  const {normalize=false,fade=0,lowCut=false,lowDb=0,midDb=0,highDb=0,compression=1,delay=0,delayMs=250,reverb=0}=input;
  if(typeof normalize!=='boolean'||typeof lowCut!=='boolean'||![0,.02,.1,.5].includes(fade)||![lowDb,midDb,highDb].every(x=>between(x,-12,12))||![1,2,4,8].includes(compression)||!between(delay,0,.5)||![100,250,500].includes(delayMs)||!between(reverb,0,.5))throw Error('Invalid mastering settings');
  return {normalize,fade,lowCut,lowDb,midDb,highDb,compression,delay,delayMs,reverb};
}
// RBJ biquad filters. Each channel has separate filter history.
function eqCoefficients(type,hz,db){
  const A=10**(db/40),w=2*Math.PI*hz/RATE,c=Math.cos(w),s=Math.sin(w),a=s/Math.SQRT2,b=2*Math.sqrt(A)*a;
  let b0,b1,b2,a0,a1,a2;
  if(type==='peak'){
    const alpha=s/(2*.9);
    [b0,b1,b2,a0,a1,a2]=[1+alpha*A,-2*c,1-alpha*A,1+alpha/A,-2*c,1-alpha/A];
  }else if(type==='low'){
    [b0,b1,b2,a0,a1,a2]=[A*((A+1)-(A-1)*c+b),2*A*((A-1)-(A+1)*c),A*((A+1)-(A-1)*c-b),(A+1)+(A-1)*c+b,-2*((A-1)+(A+1)*c),(A+1)+(A-1)*c-b];
  }else{
    [b0,b1,b2,a0,a1,a2]=[A*((A+1)+(A-1)*c+b),-2*A*((A-1)+(A+1)*c),A*((A+1)+(A-1)*c-b),(A+1)-(A-1)*c+b,2*((A-1)-(A+1)*c),(A+1)-(A-1)*c-b];
  }
  return [b0/a0,b1/a0,b2/a0,a1/a0,a2/a0];
}
function filter(coeff){
  const [b0,b1,b2,a1,a2]=coeff;let z1=0,z2=0;
  return x=>{const y=b0*x+z1;z1=b1*x-a1*y+z2;z2=b2*x-a2*y;return y};
}
function comb(ms){
  const line=new Float32Array(Math.round(RATE*ms/1000));let i=0,damped=0;
  return x=>{const y=line[i];damped=.65*damped+.35*y;line[i]=x+.62*damped;i=(i+1)%line.length;return y};
}
// Process canonical stereo 44.1 kHz PCM16. All effects are offline and preserve
// the input duration (tails are not appended). Peak safety is sample-peak based.
export function masterWav(input,options={}){
  const settings=masterSettings(options),{normalize,fade,lowCut,lowDb,midDb,highDb,compression,delay,delayMs,reverb}=settings;
  const bytes=input instanceof Uint8Array?input:input instanceof ArrayBuffer?new Uint8Array(input):null;
  if(!bytes||bytes.length<48||bytes.length>44+RATE*4*121||((bytes.length-44)%4)!==0)throw Error('Invalid stereo WAV length');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true),text=(i,n)=>String.fromCharCode(...bytes.subarray(i,i+n));
  if(text(0,4)!=='RIFF'||u32(4)!==bytes.length-8||text(8,4)!=='WAVE'||text(12,4)!=='fmt '||u32(16)!==16||u16(20)!==1||u16(22)!==2||u32(24)!==RATE||u32(28)!==176400||u16(32)!==4||u16(34)!==16||text(36,4)!=='data'||u32(40)!==bytes.length-44)throw Error('Invalid stereo PCM WAV');
  const output=new Uint8Array(bytes);
  if(!normalize&&!lowCut&&!fade&&!lowDb&&!midDb&&!highDb&&compression===1&&!delay&&!reverb)return output;
  const frames=(bytes.length-44)/4,pcm=new Float32Array(frames*2),out=new DataView(output.buffer),fadeFrames=Math.min(Math.round(fade*RATE),Math.floor(frames/2));
  const coeffs=[['low',180,lowDb],['peak',1200,midDb],['high',6500,highDb]].filter(x=>x[2]!==0).map(x=>eqCoefficients(...x));
  const eq=[coeffs.map(filter),coeffs.map(filter)],hp=Math.exp(-2*Math.PI*35/RATE),prev=[0,0],state=[0,0];
  // Linked peak-envelope compressor: fixed -18 dBFS threshold, 8 ms attack,
  // 100 ms release, no automatic makeup gain. Both channels share gain.
  const threshold=dbGain(-18),attack=Math.exp(-1/(.008*RATE)),release=Math.exp(-1/(.1*RATE));let envelope=0,peak=0;
  const taps=delay?Array.from({length:2},()=>new Float32Array(Math.round(delayMs*RATE/1000))):null;let cursor=0;
  const room=reverb?[[29.7,37.1,41.1],[31.3,39.7,43.7]].map(times=>times.map(comb)):null;
  const pair=[0,0];
  for(let i=0;i<frames;i++){
    for(let c=0;c<2;c++){
      const x=view.getInt16(44+i*4+c*2,true)/32768;let y=x;
      if(lowCut){y=hp*(state[c]+x-prev[c]);state[c]=y;prev[c]=x}
      for(const f of eq[c])y=f(y);pair[c]=y;
    }
    if(compression!==1){const level=Math.max(Math.abs(pair[0]),Math.abs(pair[1])),k=level>envelope?attack:release;envelope=k*envelope+(1-k)*level;const gain=envelope>threshold?(threshold/envelope)**(1-1/compression):1;pair[0]*=gain;pair[1]*=gain}
    if(taps){const l=taps[0][cursor],r=taps[1][cursor];taps[0][cursor]=pair[0]+.35*r;taps[1][cursor]=pair[1]+.35*l;pair[0]=pair[0]*(1-delay)+r*delay;pair[1]=pair[1]*(1-delay)+l*delay;cursor=(cursor+1)%taps[0].length}
    if(room)for(let c=0;c<2;c++){const x=pair[c];let wet=0;for(const tap of room[c])wet+=tap(x)/3;pair[c]=x*(1-reverb)+wet*reverb}
    const edge=fadeFrames?Math.max(0,Math.min(1,i/fadeFrames,(frames-1-i)/fadeFrames)):1;
    for(let c=0;c<2;c++){const y=pair[c]*edge;if(!Number.isFinite(y))throw Error('Invalid processed sample');pcm[i*2+c]=y;peak=Math.max(peak,Math.abs(pcm[i*2+c]))}
  }
  const gain=peak===0?1:normalize?Math.min(8,TARGET/peak):Math.min(1,TARGET/peak);
  for(let i=0;i<pcm.length;i++)out.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(32767/32768,pcm[i]*gain))*32768),true);
  return output;
}
