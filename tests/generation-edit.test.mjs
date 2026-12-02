import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {generationRequest,generationEngine,MAX_GENERATION_BODY} from '../backend/generation.mjs';
import {inspectGeneratedWav} from '../backend/generation-wav.mjs';
import {createApp} from '../server.mjs';
import {wavFile} from '../studio/music.mjs';

const rate=44100, secs=10;
const melody=Float32Array.from({length:rate*secs},(_,i)=>{const t=i/rate,f=[261.626,329.628,391.995,523.251][Math.floor(t)%4];return .15*Math.sin(2*Math.PI*f*t)*Math.min(1,(t%1)*20,(1-t%1)*20)});
const source=Buffer.from(wavFile([melody,melody],rate));
const base={prompt:'Instrumental piano and soft strings',lyrics:'',duration:10,bpm:120};
const cover={...base,task:'cover',strength:.9,seed:42,key:'C Major',sourceAudio:source.toString('base64')};
const repaint={...base,task:'repaint',repaintStart:2,repaintEnd:4,sourceAudio:cover.sourceAudio};
async function serve(server,fn){await new Promise(r=>server.listen(0,'127.0.0.1',r));try{return await fn('http://127.0.0.1:'+server.address().port)}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}}
const post=(url,body)=>fetch(url+'/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
function reply(res,data){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({code:200,error:null,data}))}

