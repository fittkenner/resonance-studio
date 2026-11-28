import {validateArrangement} from './arrangement.mjs';

// Preserve the selected track's instrument, timeline and pan. Ignore mute/solo
// only for an explicitly requested isolated stem, never for the full mix.
export function stemProject(input){
  const p=validateArrangement(input),track=p.tracks[p.active];
  if(!track.notes.length||track.volume===0)throw Error('Active track has no audible notes');
  return {...p,active:0,tracks:[{...track,muted:false,solo:false}]};
}

// Process only canonical stereo 44.1 kHz PCM16 from our own renderers.
// Peak normalization is not loudness normalization or a true-peak limiter.
export function masterWav(input,{normalize=false,fade=0,lowCut=false}={}){
  if(typeof normalize!=='boolean'||typeof lowCut!=='boolean'||![0,.02,.1,.5].includes(fade))throw Error('Invalid mastering settings');
  const bytes=input instanceof Uint8Array?input:new Uint8Array(input);
  if(bytes.length<48||bytes.length>44+44100*4*121||((bytes.length-44)%4)!==0)throw Error('Invalid stereo WAV length');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true),text=(i,n)=>String.fromCharCode(...bytes.subarray(i,i+n));
  if(text(0,4)!=='RIFF'||u32(4)!==bytes.length-8||text(8,4)!=='WAVE'||text(12,4)!=='fmt '||u32(16)!==16||u16(20)!==1||u16(22)!==2||u32(24)!==44100||u32(28)!==176400||u16(32)!==4||u16(34)!==16||text(36,4)!=='data'||u32(40)!==bytes.length-44)throw Error('Invalid stereo PCM WAV');
  if(!normalize&&!lowCut&&!fade)return bytes;
  const frames=(bytes.length-44)/4,output=new Uint8Array(bytes),out=new DataView(output.buffer,output.byteOffset,output.byteLength),fadeFrames=Math.min(Math.round(fade*44100),Math.floor(frames/2));
  // One-pole high-pass at 35 Hz, independently per channel; same gain applied to both channels.
  const a=Math.exp(-2*Math.PI*35/44100);
  function process(write,gain){let previous=[0,0],state=[0,0],peak=0;
    for(let i=0;i<frames;i++){
      const envelope=fadeFrames?Math.max(0,Math.min(1,i/fadeFrames,(frames-1-i)/fadeFrames)):1;
      for(let c=0;c<2;c++){
        const offset=44+i*4+c*2,x=view.getInt16(offset,true)/32768;
        let y=x;if(lowCut){y=a*(state[c]+x-previous[c]);state[c]=y;previous[c]=x}
        y*=envelope;peak=Math.max(peak,Math.abs(y));
        if(write)out.setInt16(offset,Math.round(Math.max(-1,Math.min(32767/32768,y*gain))*32768),true);
      }
    }return peak;
  }
  const peak=process(false,1),target=10**(-1/20),gain=peak===0?1:normalize?Math.min(8,target/peak):Math.min(1,target/peak);
  process(true,gain);return output;
}
