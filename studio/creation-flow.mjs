// The simple creator intentionally does not transcribe or synthesize MIDI.
// All output must come from the configured local generative-audio provider.
import {wavFile} from './music.mjs';
export const REFERENCE_LIMIT=30,REFERENCE_BYTES=50*1024*1024,RESULT_BYTES=32*1024*1024;
export const DEFAULT_PROMPT='Nostalgic solo acoustic grand piano, gentle rubato, delicate dynamics, warm intimate room ambience, a tender melodic arc';
export function creationRequest(prompt,sourceAudio=null){
  if(typeof prompt!=='string'||!prompt.trim()||prompt.trim().length>512)throw Error('Describe the music in 1-512 characters.');
  const request={prompt:prompt.trim(),lyrics:'[Instrumental]',duration:30,task:sourceAudio?'cover':'text2music',thinking:false};
  if(sourceAudio!==null){if(typeof sourceAudio!=='string'||!sourceAudio.length)throw Error('Invalid reference audio');request.sourceAudio=sourceAudio;request.strength=.5}
  // Never force piano-roll tempo, key, seed, instrumentation, or note positions.
  return request;
}
export function encodeReference(channels,rate=44100){
  if(rate!==44100||!Array.isArray(channels)||channels.length!==2||channels[0]?.length<rate||channels[0]?.length>rate*REFERENCE_LIMIT||channels[1]?.length!==channels[0].length)throw Error('Use a reference between 1 and 30 seconds.');
  let energy=0;for(const channel of channels)for(const x of channel){if(!Number.isFinite(x))throw Error('Reference contains invalid audio.');energy+=x*x}
  if(Math.sqrt(energy/(channels[0].length*2))<.0001)throw Error('This reference is silent. Try recording again.');
  const bytes=wavFile(channels,rate);let binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(binary);
}
export async function decodeReference(blob,Context=globalThis.OfflineAudioContext){
  if(!blob||blob.size<=0||blob.size>REFERENCE_BYTES)throw Error('Choose an audio recording up to 50 MB.');
  if(!Context)throw Error('This browser does not support audio decoding. Try a recent Chrome or Safari version.');
  let decoded;try{decoded=await new Context(1,1,44100).decodeAudioData(await blob.arrayBuffer())}catch{throw Error('Could not read this audio file. Try WAV, MP3 or M4A.')}
  if(decoded.duration<1||decoded.duration>REFERENCE_LIMIT)throw Error('Use a reference between 1 and 30 seconds.');
  const frames=Math.min(REFERENCE_LIMIT*44100,Math.round(decoded.duration*44100)),offline=new Context(2,frames,44100),source=offline.createBufferSource();source.buffer=decoded;source.connect(offline.destination);source.start();const result=await offline.startRendering();
  return {base64:encodeReference([result.getChannelData(0),result.getChannelData(1)]),duration:frames/44100};
}
export function validJob(job){return !!job&&typeof job.id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(job.id)&&['pending','ready','failed'].includes(job.status)}
export async function localCall(path,body,fetchImpl=fetch){
  const res=await fetchImpl(path,{method:body===undefined?'GET':'POST',...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),signal:AbortSignal.timeout(40000)});
  if(!res.ok){let message='The local music engine could not complete this request.';try{const data=await res.json();if(typeof data?.error==='string')message=data.error.slice(0,250)}catch{}throw Error(message)}return res;
}
// Poll without overlapping requests. Retrying a lost response must never submit
// another generation job; a caller can recover the current job from the server.
export async function readCreationJob(job,{call=localCall}={}){
  if(!validJob(job))throw Error('Invalid local generation job.');
  if(job.status==='failed')return {job};
  let current=job;if(job.status==='pending')current=await(await call('/api/generation/status',{id:job.id})).json();
  if(!validJob(current)||current.id!==job.id)throw Error('Invalid local generation status.');
  if(current.status!=='ready')return {job:current};
  const response=await call('/api/generation/audio',{id:current.id});const blob=await response.blob();
  if(blob.size<44||blob.size>RESULT_BYTES||!/^audio\/wav(?:;|$)/i.test(blob.type))throw Error('The model returned invalid audio.');
  return {job:current,blob};
}
