// RIFF/WAVE validation and signal measurements, independent of the model runtime.
// Supports ordinary PCM and IEEE float, plus the corresponding extensible format.
const text=(b,i,n)=>b.toString('ascii',i,i+n);
export function inspectGeneratedWav(bytes){
  const b=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes);
  const invalid=()=>{throw Error('Invalid generated WAV')};
  if(b.length<44||text(b,0,4)!=='RIFF'||b.readUInt32LE(4)!==b.length-8||text(b,8,4)!=='WAVE')invalid();
  let format=null,data=null;
  for(let at=12;at<b.length;){
    if(at+8>b.length)invalid();const type=text(b,at,4),len=b.readUInt32LE(at+4),start=at+8,end=start+len,next=end+(len%2);
    if(end>b.length||next>b.length)invalid();
    if(type==='fmt '){
      if(format||len<16)invalid();let encoding=b.readUInt16LE(start);const channels=b.readUInt16LE(start+2),rate=b.readUInt32LE(start+4),byteRate=b.readUInt32LE(start+8),align=b.readUInt16LE(start+12),bits=b.readUInt16LE(start+14);
      if(encoding===0xfffe){if(len<40||b.readUInt16LE(start+16)<22||b.readUInt16LE(start+18)!==bits||b.subarray(start+26,start+40).toString('hex')!=='000000001000800000aa00389b71')invalid();encoding=b.readUInt16LE(start+24)}
      if(![1,2].includes(channels)||rate<8000||rate>96000||!((encoding===1&&[8,16,24,32].includes(bits))||(encoding===3&&bits===32))||align!==channels*bits/8||byteRate!==rate*align)invalid();
      format={encoding,channels,rate,align,bits};
    }else if(type==='data'){if(data||!len)invalid();data={start,len};}
    at=next;
  }
  if(!format||!data||data.len%format.align)invalid();
  const frames=data.len/format.align,duration=frames/format.rate;
  if(duration<=0||duration>65)invalid();
  const width=format.bits/8,count=frames*format.channels;let squares=0,peak=0,clipped=0;
  for(let i=data.start;i<data.start+data.len;i+=width){
    const x=format.encoding===3?b.readFloatLE(i):width===1?(b[i]-128)/128:b.readIntLE(i,width)/2**(format.bits-1);
    if(!Number.isFinite(x))invalid();const a=Math.abs(x);peak=Math.max(peak,a);if(a>=1-1/32768)clipped++;squares+=x*x;
  }
  return {channels:format.channels,sampleRate:format.rate,bits:format.bits,duration,frames,peak,rms:Math.sqrt(squares/count),clippedSamples:clipped};
}
