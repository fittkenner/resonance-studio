import {LIMITS,PROGRAMS,validateProject,validateNote,midiTrackData} from './music.mjs';
export const MAX_TRACKS=8;
export const makeTrack=(name='Melody',instrument=0,notes=[])=>({name,instrument,notes,muted:false});
export function validateArrangement(p){
  if(p?.version===1){const old=validateProject(p);return {version:2,bpm:old.bpm,active:0,tracks:[makeTrack('Melody',old.instrument,old.notes)]}}
  if(!p||p.version!==2||!Number.isFinite(p.bpm)||p.bpm<40||p.bpm>240||!Array.isArray(p.tracks)||p.tracks.length<1||p.tracks.length>MAX_TRACKS||!Number.isInteger(p.active)||p.active<0||p.active>=p.tracks.length)throw Error('Invalid project');
  let total=0;
  const tracks=p.tracks.map(t=>{
    if(!t||typeof t.name!=='string'||!t.name.trim()||t.name.length>60||typeof t.muted!=='boolean'||!PROGRAMS.includes(t.instrument)||!Array.isArray(t.notes)||t.notes.length>LIMITS.maxNotes||!t.notes.every(validateNote))throw Error('Invalid project');
    total+=t.notes.length;if(total>LIMITS.maxNotes)throw Error('Project note limit reached');
    return {name:t.name.trim(),instrument:t.instrument,muted:t.muted,notes:t.notes.map(({pitch,start,duration,velocity})=>({pitch,start,duration,velocity}))};
  });
  return {version:2,bpm:p.bpm,active:p.active,tracks};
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
export const audibleTracks=p=>p.tracks.filter(t=>!t.muted&&t.notes.length);
function trackChunk(data){const n=data.length;return [77,84,114,107,n>>>24,n>>>16&255,n>>>8&255,n&255,...data]}
export function arrangementMidi(p){
  const valid=validateArrangement(p),tracks=audibleTracks(valid);if(!tracks.length)throw Error('No audible notes to export');
  const tempo=Math.round(60000000/valid.bpm),conductor=trackChunk([0,255,81,3,tempo>>16&255,tempo>>8&255,tempo&255,0,255,47,0]);
  const count=tracks.length+1,bytes=[77,84,104,100,0,0,0,6,0,1,0,count,1,224,...conductor];
  for(let i=0;i<tracks.length;i++)bytes.push(...trackChunk(midiTrackData(tracks[i].notes,tracks[i].instrument,i)));
  return Uint8Array.from(bytes);
}
