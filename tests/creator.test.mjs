import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createApp} from '../server.mjs';
import {generationEngine,generationRequest} from '../backend/generation.mjs';
import {inspectGeneratedWav} from '../backend/generation-wav.mjs';
import {creationRequest,encodeReference,decodeReference,validJob,localCall,readCreationJob,DEFAULT_PROMPT} from '../studio/creation-flow.mjs';
import {wavFile} from '../studio/music.mjs';
import {localLaunchConfig} from '../tools/local-launch.mjs';
const rate=44100,signal=Float32Array.from({length:rate},(_,i)=>.2*Math.sin(i/rate*2*Math.PI*220));
const source=Buffer.from(wavFile([signal,signal],rate));
const ref=source.toString('base64');
const result=Buffer.from(wavFile([Float32Array.from(signal,x=>x*.5),signal],rate));
const reply=(res,data)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({code:200,error:null,data}))};
async function serve(server,fn){await new Promise(r=>server.listen(0,'127.0.0.1',r));try{return await fn('http://127.0.0.1:'+server.address().port)}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}}
const api=(base,path,body)=>localCall(base+path,body);
test('creator builds a prompt-only instrumental request with no required tempo, key or note controls',()=>{
  assert.deepEqual(creationRequest('  nostalgic piano  '),{prompt:'nostalgic piano',lyrics:'[Instrumental]',duration:30,task:'text2music',thinking:false});
  assert.ok(!('bpm' in generationRequest(creationRequest(DEFAULT_PROMPT))));
  assert.ok(!('key_scale' in generationRequest(creationRequest(DEFAULT_PROMPT))));
  assert.ok(!('seed' in generationRequest(creationRequest(DEFAULT_PROMPT))));
  for(const prompt of ['', ' ',null,'x'.repeat(513)])assert.throws(()=>creationRequest(prompt));
  assert.throws(()=>creationRequest('piano',''));
});
test('reference is a creative cover, not MIDI or note-for-note replacement',()=>{
  const body=creationRequest('Warm nostalgic acoustic piano',ref);assert.equal(body.task,'cover');assert.equal(body.strength,.5);assert.equal(body.lyrics,'[Instrumental]');assert.equal(body.sourceAudio,ref);
  const mapped=generationRequest(body);assert.equal(mapped.audio_cover_strength,.5);assert.equal(mapped.task_type,'cover');assert.equal(mapped.prompt,body.prompt);assert.ok(!('bpm' in mapped)&&!('key_scale' in mapped)&&!('sourceAudio' in mapped));
  assert.throws(()=>generationRequest({...body,bpm:null}));
});
test('reference PCM encoding preserves stereo bytes and rejects silence, invalid samples and out-of-range durations',()=>{
  assert.equal(encodeReference([signal,signal]),ref);const zero=new Float32Array(rate);assert.throws(()=>encodeReference([zero,zero]),/silent/);assert.throws(()=>encodeReference([signal.subarray(0,rate-1),signal.subarray(0,rate-1)]),/1 and 30/);assert.throws(()=>encodeReference([signal,zero.subarray(0,3)]));assert.throws(()=>encodeReference([signal,signal],16000));const bad=signal.slice();bad[0]=NaN;assert.throws(()=>encodeReference([bad,bad]),/invalid audio/);
});
test('invalid audio is rejected before attempting browser decoding',async()=>{await assert.rejects(()=>decodeReference(null),/50 MB/);await assert.rejects(()=>decodeReference(new Blob([source]),null),/browser/);await assert.rejects(()=>decodeReference({size:51*1024*1024}),/50 MB/)});
test('default creation page is distinct from the advanced editor, with local assets and a small accessible form',async()=>{
  await serve(createApp({aceUrl:''}),async base=>{const html=await(await fetch(base+'/')).text(),editor=await(await fetch(base+'/editor')).text();
    for(const id of ['createForm','createPrompt','referenceFile','recordReference','createMusic','resultPlayer','downloadMusic'])assert.match(html,new RegExp(`id="${id}"`));
    for(const id of ['instrument','roll','bpm','transcriptionEngine','soundEngine','generationStrength'])assert.doesNotMatch(html,new RegExp(`id="${id}"`));
    assert.match(html,/href="\/editor"/);assert.match(editor,/id="roll"/);assert.match(editor,/href="\/"/);assert.match(html,/id="createMusic"[^>]*disabled/);
    for(const path of ['/create.mjs','/creation-flow.mjs','/create.css'])assert.equal((await fetch(base+path)).status,200);
    assert.deepEqual(await(await fetch(base+'/api/creation/engine')).json(),{configured:false,connected:false,model:null});
    const r=await fetch(base+'/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(creationRequest(DEFAULT_PROMPT))});assert.equal(r.status,503);
  });
});
test('readiness differentiates missing, unreachable and listed default models; hostile requests never probe',async()=>{
  let probes=0,mode='ready';const upstream=createServer((req,res)=>{assert.equal(req.url,'/v1/models');probes++;if(mode==='bad'){res.writeHead(503);return res.end()};const loaded=mode==='ready';reply(res,{default_model:'acestep-v15-turbo',models:[{name:'acestep-v15-turbo',is_loaded:loaded}]})});
  await serve(upstream,async url=>{await serve(createApp({aceUrl:url}),async base=>{
    const check=async(headers={})=>await(await fetch(base+'/api/creation/engine',{headers})).json();
    assert.deepEqual(await check({Origin:'https://evil.example'}),{configured:false,connected:false,model:null});assert.equal(probes,0);
    assert.deepEqual(await check(),{configured:true,connected:true,model:'acestep-v15-turbo'});mode='loading';assert.deepEqual(await check(),{configured:true,connected:true,model:null});mode='bad';assert.deepEqual(await check(),{configured:true,connected:false,model:null});assert.equal(probes,3);
  })});
});
test('simple creator HTTP flow uploads exact reference, omits fixed tempo and polls automatically without resubmitting',async()=>{
  let submissions=0,polls=0;const prompt='Nostalgic natural solo piano';
  const upstream=createServer(async(req,res)=>{try{if(req.url==='/v1/models')return reply(res,{default_model:'acestep-v15-turbo',models:[{name:'acestep-v15-turbo'}]});if(req.url==='/release_task'){submissions++;const chunks=[];for await(const c of req)chunks.push(c);const form=await new Request('http://127.0.0.1/upload',{method:'POST',headers:{'Content-Type':req.headers['content-type']},body:Buffer.concat(chunks)}).formData();assert.equal(form.get('prompt'),prompt);assert.equal(form.get('lyrics'),'[Instrumental]');assert.equal(form.get('task_type'),'cover');assert.equal(form.get('audio_cover_strength'),'0.5');assert.equal(form.has('bpm'),false);assert.equal(form.has('key_scale'),false);assert.equal(form.has('src_audio_path'),false);assert.deepEqual(Buffer.from(await form.get('src_audio').arrayBuffer()),source);return reply(res,{task_id:'creator-fixture'})}if(req.url==='/query_result'){polls++;return reply(res,[{task_id:'creator-fixture',status:polls===1?0:1,result:JSON.stringify([{file:'/v1/audio?path=created.wav'}])}])}if(req.url==='/v1/audio?path=created.wav'){res.writeHead(200,{'Content-Type':'audio/wav'});return res.end(result)}res.writeHead(404);res.end()}catch(e){res.writeHead(500);res.end(String(e))}});
  await serve(upstream,async url=>{await serve(createApp({aceUrl:url}),async base=>{
    const call=(path,body)=>api(base,path,body);const job=await(await call('/api/generate',creationRequest(prompt,ref))).json();assert.equal(job.status,'pending');assert.equal((await readCreationJob(job,{call})).job.status,'pending');
    const reloaded=(await(await call('/api/generation')).json()).job;assert.equal(reloaded.id,job.id);
    const ready=await readCreationJob(reloaded,{call});assert.equal(ready.job.status,'ready');assert.deepEqual(Buffer.from(await ready.blob.arrayBuffer()),result);assert.notDeepEqual(result,source);
    const restored=await readCreationJob(ready.job,{call});assert.deepEqual(Buffer.from(await restored.blob.arrayBuffer()),result);assert.equal(submissions,1);assert.equal(polls,2);
  })});
});
test('client rejects mismatched jobs and invalid audio without generating a substitute',async()=>{
  assert.equal(validJob({id:'../bad',status:'pending'}),false);assert.equal(validJob({id:'abc',status:'anything'}),false);
  await assert.rejects(()=>readCreationJob({id:'a',status:'pending'},{call:async()=>Response.json({id:'b',status:'ready'})}),/Invalid local generation status/);
  await assert.rejects(()=>readCreationJob({id:'a',status:'ready'},{call:async()=>new Response('Not audio',{headers:{'Content-Type':'text/plain'}})}),/invalid audio/);
  const failed=await readCreationJob({id:'a',status:'failed'},{call:async()=>{throw Error('must not call')}});assert.equal(failed.job.status,'failed');assert.equal(failed.blob,undefined);
});
test('silent model output is rejected rather than presented as generated music',async()=>{
  const wave=Buffer.from(wavFile([new Float32Array(rate),new Float32Array(rate)],rate));const upstream=createServer((req,res)=>{if(req.url==='/release_task'){req.resume();return reply(res,{task_id:'silent'})}if(req.url==='/query_result'){req.resume();return reply(res,[{task_id:'silent',status:1,result:JSON.stringify([{file:'/v1/audio?path=silent.wav'}])}])}res.writeHead(200,{'Content-Type':'audio/wav'});res.end(wave)});
  await serve(upstream,async aceUrl=>{const engine=generationEngine({aceUrl});const job=await engine.start(creationRequest('piano'));await engine.status(job.id);await assert.rejects(()=>engine.audio(job.id),/silent audio/)});
});
test('local creation launcher only connects to explicitly selected local engine; it never installs models',()=>{
  const defaults={env:{},exists:()=>false,hasPython:()=>false,platform:'darwin'};
  assert.equal(localLaunchConfig(defaults).env.RESONANCE_ACE_URL,undefined);assert.equal(localLaunchConfig({...defaults,args:['--ace-local']}).env.RESONANCE_ACE_URL,'http://127.0.0.1:8001');assert.equal(localLaunchConfig({...defaults,env:{RESONANCE_ACE_URL:'http://127.0.0.1:9001'},args:['--ace-local']}).env.RESONANCE_ACE_URL,'http://127.0.0.1:9001');
});

const actual=process.env.RESONANCE_TEST_ACE_URL;
test('actual ACE-Step simple creator reference inference produces audible instrumental audio',{skip:!(actual&&process.env.RESONANCE_TEST_ACE_EDIT==='1'),timeout:600000},async t=>{
  // Voice-like synthetic fixture; human recordings are still required for musical acceptance.
  const notes=[220,261.626,293.665,329.628,261.626,220,196,220,261.626,220];
  const melody=Float32Array.from({length:rate*notes.length},(_,i)=>{const seconds=i/rate,pos=seconds%1,f=notes[Math.floor(seconds)],phase=2*Math.PI*f*pos;return Math.min(1,pos*15,(1-pos)*15)*(.16*Math.sin(phase)+.045*Math.sin(phase*2)+.02*Math.sin(phase*3))});
  const original=encodeReference([melody,melody]),request=creationRequest(DEFAULT_PROMPT,original),engine=generationEngine({aceUrl:actual,aceToken:process.env.RESONANCE_ACE_TOKEN}),started=performance.now();
  let job=await engine.start(request);const deadline=Date.now()+540000;while(job.status==='pending'&&Date.now()<deadline){await new Promise(r=>setTimeout(r,2000));job=await engine.status(job.id)}assert.equal(job.status,'ready');const output=await engine.audio(job.id),stats=inspectGeneratedWav(output);t.diagnostic(JSON.stringify({mode:'simple-creator-reference',elapsedMs:Math.round(performance.now()-started),...stats}));assert.ok(stats.duration>=8&&stats.duration<=65&&stats.rms>.0001,'Expected an audible generated track');assert.notDeepEqual(output,Buffer.from(original,'base64'));
});
