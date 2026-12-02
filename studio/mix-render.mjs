import {validateArrangement,audibleTracks} from './arrangement.mjs';
import {masterSettings,stemProject} from './mastering.mjs';
const cancelled=()=>Error('Audio processing cancelled');
function checkSignal(signal){if(signal?.aborted)throw cancelled()}
// Shared render path for a saved mix, an isolated stem and a processed audition.
// Snapshot and validate before asynchronous work; transfer an owned buffer only.
export async function renderMix(input,{stem=false,settings={},signal,renderRaw,processAudio,onStatus=()=>{}}={}){
 if(typeof renderRaw!=='function'||typeof processAudio!=='function'||typeof stem!=='boolean')throw Error('Invalid mix renderer');checkSignal(signal);
 const project=stem?stemProject(input):validateArrangement(input),effects=masterSettings(settings),audible=audibleTracks(project);
 if(!audible.length)throw Error('No audible notes to render');
 const seconds=Math.max(...audible.flatMap(t=>t.notes.map(n=>(n.start+n.duration)*60/project.bpm)));
 if(!Number.isFinite(seconds)||seconds>120)throw Error('WAV rendering is limited to 120 seconds in the alpha');
 onStatus('Rendering WAV...');const raw=await renderRaw(project,seconds,signal);checkSignal(signal);
 if(!(raw instanceof ArrayBuffer)&&!(raw instanceof Uint8Array))throw Error('Invalid raw mix audio');
 const buffer=raw instanceof ArrayBuffer?raw.slice(0):raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength);onStatus('Applying export effects...');
 const result=await processAudio({kind:'master',bytes:buffer,settings:effects},{signal,transfer:[buffer]});checkSignal(signal);
 if(!(result?.wav instanceof Uint8Array)||result.wav.length<48)throw Error('Invalid processed mix');return result.wav;
}
