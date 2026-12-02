import {GM_NAMES,isDrumPitch} from './instruments.mjs';
import {LIMITS,validateNote} from './music.mjs';
import {makeTrack,MAX_TRACKS,validateArrangement} from './arrangement.mjs';
export const MAX_MIDI_BYTES=1024*1024;
const ascii=(a,b,c)=>String.fromCharCode(...a.subarray(b,c));
const fail=message=>{throw Error(message)};
export function importMidi(input){
  const a=input instanceof Uint8Array?input:new Uint8Array(input);
  if(a.length<14||a.length>MAX_MIDI_BYTES)fail('Invalid MIDI file size');
  const v=new DataView(a.buffer,a.byteOffset,a.byteLength);
  if(ascii(a,0,4)!=='MThd'||v.getUint32(4)!==6)fail('Invalid MIDI header');
  const format=v.getUint16(8),trackCount=v.getUint16(10),ppq=v.getUint16(12);
  if(![0,1].includes(format)||trackCount<1||trackCount>64||(format===0&&trackCount!==1)||!ppq||(ppq&0x8000))fail('Only MIDI format 0/1 with PPQ timing is supported');
  let offset=14,events=[],names=[],warnings=new Set(),endTick=0;
  for(let track=0;track<trackCount;track++){
    if(offset+8>a.length||ascii(a,offset,offset+4)!=='MTrk')fail('Invalid MIDI track header');
    const end=offset+8+v.getUint32(offset+4);offset+=8;if(end>a.length)fail('Truncated MIDI track');
    let tick=0,running=0,finished=false,order=0;
    const byte=()=>{if(offset>=end)fail('Truncated MIDI event');return a[offset++]};
    function vlq(){let x=0;for(let i=0;i<4;i++){const b=byte();x=(x<<7)|(b&127);if(b<128)return x}fail('Invalid MIDI variable-length value')}
    const data=()=>{const b=byte();if(b>=128)fail('Invalid MIDI channel data');return b};
    while(offset<end){
      if(++order>100000||events.length>100000)fail('MIDI event limit reached');
      tick+=vlq();if(!Number.isSafeInteger(tick)||tick>ppq*4096)fail('MIDI timeline exceeds limits');
      const first=byte();let status=first;
      if(first<128){if(!running)fail('MIDI running status is missing');status=running;offset--}
      if(status===0xff){
        running=0;const type=byte(),length=vlq();if(offset+length>end)fail('Truncated MIDI meta event');
        if(type===0x2f){if(length!==0||offset!==end)fail('Invalid MIDI end-of-track');finished=true;break}
        if(type===0x51){if(length!==3)fail('Invalid MIDI tempo');const tempo=(a[offset]<<16)|(a[offset+1]<<8)|a[offset+2];if(!tempo)fail('Invalid MIDI tempo');events.push({tick,track,order,type:'tempo',tempo})}
        if(type===3&&!names[track])names[track]=new TextDecoder().decode(a.subarray(offset,offset+Math.min(length,200))).replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,45);
        if(type===0x58&&(length!==4||a[offset]!==4||a[offset+1]!==2))warnings.add('Non-4/4 meter is displayed on a 4/4 grid.');
        offset+=length;continue;
      }
      if(status===0xf0||status===0xf7){running=0;const length=vlq();if(offset+length>end)fail('Truncated MIDI SysEx');offset+=length;warnings.add('System-exclusive data is not imported.');continue}
      if(status<0x80||status>=0xf0)fail('Unsupported MIDI status');
      running=status;const command=status&0xf0,channel=status&15,b=data(),c=command===0xc0||command===0xd0?0:data();
      if([0x80,0x90,0xb0,0xc0].includes(command))events.push({tick,track,order,command,channel,b,c});
      else if(command===0xe0||command===0xa0||command===0xd0)warnings.add('Pitch bend and pressure automation are not imported.');
    }
    if(!finished)fail('MIDI track is missing end-of-track');offset=end;endTick=Math.max(endTick,tick);
  }
  if(offset!==a.length)fail('Unexpected data after MIDI tracks');
  events.sort((x,y)=>x.tick-y.tick||x.track-y.track||x.order-y.order);
  let micros=500000,tempoSet=false;
  for(const e of events.filter(x=>x.type==='tempo')){if(e.tick===0&&!tempoSet){micros=e.tempo;tempoSet=true}else if(e.tempo!==micros)fail('Variable-tempo MIDI is not supported; use a constant-tempo export')}
  const bpm=60000000/micros;if(bpm<40-1e-5||bpm>240+1e-5)fail('MIDI tempo must be between 40 and 240 BPM');
  const state=Array.from({length:16},()=>({program:0,volume:100,pan:64,sustain:false,held:[],active:new Map()}));
  const groups=new Map();let noteCount=0,attackCount=0;
  function finish(entry,tick){
    const n={pitch:entry.pitch,start:entry.start/ppq,duration:(tick-entry.start)/ppq,velocity:entry.velocity/127};
    if(n.duration<LIMITS.minDuration){n.duration=LIMITS.minDuration;warnings.add('Very short notes were lengthened to the editor minimum.')}
    if(!validateNote(n))fail('MIDI note exceeds editor timing limits');
    if(++noteCount>LIMITS.maxNotes)fail('MIDI exceeds the 4,000-note limit');entry.group.notes.push(n);
  }
  for(const e of events){
    if(e.type==='tempo')continue;const s=state[e.channel],drum=e.channel===9;
    if(e.command===0xc0){if(drum&&e.b!==0)warnings.add('Percussion kits use the standard GM drum kit.');s.program=e.b;continue}
    if(e.command===0xb0){
      if(e.b===64){const next=e.c>=64;if(s.sustain&&!next){for(const entry of s.held)finish(entry,e.tick);s.held=[]}s.sustain=next;continue}
      if(e.b===7||e.b===10){const key=e.b===7?'volume':'pan';if(e.tick>0&&s[key]!==e.c)warnings.add('Track volume/pan automation is reduced to static mixer settings.');s[key]=e.c;continue}
      if(e.b===0||e.b===32){if(e.c!==0&&!drum)warnings.add('Non-GM instrument banks use bank 0.');continue}
      if(e.c!==0)warnings.add('Other MIDI controller automation is not imported.');continue;
    }
    const on=e.command===0x90&&e.c>0;
    if(on){
      if(++attackCount>LIMITS.maxNotes)fail('MIDI exceeds the 4,000-note limit');
      if(drum&&!isDrumPitch(e.b))fail('Percussion note is outside the standard GM drum range (35-81)');
      if(e.tick/ppq>LIMITS.maxStart)fail('MIDI note starts beyond the editor timeline');
      const key=drum?'drums':`${e.track}:${e.channel}:${s.program}`;
      let group=groups.get(key);if(!group){if(groups.size>=MAX_TRACKS)fail('MIDI exceeds the eight-track limit');const name=drum?'GM Drums':(names[e.track]||GM_NAMES[s.program]);group={...makeTrack(name,drum?0:s.program,[]),sourceTrack:e.track,sourceChannel:e.channel,percussion:drum,volume:Math.min(1,s.volume/100),pan:s.pan<64?(s.pan-64)/64:(s.pan-64)/63};groups.set(key,group);if(s.volume>100)warnings.add('MIDI volume above 100 was limited to 100%.')}
      const list=s.active.get(e.b)??[];list.push({pitch:e.b,start:e.tick,velocity:e.c,group});s.active.set(e.b,list);
    }else{
      const list=s.active.get(e.b);if(!list?.length){warnings.add('Unmatched note-off events were ignored.');continue}const entry=list.shift();if(!list.length)s.active.delete(e.b);if(s.sustain&&!drum)s.held.push(entry);else finish(entry,e.tick);
    }
  }
  for(const s of state){if(s.active.size)fail('MIDI contains unterminated notes');if(s.held.length){for(const entry of s.held)finish(entry,endTick);warnings.add('Unreleased sustain pedal was closed at the track end.')}}
  const tracks=[...groups.values()].filter(t=>t.notes.length).sort((a,b)=>a.sourceTrack-b.sourceTrack||a.sourceChannel-b.sourceChannel).map(t=>({...t,notes:t.notes.sort((a,b)=>a.start-b.start||a.pitch-b.pitch)}));if(!tracks.length)fail('MIDI has no editable notes');
  return {project:validateArrangement({version:3,bpm:Math.max(40,Math.min(240,bpm)),active:0,tracks}),warnings:[...warnings]};
}
