import test from 'node:test';
import assert from 'node:assert/strict';
import {importMidi} from './midi-import.mjs';
import {makeTrack,validateArrangement,arrangementMidi,drumPattern} from './arrangement.mjs';
import {isDrumPitch,drumName} from './instruments.mjs';
const note=(pitch,start=0,duration=1,velocity=.8)=>({pitch,start,duration,velocity});
const project=(tracks)=>({version:3,bpm:120,active:0,tracks});
const kit=notes=>({...makeTrack('Drums',0,notes),percussion:true});
const midi=(events,division=480,format=0)=>Uint8Array.from([77,84,104,100,0,0,0,6,0,format,0,1,division>>8,division&255,77,84,114,107,events.length>>>24,events.length>>>16&255,events.length>>>8&255,events.length&255,...events]);
const end=[0,255,47,0];
test('MIDI format 0: running status, velocity zero release, program, tempo and rests',()=>{
 const data=midi([0,255,81,3,7,161,32,0,192,40,0,144,60,100,0x83,0x60,60,0,0,144,64,80,0x83,0x60,128,64,0,...end]);
 const {project:p,warnings}=importMidi(data);assert.equal(p.bpm,120);assert.equal(p.tracks[0].instrument,40);assert.deepEqual(p.tracks[0].notes,[note(60,0,1,100/127),note(64,1,1,80/127)]);assert.deepEqual(warnings,[]);
});
test('format 1 round trip preserves tracks, percussion, mixer, pitch, time and velocity quantization',()=>{
 const original=project([{...makeTrack('Lead',40,[note(60,.5,.75)]),volume:.7,pan:-1},makeTrack('Bass',33,[note(36,1,2)]),kit([note(36,0,.25),note(42,.5,.125)])]);
 const {project:p}=importMidi(arrangementMidi(original));assert.equal(p.bpm,120);assert.equal(p.tracks.length,3);
 for(const [i,t] of p.tracks.entries()){const o=original.tracks[i];assert.equal(t.instrument,o.instrument);assert.equal(t.percussion,o.percussion);assert.equal(t.volume,o.volume);assert.equal(t.pan,o.pan);assert.equal(t.notes.length,o.notes.length);for(const [j,n] of t.notes.entries()){assert.deepEqual(n,{...o.notes[j],velocity:Math.round(o.notes[j].velocity*127)/127})}}
});
test('sustain pedal extends duration until release',()=>{const {project:p}=importMidi(midi([0,144,60,100,0,176,64,127,0x83,0x60,128,60,0,0x83,0x60,176,64,0,...end]));assert.equal(p.tracks[0].notes[0].duration,2)});
test('malformed, unsupported and truncated MIDI fail before project replacement',()=>{
 for(const data of [new Uint8Array(13),midi([0,144,60,100,...end]),midi([0,60,100,...end]),midi(end,0x8000),midi(end,480,2),midi([0,153,12,100,10,137,12,0,...end]),midi([0,255,81,3,7,161,32,1,255,81,3,8,0,0,...end])])assert.throws(()=>importMidi(data));
 const valid=midi([0,144,60,100,10,128,60,0,...end]);assert.throws(()=>importMidi(valid.slice(0,-1)),/Truncated/);assert.throws(()=>importMidi(new Uint8Array(1024*1024+1)),/size/);
});
test('reject too many simultaneous pending attacks',()=>{const events=Array.from({length:4001},()=>[0,144,60,100]).flat();assert.throws(()=>importMidi(midi([...events,...end])),/4,000/)});
test('unsupported automation and short notes are reported',()=>{const r=importMidi(midi([0,224,0,64,0,144,60,100,1,128,60,0,...end]));assert.equal(r.project.tracks[0].notes[0].duration,.0625);assert.equal(r.warnings.length,2)});
test('all rhythm styles generate valid bounded standard GM percussion notes',()=>{for(const style of ['pop','house','hiphop']){for(const length of [.125,4,16,320]){const notes=drumPattern(length,style);assert.ok(notes.length);assert.ok(notes.every(n=>isDrumPitch(n.pitch)&&n.start+n.duration<=length+1e-9));validateArrangement(project([kit(notes)]))}}assert.equal(drumName(36),'Bass Drum');assert.throws(()=>drumPattern(321));assert.throws(()=>drumPattern(4,'invalid'));assert.notDeepEqual(drumPattern(4,'house'),drumPattern(4,'pop'))});
test('project rejects multiple kits, invalid percussion pitch and nonboolean percussion',()=>{for(const tracks of [[kit([note(36)]),kit([note(38)])],[kit([note(34)])],[{...kit([note(36)]),instrument:40}],[{...kit([note(36)]),percussion:null}]])assert.throws(()=>validateArrangement(project(tracks)),/percussion/)});
