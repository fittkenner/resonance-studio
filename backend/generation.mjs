import {randomUUID} from 'node:crypto';
import {inspectGeneratedWav} from './generation-wav.mjs';
import {prepareSeparation,MAX_SEPARATION_BYTES} from './separation.mjs';
export const MAX_GENERATION_BODY=4*Math.ceil(MAX_SEPARATION_BYTES/3)+65536;
export const MAX_GENERATED_BYTES=32*1024*1024;
const MAX_JSON_BYTES=1024*1024;
const ID=/^[A-Za-z0-9_-]{1,128}$/;
const fail=(message,status=502)=>Object.assign(Error(message),{status});
function prepareGeneration(input){
  if(!input||typeof input.prompt!=='string'||!input.prompt.trim()||input.prompt.length>2000||typeof input.lyrics!=='string'||input.lyrics.length>6000||!Number.isInteger(input.duration)||input.duration<10||input.duration>60||(input.bpm!==undefined&&(!Number.isInteger(input.bpm)||input.bpm<40||input.bpm>240)))throw fail('Invalid generation settings',400);
  const task=input.task??'text2music';
  if(!['text2music','cover','repaint'].includes(task))throw fail('Invalid generation task',400);
  const payload={prompt:input.prompt.trim(),lyrics:input.lyrics.trim(),audio_duration:input.duration,...(input.bpm===undefined?{}:{bpm:input.bpm}),task_type:task,audio_format:'wav',batch_size:1,thinking:false};
  if(input.seed!==undefined&&input.seed!==null){if(!Number.isInteger(input.seed)||input.seed<0||input.seed>2147483647)throw fail('Invalid seed',400);payload.seed=input.seed;payload.use_random_seed=false}
  if(input.thinking!==undefined){if(typeof input.thinking!=='boolean'||(input.thinking&&task!=='text2music'))throw fail('Invalid music planning mode',400);payload.thinking=input.thinking}
  if(input.key!==undefined&&input.key!==''){if(typeof input.key!=='string'||!/^(C|C#|D|D#|E|F|F#|G|G#|A|A#|B) (Major|Minor)$/.test(input.key))throw fail('Invalid musical key',400);payload.key_scale=input.key}
  if(task==='text2music'){if(input.sourceAudio!==undefined)throw fail('Source audio requires cover or repaint',400);return {payload,source:null}}
  if(typeof input.sourceAudio!=='string'||input.sourceAudio.length>4*Math.ceil(MAX_SEPARATION_BYTES/3)||!/^[A-Za-z0-9+/]+={0,2}$/.test(input.sourceAudio)||input.sourceAudio.length%4!==0)throw fail('Invalid source audio',400);
  const source=Buffer.from(input.sourceAudio,'base64');if(source.toString('base64')!==input.sourceAudio)throw fail('Invalid source audio encoding',400);
  const {frames}=prepareSeparation(source),seconds=frames/44100;
  if(seconds<1)throw fail('Use a source recording of at least one second',400);
  if(task==='cover'){
    if(!Number.isFinite(input.strength)||input.strength<0||input.strength>1)throw fail('Invalid source strength',400);
    payload.audio_cover_strength=input.strength;
  }else{
    if(seconds<10||!Number.isFinite(input.repaintStart)||!Number.isFinite(input.repaintEnd)||input.repaintStart<0||input.repaintEnd>seconds||input.repaintEnd-input.repaintStart<.5)throw fail('Choose a valid repaint region of at least half a second in a 10-30 second source',400);
    payload.audio_duration=seconds;payload.repainting_start=input.repaintStart;payload.repainting_end=input.repaintEnd;payload.chunk_mask_mode='explicit';
  }
  return {payload,source};
}
export function generationRequest(input){return prepareGeneration(input).payload}
async function boundedBody(res,max){
  if(!res.ok){await res.body?.cancel();throw fail('Music engine request failed')}
  if(Number(res.headers.get('content-length'))>max){await res.body?.cancel();throw fail('Music engine response exceeds limit')}
  if(!res.body)throw fail('Missing music engine response');const reader=res.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)throw fail('Music engine response exceeds limit');chunks.push(value)}return Buffer.concat(chunks,size)}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}
