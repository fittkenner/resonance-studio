import {validateArrangement} from './arrangement.mjs';
const magic=new Uint8Array([82,83,78,83,69,83,83,49]); // RSNSESS1
const HEADER=16;
export const MAX_SESSION_AUDIO=50*1024*1024;
export const MAX_SESSION_METADATA=1024*1024;
export const MAX_SESSION_SIZE=HEADER+MAX_SESSION_METADATA+MAX_SESSION_AUDIO;
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const audioExtension=/\.(wav|wave|mp3|m4a|mp4|aac|ogg|oga|opus|webm|flac|aif|aiff|caf|audio)$/i;
const audioType=/^audio\/[a-z0-9.+_-]+$/i;
const table=Uint32Array.from({length:256},(_,n)=>{let v=n;for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0);return v>>>0});
async function checksum(parts){
  let crc=0xffffffff;
  function update(bytes){for(const b of bytes)crc=(crc>>>8)^table[(crc^b)&255]}
  for(const part of parts){if(part instanceof Blob){const reader=part.stream().getReader();try{for(;;){const {done,value}=await reader.read();if(done)break;update(value)}}finally{reader.releaseLock()}}else update(part)}
  return (crc^0xffffffff)>>>0;
}
function validateSource(source){
  if(source===null)return null;
  if(!source||typeof source.name!=='string'||!source.name.trim()||source.name.length>200||/[\x00-\x1f\x7f/\\]/.test(source.name)||!audioExtension.test(source.name)||typeof source.type!=='string'||!(audioType.test(source.type)||source.type==='application/octet-stream')||!Number.isInteger(source.size)||source.size<1||source.size>MAX_SESSION_AUDIO)throw Error('Invalid session source audio');
  return {name:source.name,type:source.type,size:source.size};
}
function safeName(name){const n=String(name||'recording').replace(/[\x00-\x1f\x7f/\\]/g,'_').trim().slice(0,190)||'recording';return audioExtension.test(n)?n:n+'.audio'}
// Pack project metadata and optional audio bytes without base64 expansion.
// CRC32 detects accidental corruption; it is not authentication or encryption.
export async function sessionParts(project,source=null){
  const p=validateArrangement(project);let meta=null,blob=null;
  if(source){blob=source.blob;if(!(blob instanceof Blob))throw Error('Invalid source recording');const base=blob.type.split(';')[0].trim();const type=audioType.test(base)?base:'application/octet-stream';meta=validateSource({name:safeName(source.name),type,size:blob.size})}
  const json=encoder.encode(JSON.stringify({version:1,project:p,source:meta}));if(json.length>MAX_SESSION_METADATA)throw Error('Session metadata too large');
  const payload=blob?[json,blob]:[json],head=new Uint8Array(HEADER);head.set(magic);const view=new DataView(head.buffer);view.setUint32(8,json.length,true);view.setUint32(12,await checksum(payload),true);
  return [head,...payload];
}
export async function openSession(blob){
  if(!(blob instanceof Blob)||blob.size<HEADER+1||blob.size>MAX_SESSION_SIZE)throw Error('Invalid session size');
  const head=new Uint8Array(await blob.slice(0,HEADER).arrayBuffer());if(!magic.every((v,i)=>head[i]===v))throw Error('Invalid session header');
  const view=new DataView(head.buffer),length=view.getUint32(8,true);if(length<1||length>MAX_SESSION_METADATA||HEADER+length>blob.size)throw Error('Invalid session metadata size');
  const json=new Uint8Array(await blob.slice(HEADER,HEADER+length).arrayBuffer());let meta;try{meta=JSON.parse(decoder.decode(json))}catch{throw Error('Invalid session metadata')}
  if(meta?.version!==1)throw Error('Unsupported session version');const project=validateArrangement(meta.project),source=validateSource(meta.source);
  const remaining=blob.size-HEADER-length;if(remaining!==(source?.size??0))throw Error('Session audio length does not match metadata');
  const audio=source?blob.slice(HEADER+length,blob.size,source.type):null;if(await checksum(audio?[json,audio]:[json])!==view.getUint32(12,true))throw Error('Session checksum mismatch');
  return {project,source:source?{name:source.name,blob:audio}:null};
}