test('source conditioning, deterministic seed, planning and explicit repaint mask map to documented API fields',()=>{
  const c=generationRequest(cover);assert.equal(c.task_type,'cover');assert.equal(c.audio_cover_strength,.9);assert.equal(c.seed,42);assert.equal(c.use_random_seed,false);assert.equal(c.key_scale,'C Major');assert.equal(c.thinking,false);assert.ok(!('sourceAudio' in c));assert.ok(!('src_audio_path' in c));
  const p=generationRequest(repaint);assert.equal(p.task_type,'repaint');assert.equal(p.audio_duration,10);assert.equal(p.repainting_start,2);assert.equal(p.repainting_end,4);assert.equal(p.chunk_mask_mode,'explicit');assert.equal(generationRequest({...base,thinking:true}).thinking,true);
});
test('invalid source, options, timing and base64 are rejected before submission',()=>{
  for(const bad of [ {...base,task:'unknown'}, {...base,sourceAudio:cover.sourceAudio}, {...base,bpm:120.5}, {...base,seed:-1}, {...base,seed:2147483648}, {...base,key:'H Major'}, {...base,thinking:'true'}, {...cover,thinking:true}, {...cover,strength:1.1}, {...cover,sourceAudio:'AAAA'}, {...cover,sourceAudio:'!!=='}, {...cover,sourceAudio:cover.sourceAudio.slice(0,-1)}, {...cover,sourceAudio:Buffer.from(wavFile([new Float32Array(16000)],16000)).toString('base64')}, {...repaint,repaintEnd:10.01}, {...repaint,repaintStart:-1}, {...repaint,repaintStart:3.8}, {...repaint,sourceAudio:Buffer.from(wavFile([new Float32Array(rate),new Float32Array(rate)],rate)).toString('base64')}])assert.throws(()=>generationRequest(bad));
});
test('actual HTTP multipart source upload preserves PCM bytes and never forwards user paths',async()=>{
  let uploads=0;
  const upstream=createServer(async(req,res)=>{try{assert.equal(req.headers.authorization,'Bearer test-token');if(req.url==='/release_task'){
      const chunks=[];for await(const c of req)chunks.push(c);const request=new Request('http://localhost/upload',{method:'POST',headers:{'Content-Type':req.headers['content-type']},body:Buffer.concat(chunks)});const form=await request.formData();
      const expected=uploads++===0?cover:repaint;for(const [k,v] of Object.entries(generationRequest(expected)))assert.equal(form.get(k),String(v));assert.equal(form.has('src_audio_path'),false);assert.equal(form.has('reference_audio_path'),false);const audio=form.get('src_audio');assert.equal(audio.name,'source.wav');assert.equal(audio.type,'audio/wav');assert.deepEqual(Buffer.from(await audio.arrayBuffer()),source);return reply(res,{task_id:'test-task-'+uploads});
    }if(req.url==='/query_result'){return reply(res,[{task_id:'test-task-'+uploads,status:1,result:JSON.stringify([{file:'/v1/audio?path=fixture.wav'}])}])}if(req.url==='/v1/audio?path=fixture.wav'){res.writeHead(200,{'Content-Type':'audio/wav'});return res.end(source)}res.writeHead(404);res.end();}catch(e){res.writeHead(500);res.end(String(e));}});
  await serve(upstream,async url=>{await serve(createApp({aceUrl:url,aceToken:'test-token'}),async app=>{for(const request of [cover,repaint]){
    const r=await post(app,{...request,src_audio_path:'/etc/passwd',reference_audio_path:'/tmp/private.wav'});assert.equal(r.status,202,await r.clone().text());const job=await r.json();const call=path=>fetch(app+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(job)});assert.equal((await(await call('/api/generation/status')).json()).status,'ready');const result=await call('/api/generation/audio');assert.equal(result.status,200);assert.deepEqual(Buffer.from(await result.arrayBuffer()),source);
  }assert.equal(uploads,2);assert.equal((await post(app,{...cover,sourceAudio:'broken'})).status,400);const oversize=await fetch(app+'/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:' '.repeat(MAX_GENERATION_BODY+1)});assert.equal(oversize.status,413);assert.equal(uploads,2);})});
});
test('generated WAV validation reports real signal measurements and rejects malformed headers or nonfinite samples',()=>{
  const stats=inspectGeneratedWav(source);assert.equal(stats.duration,10);assert.equal(stats.channels,2);assert.equal(stats.sampleRate,44100);assert.ok(stats.rms>.05&&stats.peak>.1);assert.equal(stats.clippedSamples,0);
  for(const offset of [0,4,8,12,16,20,22,24,28,32,34,36,40]){const bad=Buffer.from(source);bad[offset]^=1;assert.throws(()=>inspectGeneratedWav(bad),`header ${offset}`)}
  const silent=Buffer.from(wavFile([new Float32Array(rate)],rate));assert.equal(inspectGeneratedWav(silent).rms,0);
  const float=Buffer.alloc(48);float.write('RIFF',0);float.writeUInt32LE(40,4);float.write('WAVEfmt ',8);float.writeUInt32LE(16,16);float.writeUInt16LE(3,20);float.writeUInt16LE(1,22);float.writeUInt32LE(48000,24);float.writeUInt32LE(192000,28);float.writeUInt16LE(4,32);float.writeUInt16LE(32,34);float.write('data',36);float.writeUInt32LE(4,40);float.writeFloatLE(.25,44);assert.equal(inspectGeneratedWav(float).rms,.25);float.writeFloatLE(NaN,44);assert.throws(()=>inspectGeneratedWav(float));
});
test('generated WAV handles padded metadata chunks without interpreting them as sound',()=>{
  const meta=Buffer.from([76,73,83,84,3,0,0,0,1,2,3,0]);const extended=Buffer.concat([source.subarray(0,36),meta,source.subarray(36)]);extended.writeUInt32LE(extended.length-8,4);assert.deepEqual(inspectGeneratedWav(extended),inspectGeneratedWav(source));
});
const ace=process.env.RESONANCE_TEST_ACE_URL;
for(const [name,request] of [['cover',cover],['repaint',repaint]])test(`actual ACE-Step ${name} inference produces a valid audible WAV`,{skip:!(ace&&process.env.RESONANCE_TEST_ACE_EDIT==='1'),timeout:600000},async t=>{
  const engine=generationEngine({aceUrl:ace,aceToken:process.env.RESONANCE_ACE_TOKEN}),started=performance.now(),job=await engine.start(request);let current=job;const end=Date.now()+540000;while(current.status==='pending'&&Date.now()<end){await new Promise(r=>setTimeout(r,2000));current=await engine.status(job.id)}assert.equal(current.status,'ready');const result=inspectGeneratedWav(await engine.audio(job.id));t.diagnostic(JSON.stringify({mode:name,elapsedMs:Math.round(performance.now()-started),...result}));assert.ok(result.duration>=8&&result.duration<=12&&result.rms>.0001,'Expected audible audio near requested duration');
});
