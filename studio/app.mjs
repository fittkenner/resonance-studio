import {LANES,MAX_AUTOMATION_BEAT,laneFallback,putPoint,removePoint,shiftAutomation,valueAt,scheduleLane} from './automation.mjs';
import {createLiveEffects} from './live-effects.mjs';
import {composeArrangement,suggestKey} from './composer.mjs';
import {indexedRecovery,recoveryController} from './recovery.mjs';
import {unpackStems,STEM_NAMES,MAX_STEM_BUNDLE} from './stems.mjs';
import {masterSettings} from './mastering.mjs';
import {applyPerformance} from './performance.mjs';
import {renderMix} from './mix-render.mjs';
import {waveformPeaks} from './audio-edit.mjs';
import {runAudioJob} from './audio-job.mjs';
import {importMidi,MAX_MIDI_BYTES} from './midi-import.mjs';
import {sessionParts,openSession,MAX_SESSION_SIZE} from './session.mjs';
import {GM_NAMES,GM_FAMILIES,previewWave,isDrumPitch,drumName} from './instruments.mjs';
import {LIMITS,validateNote,quantize,wavFile,moveNote,hitNote,peakLimit,resizeNote} from './music.mjs';
import {MAX_TRACKS,makeTrack,validateArrangement,transpose,snapToScale,harmony,bassline,audibleTracks,arrangementMidi,shiftTrack,timelineOverview,melodyVariation,chords,drumPattern} from './arrangement.mjs';
const $=id=>document.getElementById(id),roll=$('roll');
let notes=[],history=[],redoHistory=[],selected=-1,ctx,voices=[],recorder,drag=null,busy=false,requesting=false,original=null,originalURL=null;
let transcriptionAbort=null;
let wavURL=null,audioJobAbort=null,sourceData=null,editedBlob=null,editedURL=null,sourceDrag=null;
let liveGraph=null,liveTimer=null;
let playToken=0,tracks=[makeTrack()],active=0,renderAbort=null,sampledAvailable=false,neuralAvailable=false,currentBpm=120,variationSeed=1;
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
  $('transcriptionStatus').textContent=neuralAvailable?'Neural engine ready. Audio is sent to your local studio server only.':'Neural engine unavailable. Fast browser transcription remains available.';neuralControls();
}
function neuralControls(){const enabled=$('transcriptionEngine').value==='neural'&&neuralAvailable;$('neuralOptions').hidden=!enabled;$('neuralOptions').disabled=!enabled||captureLocked()||isDrum();$('retryTranscription').disabled=!original||!!captureLocked()||isDrum();$('cancelTranscription').disabled=!transcriptionAbort}
$('transcriptionEngine').onchange=neuralControls;
async function neuralTranscribe(samples,bpm){
  if(!neuralAvailable)throw Error('Neural engine is not configured');
  const min=$('neuralMin').valueAsNumber,max=$('neuralMax').valueAsNumber,profile=$('neuralProfile').value;
  if(!Number.isInteger(min)||!Number.isInteger(max)||min<0||max>127||min>max)throw Error('Choose a valid MIDI range from 0 to 127');
  const controller=new AbortController();let timedOut=false;const timer=setTimeout(()=>{timedOut=true;controller.abort()},150000);transcriptionAbort=controller;neuralControls();
  try{const r=await fetch('/api/transcribe',{method:'POST',headers:{'Content-Type':'audio/wav','X-Resonance-BPM':String(bpm),'X-Resonance-Neural-Profile':profile,'X-Resonance-Min-Pitch':String(min),'X-Resonance-Max-Pitch':String(max)},body:wavFile([samples],16000),signal:controller.signal});const data=await r.json();if(!r.ok)throw Error(data.error||'Neural transcription failed');if(!Array.isArray(data.notes)||data.notes.length>LIMITS.maxNotes||!data.notes.every(validateNote))throw Error('Invalid neural note response');return data.notes}catch(e){if(controller.signal.aborted)throw Error(timedOut?'Neural transcription timed out; try fast melody mode':'Neural transcription cancelled; original audio and notes retained');throw e}finally{clearTimeout(timer);transcriptionAbort=null;neuralControls()}
}
const totalNotes=()=>tracks.reduce((sum,t,i)=>sum+(i===active?notes.length:t.notes.length),0);
const captureLocked=()=>busy||requesting||recorder?.state==='recording';
const isDrum=()=>tracks[active].percussion===true;
function clampPitch(p){return Math.max(isDrum()?35:0,Math.min(isDrum()?81:127,p))}
function editMove(n,dp,db){return moveNote(n,clampPitch(n.pitch+dp)-n.pitch,db)}
const canvas=document.createElement('canvas'),space=document.createElement('div');
space.style.position='relative';space.append(canvas);roll.append(space);
const g=canvas.getContext('2d'),row=22,left=55,low=0,high=127;let beat=80;const snap=()=>Number($('snap').value);
const tempo=()=>currentBpm;
const status=t=>$('status').textContent=t;
function syncActive(){tracks[active].notes=notes}
function project(){syncActive();return {version:tracks.some(t=>t.automation&&Object.keys(t.automation).length)?4:3,bpm:tempo(),active,tracks}}
function snapshot(){return {project:structuredClone(project()),source:original}}
// Explicitly opted-in local recovery: note project only, never a recording.
let recoveryReady=false,recoveryExisting=false,recoveryWorking=false;
const recoveryStatus=text=>$('recoveryStatus').textContent=text;
let storage;try{storage=globalThis.indexedDB}catch{}
const recovery=recoveryController(indexedRecovery(storage),{onStatus:event=>{
  if(event.kind==='saved'){recoveryExisting=true;recoveryStatus('Recovery snapshot saved on this device.');}
  else if(event.kind==='error')recoveryStatus('Recovery could not save. Save your project manually.');
  else if(event.kind==='off')recoveryStatus('Automatic recovery is off. Existing snapshot retained.');
  else if(event.kind==='cleared'){recoveryExisting=false;recoveryStatus('Recovery snapshot deleted.');}
  recoveryControls();
}});
function recoveryControls(){const locked=!!captureLocked()||recoveryWorking;
  $('recoveryToggle').disabled=!recoveryReady||locked||(!recovery.enabled&&recoveryExisting);
  $('recoveryToggle').checked=recovery.enabled;
  $('recoveryRestore').disabled=!recoveryReady||locked||recovery.enabled||!recoveryExisting;
  $('recoveryForget').disabled=!recoveryReady||locked||(!recoveryExisting&&!recovery.enabled);
}
async function checkRecovery(){try{const r=await recovery.read();recoveryReady=true;recoveryExisting=!!r;recoveryStatus(r?'A local recovery snapshot is available. Restore or delete it before enabling new recovery.':'Automatic recovery is off. Enable it to save editable notes locally.');}catch{recoveryReady=false;recoveryStatus('Local recovery is unavailable or invalid. Save manually; clear the site storage in your browser to reset recovery.');}finally{recoveryControls()}}
$('recoveryToggle').onchange=async()=>{if(!recoveryReady||recoveryWorking||captureLocked())return;const checked=$('recoveryToggle').checked;recoveryWorking=true;recoveryControls();try{if(checked){if(recoveryExisting)throw Error('Restore or delete the previous recovery snapshot first');recovery.enable();recovery.queue(project());await recovery.flush()}else await recovery.disable()}catch(e){recoveryStatus(e.message)}finally{recoveryWorking=false;recoveryControls()}};
$('recoveryRestore').onclick=async()=>{if(!recoveryReady||recoveryWorking||recovery.enabled||captureLocked())return;recoveryWorking=true;setBusy(true);try{const entry=await recovery.read();if(!entry)throw Error('No recovery snapshot available');stop();checkpoint();restore(entry.project);setOriginal(null,'');centerNotes();recoveryExisting=true;recovery.enable();recovery.queue(project());await recovery.flush();status('Recovery restored and enabled. Original audio was not stored. Undo returns to your previous project.')}catch(e){recoveryStatus(e.message)}finally{recoveryWorking=false;setBusy(false)}};
$('recoveryForget').onclick=async()=>{if(!recoveryReady||recoveryWorking||captureLocked())return;recoveryWorking=true;recoveryControls();try{await recovery.forget()}catch{recoveryStatus('Could not delete recovery snapshot.')}finally{recoveryWorking=false;recoveryControls()}};

