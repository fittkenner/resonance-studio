import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {validateArrangement,audibleTracks,arrangementMidi} from '../studio/arrangement.mjs';
const script=fileURLToPath(new URL('./render_soundfont.py',import.meta.url));
export const MAX_RENDER_SECONDS=120;
export const MAX_WAV_BYTES=44+44100*4*(MAX_RENDER_SECONDS+1);
export function prepareRender(input){
  const p=validateArrangement(input),tracks=audibleTracks(p);
  if(!tracks.length)throw Error('No audible notes to render');
  const duration=Math.max(...tracks.flatMap(t=>t.notes.map(n=>(n.start+n.duration)*60/p.bpm)));
  if(duration>MAX_RENDER_SECONDS)throw Error('Sampled rendering is limited to 120 seconds');
  const seconds=Math.ceil((duration+1)*44100)/44100;
  return {midi:arrangementMidi(p),seconds};
}
function execute(python,args,input,signal,maxBuffer){
  return new Promise((resolve,reject)=>{
    const child=execFile(python,[script,...args],{encoding:'buffer',maxBuffer,timeout:30000,killSignal:'SIGKILL',windowsHide:true,signal},(err,stdout)=>err?reject(Error('Sampled instrument renderer failed')):resolve(stdout));
    child.stdin.on('error',()=>{});child.stdin.end(input);
  });
}
export function sampledEngine({soundfont=process.env.RESONANCE_SOUNDFONT,python=process.env.RESONANCE_PYTHON||'python3'}={}){
  let probe;
  const available=()=>soundfont?(probe??=execute(python,['probe',soundfont],undefined,undefined,65536).then(()=>true,()=>false)):Promise.resolve(false);
  async function render(prepared,signal){
    const wav=await execute(python,['render',soundfont,String(prepared.seconds)],prepared.midi,signal,MAX_WAV_BYTES+65536);
    if(wav.length<44||wav.length>MAX_WAV_BYTES||wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,12)!=='WAVE'||wav.readUInt16LE(22)!==2||wav.readUInt32LE(24)!==44100||wav.readUInt16LE(34)!==16)throw Error('Invalid sampled audio output');
    return wav;
  }
  return {available,render};
}
