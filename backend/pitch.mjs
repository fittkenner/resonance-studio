import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {LIMITS,validateNote} from '../studio/music.mjs';
const script=fileURLToPath(new URL('./transcribe_pitch.py',import.meta.url));
export const MAX_AUDIO_BYTES=44+60*16000*2;
const bad=(message,status=400)=>Object.assign(Error(message),{status});
export function prepareAudio(wav,bpm){
  if(!Buffer.isBuffer(wav)||wav.length<=44||wav.length>MAX_AUDIO_BYTES||!Number.isFinite(bpm)||bpm<40||bpm>240)throw bad('Invalid transcription input');
  if(wav.toString('ascii',0,4)!=='RIFF'||wav.readUInt32LE(4)!==wav.length-8||wav.toString('ascii',8,12)!=='WAVE'||wav.toString('ascii',12,16)!=='fmt '||wav.readUInt32LE(16)!==16||wav.readUInt16LE(20)!==1||wav.readUInt16LE(22)!==1||wav.readUInt32LE(24)!==16000||wav.readUInt32LE(28)!==32000||wav.readUInt16LE(32)!==2||wav.readUInt16LE(34)!==16||wav.toString('ascii',36,40)!=='data'||wav.readUInt32LE(40)!==wav.length-44||(wav.length-44)%2)throw bad('Expected canonical 16 kHz mono PCM WAV');
  return {wav,bpm,seconds:(wav.length-44)/32000};
}
export function convertEvents(events,bpm,seconds){
  if(!Array.isArray(events)||events.length>LIMITS.maxNotes||!Number.isFinite(bpm)||bpm<40||bpm>240||!Number.isFinite(seconds)||seconds<=0||seconds>60)throw Error('Invalid model result');
  const notes=[];
  for(const e of events){
    if(!Array.isArray(e)||e.length!==4||!e.every(Number.isFinite)||!Number.isInteger(e[2])||e[2]<0||e[2]>127||e[1]<=e[0]||e[0]<-.2||e[1]>seconds+.5||e[3]<0||e[3]>1.01)throw Error('Invalid model note event');
    let start=Math.max(0,e[0])*bpm/60,end=Math.min(seconds,e[1])*bpm/60;
    // Ignore model padding and notes shorter than the editor supports.
    if(end-start<LIMITS.minDuration)continue;
    while(end-start>=LIMITS.minDuration){const duration=Math.min(LIMITS.maxDuration,end-start);const n={pitch:e[2],start,duration,velocity:Math.max(.01,Math.min(1,e[3]))};if(!validateNote(n)||notes.length>=LIMITS.maxNotes)throw Error('Model output exceeds project limits');notes.push(n);start+=duration}
  }
  return notes.sort((a,b)=>a.start-b.start||a.pitch-b.pitch);
}
function execute(python,mode,input,signal){return new Promise((resolve,reject)=>{
  const child=execFile(python,[script,mode],{encoding:'utf8',maxBuffer:2*1024*1024,timeout:120000,killSignal:'SIGKILL',windowsHide:true,signal,env:{...process.env,OMP_NUM_THREADS:'2',OPENBLAS_NUM_THREADS:'2',MKL_NUM_THREADS:'2',NUMBA_NUM_THREADS:'2'}},(err,stdout)=>{if(err)return reject(Error('Neural transcription worker failed'));try{resolve(JSON.parse(stdout))}catch{reject(Error('Invalid neural transcription response'))}});
  child.stdin.on('error',()=>{});child.stdin.end(input);
})}
export function pitchEngine({mlPython=process.env.RESONANCE_ML_PYTHON}={}){
  let probe;
  const available=()=>mlPython?(probe??=execute(mlPython,'probe').then(x=>x?.ready===true,()=>false)):Promise.resolve(false);
  async function predict(prepared,signal){return convertEvents(await execute(mlPython,'predict',prepared.wav,signal),prepared.bpm,prepared.seconds)}
  return {available,predict};
}
export function loopbackRequest(req){
  const address=req.socket.remoteAddress;
  if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address))return false;
  if(!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host||''))return false;
  if(req.headers['sec-fetch-site']==='cross-site')return false;
  if(req.headers.origin&&req.headers.origin!==`http://${req.headers.host}`&&req.headers.origin!==`https://${req.headers.host}`)return false;
  return true;
}
export function readAudio(req){return new Promise((resolve,reject)=>{
  let length=0,parts=[],failed=false;
  const tooLarge=()=>{failed=true;parts=[];reject(bad('Audio exceeds 60 seconds',413))};
  if(Number(req.headers['content-length'])>MAX_AUDIO_BYTES){tooLarge();req.resume();return}
  req.on('data',chunk=>{if(failed)return;length+=chunk.length;if(length>MAX_AUDIO_BYTES)tooLarge();else parts.push(chunk)});
  req.on('end',()=>{if(!failed)resolve(Buffer.concat(parts))});req.on('error',reject);req.on('aborted',()=>reject(Error('Request aborted')));
})}
