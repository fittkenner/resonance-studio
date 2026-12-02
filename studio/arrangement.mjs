import {validateAutomation} from './automation.mjs';
import {isDrumPitch} from './instruments.mjs';
import {LIMITS,PROGRAMS,validateProject,validateNote,midiTrackData} from './music.mjs';
export const MAX_TRACKS=8;
export const makeTrack=(name='Melody',instrument=0,notes=[])=>({name,instrument,notes,muted:false,solo:false,volume:1,pan:0,percussion:false});
export function validateArrangement(p){
  if(p?.version===1){const old=validateProject(p);return {version:3,bpm:old.bpm,active:0,tracks:[makeTrack('Melody',old.instrument,old.notes)]}}
  if(!p||![2,3,4].includes(p.version)||!Number.isFinite(p.bpm)||p.bpm<40||p.bpm>240||!Array.isArray(p.tracks)||p.tracks.length<1||p.tracks.length>MAX_TRACKS||!Number.isInteger(p.active)||p.active<0||p.active>=p.tracks.length)throw Error('Invalid project');
  let total=0,drums=0;
  const tracks=p.tracks.map(t=>{
    if(!t||typeof t.name!=='string'||!t.name.trim()||t.name.length>60||typeof t.muted!=='boolean'||!PROGRAMS.includes(t.instrument)||!Array.isArray(t.notes)||t.notes.length>LIMITS.maxNotes||!t.notes.every(validateNote))throw Error('Invalid project');
    const volume=p.version===2?1:t.volume,pan=p.version===2?0:t.pan,solo=p.version===2?false:t.solo,percussion=p.version===2||!Object.hasOwn(t,'percussion')?false:t.percussion;
    if(typeof percussion!=='boolean'||(percussion&&(++drums>1||t.instrument!==0||!t.notes.every(n=>isDrumPitch(n.pitch)))))throw Error('Invalid percussion track');
    if(!Number.isFinite(volume)||volume<0||volume>1||!Number.isFinite(pan)||pan< -1||pan>1||typeof solo!=='boolean')throw Error('Invalid track mixer');
    total+=t.notes.length;if(total>LIMITS.maxNotes)throw Error('Project note limit reached');
    const automation=validateAutomation(t.automation,{percussion});if(p.version!==4&&Object.keys(automation).length)throw Error('Automation requires project version 4');
    return {name:t.name.trim(),instrument:t.instrument,muted:t.muted,solo,volume,pan,percussion,notes:t.notes.map(({pitch,start,duration,velocity})=>({pitch,start,duration,velocity})),...(Object.keys(automation).length?{automation}:{})};
  });
  return {version:p.version===4?4:3,bpm:p.bpm,active:p.active,tracks};
}
export function transpose(notes,semitones){
  if(!Number.isInteger(semitones)||Math.abs(semitones)>24||!notes.every(validateNote))throw Error('Invalid transposition');
  if(notes.some(n=>n.pitch+semitones<0||n.pitch+semitones>127))throw Error('Transposition exceeds MIDI pitch range');
  return notes.map(n=>({...n,pitch:n.pitch+semitones}));
}
const MODES={major:[0,2,4,5,7,9,11],minor:[0,2,3,5,7,8,10]};
function scalePitches(root,mode){
  if(!Number.isInteger(root)||root<0||root>11||!Object.hasOwn(MODES,mode))throw Error('Invalid key or scale');
  const pcs=MODES[mode].map(n=>(n+root)%12);return Array.from({length:128},(_,n)=>n).filter(n=>pcs.includes(n%12));
}
const nearest=(p,scale)=>scale.reduce((best,n)=>Math.abs(n-p)<Math.abs(best-p)?n:best,scale[0]);
export function snapToScale(notes,root,mode){const scale=scalePitches(root,mode);if(!notes.every(validateNote))throw Error('Invalid notes');return notes.map(n=>({...n,pitch:nearest(n.pitch,scale)}))}
export function harmony(notes,root,mode){
  const scale=scalePitches(root,mode);if(!notes.every(validateNote))throw Error('Invalid notes');
  // A diatonic third above; near the top of MIDI range use a third below.
  return notes.map(n=>{const i=scale.indexOf(nearest(n.pitch,scale));const pitch=scale[i+2]??scale[i-2];return {...n,pitch,velocity:n.velocity*.75}});
}
export function bassline(notes,root,mode){
  const scale=scalePitches(root,mode).filter(n=>n>=36&&n<=47);if(!notes.every(validateNote))throw Error('Invalid notes');
  // One bass note per occupied bar, derived from its first overlapping melody note.
  const out=[];const end=Math.max(0,...notes.map(n=>n.start+n.duration));
  for(let start=0;start<end&&start<=LIMITS.maxStart;start+=4){const n=notes.filter(n=>n.start<start+4&&n.start+n.duration>start).sort((a,b)=>a.start-b.start||a.pitch-b.pitch)[0];if(!n)continue;const candidate=36+n.pitch%12;out.push({pitch:nearest(candidate,scale),start:Math.max(start,n.start),duration:Math.min(4,Math.min(start+4,end)-Math.max(start,n.start)),velocity:.65})}
  return out.filter(validateNote);
}
export function audibleTracks(p){
  const tracks=p.tracks.filter(t=>!t.muted&&t.notes.length&&(t.volume??1)>0),solo=tracks.some(t=>t.solo);
  return solo?tracks.filter(t=>t.solo):tracks;
}
export function shiftTrack(notes,delta){
  if(!Number.isFinite(delta)||Math.abs(delta)>256||!notes.every(validateNote))throw Error('Invalid track shift');
  const next=notes.map(n=>({...n,start:n.start+delta}));if(!next.every(validateNote))throw Error('Track shift exceeds timeline bounds');return next;
}
export function timelineOverview(input){
  const p=validateArrangement(input),end=Math.max(4,...p.tracks.flatMap(t=>t.notes.map(n=>n.start+n.duration))),beats=Math.ceil(end/4)*4;
  return {beats,lanes:p.tracks.map(t=>({name:t.name,muted:t.muted,solo:t.solo,notes:t.notes.map(n=>({x:n.start/beats*1000,width:n.duration/beats*1000,y:(127-n.pitch)/127*26}))}))};
}
// Deterministic motif variations, preserving source timing and not mutating the input.
export function melodyVariation(notes,root,mode,seed=1){
  const scale=scalePitches(root,mode);if(!Number.isSafeInteger(seed)||!notes.every(validateNote))throw Error('Invalid variation input');
  let state=seed>>>0;const random=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296};
  const result=notes.map((n,i)=>{const r=random(),index=scale.indexOf(nearest(n.pitch,scale)),offset=i===0||i===notes.length-1||r<.35?0:r<.675?1:-1;return {...n,pitch:scale[Math.max(0,Math.min(scale.length-1,index+offset))]}});
  if(result.length>=3&&result.every((n,i)=>n.pitch===notes[i].pitch)){const i=Math.floor(result.length/2),j=scale.indexOf(result[i].pitch);result[i].pitch=scale[j+1]??scale[j-1]}return result;
}
export function chords(notes,root,mode){
  const scale=scalePitches(root,mode);if(!notes.every(validateNote))throw Error('Invalid notes');
  const out=[],end=Math.max(0,...notes.map(n=>n.start+n.duration));
  for(let start=0;start<end&&start<=LIMITS.maxStart;start+=4){
    const phrase=notes.filter(n=>n.start<start+4&&n.start+n.duration>start);if(!phrase.length)continue;
    const at=Math.max(start,Math.min(...phrase.map(n=>n.start))),length=Math.min(4,Math.min(start+4,end)-at);if(length<LIMITS.minDuration)continue;
    // Choose the scale triad that covers the most overlapping melody duration.
    const choices=scale.filter(n=>n>=48&&n<=59).map(pitch=>{const i=scale.indexOf(pitch),triad=[pitch,scale[i+2],scale[i+4]];const pcs=triad.map(n=>n%12);let score=0;for(const n of phrase){const overlap=Math.min(start+4,n.start+n.duration)-Math.max(start,n.start);if(pcs.includes(nearest(n.pitch,scale)%12))score+=overlap*n.velocity}return {triad,score}}).sort((a,b)=>b.score-a.score||a.triad[0]-b.triad[0]);
    for(const pitch of choices[0].triad)out.push({pitch,start:at,duration:length,velocity:.55});
  }
  return out;
}
function trackChunk(data){const n=data.length;return [77,84,114,107,n>>>24,n>>>16&255,n>>>8&255,n&255,...data]}
export function arrangementMidi(p){
  const valid=validateArrangement(p),tracks=audibleTracks(valid);if(!tracks.length)throw Error('No audible notes to export');
  const tempo=Math.round(60000000/valid.bpm),conductor=trackChunk([0,255,81,3,tempo>>16&255,tempo>>8&255,tempo&255,0,255,47,0]);
  const count=tracks.length+1,bytes=[77,84,104,100,0,0,0,6,0,1,0,count,1,224,...conductor];
  for(let i=0;i<tracks.length;i++)bytes.push(...trackChunk(midiTrackData(tracks[i].notes,tracks[i].instrument,tracks[i].percussion?9:i,null,{volume:tracks[i].volume,pan:tracks[i].pan,automation:tracks[i].automation,percussion:tracks[i].percussion})));
  return Uint8Array.from(bytes);
}

export function drumPattern(beats=16,style='pop'){
  if(!Number.isFinite(beats)||beats<=0||beats>320||!['pop','house','hiphop'].includes(style))throw Error('Invalid rhythm settings');
  const end=Math.min(beats,256.5),notes=[];
  const add=(pitch,start,duration,velocity)=>{if(start>=end||start>LIMITS.maxStart)return;duration=Math.min(duration,end-start);const n={pitch,start,duration,velocity};if(validateNote(n))notes.push(n)};
  for(let bar=0;bar<end;bar+=4){
    for(const beat of (style==='house'?[0,1,2,3]:style==='hiphop'?[0,1.5,2.5]:[0,2]))add(36,bar+beat,.25,.9);
    for(const beat of [1,3])add(38,bar+beat,.25,.78);
    for(let i=0;i<8;i++)add(i%2===1&&style==='house'?46:42,bar+i*.5,.125,i%2===0?.5:.38);
  }
  return notes.sort((a,b)=>a.start-b.start||a.pitch-b.pitch);
}
