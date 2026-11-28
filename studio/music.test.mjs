import test from 'node:test';import assert from 'node:assert/strict';import {detectPitch,frequencyToMidi,transcribe,quantize,midiFile} from './music.mjs';
test('A4 reference',()=>assert.equal(frequencyToMidi(440),69));
test('pitch detection and silence',()=>{const rate=16000;const a=Float32Array.from({length:720},(_,i)=>.3*Math.sin(2*Math.PI*440*i/rate));assert.equal(detectPitch(a,rate),69);assert.equal(detectPitch(new Float32Array(720),rate),null)});
test('transcribe sustained tone',()=>{const rate=16000;const a=Float32Array.from({length:rate},(_,i)=>.3*Math.sin(2*Math.PI*220*i/rate));const notes=transcribe(a,rate);assert.equal(notes.length,1);assert.equal(notes[0].pitch,57)});
test('quantize preserves nonzero duration',()=>assert.deepEqual(quantize([{pitch:60,start:.13,duration:.01}]),[{pitch:60,start:.25,duration:.25}]));
test('MIDI header and ending',()=>{const a=midiFile([{pitch:60,start:0,duration:1,velocity:.8}]);assert.equal(String.fromCharCode(...a.slice(0,4)),'MThd');assert.deepEqual([...a.slice(-4)],[0,255,47,0])});