function trimHistory(stack){
  while(stack.length>50)stack.shift();
  const sources=new Set(stack.map(entry=>entry.source?.blob).filter(Boolean));let size=[...sources].reduce((n,b)=>n+b.size,0);
  // Keep at most 100 MiB of distinct historical source recordings per stack.
  while(size>100*1024*1024&&stack.length){const b=stack.shift().source?.blob;if(b&&!stack.some(entry=>entry.source?.blob===b))size-=b.size}
}
function checkpoint(){history.push(snapshot());trimHistory(history);redoHistory=[]}
function restoreSnapshot(entry){restore(entry.project);if(entry.source!==original)setOriginal(entry.source?.blob??null,entry.source?.name??'')}
function restore(p){const v=validateArrangement(p);$('automationPoints').value='';tracks=v.tracks;active=v.active;notes=tracks[active].notes;currentBpm=v.bpm;$('bpm').value=v.bpm;$('instrument').value=tracks[active].instrument;selected=-1;render()}
function selectTrack(i){syncActive();$('automationPoints').value='';active=i;notes=tracks[i].notes;$('instrument').value=tracks[i].instrument;selected=-1;render();centerNotes()}
function renderTracks(){syncActive();const sel=$('track');const labels=tracks.map((t,i)=>`${i+1}. ${t.name}${t.muted?' (muted)':''}`);if(sel.options.length!==labels.length||labels.some((x,i)=>sel.options[i]?.text!==x)){sel.replaceChildren(...labels.map((x,i)=>new Option(x,String(i))))}sel.value=String(active);if(document.activeElement!==$('trackName'))$('trackName').value=tracks[active].name;$('mute').checked=tracks[active].muted;$('solo').checked=tracks[active].solo;$('volume').value=Math.round(tracks[active].volume*100);$('pan').value=Math.round(tracks[active].pan*100);mixLabels();const locked=captureLocked();for(const id of ['track','trackName','mute','solo','volume','pan','instrument','root','mode','bpm','soundEngine','transcriptionEngine','snap','zoom'])$(id).disabled=!!locked;for(const id of ['addTrack','duplicate','harmony','bass','chords','variation'])$(id).disabled=!!locked||tracks.length>=MAX_TRACKS||(id!=='addTrack'&&!notes.length);$('removeTrack').disabled=!!locked||tracks.length===1;for(const id of ['load','loadSession','saveSession','loadMidi'])$(id).disabled=!!locked;$('upload').disabled=!!locked||isDrum();$('record').disabled=busy||requesting||isDrum();$('instrument').disabled=!!locked||isDrum();$('kitStatus').hidden=!isDrum();$('drumStyle').disabled=!!locked;$('addDrums').disabled=!!locked||tracks.length>=MAX_TRACKS||tracks.some(t=>t.percussion);neuralControls();$('trackCount').textContent=tracks.length+' / '+MAX_TRACKS+' tracks';for(const id of ['scaleFix','up','down','quantize','clear','shiftLeft','shiftRight'])$(id).disabled=!!locked||!notes.length;for(const id of ['scaleFix','up','down','duplicate','harmony','bass','chords','variation'])if(isDrum())$(id).disabled=true;}
function mixLabels(){const p=Number($('pan').value);$('volumeValue').textContent=$('volume').value+'%';$('panValue').textContent=p===0?'Center':(p<0?'L ':'R ')+Math.abs(p)}
function renderTimeline(){
  const {beats,lanes}=timelineOverview(project()),container=$('timeline');const locked=!!captureLocked();
  const header=document.createElement('div');header.className='timeline-ruler';const text=document.createElement('span');text.textContent=beats/4+' bars';header.append(text);
  const rulers=document.createElement('div');rulers.className='timeline-ticks';const count=Math.min(5,beats/4);for(let i=0;i<count;i++){const tick=document.createElement('span');tick.textContent='Bar '+(1+Math.floor(i*(beats/4)/count));rulers.append(tick)}header.append(rulers);
  const rows=lanes.map((lane,i)=>{const b=document.createElement('button');b.type='button';b.className='timeline-lane';b.disabled=locked;b.setAttribute('aria-pressed',String(i===active));b.setAttribute('aria-label','Edit track '+(i+1)+': '+lane.name);const label=document.createElement('span');label.textContent=(i+1)+'. '+lane.name+(lane.muted?' · Muted':lane.solo?' · Solo':'');b.append(label);const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 1000 32');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');const path=document.createElementNS(ns,'path');path.setAttribute('d',lane.notes.map(n=>`M${n.x.toFixed(3)} ${(n.y+2).toFixed(2)}h${Math.max(.6,n.width).toFixed(3)}v3h-${Math.max(.6,n.width).toFixed(3)}z`).join(' '));svg.append(path);b.append(svg);b.onclick=()=>{if(!captureLocked())selectTrack(i)};return b});container.replaceChildren(header,...rows);
}
function draw(){
  const w=roll.clientWidth,h=roll.clientHeight,sx=roll.scrollLeft,sy=roll.scrollTop,dpr=Math.min(2,window.devicePixelRatio||1);
  canvas.style.width=w+'px';canvas.style.height=h+'px';canvas.width=Math.max(1,Math.round(w*dpr));canvas.height=Math.max(1,Math.round(h*dpr));
  g.setTransform(dpr,0,0,dpr,0,0);g.font='11px system-ui';
  for(let p=high;p>=low;p--){const y=(high-p)*row-sy;if(y+row<0||y>h)continue;const black=[1,3,6,8,10].includes(p%12);g.fillStyle=black?'#20232c':'#2b303b';g.fillRect(0,y,w,row-1)}
  const grid=Math.max(snap(),.25),pixels=beat*grid;for(let j=Math.max(0,Math.floor((sx-left)/pixels));j*pixels+left-sx<w;j++){const x=left+j*pixels-sx;g.strokeStyle=j%(1/grid)===0?'#51586d':'#353a47';g.beginPath();g.moveTo(x,0);g.lineTo(x,h);g.stroke()}
  notes.forEach((n,i)=>{const x=left+n.start*beat-sx,y=(high-n.pitch)*row-sy;g.fillStyle=i===selected?'#d4c9ff':'#71d5b7';g.fillRect(x,y+2,Math.max(2,n.duration*beat-2),row-5);if(i===selected&&n.duration*beat>=12){g.fillStyle='#7660b8';g.fillRect(x+n.duration*beat-6,y+4,3,row-9)}});
  for(let p=high;p>=low;p--){const y=(high-p)*row-sy;if(y+row<0||y>h)continue;g.fillStyle=[1,3,6,8,10].includes(p%12)?'#171a21':'#393f4c';g.fillRect(0,y,left-1,row-1);g.fillStyle='#e0e5f0';g.fillText(isDrum()?(drumName(p)||'—').slice(0,8):['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][p%12]+(Math.floor(p/12)-1),5,y+15)}
}
function render(){
  space.style.width=Math.max(roll.clientWidth,Math.ceil(left+beat*Math.max(16,...notes.map(n=>n.start+n.duration+1))))+'px';space.style.height=(high-low+1)*row+'px';draw();
  renderTracks();if(!drag)renderTimeline();$('count').textContent=notes.length+' editable notes';$('undo').disabled=!history.length||!!captureLocked();$('redo').disabled=!redoHistory.length||!!captureLocked();
  for(const k of ['pitch','start','duration']){$(k).disabled=!notes[selected]||!!captureLocked();$(k).value=notes[selected]?.[k]??''}$('pitch').min=isDrum()?35:0;$('pitch').max=isDrum()?81:127;$('velocity').disabled=!notes[selected]||!!captureLocked();$('velocity').value=notes[selected]?Math.max(1,Math.round(notes[selected].velocity*100)):'';
  $('apply').disabled=$('delete').disabled=!notes[selected]||!!captureLocked();const audible=audibleTracks(project()).length>0;$('play').disabled=$('audition').disabled=$('export').disabled=!audible||!!captureLocked();$('wav').disabled=!audible||!!captureLocked();$('stem').disabled=!notes.length||tracks[active].volume===0||!!captureLocked();for(const id of ['normalize','fade','lowCut','eqLow','eqMid','eqHigh','compression','delayMix','delayTime','reverbMix','resetEffects','liveEffects'])$(id).disabled=!!captureLocked();sourceEditControls();
  const composerLocked=!!captureLocked()||isDrum()||!notes.length;for(const id of ['composerStyle','suggestKey','compose'])$(id).disabled=composerLocked;
  performanceControls();automationControls();recoveryControls();if(!drag&&recovery.enabled)try{recovery.queue(project())}catch{recoveryStatus('Recovery could not validate this project. Save manually.')}
}
function centerNotes(){const p=notes.length?notes[0].pitch:isDrum()?42:72;roll.scrollTop=Math.max(0,(high-p)*row-roll.clientHeight/2);roll.scrollLeft=0;draw()}
roll.addEventListener('scroll',draw);new ResizeObserver(()=>render()).observe(roll);
function pos(e,clamp=true){const r=canvas.getBoundingClientRect(),p=high-Math.floor((e.clientY-r.top+roll.scrollTop)/row);return {pitch:clamp?clampPitch(p):p,start:Math.max(0,(e.clientX-r.left-left+roll.scrollLeft)/beat)}}
canvas.addEventListener('pointerdown',e=>{if(e.button!==0||e.offsetX<left||captureLocked())return;roll.focus({preventScroll:true});const p=pos(e,false);if(p.pitch!==clampPitch(p.pitch))return;const i=hitNote(notes,p.pitch,p.start),n=notes[i];selected=i;const resize=!!n&&n.duration*beat>=12&&(n.start+n.duration-p.start)*beat<=7;drag={pointer:e.pointerId,p,i,original:n,moved:false,resize};canvas.setPointerCapture(e.pointerId);render()});
canvas.addEventListener('pointermove',e=>{if(!drag||drag.pointer!==e.pointerId||drag.i<0)return;const p=pos(e),dp=drag.resize?0:p.pitch-drag.p.pitch,db=Math.round((p.start-drag.p.start)/snap())*snap();if(!drag.moved&&!dp&&!db)return;if(!drag.moved){checkpoint();drag.moved=true}notes[drag.i]=drag.resize?resizeNote(drag.original,db):editMove(drag.original,dp,db);render()});
canvas.addEventListener('pointerup',e=>{if(!drag||drag.pointer!==e.pointerId)return;if(drag.i<0){if(totalNotes()<LIMITS.maxNotes){checkpoint();notes.push({pitch:drag.p.pitch,start:Math.min(LIMITS.maxStart,Math.floor(drag.p.start/snap())*snap()),duration:Math.max(.5,snap()),velocity:.75});selected=notes.length-1}else status('Note limit reached')}drag=null;render()});
canvas.addEventListener('pointercancel',()=>{if(drag?.moved){notes[drag.i]=drag.original;history.pop()}drag=null;render()});
function remove(){if(captureLocked()||!notes[selected])return;checkpoint();notes.splice(selected,1);selected=-1;render()}
$('delete').onclick=remove;roll.addEventListener('keydown',e=>{
  if(captureLocked())return;
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();$(e.shiftKey?'redo':'undo').click();return}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='y'){e.preventDefault();$('redo').click();return}
  if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();remove();return}
  if(!notes[selected]||!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return;
  e.preventDefault();checkpoint();const dp=e.key==='ArrowUp'?1:e.key==='ArrowDown'?-1:0,db=e.key==='ArrowLeft'?-snap():e.key==='ArrowRight'?snap():0;notes[selected]=editMove(notes[selected],dp,db);render();
});
$('snap').onchange=draw;$('zoom').oninput=()=>{const at=roll.scrollLeft/beat;beat=Number($('zoom').value);render();roll.scrollLeft=at*beat;draw()};
$('apply').onclick=()=>{if(captureLocked()||!notes[selected])return;const n={...notes[selected],pitch:$('pitch').valueAsNumber,start:$('start').valueAsNumber,duration:$('duration').valueAsNumber,velocity:$('velocity').valueAsNumber===Math.max(1,Math.round(notes[selected].velocity*100))?notes[selected].velocity:$('velocity').valueAsNumber/100};if(!validateNote(n)||(isDrum()&&!isDrumPitch(n.pitch)))return status('Invalid note values');checkpoint();notes[selected]=n;render()};
$('undo').onclick=()=>{if(!captureLocked()&&history.length){stop();redoHistory.push(snapshot());trimHistory(redoHistory);restoreSnapshot(history.pop());centerNotes()}};$('redo').onclick=()=>{if(!captureLocked()&&redoHistory.length){stop();history.push(snapshot());trimHistory(history);restoreSnapshot(redoHistory.pop());centerNotes()}};$('clear').onclick=()=>{if(captureLocked()||!notes.length)return;checkpoint();notes=[];selected=-1;render()};$('quantize').onclick=()=>{if(captureLocked()||!notes.length)return;checkpoint();notes=quantize(notes,snap());render()};
$('bpm').onchange=()=>{const value=Number($('bpm').value);if(!captureLocked()&&Number.isFinite(value)&&value>=40&&value<=240&&value!==currentBpm){stop();checkpoint();currentBpm=value}$('bpm').value=currentBpm;render()};
$('track').onchange=()=>{if(!captureLocked())selectTrack(Number($('track').value))};
$('instrument').onchange=()=>{if(captureLocked()||isDrum())return;stop();checkpoint();tracks[active].instrument=Number($('instrument').value);render()};
$('trackName').onchange=()=>{if(captureLocked())return;const name=$('trackName').value.trim();if(!name||name.length>60){render();return status('Enter a track name of 1 to 60 characters')}checkpoint();tracks[active].name=name;render()};
$('mute').onchange=()=>{if(captureLocked())return;stop();checkpoint();tracks[active].muted=$('mute').checked;render()};
$('solo').onchange=()=>{if(captureLocked())return;stop();checkpoint();tracks[active].solo=$('solo').checked;render()};
for(const id of ['volume','pan']){$(id).oninput=mixLabels;$(id).onchange=()=>{if(captureLocked())return;const value=Number($(id).value)/100;if(value===tracks[active][id])return;stop();checkpoint();tracks[active][id]=value;render()}}
function addTrack(name,instrument,newNotes,percussion=false){if(captureLocked())return;if(tracks.length>=MAX_TRACKS||totalNotes()+newNotes.length>LIMITS.maxNotes)return status('Project track or note limit reached');try{validateArrangement({...project(),tracks:[...tracks,{...makeTrack(name,instrument,newNotes),percussion}]});stop();checkpoint();tracks.push({...makeTrack(name,instrument,structuredClone(newNotes)),percussion});selectTrack(tracks.length-1);status(name+' created')}catch(e){status(e.message)}}
$('addTrack').onclick=()=>addTrack('Track '+(tracks.length+1),0,[]);
$('duplicate').onclick=()=>{if(captureLocked()||isDrum())return;try{const p=validateArrangement(project()),copy=structuredClone(p.tracks[active]);copy.name=(copy.name.slice(0,55)+' copy');p.tracks.push(copy);p.active=p.tracks.length-1;const next=validateArrangement(p);stop();checkpoint();restore(next);centerNotes();status('Track copied with mixer and automation.')}catch(e){status(e.message)}};
$('addDrums').onclick=()=>{try{const end=Math.max(4,...project().tracks.flatMap(t=>t.notes.map(n=>n.start+n.duration)));addTrack('GM Drums',0,drumPattern(Math.ceil(end/4)*4,$('drumStyle').value),true)}catch(e){status(e.message)}};
$('removeTrack').onclick=()=>{if(captureLocked()||tracks.length<=1)return;stop();checkpoint();tracks.splice(active,1);active=Math.min(active,tracks.length-1);notes=tracks[active].notes;$('instrument').value=tracks[active].instrument;selected=-1;render();centerNotes();status('Track removed. Undo to restore it.')};
const key=()=>[Number($('root').value),$('mode').value];
function transform(fn){if(captureLocked()||!notes.length)return;try{const result=fn();stop();checkpoint();notes=result;selected=-1;render();centerNotes();status('Melody updated. Undo to restore it.')}catch(e){status(e.message)}}
const keyNames=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
$('suggestKey').onclick=()=>{if(captureLocked()||isDrum()||!notes.length)return;try{const key=suggestKey(notes);$('root').value=String(key.root);$('mode').value=key.mode;status('Suggested '+keyNames[key.root]+' '+key.mode+(key.ambiguous?' (ambiguous melody; review key)':'')+'. Original notes unchanged.')}catch(e){status(e.message)}};
$('compose').onclick=()=>{if(captureLocked()||isDrum()||!notes.length)return;try{const result=composeArrangement(project(),{style:$('composerStyle').value,root:Number($('root').value),mode:$('mode').value});stop();checkpoint();restore(result.project);status(result.added+' editable accompaniment tracks created. '+(result.existingSolo?'Disable Solo to hear the new tracks. ':'')+'Undo restores the previous arrangement.')}catch(e){status(e.message)}};

$('up').onclick=()=>transform(()=>transpose(notes,12));$('down').onclick=()=>transform(()=>transpose(notes,-12));$('scaleFix').onclick=()=>transform(()=>snapToScale(notes,...key()));
$('harmony').onclick=()=>{try{addTrack('Harmony',40,harmony(notes,...key()))}catch(e){status(e.message)}};
$('bass').onclick=()=>{try{addTrack('Bassline',33,bassline(notes,...key()))}catch(e){status(e.message)}};
$('chords').onclick=()=>{try{addTrack('Chords',0,chords(notes,...key()))}catch(e){status(e.message)}};
$('variation').onclick=()=>{try{addTrack('Melody variation',tracks[active].instrument,melodyVariation(notes,...key(),variationSeed++))}catch(e){status(e.message)}};
function shiftActive(delta){if(captureLocked()||!notes.length)return;try{const next=shiftTrack(notes,delta),automation=shiftAutomation(tracks[active].automation,delta,tracks[active]);stop();checkpoint();notes=next;setTrackAutomation(automation);selected=-1;render();centerNotes();status('Track and automation shifted. Undo restores both.')}catch(e){status(e.message)}}
$('shiftLeft').onclick=()=>shiftActive(-4);$('shiftRight').onclick=()=>shiftActive(4);
const performanceHints={humanize:'Small seeded timing and velocity changes; chord onsets stay together.',swing:'Delay straight-grid offbeats without forcing off-grid notes onto a rhythm.',quantize:'Move note starts partway toward the current piano-roll snap grid; lengths stay unchanged.',staccato:'Shorten note lengths while keeping their starts and pitches.',legato:'Fill gaps of up to half a beat in a single non-overlapping melody. Not for chords.',crescendo:'Gradually bring notes up to their original velocity.',decrescendo:'Gradually reduce note velocity.',accent:'Emphasize beats by reducing offbeat velocities.'};
function performanceControls(){const mode=$('performanceMode').value,locked=!!captureLocked()||!notes.length;for(const field of document.querySelectorAll('[data-performance]')){field.hidden=!field.dataset.performance.split(' ').includes(mode);for(const input of field.querySelectorAll('input,select'))input.disabled=locked||field.hidden} $('performanceMode').disabled=locked;$('applyPerformance').disabled=locked||(mode==='legato'&&isDrum());$('performanceHint').textContent=performanceHints[mode]+' Undo restores the original notes.'}
$('performanceMode').onchange=performanceControls;
function performanceValue(id){const field=$(id);if(field.value.trim()===''||!field.checkValidity())throw Error('Invalid performance setting: '+id);return Number(field.value)}
$('applyPerformance').onclick=()=>{if(captureLocked()||!notes.length)return;const operation=$('performanceMode').value;try{if(operation==='legato'&&isDrum())throw Error('Legato is not available for percussion');const settings={operation};if(operation==='humanize')Object.assign(settings,{bpm:tempo(),timingMs:performanceValue('humanTime'),velocityPercent:performanceValue('humanVelocity'),seed:performanceValue('humanSeed')});else if(operation==='swing')Object.assign(settings,{ratio:performanceValue('swingRatio'),division:Number($('swingGrid').value)});else if(operation==='quantize')Object.assign(settings,{strength:performanceValue('quantizeStrength'),grid:snap()});else if(operation==='staccato')settings.percent=performanceValue('staccatoLength');else if(['crescendo','decrescendo','accent'].includes(operation))settings.depth=performanceValue('dynamicDepth');const next=applyPerformance(notes,settings);if(next.every((n,i)=>Object.keys(n).every(k=>n[k]===notes[i][k])))return status('No notes changed with these settings.');stop();checkpoint();notes=next;render();status('Performance applied to active track. Undo to restore it.')}catch(e){status(e.message)}};


function setTrackAutomation(automation){if(Object.keys(automation).length)tracks[active].automation=automation;else delete tracks[active].automation;}
const laneKey=()=>$('automationLane').value;
function automationControls(){
  const locked=!!captureLocked(),track=tracks[active],select=$('automationLane');select.querySelector('[value="pitch"]').disabled=isDrum();if(isDrum()&&select.value==='pitch'){select.value='expression';$('automationValue').value=1;}const key=laneKey(),lane=LANES[key],points=track.automation?.[key]??[],v=$('automationValue'),pointSelect=$('automationPoints'),old=pointSelect.value;
  v.min=lane.min;v.max=lane.max;v.step='any';$('automationUnit').textContent=key==='pitch'?'Semitones (channel-wide)':key==='expression'?'Expression multiplier':'Pan (-1 left, +1 right)';
  const options=points.map(p=>new Option(`${Number(p.beat.toFixed(3))} beats: ${Number(p.value.toFixed(3))}`,String(p.beat)));pointSelect.replaceChildren(new Option('Choose point',''),...options);if(options.some(o=>o.value===old))pointSelect.value=old;
  for(const id of ['automationLane','automationBeat','automationValue','automationAdd','automationPoints'])$(id).disabled=locked;$('automationDelete').disabled=locked||pointSelect.value==='';$('automationClear').disabled=locked||!points.length;$('automationUseNote').disabled=locked||!notes[selected];$('automationScoop').disabled=locked||isDrum()||!notes[selected];
  const svg=$('automationGraph'),ns='http://www.w3.org/2000/svg',element=(tag,attrs,text)=>{const el=document.createElementNS(ns,tag);for(const [k,x] of Object.entries(attrs))el.setAttribute(k,String(x));if(text!==undefined)el.textContent=text;return el};const end=Math.max(4,...notes.map(n=>n.start+n.duration),...points.map(p=>p.beat)),x=b=>35+b/end*590,y=value=>12+(lane.max-value)/(lane.max-lane.min)*74,fallback=laneFallback(key,track);
  const children=[];for(let i=0;i<=4;i++){const t=end*i/4;children.push(element('line',{x1:x(t),x2:x(t),y1:12,y2:86,stroke:'#444858'}),element('text',{x:x(t),y:105,'text-anchor':'middle',fill:'#b4b8c5','font-size':10},Number(t.toFixed(1))));}
  for(const val of [lane.min,lane.max,fallback])children.push(element('line',{x1:35,x2:625,y1:y(val),y2:y(val),stroke:'#444858'}),element('text',{x:3,y:y(val)+3,fill:'#b4b8c5','font-size':10},val));
  const knots=[{beat:0,value:valueAt(points,0,fallback)},...points.filter(p=>p.beat>0),{beat:end,value:valueAt(points,end,fallback)}];children.push(element('polyline',{points:knots.map(p=>`${x(p.beat)},${y(p.value)}`).join(' '),fill:'none',stroke:'#b9a4ff','stroke-width':2}));for(const p of points)children.push(element('circle',{cx:x(p.beat),cy:y(p.value),r:3.5,fill:'#b9a4ff'}));svg.replaceChildren(...children);
}
function changeAutomation(next,message){stop();checkpoint();setTrackAutomation(next);render();status(message+' Undo restores the previous curve.');}
function setAutomationDefaults(){$('automationPoints').value='';const lane=laneKey();$('automationValue').value=laneFallback(lane,tracks[active]);automationControls();}
$('automationLane').onchange=()=>{setAutomationDefaults()};$('automationPoints').onchange=()=>{const beat=$('automationPoints').value;if(beat!==''){const point=tracks[active].automation?.[laneKey()]?.find(p=>p.beat===Number(beat));if(point){$('automationBeat').value=point.beat;$('automationValue').value=point.value}}$('automationDelete').disabled=captureLocked()||beat===''};
$('automationUseNote').onclick=()=>{if(notes[selected]&&!captureLocked())$('automationBeat').value=notes[selected].start};
$('automationAdd').onclick=()=>{if(captureLocked())return;try{const b=$('automationBeat'),v=$('automationValue');if(b.value===''||v.value===''||!b.checkValidity()||!v.checkValidity())throw Error('Enter a valid beat and lane value');const next=putPoint(tracks[active].automation,laneKey(),b.valueAsNumber,v.valueAsNumber,{percussion:isDrum()});changeAutomation(next,'Automation point saved.');$('automationPoints').value=String(Math.round(b.valueAsNumber*480)/480);$('automationDelete').disabled=false;}catch(e){status(e.message)}};
$('automationDelete').onclick=()=>{if(captureLocked()||$('automationPoints').value==='')return;try{changeAutomation(removePoint(tracks[active].automation,laneKey(),Number($('automationPoints').value),{percussion:isDrum()}),'Automation point deleted.')}catch(e){status(e.message)}};
$('automationClear').onclick=()=>{if(captureLocked())return;const next={...tracks[active].automation};delete next[laneKey()];changeAutomation(next,'Automation lane cleared.');};
$('automationScoop').onclick=()=>{if(captureLocked()||isDrum()||!notes[selected])return;try{const n=notes[selected];let next=putPoint(tracks[active].automation,'pitch',n.start,-1);next=putPoint(next,'pitch',n.start+Math.min(.25,n.duration/2),0);$('automationLane').value='pitch';changeAutomation(next,'Pitch scoop added to the track (all simultaneous notes bend).')}catch(e){status(e.message)}};
async function audioContext(){ctx??=new AudioContext();await ctx.resume();return ctx}
// Audio analysis must not wait for real-time autoplay permission (Firefox in particular).
async function decodeFile(blob){const offline=new OfflineAudioContext(1,1,44100);return offline.decodeAudioData(await blob.arrayBuffer())}
async function canonicalSource(blob,maxSeconds=30){if(!blob||blob.size>50*1024*1024)throw Error('Choose an audio file up to 50 MB');const decoded=await decodeFile(blob);if(decoded.duration<1||decoded.duration>maxSeconds)throw Error('Use audio between 1 and '+maxSeconds+' seconds');const off=new OfflineAudioContext(2,Math.ceil(decoded.duration*44100),44100),src=off.createBufferSource();src.buffer=decoded;src.connect(off.destination);src.start();const audio=await off.startRendering();return wavFile([audio.getChannelData(0),audio.getChannelData(1)],44100)}
function base64Bytes(bytes){let binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(binary)}
function closeLive(){if(liveTimer!==null)clearTimeout(liveTimer);liveTimer=null;liveGraph?.close();liveGraph=null;}
function finishLive(graph){if(!graph||liveGraph!==graph)return;liveTimer=setTimeout(()=>{if(liveGraph===graph)closeLive()},graph.tailSeconds*1000);}
function stop(){playToken++;closeLive();$('renderedAudio').pause();audioJobAbort?.abort();renderAbort?.abort();renderAbort=null;for(const n of voices){try{n.stop()}catch{}}voices=[]}
const noiseBuffers=new WeakMap();
function drumNoise(c){let buffer=noiseBuffers.get(c);if(buffer)return buffer;buffer=c.createBuffer(1,Math.ceil(c.sampleRate*.6),c.sampleRate);const data=buffer.getChannelData(0);let state=123456;for(let i=0;i<data.length;i++){state=(Math.imul(state,1664525)+1013904223)>>>0;data[i]=state/2147483648-1}noiseBuffers.set(c,buffer);return buffer}
function previewNote(c,track,n,a,b,bus,ended,base,secondsPerBeat){
  const gain=c.createGain();let source,filter=null;
  if(track.percussion){
    const kick=n.pitch===35||n.pitch===36,tom=[41,43,45,47,48,50].includes(n.pitch),cymbal=[42,44,46,49,51,52,53,55,57,59].includes(n.pitch);
    const decay=kick ? .22 : tom ? .25 : cymbal ? (n.pitch===42||n.pitch===44 ? .08 : .42) : .16;b=Math.min(b,a+decay);
    if(kick||tom){source=c.createOscillator();source.type='sine';const f=kick?140:110+(n.pitch-41)*12;source.frequency.setValueAtTime(f,a);source.frequency.exponentialRampToValueAtTime(kick?42:f*.5,b);source.connect(gain)}
    else{source=c.createBufferSource();source.buffer=drumNoise(c);filter=c.createBiquadFilter();filter.type='highpass';filter.frequency.value=cymbal?5500:1000;source.connect(filter).connect(gain)}
    gain.gain.setValueAtTime(.13*n.velocity,a);gain.gain.exponentialRampToValueAtTime(.0001,b);
  }else{
    source=c.createOscillator();source.type=previewWave(track.instrument);source.frequency.value=440*2**((n.pitch-69)/12);scheduleLane(source.detune,track.automation?.pitch,{base,secondsPerBeat,start:n.start,end:n.start+n.duration,fallback:0,convert:x=>100*x});gain.gain.setValueAtTime(0,a);gain.gain.linearRampToValueAtTime(.09*n.velocity,a+Math.min(.04,(b-a)/3));gain.gain.setValueAtTime(.07*n.velocity,b);gain.gain.linearRampToValueAtTime(0,b+.05);source.connect(gain);
  }
  gain.connect(bus);source.start(a);source.stop(b+.06);source.onended=()=>{source.disconnect();filter?.disconnect();gain.disconnect();ended(source)};return source;
}
function schedule(c,project,base,destination=c.destination,onFinished=()=>{}){
  const s=60/project.bpm;
  const master=c.createDynamicsCompressor();master.connect(destination);
  const result=[];let remaining=0;
  for(const track of audibleTracks(project)){
    const bus=c.createGain(),pan=c.createStereoPanner();bus.gain.value=track.volume??1;pan.pan.value=track.pan??0;const end=Math.max(...track.notes.map(n=>n.start+n.duration))+.06/s; scheduleLane(bus.gain,track.automation?.expression,{base,secondsPerBeat:s,end,fallback:1,convert:x=>x*(track.volume??1)});scheduleLane(pan.pan,track.automation?.pan,{base,secondsPerBeat:s,end,fallback:track.pan??0});bus.connect(pan).connect(master);let trackRemaining=track.notes.length;
    for(const n of track.notes){const a=base+n.start*s,b=a+n.duration*s;remaining++;const source=previewNote(c,track,n,a,b,bus,node=>{voices=voices.filter(v=>v!==node);if(--trackRemaining===0){bus.disconnect();pan.disconnect()}if(--remaining===0){master.disconnect();onFinished()}} ,base,s);result.push(source)}
  }
  if(!remaining){master.disconnect();onFinished()}return result;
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
    const graph=$('liveEffects').checked?createLiveEffects(c,exportSettings()):null;liveGraph=graph;const output=graph?.input??c.destination;
    if(engine==='basic'){voices=schedule(c,p,c.currentTime+.06,output,()=>finishLive(graph));status(graph?'Playing with live effects':'Playing basic preview');return}
    const controller=new AbortController();renderAbort=controller;status('Rendering sampled instruments...');
    const bytes=await requestSampled(p,controller.signal);if(token!==playToken)return;
    const buffer=await c.decodeAudioData(bytes);if(token!==playToken)return;
    const source=c.createBufferSource();source.buffer=buffer;source.connect(output);voices=[source];renderAbort=null;
    source.onended=()=>{source.disconnect();voices=voices.filter(v=>v!==source);if(token===playToken){finishLive(graph);status('Playback complete')}};
    source.start();status(graph?'Playing sampled instruments with live effects':'Playing sampled instruments');
  }catch(e){if(token===playToken){renderAbort=null;closeLive();status(e.message)}}
};
function workerTranscribe(samples,rate,bpm,expressive=false){return new Promise((resolve,reject)=>{const w=new Worker('/transcribe-worker.mjs',{type:'module'});const timeout=setTimeout(()=>{w.terminate();reject(Error('Transcription timed out'))},60000);function done(){clearTimeout(timeout);w.terminate()}w.onmessage=({data})=>{done();data.error?reject(Error(data.error)):resolve(data)};w.onerror=()=>{done();reject(Error('Transcription failed'))};w.postMessage({samples:samples.buffer,rate,bpm,expressive},[samples.buffer])})}
function setOriginal(blob,name){resetSourceEdit();if(originalURL)URL.revokeObjectURL(originalURL);original=null;originalURL=null;$('source').removeAttribute('src');$('source').hidden=true;$('sourceSave').disabled=true;if(blob){original={blob,name};originalURL=URL.createObjectURL(blob);$('source').src=originalURL;$('source').hidden=false;$('sourceSave').disabled=false}$('source').load();if(!blob)editStatus('Import or record audio first.')}
function setBusy(value){busy=value;$('upload').disabled=value;$('record').disabled=value;$('load').disabled=value;$('loadSession').disabled=value;$('saveSession').disabled=value;$('loadMidi').disabled=value;render()}
async function importAudio(blob,name='recording.webm',retry=false){
  if(captureLocked()||isDrum())return;setBusy(true);stop();const bpm=tempo(),method=$('transcriptionEngine').value,previous=snapshot();
  try{if(blob.size>50*1024*1024)throw Error('Audio exceeds 50 MB');status('Decoding audio...');const a=await decodeFile(blob);if(a.duration>60)throw Error('Use recordings up to 60 seconds');if(!retry){history.push(previous);trimHistory(history);redoHistory=[];setOriginal(blob,name)}const off=new OfflineAudioContext(1,Math.ceil(a.duration*16000),16000),source=off.createBufferSource();source.buffer=a;source.connect(off.destination);source.start();const data=await off.startRendering();status('Detecting melody...');const detected=method==='neural'?{notes:await neuralTranscribe(data.getChannelData(0),bpm)}:await workerTranscribe(data.getChannelData(0),16000,bpm,method==='expressive'),result=detected.notes;if(!Array.isArray(result)||!result.every(validateNote)||!result.length)throw Error('No clear pitches detected; original audio is retained.');if(totalNotes()-notes.length+result.length>LIMITS.maxNotes)throw Error('Project note limit reached; original audio is retained.');const automation={...tracks[active].automation};delete automation.pitch;Object.assign(automation,detected.automation??{});if(retry){history.push(previous);trimHistory(history);redoHistory=[]}setTrackAutomation(automation);notes=result;$('bpm').value=bpm;selected=-1;render();centerNotes();status('Detected '+notes.length+' notes. '+(detected.notice??'Review pitch and timing.'))}
  catch(e){status(e.message)}finally{setBusy(false)}
}
$('retryTranscription').onclick=()=>{if(original&&!captureLocked()&&!isDrum())importAudio(original.blob,original.name,true)};
$('cancelTranscription').onclick=()=>transcriptionAbort?.abort();
$('upload').onchange=e=>{const f=e.target.files[0];if(f&&!requesting&&recorder?.state!=='recording')importAudio(f,f.name);e.target.value=''};
$('record').onclick=async()=>{
  if(recorder?.state==='recording'){recorder.stop();return}if(busy||requesting||isDrum())return;requesting=true;stop();$('record').disabled=true;render();let stream;
  try{stream=await navigator.mediaDevices.getUserMedia({audio:true});const current=new MediaRecorder(stream);recorder=current;const chunks=[];current.ondataavailable=e=>chunks.push(e.data);current.onstop=()=>{stream.getTracks().forEach(t=>t.stop());$('record').textContent='Record microphone';$('upload').disabled=false;$('record').disabled=false;const ext=current.mimeType.includes('mp4')?'m4a':current.mimeType.includes('ogg')?'ogg':'webm';importAudio(new Blob(chunks,{type:current.mimeType}),'recording.'+ext)};current.onerror=()=>{stream.getTracks().forEach(t=>t.stop());status('Microphone recording failed');$('record').textContent='Record microphone';$('record').disabled=false;$('upload').disabled=false;render()};current.start();$('record').textContent='Stop recording';$('upload').disabled=true;status('Recording...');setTimeout(()=>{if(current.state==='recording')current.stop()},60000)}catch(e){stream?.getTracks().forEach(t=>t.stop());status(e.message)}finally{requesting=false;$('record').disabled=false;render()}
};
function download(data,type,name){const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=url;a.download=name;a.hidden=true;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
$('sourceSave').onclick=()=>{if(original)download(original.blob,original.blob.type,original.name)};
const editStatus=text=>$('sourceEditStatus').textContent=text;
function clearEdited(){
  if(editedURL)URL.revokeObjectURL(editedURL);editedURL=null;editedBlob=null;
  const player=$('editedAudio'),link=$('editedDownload'),select=$('generationSource');player.removeAttribute('src');player.hidden=true;player.load();link.removeAttribute('href');link.hidden=true;
  select.querySelector('[value="edited"]').disabled=true;if(select.value==='edited')select.value='original';
}
function resetSourceEdit(){sourceData=null;sourceDrag=null;clearEdited();$('sourceWave').hidden=true;resetClipSettings();editStatus('Inspect the current recording to edit it.');}
function resetClipSettings(){const duration=sourceData?.duration??0;for(const id of ['clipStart','clipEnd']){$(id).max=String(duration);$(id).value=id==='clipEnd'?String(duration):'0'}for(const id of ['clipGain','clipFadeIn','clipFadeOut'])$(id).value='0';$('clipReverse').checked=false;$('clipStretch').value='100';$('clipPitch').value='0';drawSourceWave();}
function sourceEditControls(){const locked=!!captureLocked();$('sourceInspect').disabled=locked||!original;$('sourceEditFields').disabled=locked||!sourceData;}
function clipSettings(){const values={};for(const [key,id] of Object.entries({start:'clipStart',end:'clipEnd',gainDb:'clipGain',fadeIn:'clipFadeIn',fadeOut:'clipFadeOut',timeScale:'clipStretch',semitones:'clipPitch'})){const field=$(id);if(field.value.trim()===''||!field.checkValidity())throw Error('Invalid source edit settings');values[key]=Number(field.value)/(key==='timeScale'?100:1)}return {...values,reverse:$('clipReverse').checked};}
function drawSourceWave(){
  if(!sourceData)return;const c=$('sourceWave'),g=c.getContext('2d'),w=c.width,h=c.height;g.clearRect(0,0,w,h);g.fillStyle='#171a23';g.fillRect(0,0,w,h);
  const from=Number($('clipStart').value)/sourceData.duration,to=Number($('clipEnd').value)/sourceData.duration;
  if(Number.isFinite(from)&&Number.isFinite(to)&&from>=0&&to<=1&&to>from){g.fillStyle='#30475c';g.fillRect(from*w,0,(to-from)*w,h)}
  g.strokeStyle='#7bdcc7';g.lineWidth=1;g.beginPath();sourceData.peaks.forEach(([min,max],i)=>{const x=(i+.5)*w/sourceData.peaks.length;g.moveTo(x,h/2-max*(h/2-4));g.lineTo(x,h/2-min*(h/2-4))});g.stroke();
}
function sourceSettingsChanged(){drawSourceWave();if(editedBlob)editStatus('Settings changed. The previous rendered copy is still available; render again to update it.')}
for(const id of ['clipStart','clipEnd','clipGain','clipFadeIn','clipFadeOut','clipReverse','clipStretch','clipPitch'])$(id).oninput=sourceSettingsChanged;
const waveCanvas=$('sourceWave');
function waveFrame(event){const r=waveCanvas.getBoundingClientRect();return Math.max(0,Math.min(sourceData.channels[0].length,Math.round((event.clientX-r.left)/Math.max(1,r.width)*sourceData.channels[0].length)))}
waveCanvas.addEventListener('pointerdown',event=>{if(!sourceData||captureLocked()||event.button!==0)return;sourceDrag={id:event.pointerId,anchor:waveFrame(event),x:event.clientX,start:$('clipStart').value,end:$('clipEnd').value};waveCanvas.setPointerCapture(event.pointerId)});
function moveWave(event){if(!sourceDrag||!sourceData||sourceDrag.id!==event.pointerId||captureLocked()||Math.abs(event.clientX-sourceDrag.x)<2)return;const frame=waveFrame(event),a=Math.min(frame,sourceDrag.anchor),b=Math.max(frame,sourceDrag.anchor);if(b>a){$('clipStart').value=String(a/44100);$('clipEnd').value=String(b/44100);sourceSettingsChanged()}}
waveCanvas.addEventListener('pointermove',moveWave);waveCanvas.addEventListener('pointerup',event=>{moveWave(event);sourceDrag=null});waveCanvas.addEventListener('pointercancel',()=>{if(sourceDrag){$('clipStart').value=sourceDrag.start;$('clipEnd').value=sourceDrag.end;sourceDrag=null;sourceSettingsChanged()}});waveCanvas.addEventListener('lostpointercapture',()=>{sourceDrag=null});
$('clipReset').onclick=()=>{if(captureLocked()||!sourceData)return;resetClipSettings();if(editedBlob)editStatus('Settings reset. Render again to update the edited copy.')};
$('sourceInspect').onclick=async()=>{
  if(captureLocked()||!original)return;stop();const controller=new AbortController();audioJobAbort=controller;setBusy(true);
  try{editStatus('Decoding recording...');const decoded=await decodeFile(original.blob);if(controller.signal.aborted)throw Error('Audio processing cancelled');if(decoded.duration<=0||decoded.duration>60)throw Error('Use recordings up to 60 seconds');let a=decoded;
    if(decoded.sampleRate!==44100||decoded.numberOfChannels>2){const off=new OfflineAudioContext(2,Math.round(decoded.duration*44100),44100),src=off.createBufferSource();src.buffer=decoded;src.connect(off.destination);src.start();a=await off.startRendering()}
    if(controller.signal.aborted)throw Error('Audio processing cancelled');const channels=Array.from({length:a.numberOfChannels},(_,i)=>a.getChannelData(i)),peaks=waveformPeaks(channels);sourceData={channels,peaks,duration:channels[0].length/44100};resetClipSettings();$('sourceWave').hidden=false;editStatus('Source: '+sourceData.duration.toFixed(3)+' seconds. Choose the time range and render an edited copy.');
  }catch(e){editStatus(e.message)}finally{if(audioJobAbort===controller)audioJobAbort=null;setBusy(false)}
};
$('clipRender').onclick=async()=>{
  if(captureLocked()||!sourceData)return;let settings;try{settings=clipSettings()}catch(e){editStatus(e.message);return}
  stop();const controller=new AbortController();audioJobAbort=controller;setBusy(true);
  try{editStatus('Rendering edited copy...');const result=await runAudioJob({kind:'edit',channels:sourceData.channels,settings},{signal:controller.signal});if(controller.signal.aborted)throw Error('Audio processing cancelled');clearEdited();editedBlob=new Blob([result.wav],{type:'audio/wav'});editedURL=URL.createObjectURL(editedBlob);$('editedAudio').src=editedURL;$('editedAudio').hidden=false;$('editedDownload').href=editedURL;$('editedDownload').hidden=false;$('generationSource').querySelector('[value="edited"]').disabled=false;editStatus('Edited copy ready ('+result.duration.toFixed(3)+' s). Original audio and notes unchanged.'+(result.safetyGain<1?' Peak safety applied.':''));
  }catch(e){editStatus(e.message)}finally{if(audioJobAbort===controller)audioJobAbort=null;setBusy(false)}
};
window.addEventListener('pagehide',clearEdited);

$('export').onclick=()=>{try{download(arrangementMidi(project()),'audio/midi','resonance.mid')}catch(e){status(e.message)}};
function clearWav(){if(wavURL)URL.revokeObjectURL(wavURL);wavURL=null;for(const id of ['wavDownload','wavOpen']){$(id).hidden=true;$(id).removeAttribute('href')}const player=$('renderedAudio');player.removeAttribute('src');player.hidden=true;player.load();}
window.addEventListener('pagehide',()=>{stop();clearWav()});
const effectFields={fade:'fade',lowDb:'eqLow',midDb:'eqMid',highDb:'eqHigh',compression:'compression',delay:'delayMix',delayMs:'delayTime',reverb:'reverbMix'};
function exportSettings(){const values={};for(const [key,id] of Object.entries(effectFields)){const field=$(id);if(field.value.trim()===''||!field.checkValidity())throw Error('Invalid export effect settings');values[key]=Number(field.value)/(key==='delay'||key==='reverb'?100:1)}return masterSettings({...values,normalize:$('normalize').checked,lowCut:$('lowCut').checked});}
function updateLive(){if(liveGraph)try{liveGraph.update(exportSettings())}catch(e){status(e.message)}}
for(const id of ['lowCut','eqLow','eqMid','eqHigh','compression','delayMix','delayTime','reverbMix'])$(id).addEventListener('change',updateLive);
$('liveEffects').onchange=()=>{stop();status($('liveEffects').checked?'Live effects enabled for the next Play.':'Dry playback selected.');};
$('resetEffects').onclick=()=>{if(captureLocked())return;const defaults={fade:'0',eqLow:'0',eqMid:'0',eqHigh:'0',compression:'1',delayMix:'0',delayTime:'250',reverbMix:'0'};for(const [id,value] of Object.entries(defaults))$(id).value=value;$('normalize').checked=false;$('lowCut').checked=false;updateLive();status('Export effects reset. Render a new WAV to apply them.');};
async function exportAudio(stem=false,audition=false){
  if(captureLocked())return;let settings;try{settings=exportSettings()}catch(e){status(e.message);return}stop();const controller=new AbortController();audioJobAbort=controller;const token=playToken,engine=soundEngine();setBusy(true);
  try{
    const mastered=await renderMix(project(),{stem,settings,signal:controller.signal,onStatus:status,processAudio:runAudioJob,renderRaw:async(p,duration,signal)=>{
      if(engine==='sampled'){status('Rendering sampled instruments...');return requestSampled(p,signal)}
      const c=new OfflineAudioContext(2,Math.ceil((duration+.15)*44100),44100);schedule(c,p,0);const a=await c.startRendering();return wavFile(peakLimit([a.getChannelData(0),a.getChannelData(1)]),a.sampleRate);
    }});
    if(controller.signal.aborted||token!==playToken)throw Error('Audio processing cancelled');clearWav();wavURL=URL.createObjectURL(new Blob([mastered],{type:'audio/wav'}));
    const link=$('wavDownload');link.href=wavURL;link.download=stem?'resonance-track.wav':'resonance.wav';link.textContent=stem?'Save rendered track WAV':'Save rendered mix WAV';link.hidden=false;$('wavOpen').href=wavURL;$('wavOpen').hidden=false;const player=$('renderedAudio');player.src=wavURL;player.hidden=false;status('WAV ready to save');
    if(audition){try{await player.play();if(token===playToken)status('Playing processed mix. Save link contains this exact audio.');else player.pause()}catch{if(token===playToken)status('Processed mix ready. Use the rendered audio player to listen.')}}
  }catch(e){status(controller.signal.aborted?'Audio processing cancelled':e.message)}finally{if(audioJobAbort===controller)audioJobAbort=null;setBusy(false)}
}
$('wav').onclick=()=>exportAudio(false);$('stem').onclick=()=>exportAudio(true);$('audition').onclick=()=>exportAudio(false,true);
$('save').onclick=()=>{try{download(JSON.stringify(validateArrangement(project())),'application/json','resonance.json')}catch(e){status(e.message)}};
$('load').onchange=async e=>{if(captureLocked()){e.target.value='';return}const file=e.target.files[0];if(!file)return;setBusy(true);stop();try{if(file.size>1000000)throw Error('Project too large');const p=validateArrangement(JSON.parse(await file.text()));checkpoint();restore(p);setOriginal(null,'');centerNotes();status('Project loaded')}catch(err){status(err.message)}finally{e.target.value='';setBusy(false)}};
$('saveSession').onclick=async()=>{if(captureLocked())return;setBusy(true);try{const parts=await sessionParts(project(),original),blob=new Blob(parts,{type:'application/octet-stream'});download(blob,'application/octet-stream','resonance.resonance');status('Full session saved')}catch(e){status(e.message)}finally{setBusy(false)}};
$('loadSession').onchange=async e=>{if(captureLocked()){e.target.value='';return}const file=e.target.files[0];if(!file)return;setBusy(true);stop();try{if(file.size>MAX_SESSION_SIZE)throw Error('Session too large');const session=await openSession(file);checkpoint();restore(session.project);setOriginal(session.source?.blob??null,session.source?.name??'');centerNotes();status('Full session loaded')}catch(err){status(err.message)}finally{e.target.value='';setBusy(false)}};
$('loadMidi').onchange=async e=>{if(captureLocked()){e.target.value='';return}const file=e.target.files[0];if(!file)return;setBusy(true);stop();try{if(file.size>MAX_MIDI_BYTES)throw Error('MIDI file exceeds 1 MB');const result=importMidi(await file.arrayBuffer());checkpoint();restore(result.project);setOriginal(null,'');centerNotes();status('MIDI imported. '+(result.warnings.length?result.warnings.join(' '):'All editable note tracks loaded.'))}catch(err){status(err.message)}finally{e.target.value='';setBusy(false)}};

let generationConfigured=false,generationJob=null,generationBusy=false,generatedURL=null,generatedBlob=null;
const generationStatus=t=>$('generationStatus').textContent=t;
function generationControls(){const pending=generationJob?.status==='pending',task=$('generationTask').value,source=task!=='text2music';$('generateSong').disabled=!generationConfigured||generationBusy||pending;$('checkSong').disabled=!generationConfigured||generationBusy||!generationJob||generationJob.status==='failed';$('generationSourceControls').hidden=!source;$('generationCoverControls').hidden=task!=='cover';$('generationRepaintControls').hidden=task!=='repaint';$('generationThinkingLabel').hidden=source;$('generationLength').disabled=task==='repaint';$('generationFileLabel').hidden=$('generationSource').value!=='file';}
$('generationTask').onchange=generationControls;$('generationSource').onchange=generationControls;
async function generationCall(path,body){const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(35000)});if(!r.ok){const data=await r.json().catch(()=>({}));throw Error(data.error||'Local generation request failed')}return r}
function clearGenerated(){if(generatedURL)URL.revokeObjectURL(generatedURL);generatedURL=null;generatedBlob=null;$('generatedToNotes').hidden=true;$('generatedAudio').removeAttribute('src');$('generatedAudio').hidden=true;$('generatedDownload').hidden=true;$('generatedDownload').removeAttribute('href');$('generatedAudio').load()}
window.addEventListener('pagehide',clearGenerated);
async function checkGenerationConfig(){try{const r=await fetch('/api/generation');const data=await r.json();generationConfigured=r.ok&&data.configured===true;if(generationConfigured&&data.job)generationJob=data.job}catch{generationConfigured=false}generationStatus(generationConfigured?(generationJob?.status==='pending'?'Generation submitted. Check generation to retrieve the result.':generationJob?.status==='ready'?'A generated result is available. Check generation to retrieve it.':'Local ACE-Step configured. Generate a separate audio file.'):'Local ACE-Step unavailable. Editable melody tools remain available.');generationControls()}
$('generateSong').onclick=async()=>{
  if(generationBusy||!generationConfigured||generationJob?.status==='pending')return;
  const prompt=$('generationPrompt').value.trim();if(!prompt)return generationStatus('Enter a music description');generationBusy=true;generationControls();
  try{
    const task=$('generationTask').value,seed=$('generationSeed').value.trim(),body={prompt,lyrics:$('generationLyrics').value,duration:Number($('generationLength').value),bpm:Math.round(tempo()),task,thinking:task==='text2music'&&$('generationThinking').checked};
    if(seed!==''){body.seed=Number(seed);if(!Number.isInteger(body.seed)||body.seed<0||body.seed>2147483647)throw Error('Seed must be an integer from 0 to 2147483647')}
    if($('generationKey').checked)body.key=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][Number($('root').value)]+' '+($('mode').value==='major'?'Major':'Minor');
    if(task!=='text2music'){
      const source=$('generationSource').value,blob=source==='original'?original?.blob:source==='edited'?editedBlob:source==='generated'?generatedBlob:$('generationFile').files[0];
      generationStatus('Preparing source audio...');body.sourceAudio=base64Bytes(await canonicalSource(blob));
      if(task==='cover')body.strength=Number($('generationStrength').value);
      else{body.repaintStart=Number($('generationStart').value);body.repaintEnd=Number($('generationEnd').value)}
    }
    generationJob=await(await generationCall('/api/generate',body)).json();generationStatus('Generation submitted. Check generation to retrieve the result.');
  }catch(e){generationStatus(e.message)}finally{generationBusy=false;generationControls()}
};
$('checkSong').onclick=async()=>{if(generationBusy||!generationJob||!generationConfigured)return;generationBusy=true;generationControls();try{generationJob=await(await generationCall('/api/generation/status',{id:generationJob.id})).json();if(generationJob.status==='pending')return generationStatus('Music generation is still running. Check again.');if(generationJob.status==='failed')return generationStatus('Music generation failed. Try another prompt.');if(generationJob.status!=='ready')throw Error('Invalid generation status');const r=await generationCall('/api/generation/audio',{id:generationJob.id});const blob=await r.blob();if(blob.size>32*1024*1024||!blob.type.startsWith('audio/wav'))throw Error('Invalid generated audio');clearGenerated();generatedBlob=blob;generatedURL=URL.createObjectURL(blob);$('generatedToNotes').hidden=false;$('generatedAudio').src=generatedURL;$('generatedAudio').hidden=false;$('generatedDownload').href=generatedURL;$('generatedDownload').hidden=false;generationStatus('Generated audio ready. Original project unchanged.')}catch(e){generationStatus(e.message)}finally{generationBusy=false;generationControls()}};

