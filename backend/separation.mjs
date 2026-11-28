import {execFile} from 'node:child_process';
import {mkdtemp,writeFile,readFile,stat,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {STEM_NAMES,MAX_STEM_BYTES,packStems,stemWav} from '../studio/stems.mjs';
export const MAX_SEPARATION_BYTES=44+30*44100*4;
const bad=(message,status=400)=>Object.assign(Error(message),{status});
export function prepareSeparation(body){if(!Buffer.isBuffer(body)||body.length>MAX_SEPARATION_BYTES||body.length<48)throw bad('Invalid separation input');try{const {frames}=stemWav(body);if(body.length!==44+frames*4)throw Error();return {body,frames}}catch{throw bad('Expected stereo 44.1 kHz PCM16 WAV, up to 30 seconds')}}
export function readSeparation(req){return new Promise((resolve,reject)=>{let n=0,parts=[],failed=false;const tooLarge=()=>{failed=true;parts=[];reject(bad('Separation input exceeds 30 seconds',413))};if(Number(req.headers['content-length'])>MAX_SEPARATION_BYTES){tooLarge();req.resume();return}req.on('data',chunk=>{if(failed)return;n+=chunk.length;if(n>MAX_SEPARATION_BYTES)tooLarge();else parts.push(chunk)});req.on('end',()=>{if(!failed)resolve(Buffer.concat(parts))});req.on('error',reject);req.on('aborted',()=>reject(Error('Request aborted')))})}
function run(python,args,signal,timeout){return new Promise((resolve,reject)=>{const child=execFile(python,args,{encoding:'utf8',maxBuffer:1024*1024,timeout,killSignal:'SIGKILL',windowsHide:true,signal,env:{...process.env,OMP_NUM_THREADS:'2',MKL_NUM_THREADS:'2',OPENBLAS_NUM_THREADS:'2'}},err=>err?reject(Error('Local source separation worker failed')):resolve());child.stdin.on('error',()=>{});child.stdin.end()})}
export function separationEngine({demucsPython=process.env.RESONANCE_DEMUCS_PYTHON}={}){
  let probe;const available=()=>demucsPython?(probe??=run(demucsPython,['-c',"from demucs.pretrained import get_model; get_model('htdemucs')"],undefined,120000).then(()=>true,()=>false)):Promise.resolve(false);
  async function separate(input,signal){const dir=await mkdtemp(join(tmpdir(),'resonance-stems-'));try{if(signal?.aborted)throw Error('Cancelled');const source=join(dir,'mix.wav'),out=join(dir,'out');await writeFile(source,input.body,{mode:0o600});await run(demucsPython,['-m','demucs.separate','-n','htdemucs','-d','cpu','--shifts','0','-j','1','--out',out,source],signal,300000);const stems={};for(const name of STEM_NAMES){const path=join(out,'htdemucs','mix',name+'.wav');const info=await stat(path);if(!info.isFile()||info.size>MAX_STEM_BYTES)throw Error('Invalid model output');stems[name]=await readFile(path)}return packStems(stems,input.frames)}finally{await rm(dir,{recursive:true,force:true})}}
  return {available,separate};
}
