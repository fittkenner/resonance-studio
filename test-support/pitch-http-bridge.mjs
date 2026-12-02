// Run from pitch-worker-bridge.py with its temporary stub module. This checks
// the actual HTTP -> persistent Python -> MIDI notes path, not neural quality.
import assert from 'node:assert/strict';
import {createApp} from '../server.mjs';
import {wavFile} from '../studio/music.mjs';
const python=process.env.RESONANCE_BRIDGE_PYTHON;
if(!python)throw Error('Use the Python bridge test runner to prepare the stub model');
const app=createApp({mlPython:python,aceUrl:'',soundfont:'',demucsPython:''});
await new Promise(r=>app.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+app.address().port;
async function transcribe(pitch,headers={}){
  const body=Buffer.from(wavFile([new Float32Array(4000)],16000));
  for(let i=44;i<body.length;i+=2)body.writeInt16LE(pitch,i);
  const response=await fetch(url+'/api/transcribe',{method:'POST',headers:{'Content-Type':'audio/wav','X-Resonance-BPM':'120',...headers},body});
  assert.equal(response.status,200);return (await response.json()).notes;
}
try{
  assert.deepEqual(await (await fetch(url+'/api/transcription')).json(),{neural:true});
  assert.deepEqual(await transcribe(60),[{pitch:60,start:0,duration:.4,velocity:.1}]);
  // The stub deliberately emits a note outside the requested bounds. The
  // adapter must enforce the range even if the external decoder does not.
  assert.deepEqual(await transcribe(100,{'X-Resonance-Neural-Profile':'clean','X-Resonance-Min-Pitch':'36','X-Resonance-Max-Pitch':'84'}),[]);
  assert.deepEqual(await transcribe(67,{'X-Resonance-Neural-Profile':'sensitive'}),[{pitch:67,start:0,duration:.4,velocity:.3}]);
  assert.deepEqual(await transcribe(69),[{pitch:69,start:0,duration:.4,velocity:.4}]);
  assert.deepEqual(await transcribe(60,{'X-Resonance-Min-Pitch':'60','X-Resonance-Max-Pitch':'60'}),[{pitch:60,start:0,duration:.4,velocity:.5}]);
  console.log('PASS: HTTP -> actual persistent Python protocol -> validated, range-filtered notes (stub model only)');
}finally{app.closeAllConnections();await new Promise(r=>app.close(r));}
