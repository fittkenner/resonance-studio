import test from 'node:test';import assert from 'node:assert/strict';import {noteMetrics,inSeconds} from './model-metrics.mjs';
const n=(pitch,start,duration=.5)=>({pitch,start,duration});
test('transcription metrics penalize false positives, false negatives and octave errors without double matching',()=>{
  const ref=[n(60,0),n(64,1),n(67,2)],pred=[n(60,.05),n(60,.07),n(64,1.05),n(79,2)];const m=noteMetrics(ref,pred,.1);assert.equal(m.matched,2);assert.equal(m.precision,.5);assert.equal(m.recall,2/3);assert.ok(Math.abs(m.meanOnsetErrorMs-50)<1e-6);assert.ok(m.f1<.6);
});
test('same-pitch retriggers and simultaneous chords are matched independently',()=>{const ref=[n(60,0),n(60,.4),n(64,0)];assert.equal(noteMetrics(ref,[n(64,0),n(60,.4),n(60,0)]).f1,1);assert.equal(noteMetrics(ref,[]).f1,0);assert.equal(noteMetrics([],[]).f1,1);assert.equal(noteMetrics([],[n(60,0)]).f1,0);assert.deepEqual(inSeconds([n(60,2,1)],120),[n(60,1,.5)]);assert.throws(()=>noteMetrics([n(128,0)],[]));});
