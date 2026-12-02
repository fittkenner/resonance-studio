import test from 'node:test';
import assert from 'node:assert/strict';
import {Worker} from 'node:worker_threads';
import {runAudioJob} from './audio-job.mjs';
import {wavFile} from './music.mjs';
import {masterWav} from './mastering.mjs';
import {editSource} from './audio-edit.mjs';
function realWorker(){const native=new Worker(new URL('../test-support/audio-worker-node.mjs',import.meta.url)),adapter={postMessage:(...args)=>native.postMessage(...args),terminate:()=>native.terminate()};native.on('message',data=>adapter.onmessage?.({data}));native.on('error',error=>adapter.onerror?.(error));native.on('messageerror',error=>adapter.onmessageerror?.(error));return adapter}
test('actual worker transfers mastered bytes matching synchronous DSP',async()=>{
 const a=Float32Array.from({length:4410},(_,i)=>.2*Math.sin(i*.1)),bytes=wavFile([a,a],44100),settings={lowDb:3,normalize:true,reverb:.25};const expected=masterWav(bytes,settings),result=await runAudioJob({kind:'master',bytes,settings},{createWorker:realWorker,transfer:[bytes.buffer]});assert.equal(bytes.byteLength,0);assert.deepEqual(result.wav,expected);
});
test('actual worker returns edited audio and leaves source buffers available',async()=>{const a=Float32Array.of(.1,.2,.3),result=await runAudioJob({kind:'edit',channels:[a],settings:{start:1/44100,reverse:true}},{createWorker:realWorker});assert.equal(result.duration,2/44100);assert.equal(result.wav.length,48);assert.equal(a.length,3);assert.ok(a[2]>.29)});
test('actual worker rejects an invalid audio request',async()=>{await assert.rejects(runAudioJob({kind:'master',bytes:new Uint8Array(4)},{createWorker:realWorker}),/Invalid stereo WAV/)});
test('worker cancellation, timeout and malformed results terminate the worker once',async()=>{
 let terminated=0;const fake=()=>({postMessage(){},terminate(){terminated++}});const controller=new AbortController();const pending=runAudioJob({},{createWorker:fake,signal:controller.signal});controller.abort();await assert.rejects(pending,/cancelled/);assert.equal(terminated,1);await assert.rejects(runAudioJob({},{createWorker:fake,timeout:5}),/timed out/);assert.equal(terminated,2);
 const wrong=()=>({postMessage(){this.onmessage({data:{wav:123}})},terminate(){terminated++}});await assert.rejects(runAudioJob({},{createWorker:wrong}),/Invalid audio processing result/);assert.equal(terminated,3);
 await assert.rejects(runAudioJob({},{createWorker:()=>{throw Error('worker unavailable')}}),/worker unavailable/);assert.equal(terminated,3);
});

test('actual worker applies time and pitch edits identically to synchronous processing',async()=>{const a=Float32Array.from({length:22050},(_,i)=>.3*Math.sin(2*Math.PI*440*i/44100)),before=a.slice(),settings={timeScale:1.25,semitones:3,fadeIn:.02};const expected=editSource([a],settings),result=await runAudioJob({kind:'edit',channels:[a],settings},{createWorker:realWorker});assert.deepEqual(result,expected);assert.deepEqual(a,before)});
