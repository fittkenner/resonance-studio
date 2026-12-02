import test from 'node:test';
import assert from 'node:assert/strict';
import {masterWav,stemProject} from './mastering.mjs';
import {wavFile} from './music.mjs';
import {makeTrack} from './arrangement.mjs';
const samples=(amp=.2,frequency=440,n=4410)=>Float32Array.from({length:n},(_,i)=>amp*Math.sin(2*Math.PI*frequency*i/44100));
const wav=(a,b=a)=>wavFile([a,b],44100);
const pcm=b=>{const v=new DataView(b.buffer,b.byteOffset,b.byteLength);return Array.from({length:(b.length-44)/2},(_,i)=>v.getInt16(44+i*2,true))};
const peak=b=>Math.max(...pcm(b).map(Math.abs));
test('master bypass is byte-exact and never changes input',()=>{const b=wav(samples()),original=b.slice();assert.deepEqual(masterWav(b),original);masterWav(b,{normalize:true,fade:.02,lowCut:true});assert.deepEqual(b,original)});
test('master peak normalization targets -1 dBFS without clipping or stereo shift',()=>{const l=samples(.2),r=samples(.1);const b=masterWav(wav(l,r),{normalize:true});assert.ok(Math.abs(peak(b)-29205)<3);const x=pcm(b);const energy=c=>x.filter((_,i)=>i%2===c).reduce((s,y)=>s+y*y,0);assert.ok(Math.abs(energy(0)/energy(1)-4)<.01)});
test('master handles silence and fades short clips safely',()=>{const a=new Float32Array(32);assert.equal(peak(masterWav(wav(a),{normalize:true,lowCut:true,fade:.5})),0);const x=pcm(masterWav(wav(Float32Array.from({length:32},()=>.4)),{fade:.5}));assert.deepEqual(x.slice(0,2),[0,0]);assert.deepEqual(x.slice(-2),[0,0]);assert.ok(Math.max(...x)>0)});
test('master low cut removes DC without suppressing most 440Hz signal',()=>{const a=Float32Array.from({length:4410},()=>.4),b=samples(.2,440);const dc=pcm(masterWav(wav(a),{lowCut:true}));assert.ok(Math.abs(dc.at(-1))<3);assert.ok(peak(masterWav(wav(b),{lowCut:true}))>5000)});
test('master rejects truncated, mono, wrong-rate and invalid settings',()=>{const b=wav(samples());for(const x of [b.slice(0,-2),wavFile([samples()],44100),wavFile([samples(),samples()],16000)])assert.throws(()=>masterWav(x),/Invalid/);assert.throws(()=>masterWav(b,{fade:99}),/Invalid/);const bad=b.slice();bad[20]=3;assert.throws(()=>masterWav(bad),/Invalid/)});
test('stem isolates active track while retaining its notes, program and mix',()=>{const note={pitch:60,start:2,duration:1,velocity:.7},p={version:3,bpm:110,active:1,tracks:[{...makeTrack('Other',0,[note]),solo:true},{...makeTrack('Violin',40,[note]),muted:true,pan:-.3,volume:.7}]};const copy=structuredClone(p),s=stemProject(p);assert.equal(s.tracks.length,1);assert.equal(s.active,0);assert.equal(s.tracks[0].instrument,40);assert.equal(s.tracks[0].muted,false);assert.equal(s.tracks[0].solo,false);assert.equal(s.tracks[0].pan,-.3);assert.deepEqual(s.tracks[0].notes,[note]);assert.deepEqual(p,copy);p.tracks[1].volume=0;assert.throws(()=>stemProject(p),/audible/)});

