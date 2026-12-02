// Deterministic labeled fixtures for comparing DSP and the actual neural model.
// Synthetic voice-like samples and SoundFont renders are not human recordings.
import test from 'node:test';
import assert from 'node:assert/strict';
import {transcribe,wavFile,validateNote} from '../studio/music.mjs';
import {makeTrack} from '../studio/arrangement.mjs';
import {prepareRender,sampledEngine} from '../backend/sampled.mjs';
import {prepareAudio,pitchEngine} from '../backend/pitch.mjs';
import {noteMetrics,inSeconds} from './model-metrics.mjs';
const rate=16000,bpm=120;
const melody=[57,60,64,67,64,60,57].map((pitch,i)=>({pitch,start:i*.6,duration:.45}));
const chord=[60,64,67,72].map(pitch=>({pitch,start:.2,duration:.9}));
const freq=p=>440*2**((p-69)/12);
function synthesize(notes,{vibrato=0,noise=0}={}){
  const data=new Float32Array(Math.ceil((Math.max(...notes.map(n=>n.start+n.duration))+.3)*rate));let rng=12345;
  for(const n of notes){let phase=0;for(let i=0;i<Math.round(n.duration*rate);i++){
    const t=i/rate;phase+=2*Math.PI*freq(n.pitch+vibrato*Math.sin(2*Math.PI*5*t)/100)/rate;
    const env=Math.max(0,Math.min(1,t/.02,(n.duration-t)/.035));data[Math.round(n.start*rate)+i]+=.12*(Math.sin(phase)+.5*Math.sin(2*phase)+.2*Math.sin(3*phase))*env;
  }}
  for(let i=0;i<data.length;i++){rng=(Math.imul(rng,1664525)+1013904223)>>>0;data[i]+=noise*(rng/4294967296*2-1)}
  return data;
}
// Windowed-sinc resampling with a low-pass cutoff before downsampling.
function sampledMono(wav){
  assert.equal(wav.toString('ascii',36,40),'data');assert.equal(wav.readUInt16LE(22),2);assert.equal(wav.readUInt32LE(24),44100);
  const frames=(wav.length-44)/4,src=new Float32Array(frames);for(let i=0;i<frames;i++)src[i]=(wav.readInt16LE(44+i*4)+wav.readInt16LE(46+i*4))/65536;
  const ratio=44100/rate,cutoff=rate/44100*.93,out=new Float32Array(Math.floor(frames/ratio)),radius=24;
  for(let i=0;i<out.length;i++){const position=i*ratio,center=Math.floor(position);let sum=0,weight=0;for(let k=center-radius+1;k<=center+radius;k++){if(k<0||k>=frames)continue;const d=k-position;if(Math.abs(d)>=radius)continue;const x=Math.PI*d*cutoff;const w=cutoff*(Math.abs(x)<1e-9?1:Math.sin(x)/x)*(.5+.5*Math.cos(Math.PI*d/radius));sum+=src[k]*w;weight+=w}out[i]=sum/(weight||1)}return out;
}
function report(reference,notes,ms){assert.ok(notes.every(validateNote));return {...noteMetrics(reference,inSeconds(notes,bpm),.2),elapsedMs:Math.round(ms)}}
async function neuralReport(engine,reference,samples,options={}){const start=performance.now(),notes=await engine.predict(prepareAudio(Buffer.from(wavFile([samples],rate)),bpm,options));return report(reference,notes,performance.now()-start)}
function dspReport(reference,samples){const start=performance.now(),notes=transcribe(samples,rate,bpm);return report(reference,notes,performance.now()-start)}

test('labeled synthetic vibrato and noise benchmark retains melody with fast DSP',t=>{const samples=synthesize(melody,{vibrato:65,noise:.012});const m=dspReport(melody,samples);t.diagnostic(JSON.stringify({fixture:'synthetic voice-like vibrato',dsp:m}));assert.equal(m.recall,1);assert.equal(m.precision,1)});
const python=process.env.RESONANCE_TEST_ML_PYTHON,font=process.env.RESONANCE_TEST_SOUNDFONT;
test('real Basic Pitch characterization compares vibrato and polyphonic chords to known notes',{skip:!python,timeout:300000},async t=>{
  const engine=pitchEngine({mlPython:python});t.after(()=>engine.close());assert.equal(await engine.available(),true);
  for(const [label,reference,samples] of [['synthetic vibrato melody',melody,synthesize(melody,{vibrato:65,noise:.012})],['synthetic piano-range chord',chord,synthesize(chord)]]){
    const neural=await neuralReport(engine,reference,samples),dsp=dspReport(reference,samples);t.diagnostic(JSON.stringify({fixture:label,neural,dsp}));assert.ok(neural.predicted>0,'model must return valid notes for audible fixture');
    for(const profile of ['clean','sensitive']){const tuned=await neuralReport(engine,reference,samples,{profile});t.diagnostic(JSON.stringify({fixture:label,profile,neural:tuned}));}
  }
});
const instruments=[['piano',0,melody],['violin',40,melody],['flute',73,melody],['bass',33,melody.map(n=>({...n,pitch:n.pitch-24}))],['piano chord',0,chord]];
async function instrumentFixture(engine,program,reference){const p={version:3,bpm,active:0,tracks:[makeTrack('Benchmark',program,reference.map(n=>({pitch:n.pitch,start:n.start*bpm/60,duration:n.duration*bpm/60,velocity:.78})))]};return sampledMono(await engine.render(prepareRender(p)))}
test('real SoundFont fixtures produce finite, audible 16 kHz benchmark audio',{skip:!font,timeout:120000},async t=>{
  const engine=sampledEngine({soundfont:font});assert.equal(await engine.available(),true);for(const [name,program,reference] of instruments){const samples=await instrumentFixture(engine,program,reference);let sum=0;for(const x of samples){assert.ok(Number.isFinite(x));sum+=x*x}assert.ok(sum/samples.length>1e-7);const dsp=dspReport(reference,samples);t.diagnostic(JSON.stringify({fixture:name,dsp}));if(name!=='piano chord'){assert.equal(dsp.recall,1,`Missed notes in ${name}`);assert.equal(dsp.precision,1,`Extra notes in ${name}`)}}
});
test('actual Basic Pitch on sampled piano, violin, flute, bass and piano chords',{skip:!(python&&font),timeout:600000},async t=>{
  const sound=sampledEngine({soundfont:font}),neural=pitchEngine({mlPython:python});t.after(()=>neural.close());assert.equal(await sound.available(),true);assert.equal(await neural.available(),true);
  for(const [name,program,reference] of instruments){const samples=await instrumentFixture(sound,program,reference),m=await neuralReport(neural,reference,samples);t.diagnostic(JSON.stringify({fixture:name,neural:m,dsp:dspReport(reference,samples)}));assert.ok(m.predicted>0,'model must produce notes from audible sampled instrument');}
});
