import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../server.mjs';
test('HTTP assets and security headers, invalid routes and methods',async()=>{
  const server=createApp();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  try {
    for(const path of ['/','/app.mjs','/performance.mjs','/automation.mjs','/expressive-transcription.mjs','/live-effects.mjs','/mix-render.mjs','/composer.mjs','/recovery.mjs','/music.mjs','/arrangement.mjs','/instruments.mjs','/transcribe-worker.mjs','/session.mjs','/midi-import.mjs','/mastering.mjs','/audio-edit.mjs','/time-pitch.mjs','/audio-job.mjs','/audio-worker.mjs','/stems.mjs','/style.css']){const r=await fetch(base+path);assert.equal(r.status,200,path);assert.equal(r.headers.get('x-content-type-options'),'nosniff');assert.ok(r.headers.get('content-security-policy').includes("worker-src 'self'"));assert.ok((await r.text()).length>0)}
    for(const path of ['/server.mjs','/backend/render_soundfont.py','/package.json','/constructor','/__proto__','/missing'])assert.equal((await fetch(base+path)).status,404,path);
    assert.equal((await fetch(base+'/',{method:'POST'})).status,404);
    const r=await fetch(base+'/',{method:'HEAD'});assert.equal(r.status,200);assert.equal(await r.text(),'');
  } finally {await new Promise(resolve=>server.close(resolve))}
});
