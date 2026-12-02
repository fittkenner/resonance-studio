import {transcribePitchFrames} from './music.mjs';
import {MAX_POINTS,PPQ,MAX_AUTOMATION_BEAT,validateAutomation} from './automation.mjs';
// Preserve note segmentation; estimate only small pitch deviations of voiced
// monophonic frames. Never fabricate missing pitch or extrapolate large bends.
// Compress to bounded project points with mandatory note boundaries.
export function compressPitchCurve(samples,{limit=MAX_POINTS,tolerance=.08,maxError=.35}={}){
  if(!Array.isArray(samples)||!Number.isInteger(limit)||limit<2||limit>MAX_POINTS||!Number.isFinite(tolerance)||tolerance<0||!Number.isFinite(maxError)||maxError<tolerance)throw Error('Invalid pitch compression settings');
  if(samples.length<2)return {points:[],reason:'No usable pitch expression'};
  for(let i=0;i<samples.length;i++){const p=samples[i];if(!p||!Number.isInteger(p.tick)||p.tick<0||p.tick>MAX_AUTOMATION_BEAT*PPQ||!Number.isFinite(p.value)||Math.abs(p.value)>2||(i&&p.tick<=samples[i-1].tick))throw Error('Invalid pitch curve samples')}
  const kept=new Set([0,samples.length-1,...samples.flatMap((p,i)=>p.anchor?[i]:[])]);
  if(kept.size>limit)return {points:[],reason:'Too many note boundaries to retain pitch expression safely'};
  function worst(){const indexes=[...kept].sort((a,b)=>a-b);let index=-1,error=0;for(let j=1;j<indexes.length;j++){const a=samples[indexes[j-1]],b=samples[indexes[j]];for(let i=indexes[j-1]+1;i<indexes[j];i++){const p=samples[i],predicted=a.value+(b.value-a.value)*(p.tick-a.tick)/(b.tick-a.tick),difference=Math.abs(p.value-predicted);if(difference>error){error=difference;index=i}}}return {index,error}}
  let result=worst();while(result.error>tolerance&&kept.size<limit&&result.index>=0){kept.add(result.index);result=worst()}
  if(result.error>maxError)return {points:[],reason:'Pitch expression is too complex for the bounded automation lane'};
  return {points:[...kept].sort((a,b)=>a-b).map(i=>({beat:samples[i].tick/PPQ,value:samples[i].value})),maxError:result.error};
}
export function transcribeExpressive(samples,rate,bpm=120){
  if(!(samples instanceof Float32Array)||rate!==16000||samples.length>60*rate)throw Error('Expressive transcription requires up to 60 seconds of 16 kHz mono PCM');
  const {notes,frames}=transcribePitchFrames(samples,rate,bpm),points=new Map();let frameIndex=0,expressive=false;
  const add=(beat,value,anchor=false)=>{const tick=Math.max(0,Math.min(MAX_AUTOMATION_BEAT*PPQ,Math.round(beat*PPQ)));const previous=points.get(tick);if(!previous?.anchor||anchor)points.set(tick,{tick,value,anchor})};
  for(const n of notes){const end=n.start+n.duration,observed=[];
    while(frameIndex<frames.length&&frames[frameIndex].beat<n.start)frameIndex++;
    while(frameIndex<frames.length&&frames[frameIndex].beat<end){const f=frames[frameIndex++];if(f.pitch!==null&&Math.abs(f.pitch-n.pitch)<=2)observed.push({beat:f.beat,value:Math.round((f.pitch-n.pitch)*1000)/1000})}
    if(observed.length<3||observed.filter(p=>Math.abs(p.value)>=.1).length<2){
      // Hold neutral throughout an in-tune note even if a later note is bent.
      add(n.start,0,true);if(end-n.start>2/PPQ)add(end-1/PPQ,0,true);add(end,0,true);continue;
    }
    expressive=true;
    // Explicit reset at note end prevents one note's deviation leaking into the next.
    add(n.start,observed[0].value,true);for(const p of observed)add(p.beat,p.value);
    if(end-n.start>2/PPQ)add(end-1/PPQ,observed.at(-1).value,true);add(end,0,true);
    // If the next unexpressive note starts later, the reset remains in effect.
  }
  if(!expressive)return {notes,automation:{},notice:'No reliable small pitch deviations detected.'};
  const compressed=compressPitchCurve([...points.values()].sort((a,b)=>a.tick-b.tick));
  if(!compressed.points.length)return {notes,automation:{},notice:compressed.reason+'. Notes retained without a pitch curve.'};
  const automation=validateAutomation({pitch:compressed.points});
  return {notes,automation,notice:`Captured ${compressed.points.length} approximate pitch points. Review bends against the original recording.`};
}
