// Track-wide MIDI-compatible automation. Points are in beats, at 480 PPQ.
// Pitch is channel-wide (+/- 2 semitones); expression multiplies static volume;
// pan is absolute. A lane with no points has no effect.
export const PPQ=480,MAX_AUTOMATION_BEAT=320,MAX_POINTS=128;
export const LANES=Object.freeze({pitch:Object.freeze({min:-2,max:2,initial:0,step:60}),expression:Object.freeze({min:0,max:1,initial:1,step:120}),pan:Object.freeze({min:-1,max:1,initial:0,step:120})});
const own=(o,k)=>Object.hasOwn(o,k),finite=Number.isFinite;
export function validateAutomation(value,{percussion=false}={}){
  if(value===undefined)return {};
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!own(LANES,k)))throw Error('Invalid track automation');
  const out={};
  for(const [key,points] of Object.entries(value)){
    const {min,max}=LANES[key];if(!Array.isArray(points)||points.length>MAX_POINTS||(percussion&&key==='pitch'&&points.length))throw Error('Invalid automation lane');
    let previous=-1;
    const copy=Array.from(points,p=>{if(!p||!finite(p.beat)||p.beat<0||p.beat>MAX_AUTOMATION_BEAT||!finite(p.value)||p.value<min||p.value>max)throw Error('Invalid automation point');const tick=Math.round(p.beat*PPQ);if(tick<=previous)throw Error('Automation points must be ordered and unique at MIDI tick resolution');previous=tick;return {beat:tick/PPQ,value:p.value}});
    if(copy.length)out[key]=copy;
  }
  return out;
}
export function valueAt(points,beat,fallback){
  if(!points?.length)return fallback;
  if(beat<=points[0].beat){const first=points[0];return first.beat===0?first.value:fallback+(first.value-fallback)*Math.max(0,beat)/first.beat}
  let lo=0,hi=points.length-1;if(beat>=points[hi].beat)return points[hi].value;
  while(hi-lo>1){const mid=(lo+hi)>>1;if(points[mid].beat<=beat)lo=mid;else hi=mid}
  const a=points[lo],b=points[hi];return a.value+(b.value-a.value)*(beat-a.beat)/(b.beat-a.beat);
}
export function laneFallback(key,track={}){if(!own(LANES,key))throw Error('Unknown automation lane');return key==='pan'?(track.pan??0):LANES[key].initial}
export function putPoint(automation,key,beat,value,options={}){
  if(!own(LANES,key)||!finite(beat)||beat<0||beat>MAX_AUTOMATION_BEAT)throw Error('Invalid automation point');
  const valid=validateAutomation(automation,options),tick=Math.round(beat*PPQ),points=(valid[key]??[]).filter(p=>Math.round(p.beat*PPQ)!==tick);
  points.push({beat:tick/PPQ,value});points.sort((a,b)=>a.beat-b.beat);
  return validateAutomation({...valid,[key]:points},options);
}
export function removePoint(automation,key,beat,options={}){
  if(!own(LANES,key)||!finite(beat))throw Error('Invalid automation point');const valid=validateAutomation(automation,options);
  return validateAutomation({...valid,[key]:(valid[key]??[]).filter(p=>Math.round(p.beat*PPQ)!==Math.round(beat*PPQ))},options);
}
export function shiftAutomation(automation,delta,track={}){
  if(!finite(delta)||Math.abs(delta)>256)throw Error('Invalid automation shift');
  const options={percussion:!!track.percussion},valid=validateAutomation(automation,options),out={};
  for(const [key,points] of Object.entries(valid)){
    const fallback=laneFallback(key,track),shifted=points.map(p=>({beat:p.beat+delta,value:p.value}));
    if(shifted.some(p=>p.beat>MAX_AUTOMATION_BEAT))throw Error('Automation shift exceeds timeline bounds');
    let next=shifted.filter(p=>p.beat>=0);
    if(delta<0&&(!next.length||next[0].beat>0))next.unshift({beat:0,value:valueAt(points,-delta,fallback)});
    if(delta>0&&points[0].beat>0)next.unshift({beat:delta,value:fallback});
    out[key]=next;
  }
  return validateAutomation(out,options);
}
// Bounded piecewise-linear approximation for Standard MIDI. Include exact knots
// and sample each 1/8 beat (pitch) or 1/4 beat (mixer). Duplicate values omitted.
export function automationMidiEvents(automation,channel,track={}){
  const valid=validateAutomation(automation,{percussion:!!track.percussion}),events=[];
  for(const [key,points] of Object.entries(valid)){
    const {step}=LANES[key],fallback=laneFallback(key,track),end=Math.round(points.at(-1).beat*PPQ),ticks=new Set([0,...points.map(p=>Math.round(p.beat*PPQ))]);
    for(let t=step;t<end;t+=step)ticks.add(t);
    let previous=null;
    for(const tick of [...ticks].sort((a,b)=>a-b)){
      const v=valueAt(points,tick/PPQ,fallback),value=key==='pitch'?Math.max(0,Math.min(16383,Math.round(8192+v/2*(v>=0?8191:8192)))):key==='expression'?Math.round(v*127):Math.round((v+1)*63.5);
      if(value===previous)continue;previous=value;
      events.push(key==='pitch'?[tick,0xe0|channel,value&127,value>>7]:[tick,0xb0|channel,key==='expression'?11:10,value]);
    }
  }
  return events;
}
// Schedule the same continuous lane over an AudioParam. Clip at end rather than
// scheduling nodes past their lifetime. The caller supplies a value conversion.
export function scheduleLane(param,points,{base,secondsPerBeat,start=0,end,fallback,convert=x=>x}={}){
  if(!points?.length)return;
  param.setValueAtTime(convert(valueAt(points,start,fallback)),base+start*secondsPerBeat);
  for(const p of points)if(p.beat>start&&p.beat<end)param.linearRampToValueAtTime(convert(p.value),base+p.beat*secondsPerBeat);
  if(end>start)param.linearRampToValueAtTime(convert(valueAt(points,end,fallback)),base+end*secondsPerBeat);
}
