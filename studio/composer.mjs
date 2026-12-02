import {makeTrack,validateArrangement,MAX_TRACKS,chords,harmony} from './arrangement.mjs';
import {LIMITS,validateNote} from './music.mjs';

// Local deterministic accompaniment, not a trained generative model.
const STYLES=Object.freeze({
  cinematic:{label:'Cinematic',harmony:40,chords:48,bass:42,pattern:'sustain',rhythm:null},
  pop:{label:'Pop',harmony:4,chords:0,bass:33,pattern:'pulse',rhythm:'pop'},
  ambient:{label:'Ambient',harmony:73,chords:89,bass:38,pattern:'sustain',rhythm:null},
  house:{label:'House',harmony:81,chords:88,bass:38,pattern:'pulse',rhythm:'house'},
  hiphop:{label:'Hip-hop',harmony:10,chords:4,bass:38,pattern:'arp',rhythm:'hiphop'}
});
export const COMPOSER_STYLES=Object.freeze(Object.keys(STYLES));
const MODES={major:[0,2,4,5,7,9,11],minor:[0,2,3,5,7,8,10]};
const ordered=notes=>[...notes].sort((a,b)=>a.start-b.start||a.pitch-b.pitch);
function checkedNotes(notes){if(!Array.isArray(notes)||!notes.length||notes.length>LIMITS.maxNotes||!notes.every(validateNote))throw Error('Choose a track containing valid melody notes');return ordered(notes)}
// Duration-weighted scale fit with small tonic/cadence tie-breaks. Suggestions
// are ambiguous for short or chromatic phrases, and never alter the source.
export function suggestKey(notes){
  const ns=checkedNotes(notes),weights=Array(12).fill(0);
  for(const n of ns)weights[n.pitch%12]+=n.duration*(.5+.5*n.velocity);
  const total=weights.reduce((a,b)=>a+b,0),first=ns[0].pitch%12,last=ns.at(-1).pitch%12,rank=[];
  for(let root=0;root<12;root++)for(const mode of Object.keys(MODES)){
    const pcs=MODES[mode].map(p=>(root+p)%12),coverage=pcs.reduce((s,p)=>s+weights[p],0)/total;
    const score=coverage+.06*weights[root]/total+.03*weights[(root+7)%12]/total+.04*Number(last===root)+.01*Number(first===root);
    rank.push({root,mode,coverage,score});
  }
  rank.sort((a,b)=>b.score-a.score||a.root-b.root||a.mode.localeCompare(b.mode));
  return {...rank[0],margin:rank[0].score-rank[1].score,ambiguous:ns.length<4||rank[0].coverage<.8||rank[0].score-rank[1].score<.025};
}
function voicedChords(notes,root,mode){
  const grouped=new Map();
  for(const n of chords(notes,root,mode)){const key=n.start+':'+n.duration;if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(n)}
  let previous=null;
  return [...grouped.values()].map(group=>{
    const original=group.map(n=>n.pitch).sort((a,b)=>a-b),options=[];
    for(let inversion=0;inversion<3;inversion++)for(const shift of [-12,0,12]){
      const pitches=[...original.slice(inversion),...original.slice(0,inversion).map(p=>p+12)].map(p=>p+shift);
      if(pitches[0]<45||pitches.at(-1)>76)continue;
      const distance=previous?pitches.reduce((s,p,i)=>s+Math.abs(p-previous[i]),0):pitches.reduce((s,p)=>s+Math.abs(p-60),0);
      options.push({pitches,distance});
    }
    options.sort((a,b)=>a.distance-b.distance||a.pitches[0]-b.pitches[0]);
    const pitches=options[0]?.pitches??original;previous=pitches;
    const start=group[0].start,barEnd=Math.floor(start/4)*4+4;
    const phraseEnd=Math.max(start,...notes.filter(n=>n.start<barEnd&&n.start+n.duration>start).map(n=>Math.min(barEnd,n.start+n.duration)));
    return {start,duration:Math.min(group[0].duration,phraseEnd-start),root:original[0]%12,pitches};
  });
}
function addNote(out,pitch,start,duration,velocity){
  const n={pitch,start,duration,velocity};if(validateNote(n))out.push(n);
}
function accompaniment(groups,pattern){
  const out=[];
  for(const g of groups){
    if(pattern==='sustain'){for(const pitch of g.pitches)addNote(out,pitch,g.start,g.duration,.52);continue}
    const step=pattern==='arp'?.5:1;
    for(let t=0;t<g.duration;t+=step){
      const pitches=pattern==='arp'?[g.pitches[Math.floor(t/step)%3]]:g.pitches;
      for(const pitch of pitches)addNote(out,pitch,g.start+t,Math.min(g.duration-t,step*.75),.56);
    }
  }
  return out;
}
function bass(groups,pattern){const out=[];for(const g of groups){const pitch=36+g.root,step=pattern==='sustain'?g.duration:pattern==='arp'?.5:1;for(let t=0;t<g.duration;t+=step)addNote(out,pitch,g.start+t,Math.min(g.duration-t,step*.9),.62)}return out}
function rhythm(groups,style){
  const out=[];for(const g of groups){const beats=style==='house'?[0,1,2,3]:style==='hiphop'?[0,1.5,2.5]:[0,2];
    for(const b of beats)if(b<g.duration)addNote(out,36,g.start+b,Math.min(.25,g.duration-b),.85);
    for(const b of [1,3])if(b<g.duration)addNote(out,38,g.start+b,Math.min(.25,g.duration-b),.72);
    for(let b=0;b<g.duration;b+=.5)addNote(out,style==='house'&&b%1!==0?46:42,g.start+b,Math.min(.125,g.duration-b),b%1===0?.48:.35);
  }return out;
}
export function composeArrangement(input,{style='cinematic',root,mode}={}){
  const p=validateArrangement(input),preset=Object.hasOwn(STYLES,style)?STYLES[style]:null;
  if(!preset)throw Error('Unknown arrangement style');
  const source=p.tracks[p.active];if(source.percussion)throw Error('Select a melodic track first');
  const ns=checkedNotes(source.notes),key=root===undefined&&mode===undefined?suggestKey(ns):{root,mode};
  if(!Number.isInteger(key.root)||key.root<0||key.root>11||!Object.hasOwn(MODES,key.mode))throw Error('Invalid arrangement key');
  const groups=voicedChords(ns,key.root,key.mode);if(!groups.length)throw Error('Melody cannot be harmonized within the timeline');
  const created=[
    {...makeTrack(preset.label+' harmony',preset.harmony,harmony(ns,key.root,key.mode)),volume:.62,pan:-.18},
    {...makeTrack(preset.label+' chords',preset.chords,accompaniment(groups,preset.pattern)),volume:.68,pan:.18},
    {...makeTrack(preset.label+' bass',preset.bass,bass(groups,preset.pattern)),volume:.78}
  ];
  if(preset.rhythm&&!p.tracks.some(t=>t.percussion))created.push({...makeTrack(preset.label+' drums',0,rhythm(groups,preset.rhythm)),percussion:true,volume:.75});
  if(p.tracks.length+created.length>MAX_TRACKS)throw Error('Not enough free tracks for this arrangement');
  if(created.some(t=>!t.notes.length))throw Error('Arrangement has an empty part');
  return {project:validateArrangement({...p,tracks:[...p.tracks,...created]}),key,added:created.length,existingSolo:p.tracks.some(t=>t.solo&&!t.muted&&t.volume>0&&t.notes.length)};
}
