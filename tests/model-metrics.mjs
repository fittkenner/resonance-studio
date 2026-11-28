// Pitch/onset metrics on labeled fixtures; not a perceptual music-quality score.
// Notes are in seconds, and matches are one-to-one at exact MIDI pitch.
export function noteMetrics(reference,predicted,tolerance=.15){
  const groups=notes=>{const result=new Map();for(const n of notes){if(!Number.isInteger(n.pitch)||n.pitch<0||n.pitch>127||!Number.isFinite(n.start)||n.start<0||!Number.isFinite(n.duration)||n.duration<=0)throw Error('Invalid benchmark note');const list=result.get(n.pitch)||[];list.push(n);result.set(n.pitch,list)}for(const list of result.values())list.sort((a,b)=>a.start-b.start);return result};
  if(!Number.isFinite(tolerance)||tolerance<0)throw Error('Invalid onset tolerance');
  const a=groups(reference),b=groups(predicted);let matched=0,onsetError=0,durationError=0;
  for(const [pitch,refs] of a){const estimates=b.get(pitch)||[];let i=0,j=0;while(i<refs.length&&j<estimates.length){const r=refs[i],p=estimates[j],delta=p.start-r.start;if(delta < -tolerance)j++;else if(delta>tolerance)i++;else{matched++;onsetError+=Math.abs(delta);durationError+=Math.abs(p.duration-r.duration);i++;j++}}}
  const precision=predicted.length?matched/predicted.length:reference.length?0:1,recall=reference.length?matched/reference.length:predicted.length?0:1;
  return {reference:reference.length,predicted:predicted.length,matched,precision,recall,f1:precision+recall?2*precision*recall/(precision+recall):0,meanOnsetErrorMs:matched?1000*onsetError/matched:null,meanDurationErrorMs:matched?1000*durationError/matched:null};
}
export const inSeconds=(notes,bpm)=>notes.map(n=>({...n,start:n.start*60/bpm,duration:n.duration*60/bpm}));