$('generatedToNotes').onclick=()=>{if(!generatedBlob)return;if(captureLocked()||isDrum())return generationStatus('Choose an unlocked melodic track first');importAudio(generatedBlob,'generated.wav')};
let separationConfigured=false,separationAbort=null,stemURLs=[];
function clearStems(){for(const url of stemURLs)URL.revokeObjectURL(url);stemURLs=[];$('stemResults').replaceChildren()}
window.addEventListener('pagehide',clearStems);
async function checkSeparation(){try{const r=await fetch('/api/separation');separationConfigured=r.ok&&(await r.json()).configured===true}catch{separationConfigured=false}$('separationStatus').textContent=separationConfigured?'Local separation ready. Audio is sent to the local model only.':'Local Demucs unavailable. Track WAV export remains available.';$('separateFile').disabled=!separationConfigured}
$('cancelSeparation').onclick=()=>separationAbort?.abort();
$('separateFile').onchange=async e=>{const file=e.target.files[0];e.target.value='';if(!file||!separationConfigured||separationAbort)return;const controller=new AbortController();separationAbort=controller;$('separateFile').disabled=true;$('cancelSeparation').disabled=false;const timer=setTimeout(()=>controller.abort(),330000);const tell=t=>$('separationStatus').textContent=t;
  try{if(file.size>50*1024*1024)throw Error('Audio exceeds 50 MB');tell('Decoding audio...');const decoded=await decodeFile(file);if(decoded.duration<=0||decoded.duration>30)throw Error('Use audio up to 30 seconds');const off=new OfflineAudioContext(2,Math.ceil(decoded.duration*44100),44100),src=off.createBufferSource();src.buffer=decoded;src.connect(off.destination);src.start();const audio=await off.startRendering();if(controller.signal.aborted)throw Error('Cancelled');tell('Separating vocals, drums, bass and accompaniment...');const r=await fetch('/api/separate',{method:'POST',headers:{'Content-Type':'audio/wav'},body:wavFile([audio.getChannelData(0),audio.getChannelData(1)],44100),signal:controller.signal});if(!r.ok){const data=await r.json().catch(()=>({}));throw Error(data.error||'Separation failed')}const data=await r.arrayBuffer();if(data.byteLength>MAX_STEM_BUNDLE)throw Error('Separation output exceeds limit');const stems=unpackStems(data);clearStems();for(const name of STEM_NAMES){const blob=new Blob([stems[name]],{type:'audio/wav'}),url=URL.createObjectURL(blob);stemURLs.push(url);const title=document.createElement('strong');title.textContent=name==='other'?'Other accompaniment':name[0].toUpperCase()+name.slice(1);const player=document.createElement('audio');player.controls=true;player.src=url;const link=document.createElement('a');link.className='saveAudio';link.href=url;link.download='resonance-'+name+'.wav';link.textContent='Save '+name+' WAV';$('stemResults').append(title,player,link);if(name!=='drums'){const convert=document.createElement('button');convert.type='button';convert.textContent='Convert '+name+' to active-track notes';convert.onclick=()=>{if(captureLocked()||isDrum())return tell('Choose an unlocked melodic track first');importAudio(blob,name+'.wav')};$('stemResults').append(convert)}}tell('Four stems ready. Editable project unchanged.');}
  catch(err){tell(controller.signal.aborted?'Separation cancelled':err.message)}finally{clearTimeout(timer);separationAbort=null;$('separateFile').disabled=!separationConfigured;$('cancelSeparation').disabled=true}
};

render();centerNotes();checkSampled();checkNeural();checkGenerationConfig();checkSeparation();checkRecovery();
