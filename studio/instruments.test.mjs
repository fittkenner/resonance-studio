import test from 'node:test';
import assert from 'node:assert/strict';
import {GM_NAMES,GM_PROGRAMS,GM_FAMILIES,previewWave} from './instruments.mjs';
import {validateProject,midiFile} from './music.mjs';
import {makeTrack,validateArrangement,arrangementMidi} from './arrangement.mjs';
const note={pitch:60,start:0,duration:1,velocity:.8};
test('complete 128-program GM catalog, with sixteen groups',()=>{
  assert.equal(GM_NAMES.length,128);assert.equal(new Set(GM_NAMES).size,128);assert.equal(GM_FAMILIES.length,16);
  assert.equal(GM_NAMES[0],'Acoustic Grand Piano');assert.equal(GM_NAMES[40],'Violin');assert.equal(GM_NAMES[73],'Flute');
  for(let i=0;i<128;i++){assert.equal(GM_PROGRAMS[i],i);assert.ok(['sine','square','triangle','sawtooth'].includes(previewWave(i)))}
  for(const invalid of [-1,128,1.5,NaN,'0'])assert.throws(()=>previewWave(invalid));
});
test('every instrument program survives project validation and both MIDI formats',()=>{
  for(const instrument of GM_PROGRAMS){const p=validateProject({version:1,bpm:120,instrument,notes:[note]});assert.equal(p.instrument,instrument);
    const a=validateArrangement({version:2,bpm:120,active:0,tracks:[makeTrack('Instrument',instrument,[note])]});
    const m=arrangementMidi(a),offset=14+8+11;assert.deepEqual([...m.slice(offset,offset+4)],[77,84,114,107]);
    assert.deepEqual([...m.slice(offset+8,offset+11)],[0,192,instrument]);
    assert.deepEqual([...midiFile([note],120,instrument).slice(29,32)],[0,192,instrument]);
  }
});
