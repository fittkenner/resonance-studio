import test from 'node:test';
import assert from 'node:assert/strict';
import {waveformPeaks,editSource} from './audio-edit.mjs';
const rate=44100,read=(b,i,c=0,n=1)=>new DataView(b.buffer,b.byteOffset,b.byteLength).getInt16(44+(i*n+c)*2,true);
test('waveform captures transients in both channels and handles very short input',()=>{
 const l=Float32Array.of(0,.5,0,0),r=Float32Array.of(0,-.75,.25,0);assert.deepEqual(waveformPeaks([l,r],2),[[-.75,.5],[0,.25]]);assert.deepEqual(waveformPeaks([Float32Array.of(.5)],240),[[.5,.5]]);
});
test('sample-accurate trim and reverse preserve the original stereo samples',()=>{
 const l=Float32Array.of(.125,.25,.5,-.25),r=Float32Array.of(-.125,-.25,-.5,.25),copy=[l.slice(),r.slice()];
 const result=editSource([l,r],{start:1/rate,end:3/rate,reverse:true});assert.equal(result.duration,2/rate);assert.equal(result.wav.length,52);assert.ok(Math.abs(read(result.wav,0,0,2)-16384)<=1);assert.equal(read(result.wav,0,1,2),-16384);assert.ok(Math.abs(read(result.wav,1,0,2)-8192)<=1);assert.deepEqual([l,r],copy);
});
test('fades apply after reverse and safely meet in short selections',()=>{
 const a=Float32Array.from({length:101},()=>.5),{wav}=editSource([a],{fadeIn:100/rate,fadeOut:100/rate,reverse:true});assert.equal(read(wav,0),0);assert.equal(read(wav,100),0);assert.ok(Math.abs(read(wav,50)-8192)<=1);
});
test('gain is linked across both channels and clipping is prevented',()=>{
 const a=Float32Array.of(.9,-.9),b=Float32Array.of(.45,-.45),{wav,safetyGain}=editSource([a,b],{gainDb:12});assert.ok(safetyGain<1);assert.ok(Math.abs(read(wav,0,0,2)-.98*32767)<2);assert.ok(Math.abs(read(wav,0,0,2)/read(wav,0,1,2)-2)<.001);
});
test('source validation rejects invalid data, empty ranges and unsafe parameters',()=>{
 const x=Float32Array.of(.2,.3);for(const settings of [{start:-1},{end:1},{start:1/rate,end:1/rate},{start:0,end:.01/rate},{gainDb:99},{fadeOut:Infinity},{reverse:1},null])assert.throws(()=>editSource([x],settings),/Invalid|short/);
 assert.throws(()=>editSource([x,Float32Array.of(0)]),/Invalid source/);assert.throws(()=>editSource([Float32Array.of(NaN)]),/Invalid source sample/);assert.throws(()=>waveformPeaks([Float32Array.of(Infinity)]),/Invalid source sample/);assert.throws(()=>waveformPeaks([x],0),/Invalid waveform/);
});
