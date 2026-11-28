import {automationMidiEvents,validateAutomation} from './automation.mjs';
import {GM_PROGRAMS} from './instruments.mjs';
export const LIMITS = Object.freeze({maxNotes: 4000, maxStart: 256, maxDuration: 64, minDuration: 1/16});
export const PROGRAMS = GM_PROGRAMS;
export const frequencyToMidi = hz => 69 + 12 * Math.log2(hz / 440);
const finite = Number.isFinite;
export function validateNote(n) {
  return !!n && Number.isInteger(n.pitch) && n.pitch >= 0 && n.pitch <= 127 &&
    finite(n.start) && n.start >= 0 && n.start <= LIMITS.maxStart &&
    finite(n.duration) && n.duration >= LIMITS.minDuration && n.duration <= LIMITS.maxDuration &&
    finite(n.velocity) && n.velocity > 0 && n.velocity <= 1;
}
export function validateProject(p) {
  if (!p || p.version !== 1 || !finite(p.bpm) || p.bpm < 40 || p.bpm > 240 ||
      !PROGRAMS.includes(p.instrument) || !Array.isArray(p.notes) || p.notes.length > LIMITS.maxNotes ||
      !p.notes.every(validateNote)) throw new Error('Invalid project');
  return {version: 1, bpm: p.bpm, instrument: p.instrument,
    notes: p.notes.map(({pitch,start,duration,velocity}) => ({pitch,start,duration,velocity}))};
}
export function estimatePitch(frame, rate) {
  if (!finite(rate) || rate < 4000 || frame.length < 32) return null;
  const n = frame.length;
  let mean = 0;
  for (const v of frame) mean += v / n;
  const x = Float64Array.from(frame, v => v - mean);
  let energy = 0;
  for (const v of x) energy += v*v;
  if (!finite(energy) || Math.sqrt(energy/n) < .008) return null;
  const lo = Math.max(2, Math.floor(rate/1200));
  // Extend the useful low register to A1 (55 Hz) while retaining the 45 ms frame.
  const hi = Math.min(Math.ceil(rate/50), Math.floor(n/2));
  if (hi <= lo) return null;
  const scores = new Float64Array(hi+2);
  // Include neighbors beyond the permitted lag range for peak interpolation.
  for (let lag = lo-1; lag <= hi+1; lag++) {
    let a=0,b=0,c=0;
    for (let i=0; i<n-lag; i++) { a+=x[i]*x[i+lag]; b+=x[i]*x[i]; c+=x[i+lag]*x[i+lag]; }
    scores[lag]=a/Math.sqrt(b*c||1);
  }
  const peaks=[];
  for (let i=lo; i<=hi; i++) if (scores[i]>=scores[i-1] && scores[i]>=scores[i+1]) peaks.push(i);
  const best=Math.max(0,...peaks.map(i=>scores[i]));
  if (best<.75) return null;
  const lag=peaks.find(i=>scores[i]>=Math.max(.75,.9*best));
  const a=scores[lag-1], b=scores[lag], c=scores[lag+1];
  const denom=a-2*b+c;
  const offset=denom ? Math.max(-.5,Math.min(.5,.5*(a-c)/denom)) : 0;
  const pitch=frequencyToMidi(rate/(lag+offset)),nearest=Math.round(pitch);
  return nearest>=0 && nearest<=127 ? pitch : null;
}
export function detectPitch(frame,rate){const pitch=estimatePitch(frame,rate);return pitch===null?null:Math.round(pitch)}
// Suppress short, adjacent-pitch excursions within a continuous voiced phrase.
// A genuine sustained pitch change (three 30 ms frames) remains distinct.
// Never bridge an unvoiced interval; separated repeated notes must survive.
function stabilizeVibrato(frames) {
  const out=frames.slice();
  for(let begin=0;begin<out.length;){
    if(out[begin]===null){begin++;continue}
    let end=begin+1;
    while(end<out.length&&out[end]!==null)end++;
    const runs=[];
    for(let i=begin;i<end;){let j=i+1;while(j<end&&out[j]===out[i])j++;runs.push({start:i,end:j,pitch:out[i]});i=j}
    const stable=runs.filter(r=>r.end-r.start>=3);
    if(!stable.length){
      const pitches=out.slice(begin,end).sort((a,b)=>a-b);
      if(pitches.length>=3&&pitches.at(-1)-pitches[0]<=2)out.fill(pitches[Math.floor((pitches.length-1)/2)],begin,end);
    }else{
      for(let k=0;k<=stable.length;k++){
        const before=stable[k-1],after=stable[k];
        const lo=before?.end??begin,hi=after?.start??end;
        const target=before?.pitch??after?.pitch;
        if(lo<hi&&(!before||!after||before.pitch===after.pitch)&&out.slice(lo,hi).every(p=>Math.abs(p-target)<=1))out.fill(target,lo,hi);
      }
    }
    begin=end;
  }
  return out;
}
function pitchAnalysis(samples,rate,bpm) {
  if (!finite(bpm) || bpm<40 || bpm>240 || !finite(rate) || rate<4000) throw new Error('Invalid transcription settings');
  const hop=Math.round(rate*.03), size=Math.round(rate*.045), estimates=[];
  for(let i=0;i+size<=samples.length;i+=hop)estimates.push(estimatePitch(samples.subarray(i,i+size),rate));
  return {hop,size,estimates};
}
function notesFromAnalysis(samples,rate,bpm,{hop,estimates}){
  const notes=[],frames=estimates.map(p=>p===null?null:Math.round(p));
  // Suppress isolated pitch glitches without bridging silence.
  const pitches=stabilizeVibrato(frames.map((p,i)=>p!==null && i>0 && i<frames.length-1 && frames[i-1]!==null && frames[i-1]===frames[i+1] ? frames[i-1] : p));
  let pitch=null,start=0;
  function finish(end) {
    if (pitch===null || end-start<.09) return;
    let at=start*bpm/60, remaining=(end-start)*bpm/60;
    while (remaining>=LIMITS.minDuration && at<=LIMITS.maxStart && notes.length<LIMITS.maxNotes) {
      const duration=Math.min(remaining,LIMITS.maxDuration);
      notes.push({pitch,start:at,duration,velocity:.75}); at+=duration;remaining-=duration;
    }
  }
  for (let i=0;i<pitches.length;i++) {
    const p=pitches[i];
    if (p!==pitch) { const t=i*hop/rate;finish(t);pitch=p;start=t; }
  }
  finish(samples.length/rate);
  return notes;
}
export function transcribe(samples,rate,bpm=120){return notesFromAnalysis(samples,rate,bpm,pitchAnalysis(samples,rate,bpm))}
export function transcribePitchFrames(samples,rate,bpm=120){const analysis=pitchAnalysis(samples,rate,bpm);return {notes:notesFromAnalysis(samples,rate,bpm,analysis),frames:analysis.estimates.map((pitch,i)=>({beat:(i*analysis.hop+analysis.size/2)/rate*bpm/60,pitch}))}}
export function quantize(notes,step=.25) {
  if (!finite(step) || step<LIMITS.minDuration || step>4) throw new Error('Invalid quantize grid');
  return notes.map(n=>({...n,start:Math.min(LIMITS.maxStart,Math.round(n.start/step)*step),duration:Math.min(LIMITS.maxDuration,Math.max(step,Math.round(n.duration/step)*step))}));
}
export function moveNote(note,deltaPitch,deltaBeat) {
  return {...note,pitch:Math.max(0,Math.min(127,note.pitch+deltaPitch)),start:Math.max(0,Math.min(LIMITS.maxStart,note.start+deltaBeat))};
}
export function resizeNote(note,deltaBeat) {
  if(!validateNote(note)||!finite(deltaBeat))throw Error('Invalid note resize');
  return {...note,duration:Math.max(LIMITS.minDuration,Math.min(LIMITS.maxDuration,note.duration+deltaBeat))};
}
export function hitNote(notes,pitch,beat) {
  for (let i=notes.length-1;i>=0;i--) if (notes[i].pitch===pitch && beat>=notes[i].start && beat<notes[i].start+notes[i].duration) return i;
  return -1;
}
export function midiTrackData(notes,program=0,channel=0,bpm=null,mix=null) {
  validateProject({version:1,bpm:bpm??120,instrument:program,notes});
  if(!Number.isInteger(channel)||channel<0||channel>15)throw Error('Invalid MIDI channel');
  const events=[];
  // A single MIDI channel cannot distinguish overlapping instances of one pitch.
  // Merge overlapping same-pitch intervals, but retain adjacent retriggers.
  const sorted=notes.map(n=>({pitch:n.pitch,start:Math.round(n.start*480),end:Math.round(n.start*480)+Math.max(1,Math.round(n.duration*480)),velocity:Math.max(1,Math.round(n.velocity*127))})).sort((a,b)=>a.pitch-b.pitch||a.start-b.start);
  const merged=[];
  for (const n of sorted) {const last=merged.at(-1);if(last&&last.pitch===n.pitch&&n.start<last.end){last.end=Math.max(last.end,n.end);last.velocity=Math.max(last.velocity,n.velocity)}else merged.push(n)}
  for (const n of merged) events.push([n.start,0x90|channel,n.pitch,n.velocity],[n.end,0x80|channel,n.pitch,0]);
  const automation=validateAutomation(mix?.automation,{percussion:!!mix?.percussion});
  events.push(...automationMidiEvents(automation,channel,mix??{}));
  const order=e=>(e[1]&0xf0)===0x80?0:(e[1]&0xf0)===0x90?2:1;
  events.sort((a,b)=>a[0]-b[0]||order(a)-order(b)||a[1]-b[1]);
  const track=[];if(bpm!==null){const tempo=Math.round(60000000/bpm);track.push(0,255,81,3,tempo>>16&255,tempo>>8&255,tempo&255)}track.push(0,192|channel,program);if(mix){if(!finite(mix.volume)||mix.volume<0||mix.volume>1||!finite(mix.pan)||mix.pan< -1||mix.pan>1)throw Error('Invalid MIDI mixer');track.push(0,176|channel,7,Math.round(100*mix.volume),0,176|channel,10,Math.round((mix.pan+1)*63.5))}if(automation.pitch){for(const [cc,value] of [[101,0],[100,0],[6,2],[38,0],[101,127],[100,127]])track.push(0,176|channel,cc,value)}let last=0;
  function vlq(x){const a=[x&127];while((x>>=7)>0)a.unshift((x&127)|128);return a}
  for(const [t,...data] of events){track.push(...vlq(t-last),...data);last=t}track.push(0,255,47,0);
  return track;
}
export function midiFile(notes,bpm=120,program=0){
  const track=midiTrackData(notes,program,0,bpm),l=track.length;return Uint8Array.from([77,84,104,100,0,0,0,6,0,0,0,1,1,224,77,84,114,107,l>>>24,l>>>16&255,l>>>8&255,l&255,...track]);
}
export function wavFile(channels,rate) {
  if (!Array.isArray(channels)||channels.length<1||channels.length>2||!Number.isInteger(rate)||rate<8000||rate>192000||!channels[0]?.length||!channels.every(c=>c.length===channels[0].length)) throw new Error('Invalid WAV audio');
  const count=channels.length, frames=channels[0].length, size=frames*count*2;
  const buf=new ArrayBuffer(44+size),v=new DataView(buf);
  const str=(at,s)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i))};
  str(0,'RIFF');v.setUint32(4,36+size,true);str(8,'WAVE');str(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,count,true);v.setUint32(24,rate,true);v.setUint32(28,rate*count*2,true);v.setUint16(32,count*2,true);v.setUint16(34,16,true);str(36,'data');v.setUint32(40,size,true);
  for(let i=0;i<frames;i++)for(let c=0;c<count;c++){const x=Math.max(-1,Math.min(1,Number(channels[c][i])||0));v.setInt16(44+2*(i*count+c),Math.round(x*(x<0?32768:32767)),true)}
  return new Uint8Array(buf);
}

export function peakLimit(channels,ceiling=.95){
  if(!Array.isArray(channels)||!channels.length||!finite(ceiling)||ceiling<=0||ceiling>1)throw Error('Invalid PCM peak limit');
  let peak=0;for(const c of channels)for(const x of c){if(!finite(x))throw Error('Invalid PCM sample');peak=Math.max(peak,Math.abs(x))}
  const gain=peak>ceiling?ceiling/peak:1;
  return channels.map(c=>Float32Array.from(c,x=>x*gain));
}
