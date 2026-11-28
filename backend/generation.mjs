import {randomUUID} from 'node:crypto';
export const MAX_GENERATED_BYTES=32*1024*1024;
const MAX_JSON_BYTES=1024*1024;
const ID=/^[A-Za-z0-9_-]{1,128}$/;
const fail=(message,status=502)=>Object.assign(Error(message),{status});
export function generationRequest(input){
  if(!input||typeof input.prompt!=='string'||!input.prompt.trim()||input.prompt.length>2000||typeof input.lyrics!=='string'||input.lyrics.length>6000||!Number.isInteger(input.duration)||input.duration<10||input.duration>60||!Number.isFinite(input.bpm)||input.bpm<40||input.bpm>240)throw fail('Invalid generation settings',400);
  return {prompt:input.prompt.trim(),lyrics:input.lyrics.trim(),audio_duration:input.duration,bpm:input.bpm,task_type:'text2music',audio_format:'wav',batch_size:1,thinking:false};
}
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
  async function send(path,body,max=MAX_JSON_BYTES){
    const target=new URL(path,url);if(target.origin!==url.origin)throw fail('Music engine returned invalid URL');
    const r=await fetchImpl(target,{method:body===undefined?'GET':'POST',headers:{...auth,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(30000)});
    const type=r.headers.get('content-type')||'';const bytes=await boundedBody(r,max);return {bytes,type};
  }
  async function json(path,body){const {bytes,type}=await send(path,body);if(!type.includes('application/json'))throw fail('Invalid music engine response');let x;try{x=JSON.parse(bytes.toString('utf8'))}catch{throw fail('Invalid music engine JSON')}if(x?.code!==200||x.error)throw fail('Music engine rejected request');return x.data}
  let job=null,starting=false,polling=false,downloading=false;
  const expire=()=>{if(job?.status==='pending'&&Date.now()-job.createdAt>60*60*1000)job.status='failed'};
  const current=()=>{expire();return job?view(job):null};
  const check=id=>{if(!job||id!==job.id)throw fail('Unknown generation job',404);return job};
  function view(j){return {id:j.id,status:j.status}}
  async function start(input){const payload=generationRequest(input);expire();if(starting||polling||downloading||job?.status==='pending')throw fail('A generation job is already active',429);starting=true;try{const data=await json('/release_task',payload);if(typeof data?.task_id!=='string'||!ID.test(data.task_id))throw fail('Invalid music engine job ID');job={id:randomUUID(),upstream:data.task_id,status:'pending',file:null,createdAt:Date.now()};return view(job)}finally{starting=false}}
  async function status(id){expire();const j=check(id);if(j.status!=='pending')return view(j);if(polling)throw fail('Status request already active',429);polling=true;try{const data=await json('/query_result',{task_id_list:[j.upstream]});if(!Array.isArray(data))throw fail('Invalid music engine job result');const item=data.find(x=>x?.task_id===j.upstream);if(!item||![0,1,2].includes(item.status))throw fail('Invalid music engine job result');if(item.status===2){j.status='failed';return view(j)}if(item.status===0)return view(j);let result;try{result=JSON.parse(item.result)}catch{throw fail('Invalid generated music result')}const file=result?.[0]?.file;if(!Array.isArray(result)||typeof file!=='string'||file.length>4096)throw fail('Missing generated audio');const target=new URL(file,url);if(target.origin!==url.origin||target.pathname!=='/v1/audio'||!target.searchParams.get('path')||target.hash||target.username||target.password)throw fail('Invalid generated audio URL');j.file=target.pathname+target.search;j.status='ready';return view(j)}finally{polling=false}}
  async function audio(id){const j=check(id);if(j.status!=='ready')throw fail('Generated audio is not ready',409);if(downloading)throw fail('Audio retrieval already active',429);downloading=true;try{const {bytes,type}=await send(j.file,undefined,MAX_GENERATED_BYTES);if(!/^(audio\/(wav|x-wav|wave|vnd.wave)|application\/octet-stream)(;|$)/i.test(type)||bytes.length<44||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE'||bytes.readUInt32LE(4)!==bytes.length-8)throw fail('Invalid generated WAV');return bytes}finally{downloading=false}}
  return {configured:true,current,start,status,audio};
}