export function generationEngine({aceUrl=process.env.RESONANCE_ACE_URL,aceToken=process.env.RESONANCE_ACE_TOKEN,fetchImpl=fetch}={}){
  if(!aceUrl)return {configured:false};
  let url;try{url=new URL(aceUrl)}catch{throw Error('Invalid local ACE-Step URL')}
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.pathname!=='/'||url.username||url.password||url.search||url.hash)throw Error('ACE-Step must be a configured loopback HTTP endpoint');
  if(aceToken!==undefined&&(typeof aceToken!=='string'||aceToken.length>256||/[\r\n]/.test(aceToken)))throw Error('Invalid ACE-Step token');
  const auth=aceToken?{Authorization:'Bearer '+aceToken}:{};
  async function send(path,body,max=MAX_JSON_BYTES,timeout=30000){
    const target=new URL(path,url);if(target.origin!==url.origin)throw fail('Music engine returned invalid URL');
    const form=body instanceof FormData;
    const r=await fetchImpl(target,{method:body===undefined?'GET':'POST',headers:{...auth,...(body===undefined||form?{}:{'Content-Type':'application/json'})},body:body===undefined||form?body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(timeout)});
    const type=r.headers.get('content-type')||'';const bytes=await boundedBody(r,max);return {bytes,type};
  }
  async function json(path,body,timeout=30000){const {bytes,type}=await send(path,body,MAX_JSON_BYTES,timeout);if(!type.includes('application/json'))throw fail('Invalid music engine response');let x;try{x=JSON.parse(bytes.toString('utf8'))}catch{throw fail('Invalid music engine JSON')}if(x?.code!==200||x.error)throw fail('Music engine rejected request');return x.data}
  // Read-only local probe: a listed model is not proof of successful inference.
  let probe=null;
  function readiness(){
    if(!probe)probe=(async()=>{
      try{const data=await json('/v1/models',undefined,5000);const name=data?.default_model;
        const loaded=typeof name==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(name)&&Array.isArray(data.models)&&data.models.some(m=>m?.name===name&&m.is_loaded!==false);
        return loaded?{configured:true,connected:true,model:name}:{configured:true,connected:true,model:null};
      }catch{return {configured:true,connected:false,model:null}}
    })().finally(()=>{probe=null});
    return probe;
  }
  let job=null,starting=false,polling=false,downloading=false;
  const expire=()=>{if(job?.status==='pending'&&Date.now()-job.createdAt>60*60*1000)job.status='failed'};
  const current=()=>{expire();return job?view(job):null};
  const check=id=>{if(!job||id!==job.id)throw fail('Unknown generation job',404);return job};
  function view(j){return {id:j.id,status:j.status}}
  async function start(input){expire();if(starting||polling||downloading||job?.status==='pending')throw fail('A generation job is already active',429);starting=true;try{const {payload,source}=prepareGeneration(input);let body=payload;if(source){body=new FormData();for(const [key,value] of Object.entries(payload))body.set(key,String(value));body.set('src_audio',new Blob([source],{type:'audio/wav'}),'source.wav')}const data=await json('/release_task',body);if(typeof data?.task_id!=='string'||!ID.test(data.task_id))throw fail('Invalid music engine job ID');job={id:randomUUID(),upstream:data.task_id,status:'pending',file:null,createdAt:Date.now()};return view(job)}finally{starting=false}}
  async function status(id){expire();const j=check(id);if(j.status!=='pending')return view(j);if(polling)throw fail('Status request already active',429);polling=true;try{const data=await json('/query_result',{task_id_list:[j.upstream]});if(!Array.isArray(data))throw fail('Invalid music engine job result');const item=data.find(x=>x?.task_id===j.upstream);if(!item||![0,1,2].includes(item.status))throw fail('Invalid music engine job result');if(item.status===2){j.status='failed';return view(j)}if(item.status===0)return view(j);let result;try{result=JSON.parse(item.result)}catch{throw fail('Invalid generated music result')}const file=result?.[0]?.file;if(!Array.isArray(result)||typeof file!=='string'||file.length>4096)throw fail('Missing generated audio');const target=new URL(file,url);if(target.origin!==url.origin||target.pathname!=='/v1/audio'||!target.searchParams.get('path')||target.hash||target.username||target.password)throw fail('Invalid generated audio URL');j.file=target.pathname+target.search;j.status='ready';return view(j)}finally{polling=false}}
  async function audio(id){const j=check(id);if(j.status!=='ready')throw fail('Generated audio is not ready',409);if(downloading)throw fail('Audio retrieval already active',429);downloading=true;try{const {bytes,type}=await send(j.file,undefined,MAX_GENERATED_BYTES);if(!/^(audio\/(wav|x-wav|wave|vnd.wave)|application\/octet-stream)(;|$)/i.test(type))throw fail('Invalid generated WAV');let stats;try{stats=inspectGeneratedWav(bytes)}catch{throw fail('Invalid generated WAV')}if(stats.rms<.0001)throw fail('The music model returned silent audio. Try another generation.');return bytes}finally{downloading=false}}
  return {configured:true,readiness,current,start,status,audio};
}
