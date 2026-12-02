// Repeatable zero-cost maximum-duration DSP stress checks on synthetic audio.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {masterWav} from '../studio/mastering.mjs';
import {editSource} from '../studio/audio-edit.mjs';
import {wavFile} from '../studio/music.mjs';
const rate=44100;
function stats(bytes){const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let peak=0,clipped=0;assert.equal(v.getUint32(4,true),bytes.length-8);assert.equal(v.getUint32(40,true),bytes.length-44);for(let i=44;i<bytes.length;i+=2){const n=Math.abs(v.getInt16(i,true));peak=Math.max(peak,n);if(n>=32767)clipped++}return {seconds:(bytes.length-44)/(rate*v.getUint16(22,true)*2),peak,clipped,bytes:bytes.length}}
const l=Float32Array.from({length:121*rate},(_,i)=>.65*Math.sin(i*2*Math.PI*180/rate)),r=Float32Array.from(l,v=>v*.5),wav=wavFile([l,r],rate);
let t=performance.now();const mastered=masterWav(wav,{normalize:true,fade:.5,lowCut:true,lowDb:12,midDb:12,highDb:12,compression:8,delay:.5,reverb:.5,delayMs:500}),masterStats=stats(mastered);
assert.equal(masterStats.seconds,121);assert.equal(masterStats.clipped,0);assert.ok(masterStats.peak>0&&masterStats.peak<=29206);console.log(JSON.stringify({case:'121-second master',elapsedMs:Math.round(performance.now()-t),...masterStats}));
t=performance.now();const edited=editSource([l.subarray(0,rate*48),r.subarray(0,rate*48)],{timeScale:1.25,semitones:5,fadeIn:.1,fadeOut:.1}),editStats=stats(edited.wav);
assert.equal(editStats.seconds,60);assert.equal(editStats.clipped,0);assert.ok(editStats.peak>0);console.log(JSON.stringify({case:'60-second time/pitch output',elapsedMs:Math.round(performance.now()-t),...editStats}));
