import {LIMITS,validateNote} from './music.mjs';
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const finite=Number.isFinite;
function checked(notes){if(!Array.isArray(notes)||!notes.length||notes.length>LIMITS.maxNotes||!notes.every(validateNote))throw Error('Invalid performance notes');return notes.map(n=>({...n}))}
function groups(notes){
 const sorted=notes.map((n,i)=>({n,i})).sort((a,b)=>a.n.start-b.n.start||a.i-b.i),out=[],previous=new Map();
 for(const item of sorted){let g=out.at(-1);if(!g||g.start!==item.n.start){g={start:item.n.start,items:[],lo:-Infinity,hi:Infinity};out.push(g)}g.items.push(item);
  const prior=previous.get(item.n.pitch);if(prior&&prior.g!==g){const gap=item.n.start-prior.n.start-prior.n.duration;if(gap>=-1e-9){const limit=Math.max(0,gap)/3;prior.g.hi=Math.min(prior.g.hi,limit);g.lo=Math.max(g.lo,-limit)}}previous.set(item.n.pitch,{n:item.n,g});
 }return out;
}
function rng(seed){if(!Number.isSafeInteger(seed)||seed<0||seed>2147483647)throw Error('Invalid performance seed');let state=seed>>>0;return()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296}}
function amount(value,min,max){if(!finite(value)||value<min||value>max)throw Error('Invalid performance settings');return value}
// Use original adjacent onsets to constrain moves. A third of each gap on
// either side guarantees no crossing even if both groups move toward each other.
function offsetGroup(g,i,list,delta){const before=list[i-1],after=list[i+1];const lo=Math.max(-g.start,g.lo,before?-(g.start-before.start)/3:-Infinity),hi=Math.min(LIMITS.maxStart-g.start,g.hi,after?(after.start-g.start)/3:Infinity);const at=clamp(g.start+clamp(delta,lo,hi),0,LIMITS.maxStart);for(const {n} of g.items)n.start=at}
// Off-grid, expressive timing is baked into ordinary MIDI notes, not hidden automation.
export function humanize(notes,{bpm=120,timingMs=15,velocityPercent=8,seed=1}={}){
 const out=checked(notes);amount(bpm,40,240);amount(timingMs,0,50);amount(velocityPercent,0,25);const random=rng(seed),list=groups(out);
 for(let i=0;i<list.length;i++){const g=list[i];offsetGroup(g,i,list,(random()*2-1)*timingMs*bpm/60000);const factor=1+(random()*2-1)*velocityPercent/100;for(const {n} of g.items)n.velocity=clamp(n.velocity*factor,Number.MIN_VALUE,1)}return out;
}
// Only straight-grid offbeats are delayed. Do not repeatedly swing notes that
// already left the grid. Chord onsets remain aligned. Off-grid recordings are
// left untouched rather than forced onto a rhythm.
export function swing(notes,{ratio=60,division=.5}={}){
 const out=checked(notes);amount(ratio,50,75);if(![.25,.5].includes(division))throw Error('Invalid swing grid');const list=groups(out);
 for(let i=0;i<list.length;i++){const g=list[i],index=Math.round(g.start/division);if(index%2===1&&Math.abs(g.start-index*division)<1e-6)offsetGroup(g,i,list,(ratio/100-.5)*division*2)}return out;
}
export function softQuantize(notes,{grid=.25,strength=50}={}){
 const out=checked(notes);if(![.0625,.125,.25,.5,1].includes(grid))throw Error('Invalid timing grid');amount(strength,0,100);
 for(const n of out)n.start=clamp(n.start+(Math.round(n.start/grid)*grid-n.start)*strength/100,0,LIMITS.maxStart);return out;
}
export function articulate(notes,{mode='staccato',percent=65}={}){
 const out=checked(notes);if(mode==='staccato'){amount(percent,25,100);return out.map(n=>({...n,duration:Math.max(LIMITS.minDuration,n.duration*percent/100)}))}
 if(mode!=='legato')throw Error('Invalid articulation');const sorted=out.slice().sort((a,b)=>a.start-b.start);
 // Independent voices must not be guessed from overlapping notes or chords.
 if(sorted.some((n,i)=>i>0&&n.start<sorted[i-1].start+sorted[i-1].duration-1e-9))throw Error('Legato requires a single, non-overlapping melody');
 for(let i=0;i<sorted.length-1;i++){const n=sorted[i],gap=sorted[i+1].start-n.start-n.duration;if(gap>0&&gap<=.5+1e-9)n.duration=Math.min(LIMITS.maxDuration,sorted[i+1].start-n.start)}return out;
}
// Shape the dynamics relative to the input velocity, preserving chord balance.
export function dynamics(notes,{mode='crescendo',depth=25}={}){
 const out=checked(notes);amount(depth,0,75);if(!['crescendo','decrescendo','accent'].includes(mode))throw Error('Invalid dynamics');const start=Math.min(...out.map(n=>n.start)),end=Math.max(...out.map(n=>n.start));
 for(const n of out){const t=end===start?1:(n.start-start)/(end-start);let weight=mode==='crescendo'?t:mode==='decrescendo'?1-t:Math.abs(n.start-Math.round(n.start))<.001?(Math.round(n.start)%4===0?1:.65):0;n.velocity=clamp(n.velocity*(1-depth/100*(1-weight)),Number.MIN_VALUE,1)}return out;
}
export function applyPerformance(notes,settings){if(!settings||typeof settings!=='object')throw Error('Invalid performance operation');switch(settings.operation){case 'humanize':return humanize(notes,settings);case 'swing':return swing(notes,settings);case 'quantize':return softQuantize(notes,settings);case 'staccato':return articulate(notes,{...settings,mode:'staccato'});case 'legato':return articulate(notes,{mode:'legato'});case 'crescendo':case 'decrescendo':case 'accent':return dynamics(notes,{...settings,mode:settings.operation});default:throw Error('Unknown performance operation')}}
