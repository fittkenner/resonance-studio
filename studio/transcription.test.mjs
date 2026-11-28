import test from 'node:test';
import assert from 'node:assert/strict';
import {transcribe} from './music.mjs';
const rate=16000;
function fixture(pitches,{duration=.45,rest=.15,vibrato=0,noise=0,harmonics=[1,.45,.2],detune=0}={}){
  const segment=Math.round((duration+rest)*rate), length=Math.round(duration*rate), out=new Float32Array(segment*pitches.length);
  let seed=1234;
  for(let j=0;j<pitches.length;j++){
    let phase=0;
    for(let i=0;i<length;i++){
      const t=i/rate,hz=440*2**((pitches[j]-69+(detune+vibrato*Math.sin(2*Math.PI*5*t))/100)/12);
      phase+=2*Math.PI*hz/rate;
      const sample=harmonics.reduce((s,h,k)=>s+h*Math.sin((k+1)*phase),0);
      const envelope=Math.max(0,Math.min(1,t/.02,(duration-t)/.03));
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      out[j*segment+i]=.15*sample*envelope+noise*(seed/4294967296*2-1);
    }
  }
  return out;
}
const melody=[57,60,64,67,64,60,57];
function checkMelody(pitches,settings={}){
  const bpm=120, duration=settings.duration??.45,rest=settings.rest??.15;
  const notes=transcribe(fixture(pitches,settings),rate,bpm);
  assert.deepEqual(notes.map(n=>n.pitch),pitches);
  for(let i=0;i<notes.length;i++){
    assert.ok(Math.abs(notes[i].start/2-i*(duration+rest))<=.065,`note ${i}: onset ${notes[i].start/2}`);
    assert.ok(Math.abs(notes[i].duration/2-duration)<=.085,`note ${i}: duration ${notes[i].duration/2}`);
  }
  return notes;
}
test('harmonic-rich synthetic melody retains notes and timing',()=>checkMelody(melody,{harmonics:[.15,1,.3]}));
test('detuned melody with low noise retains notes and timing',()=>checkMelody(melody,{detune:25,vibrato:25,noise:.02}));
test('moderate vibrato retains one note per sung phrase',()=>checkMelody(melody,{vibrato:45}));
test('strong vibrato does not fragment sustained notes',()=>{for(const vibrato of [65,80])checkMelody(melody,{vibrato})});
test('genuine adjacent semitone changes remain separate',()=>checkMelody([60,61,60,62,61,60],{duration:.21,rest:0}));
test('repeated notes separated by rests are not merged',()=>{const notes=checkMelody([60,60,60],{duration:.36,rest:.18,vibrato:65});for(let i=1;i<notes.length;i++)assert.ok(notes[i-1].start+notes[i-1].duration<notes[i].start)});
