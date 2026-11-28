import {GM_NAMES,GM_FAMILIES,previewWave} from './instruments.mjs';
import {LIMITS,validateNote,quantize,wavFile,moveNote,hitNote} from './music.mjs';
import {MAX_TRACKS,makeTrack,validateArrangement,transpose,snapToScale,harmony,bassline,audibleTracks,arrangementMidi} from './arrangement.mjs';
const $=id=>document.getElementById(id),roll=$('roll');
let notes=[],history=[],selected=-1,ctx,voices=[],recorder,drag=null,busy=false,requesting=false,original=null,originalURL=null;
let playToken=0,tracks=[makeTrack()],active=0,renderAbort=null,sampledAvailable=false,neuralAvailable=false;
for(let i=0;i<GM_FAMILIES.length;i++){
  const group=document.createElement('optgroup');group.label=GM_FAMILIES[i];
  for(let j=0;j<8;j++){const program=i*8+j;group.append(new Option(GM_NAMES[program],String(program)))}
  $('instrument').append(group);
}
$('instrument').value='0';
const soundEngine=()=>$('soundEngine').value;
async function checkSampled(){
  try{const r=await fetch('/api/instruments',{cache:'no-store'});if(!r.ok)throw Error();sampledAvailable=(await r.json()).sampled===true}
  catch{sampledAvailable=false}
  $('soundEngine').querySelector('[value="sampled"]').disabled=!sampledAvailable;
  $('engineStatus').textContent=sampledAvailable?'Sampled engine ready. Choose it for stereo audio. It renders note data on the studio server; no original recording is sent.':'Sampled engine unavailable. Basic previews and MIDI export work; configure a GM SoundFont on the server.';
}
$('soundEngine').onchange=()=>{stop();status(soundEngine()==='sampled'?'Sampled instrument engine selected':'Basic synth preview selected')};
async function checkNeural(){
  try{const r=await fetch('/api/transcription',{cache:'no-store'});if(!r.ok)throw Error();neuralAvailable=(await r.json()).neural===true}catch{neuralAvailable=false}
  $('transcriptionEngine').querySelector('[value="neural"]').disabled=!neuralAvailable;
  $('transcriptionStatus').textContent=neuralAvailable?'Neural engine ready. Audio is sent to your local studio server only.':'Neural engine unavailable. Fast browser transcription remains available.';
}
async function neuralTranscribe(samples,bpm){
  if(!neuralAvailable)throw Error('Neural engine is not configured');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),150000);
  try{const r=await fetch('/api/transcribe',{method:'POST',headers:{'Content-Type':'audio/wav','X-Resonance-BPM':String(bpm)},body:wavFile([samples],16000),signal:controller.signal});const data=await r.json();if(!r.ok)throw Error(data.error||'Neural transcription failed');if(!Array.isArray(data.notes)||data.notes.length>LIMITS.maxNotes||!data.notes.every(validateNote))throw Error('Invalid neural note response');return data.notes}catch(e){if(e.name==='AbortError')throw Error('Neural transcription timed out; try fast melody mode');throw e}finally{clearTimeout(timer)}
}
const totalNotes=()=>tracks.reduce((sum,t,i)=>sum+(i===active?notes.length:t.notes.length),0);
const captureLocked=()=>busy||requesting||recorder?.state==='recording';
const canvas=document.createElement('canvas'),space=document.createElement('div');
space.style.position='relative';space.append(canvas);roll.append(space);
const g=canvas.getContext('2d'),row=22,beat=80,left=55,low=0,high=127;
const tempo=()=>Math.max(40,Math.min(240,Number($('bpm').value)||120));
const status=t=>$('status').textContent=t;
function syncActive(){tracks[active].notes=notes}
function project(){syncActive();return {version:2,bpm:tempo(),active,tracks}}
function checkpoint(){history.push(structuredClone(project()));if(history.length>50)history.shift()}
function restore(p){const v=validateArrangement(p);tracks=v.tracks;active=v.active;notes=tracks[active].notes;$('bpm').value=v.bpm;$('instrument').value=tracks[active].instrument;selected=-1;render()}
function selectTrack(i){syncActive();active=i;notes=tracks[i].notes;$('instrument').value=tracks[i].instrument;selected=-1;render();centerNotes()}
function renderTracks(){syncActive();const sel=$('track');const labels=tracks.map((t,i)=>`${i+1}. ${t.name}${t.muted?' (muted)':''}`);if(sel.options.length!==labels.length||labels.some((x,i)=>sel.options[i]?.text!==x)){sel.replaceChildren(...labels.map((x,i)=>new Option(x,String(i))))}sel.value=String(active);if(document.activeElement!==$('trackName'))$('trackName').value=tracks[active].name;$('mute').checked=tracks[active].muted;const locked=captureLocked();for(const id of ['track','trackName','mute','instrument','root','mode','bpm','soundEngine','transcriptionEngine'])$(id).disabled=!!locked;for(const id of ['addTrack','duplicate','harmony','bass'])$(id).disabled=!!locked||tracks.length>=MAX_TRACKS||(id!=='addTrack'&&!notes.length);$('removeTrack').disabled=!!locked||tracks.length===1;$('trackCount').textContent=tracks.length+' / '+MAX_TRACKS+' tracks';for(const id of ['scaleFix','up','down','quantize','clear'])$(id).disabled=!!locked||!notes.length;}
function draw(){
  const w=roll.clientWidth,h=roll.clientHeight,sx=roll.scrollLeft,sy=roll.scrollTop,dpr=Math.min(2,window.devicePixelRatio||1);
  canvas.style.width=w+'px';canvas.style.height=h+'px';canvas.width=Math.max(1,Math.round(w*dpr));canvas.height=Math.max(1,Math.round(h*dpr));
  g.setTransform(dpr,0,0,dpr,0,0);g.font='11px system-ui';
  for(let p=high;p>=low;p--){const y=(high-p)*row-sy;if(y+row<0||y>h)continue;const black=[1,3,6,8,10].includes(p%12);g.fillStyle=black?'#20232c':'#2b303b';g.fillRect(0,y,w,row-1)}
  for(let j=Math.max(0,Math.floor((sx-left)/(beat/4)));j*(beat/4)+left-sx<w;j++){const x=left+j*(beat/4)-sx;g.strokeStyle=j%4===0?'#51586d':'#353a47';g.beginPath();g.moveTo(x,0);g.lineTo(x,h);g.stroke()}
  notes.forEach((n,i)=>{const x=left+n.start*beat-sx,y=(high-n.pitch)*row-sy;g.fillStyle=i===selected?'#d4c9ff':'#71d5b7';g.fillRect(x,y+2,Math.max(2,n.duration*beat-2),row-5)});
  for(let p=high;p>=low;p--){const y=(high-p)*row-sy;if(y+row<0||y>h)continue;g.fillStyle=[1,3,6,8,10].includes(p%12)?'#171a21':'#393f4c';g.fillRect(0,y,left-1,row-1);g.fillStyle='#e0e5f0';g.fillText(['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][p%12]+(Math.floor(p/12)-1),8,y+15)}
}
function render(){
  space.style.width=Math.max(roll.clientWidth,Math.ceil(left+beat*Math.max(16,...notes.map(n=>n.start+n.duration+1))))+'px';space.style.height=(high-low+1)*row+'px';draw();
  renderTracks();$('count').textContent=notes.length+' editable notes';$('undo').disabled=!history.length||!!captureLocked();
  for(const k of ['pitch','start','duration']){$(k).disabled=!notes[selected];$(k).value=notes[selected]?.[k]??''}
  $('apply').disabled=$('delete').disabled=!notes[selected]||!!captureLocked();const audible=audibleTracks(project()).length>0;$('play').disabled=$('export').disabled=!audible||!!captureLocked();$('wav').disabled=!audible||!!captureLocked();
}
function centerNotes(){const p=notes.length?notes[0].pitch:72;roll.scrollTop=Math.max(0,(high-p)*row-roll.clientHeight/2);roll.scrollLeft=0;draw()}
roll.addEventListener('scroll',draw);new ResizeObserver(()=>render()).observe(roll);
function pos(e){const r=canvas.getBoundingClientRect();return {pitch:Math.max(0,Math.min(127,high-Math.floor((e.clientY-r.top+roll.scrollTop)/row))),start:Math.max(0,(e.clientX-r.left-left+roll.scrollLeft)/beat)}}
canvas.addEventListener('pointerdown',e=>{if(e.button!==0||e.offsetX<left||captureLocked())return;roll.focus({preventScroll:true});const p=pos(e),i=hitNote(notes,p.pitch,p.start);selected=i;drag={pointer:e.pointerId,p,i,original:notes[i],moved:false};canvas.setPointerCapture(e.pointerId);render()});
canvas.addEventListener('pointermove',e=>{if(!drag||drag.pointer!==e.pointerId||drag.i<0)return;const p=pos(e),dp=p.pitch-drag.p.pitch,db=Math.round((p.start-drag.p.start)*4)/4;if(!drag.moved&&!dp&&!db)return;if(!drag.moved){checkpoint();drag.moved=true}notes[drag.i]=moveNote(drag.original,dp,db);render()});
canvas.addEventListener('pointerup',e=>{if(!drag||drag.pointer!==e.pointerId)return;if(drag.i<0){if(totalNotes()<LIMITS.maxNotes){checkpoint();notes.push({pitch:drag.p.pitch,start:Math.min(LIMITS.maxStart,Math.floor(drag.p.start*4)/4),duration:.5,velocity:.75});selected=notes.length-1}else status('Note limit reached')}drag=null;render()});
canvas.addEventListener('pointercancel',()=>{if(drag?.moved){notes[drag.i]=drag.original;history.pop()}drag=null;render()});
function remove(){if(captureLocked()||!notes[selected])return;checkpoint();notes.splice(selected,1);selected=-1;render()}
$('delete').onclick=remove;roll.addEventListener('keydown',e=>{if(e.key==='Delete'){e.preventDefault();remove()}});
$('apply').onclick=()=>{if(captureLocked()||!notes[selected])return;const n={...notes[selected],pitch:$('pitch').valueAsNumber,start:$('start').valueAsNumber,duration:$('duration').valueAsNumber};if(!validateNote(n))return status('Invalid note values');checkpoint();notes[selected]=n;render()};
$('undo').onclick=()=>{if(!captureLocked()&&history.length){stop();restore(history.pop());centerNotes()}};$('clear').onclick=()=>{if(captureLocked()||!notes.length)return;checkpoint();notes=[];selected=-1;render()};$('quantize').onclick=()=>{if(captureLocked()||!notes.length)return;checkpoint();notes=quantize(notes);render()};
$('bpm').onchange=()=>{$('bpm').value=tempo()};
$('track').onchange=()=>{if(!captureLocked())selectTrack(Number($('track').value))};
$('instrument').onchange=()=>{if(captureLocked())return;stop();checkpoint();tracks[active].instrument=Number($('instrument').value);render()};
$('trackName').onchange=()=>{if(captureLocked())return;const name=$('trackName').value.trim();if(!name||name.length>60){render();return status('Enter a track name of 1 to 60 characters')}checkpoint();tracks[active].name=name;render()};
$('mute').onchange=()=>{if(captureLocked())return;stop();checkpoint();tracks[active].muted=$('mute').checked;render()};
function addTrack(name,instrument,newNotes){if(captureLocked())return;if(tracks.length>=MAX_TRACKS||totalNotes()+newNotes.length>LIMITS.maxNotes)return status('Project track or note limit reached');try{validateArrangement({...project(),tracks:[...tracks,makeTrack(name,instrument,newNotes)]});stop();checkpoint();tracks.push(makeTrack(name,instrument,structuredClone(newNotes)));selectTrack(tracks.length-1);status(name+' created')}catch(e){status(e.message)}}
$('addTrack').onclick=()=>addTrack('Track '+(tracks.length+1),0,[]);
$('duplicate').onclick=()=>addTrack('Melody copy',tracks[active].instrument,notes);
$('removeTrack').onclick=()=>{if(captureLocked()||tracks.length<=1)return;stop();checkpoint();tracks.splice(active,1);active=Math.min(active,tracks.length-1);notes=tracks[active].notes;$('instrument').value=tracks[active].instrument;selected=-1;render();centerNotes();status('Track removed. Undo to restore it.')};
const key=()=>[Number($('root').value),$('mode').value];
function transform(fn){if(captureLocked()||!notes.length)return;try{const result=fn();stop();checkpoint();notes=result;selected=-1;render();centerNotes();status('Melody updated. Undo to restore it.')}catch(e){status(e.message)}}
$('up').onclick=()=>transform(()=>transpose(notes,12));$('down').onclick=()=>transform(()=>transpose(notes,-12));$('scaleFix').onclick=()=>transform(()=>snapToScale(notes,...key()));
$('harmony').onclick=()=>{try{addTrack('Harmony',40,harmony(notes,...key()))}catch(e){status(e.message)}};
$('bass').onclick=()=>{try{addTrack('Bassline',33,bassline(notes,...key()))}catch(e){status(e.message)}};

async function audioContext(){ctx??=new AudioContext();await ctx.resume();return ctx}
function stop(){playToken++;renderAbort?.abort();renderAbort=null;for(const n of voices){try{n.stop()}catch{}}voices=[]}
function schedule(c,project,base){
  const s=60/project.bpm;
  const master=c.createDynamicsCompressor();master.connect(c.destination);
  const result=[];
  for(const track of audibleTracks(project))for(const n of track.notes){const program=track.instrument,osc=c.createOscillator(),gain=c.createGain();osc.type=previewWave(program);osc.frequency.value=440*2**((n.pitch-69)/12);const a=base+n.start*s,b=a+n.duration*s;gain.gain.setValueAtTime(0,a);gain.gain.linearRampToValueAtTime(.09*n.velocity,a+Math.min(.04,(b-a)/3));gain.gain.setValueAtTime(.07*n.velocity,b);gain.gain.linearRampToValueAtTime(0,b+.05);osc.connect(gain).connect(master);osc.start(a);osc.stop(b+.06);result.push(osc);osc.onended=()=>{osc.disconnect();gain.disconnect();voices=voices.filter(v=>v!==osc);if(--remaining===0)master.disconnect()}}
  let remaining=result.length;if(!remaining)master.disconnect();return result;
}
async function requestSampled(p,signal){
  if(!sampledAvailable)throw Error('Sampled instruments are not configured');
  const r=await fetch('/api/render',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p),signal});
  if(!r.ok){const data=await r.json().catch(()=>({}));throw Error(data.error||'Sampled rendering failed')}
  if(!r.headers.get('content-type')?.startsWith('audio/wav'))throw Error('Invalid sampled audio response');
  return r.arrayBuffer();
}
$('stop').onclick=()=>{stop();status('Playback stopped')};
$('play').onclick=async()=>{
  stop();const token=playToken,engine=soundEngine();
  try{
    const p=validateArrangement(project()),c=await audioContext();if(token!==playToken)return;
    if(engine==='basic'){voices=schedule(c,p,c.currentTime+.06);return}
    const controller=new AbortController();renderAbort=controller;status('Rendering sampled instruments...');
    const bytes=await requestSampled(p,controller.signal);if(token!==playToken)return;
    const buffer=await c.decodeAudioData(bytes);if(token!==playToken)return;
    const source=c.createBufferSource();source.buffer=buffer;source.connect(c.destination);voices=[source];renderAbort=null;
    source.onended=()=>{source.disconnect();voices=voices.filter(v=>v!==source);if(token===playToken)status('Playback complete')};
    source.start();status('Playing sampled instruments');
  }catch(e){if(token===playToken){renderAbort=null;status(e.message)}}
};
function workerTranscribe(samples,rate,bpm){return new Promise((resolve,reject)=>{const w=new Worker('/transcribe-worker.mjs',{type:'module'});const timeout=setTimeout(()=>{w.terminate();reject(Error('Transcription timed out'))},60000);function done(){clearTimeout(timeout);w.terminate()}w.onmessage=({data})=>{done();data.error?reject(Error(data.error)):resolve(data.notes)};w.onerror=()=>{done();reject(Error('Transcription failed'))};w.postMessage({samples:samples.buffer,rate,bpm},[samples.buffer])})}
function setOriginal(blob,name){if(originalURL)URL.revokeObjectURL(originalURL);original={blob,name};originalURL=URL.createObjectURL(blob);$('source').src=originalURL;$('source').hidden=false;$('sourceSave').disabled=false}
function setBusy(value){busy=value;$('upload').disabled=value;$('record').disabled=value;$('load').disabled=value;render()}
async function importAudio(blob,name='recording.webm'){
  if(busy)return;setBusy(true);stop();const bpm=tempo(),method=$('transcriptionEngine').value;
  try{if(blob.size>50*1024*1024)throw Error('Audio exceeds 50 MB');status('Decoding audio...');const c=await audioContext(),a=await c.decodeAudioData(await blob.arrayBuffer());if(a.duration>60)throw Error('Use recordings up to 60 seconds');setOriginal(blob,name);const off=new OfflineAudioContext(1,Math.ceil(a.duration*16000),16000),source=off.createBufferSource();source.buffer=a;source.connect(off.destination);source.start();const data=await off.startRendering();status('Detecting melody...');const result=method==='neural'?await neuralTranscribe(data.getChannelData(0),bpm):await workerTranscribe(data.getChannelData(0),16000,bpm);if(!result.length)throw Error('No clear pitches detected; original audio is retained.');if(totalNotes()-notes.length+result.length>LIMITS.maxNotes)throw Error('Project note limit reached; original audio is retained.');checkpoint();notes=result;$('bpm').value=bpm;selected=-1;render();centerNotes();status('Detected '+notes.length+' notes. Review pitch and timing.')}
  catch(e){status(e.message)}finally{setBusy(false)}
}
$('upload').onchange=e=>{const f=e.target.files[0];if(f&&!requesting&&recorder?.state!=='recording')importAudio(f,f.name);e.target.value=''};
$('record').onclick=async()=>{
  if(recorder?.state==='recording'){recorder.stop();return}if(busy||requesting)return;requesting=true;stop();$('record').disabled=true;render();let stream;
  try{stream=await navigator.mediaDevices.getUserMedia({audio:true});const current=new MediaRecorder(stream);recorder=current;const chunks=[];current.ondataavailable=e=>chunks.push(e.data);current.onstop=()=>{stream.getTracks().forEach(t=>t.stop());$('record').textContent='Record microphone';$('upload').disabled=false;$('record').disabled=false;const ext=current.mimeType.includes('mp4')?'m4a':current.mimeType.includes('ogg')?'ogg':'webm';importAudio(new Blob(chunks,{type:current.mimeType}),'recording.'+ext)};current.onerror=()=>{stream.getTracks().forEach(t=>t.stop());status('Microphone recording failed');$('record').textContent='Record microphone';$('record').disabled=false;$('upload').disabled=false;render()};current.start();$('record').textContent='Stop recording';$('upload').disabled=true;status('Recording...');setTimeout(()=>{if(current.state==='recording')current.stop()},60000)}catch(e){stream?.getTracks().forEach(t=>t.stop());status(e.message)}finally{requesting=false;$('record').disabled=false;render()}
};
function download(data,type,name){const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
$('sourceSave').onclick=()=>{if(original)download(original.blob,original.blob.type,original.name)};
$('export').onclick=()=>{try{download(arrangementMidi(project()),'audio/midi','resonance.mid')}catch(e){status(e.message)}};
$('wav').onclick=async()=>{
  if(captureLocked())return;stop();setBusy(true);
  try{const p=validateArrangement(project());if(soundEngine()==='sampled'){status('Rendering sampled instruments...');download(await requestSampled(p),'audio/wav','resonance.wav')}
    else{const seconds=Math.max(...audibleTracks(p).flatMap(t=>t.notes.map(n=>(n.start+n.duration)*60/p.bpm)))+.15;if(seconds>120)throw Error('WAV export is limited to 120 seconds in the alpha');const c=new OfflineAudioContext(1,Math.ceil(seconds*44100),44100);schedule(c,p,0);const a=await c.startRendering();download(wavFile([a.getChannelData(0)],a.sampleRate),'audio/wav','resonance.wav')}
    status('WAV exported');
  }catch(e){status(e.message)}finally{setBusy(false)}
};
$('save').onclick=()=>{try{download(JSON.stringify(validateArrangement(project())),'application/json','resonance.json')}catch(e){status(e.message)}};
$('load').onchange=async e=>{if(captureLocked()){e.target.value='';return}const file=e.target.files[0];if(!file)return;setBusy(true);stop();try{if(file.size>1000000)throw Error('Project too large');const p=validateArrangement(JSON.parse(await file.text()));checkpoint();restore(p);centerNotes();status('Project loaded')}catch(err){status(err.message)}finally{e.target.value='';setBusy(false)}};
render();centerNotes();checkSampled();checkNeural();
