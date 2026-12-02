export const STEM_NAMES=Object.freeze(['vocals','drums','bass','other']);
export const MAX_STEM_BYTES=44+44100*4*30+4096;
export const MAX_STEM_BUNDLE=24+4*MAX_STEM_BYTES;
const tag=(bytes,offset,n)=>String.fromCharCode(...bytes.subarray(offset,offset+n));
// Accept PCM16 stereo with optional RIFF metadata chunks from the local model.
export function stemWav(input){
  const b=input instanceof Uint8Array?input:new Uint8Array(input);if(b.length<48||b.length>MAX_STEM_BYTES)throw Error('Invalid stem WAV size');
  const v=new DataView(b.buffer,b.byteOffset,b.byteLength),u16=i=>v.getUint16(i,true),u32=i=>v.getUint32(i,true);
  if(tag(b,0,4)!=='RIFF'||u32(4)!==b.length-8||tag(b,8,4)!=='WAVE')throw Error('Invalid stem WAV');
  let format=false,frames=null,at=12;
  while(at<b.length){if(at+8>b.length)throw Error('Truncated WAV chunk');const kind=tag(b,at,4),size=u32(at+4),start=at+8,end=start+size;if(end>b.length||end+(size%2)>b.length)throw Error('Truncated WAV chunk');
    if(kind==='fmt '){if(format||size<16||u16(start)!==1||u16(start+2)!==2||u32(start+4)!==44100||u32(start+8)!==176400||u16(start+12)!==4||u16(start+14)!==16)throw Error('Expected stereo 44.1 kHz PCM16');format=true}
    if(kind==='data'){if(frames!==null||size===0||size%4)throw Error('Invalid stem data');frames=size/4}
    at=end+(size%2);
  }
  if(!format||frames===null||frames>30*44100)throw Error('Invalid stem duration');return {bytes:b,frames};
}
export function packStems(stems,expectedFrames){const parts=STEM_NAMES.map(name=>stemWav(stems[name]));if(parts.some(p=>p.frames!==expectedFrames))throw Error('Stem duration mismatch');const total=24+parts.reduce((s,p)=>s+p.bytes.length,0),out=new Uint8Array(total),v=new DataView(out.buffer);out.set(new TextEncoder().encode('RSNSTEM1'));let at=24;parts.forEach((p,i)=>{v.setUint32(8+i*4,p.bytes.length,true);out.set(p.bytes,at);at+=p.bytes.length});return out}
export function unpackStems(input){const b=input instanceof Uint8Array?input:new Uint8Array(input);if(b.length<24||b.length>MAX_STEM_BUNDLE||tag(b,0,8)!=='RSNSTEM1')throw Error('Invalid stem bundle');const v=new DataView(b.buffer,b.byteOffset,b.byteLength),result={};let at=24,frames=null;for(let i=0;i<4;i++){const n=v.getUint32(8+i*4,true);if(n>MAX_STEM_BYTES||at+n>b.length)throw Error('Truncated stem bundle');const stem=stemWav(b.subarray(at,at+n));if(frames!==null&&stem.frames!==frames)throw Error('Stem duration mismatch');frames=stem.frames;result[STEM_NAMES[i]]=stem.bytes;at+=n}if(at!==b.length)throw Error('Trailing stem bundle data');return result}
