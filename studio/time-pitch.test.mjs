import test from 'node:test';
import assert from 'node:assert/strict';
import {timePitch} from './time-pitch.mjs';
import {editSource} from './audio-edit.mjs';
const RATE=44100,sine=(f=440,seconds=1)=>Float32Array.from({length:Math.round(RATE*seconds)},(_,i)=>.25*Math.sin(2*Math.PI*f*i/RATE));
function frequency(a){const start=Math.round(a.length*.25),end=Math.round(a.length*.75);let crossings=0;for(let i=start+1;i<end;i++)if(a[i-1]<=0&&a[i]>0)crossings++;return crossings*RATE/(end-start)}
function rms(a){return Math.sqrt(a.reduce((s,v)=>s+v*v,0)/a.length)}
test('independent time stretch and compression retain pitch and exact frame counts',()=>{
 const a=sine(),copy=a.slice();for(const ratio of [.5,.75,1.5,2]){const [b]=timePitch([a],ratio,0);assert.equal(b.length,Math.round(a.length*ratio));assert.ok(Math.abs(frequency(b)-440)<8,`ratio ${ratio}: ${frequency(b)}`);assert.ok(rms(b)>.12)}assert.deepEqual(a,copy);
});
test('pitch shift changes frequency without changing duration',()=>{
 const a=sine();for(const semi of [-12,-5,5,12]){const [b]=timePitch([a],1,semi),target=440*2**(semi/12);assert.equal(b.length,a.length);assert.ok(Math.abs(frequency(b)-target)<8,`pitch ${semi}: ${frequency(b)} expected ${target}`);assert.ok(rms(b)>.12)}
});
test('combined time and pitch edits keep stereo channels phase-aligned',()=>{
 const a=sine(220),r=Float32Array.from(a,x=>-x*.5),[l,b]=timePitch([a,r],1.25,5);assert.equal(l.length,55125);assert.ok(Math.abs(frequency(l)-220*2**(5/12))<8);assert.ok(l.every((x,i)=>Math.abs(x+2*b[i])<1e-6));
});
test('downsampling suppresses above-Nyquist pitch-shift aliases',()=>{
 const a=sine(18000),[b]=timePitch([a],1,12);assert.ok(rms(b.subarray(5000,-5000))<.02,`alias RMS ${rms(b)}`);
});
test('stretch preserves silence, validates bounds and rejects too-short edits',()=>{
 const a=new Float32Array(4410);assert.ok(timePitch([a],1.25,3)[0].every(x=>x===0));for(const [ratio,semi] of [[.49,0],[2.01,0],[1,13],[2,12],[.5,-12],[1,1.5]])assert.throws(()=>timePitch([a],ratio,semi),/Invalid|Combined/);assert.throws(()=>timePitch([new Float32Array(10)],1.5,0),/80 ms/);assert.throws(()=>timePitch([new Float32Array(RATE*40)],2,0),/60 seconds/);
});
test('source WAV processing applies gain and fades to transformed duration',()=>{const a=sine(),{wav,duration}=editSource([a],{timeScale:1.25,semitones:-3,fadeIn:.02,fadeOut:.02});assert.equal(duration,1.25);const v=new DataView(wav.buffer);assert.equal(v.getUint32(40,true),Math.round(RATE*1.25)*2);assert.equal(v.getInt16(44,true),0);assert.equal(v.getInt16(wav.length-2,true),0);});