function channelRms(bytes,channel=0,start=0,end=(bytes.length-44)/4){const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let sum=0;for(let i=start;i<end;i++)sum+=(v.getInt16(44+i*4+channel*2,true)/32768)**2;return Math.sqrt(sum/(end-start))}
test('three-band EQ emphasizes its intended frequency ranges',()=>{
  for(const [setting,frequency] of [['lowDb',70],['midDb',1200],['highDb',12000]]){
    const raw=wav(samples(.06,frequency,22050)),baseline=channelRms(raw,0,8820);
    assert.ok(channelRms(masterWav(raw,{[setting]:9}),0,8820)>baseline*2,setting);
    assert.ok(channelRms(masterWav(raw,{[setting]:-9}),0,8820)<baseline*.55,setting);
  }
  const high=wav(samples(.06,12000,22050));assert.ok(Math.abs(channelRms(masterWav(high,{lowDb:9}),0,8820)/channelRms(high,0,8820)-1)<.03);
});
test('stereo-linked compression reduces loud signals but leaves quiet ones unchanged',()=>{
  const quiet=wav(samples(.02,440,22050)),loud=wav(samples(.7,440,22050),samples(.35,440,22050));
  assert.ok(Math.abs(channelRms(masterWav(quiet,{compression:4}))/channelRms(quiet)-1)<.005);
  const compressed=masterWav(loud,{compression:4}),l=channelRms(compressed,0,8820),r=channelRms(compressed,1,8820);
  assert.ok(l<channelRms(loud,0,8820)*.55);assert.ok(Math.abs(l/r-2)<.005);
});
test('stereo delay places first and feedback echoes at the requested sample offsets',()=>{
  const l=new Float32Array(22050),r=new Float32Array(l.length);l[0]=.5;
  const b=masterWav(wav(l,r),{delay:.5,delayMs:100}),v=new DataView(b.buffer,b.byteOffset,b.byteLength);
  const at=(i,c)=>v.getInt16(44+i*4+c*2,true);assert.ok(at(0,0)>8000);assert.equal(at(4409,1),0);assert.ok(at(4410,1)>8000);assert.equal(at(4410,0),0);assert.ok(at(8820,0)>2800);assert.ok(at(8820,0)<3000);
});
test('room reverb creates a finite decaying stereo response without length extension',()=>{
  const l=new Float32Array(44100);l[0]=.5;const raw=wav(l,l),b=masterWav(raw,{reverb:.5});
  assert.equal(b.length,raw.length);assert.ok(channelRms(b,0,1000,4410)>0);assert.ok(channelRms(b,0,22050,44100)<channelRms(b,0,1000,4410));
  const v=new DataView(b.buffer);assert.notEqual(v.getInt16(44+Math.round(29.7*44.1)*4,true),v.getInt16(46+Math.round(29.7*44.1)*4,true));
});
test('all enabled effects preserve silence, length, nonzero output and safe sample peaks',()=>{
  const opts={lowDb:12,midDb:12,highDb:12,compression:8,delay:.5,delayMs:500,reverb:.5,lowCut:true,fade:.1,normalize:true};
  const silence=wav(new Float32Array(4410));assert.deepEqual(masterWav(silence,opts),silence);
  const raw=Buffer.from(wav(samples(.9,180,44100),samples(.8,6500,44100))),copy=Buffer.from(raw),finished=masterWav(raw,opts);assert.deepEqual(raw,copy);assert.equal(finished.length,raw.length);assert.ok(peak(finished)<=29206&&peak(finished)>1000);assert.deepEqual(pcm(finished).slice(-2),[0,0]);
});
test('invalid effect values cannot reach the audio processing loop',()=>{const raw=wav(samples());for(const settings of [{lowDb:NaN},{midDb:13},{highDb:'3'},{compression:3},{delay:.51},{delayMs:1000},{reverb:-.1},null])assert.throws(()=>masterWav(raw,settings),/Invalid mastering/)});
test('bypassed output does not alias caller memory, including a Buffer slice',()=>{const raw=Buffer.from(wav(samples())),input=Buffer.concat([Buffer.from([7]),raw,Buffer.from([9])]).subarray(1,-1);const out=masterWav(input);assert.deepEqual(Buffer.from(out),raw);out[44]^=255;assert.deepEqual(input,raw)});
