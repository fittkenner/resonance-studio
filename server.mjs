import {waitForReady} from './backend/local-readiness.mjs';
import {readPitchOptions} from './backend/pitch-options.mjs';
import {prepareSeparation,readSeparation,separationEngine} from './backend/separation.mjs';
import {generationEngine,MAX_GENERATION_BODY} from './backend/generation.mjs';
import {startupConfig} from './backend/preview.mjs';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {prepareRender,sampledEngine} from './backend/sampled.mjs';
import {prepareAudio,pitchEngine,loopbackRequest,readAudio} from './backend/pitch.mjs';
const routes={'/expressive-transcription.mjs':['studio/expressive-transcription.mjs','text/javascript; charset=utf-8'],'/live-effects.mjs':['studio/live-effects.mjs','text/javascript; charset=utf-8'],'/automation.mjs':['studio/automation.mjs','text/javascript; charset=utf-8'],'/performance.mjs':['studio/performance.mjs','text/javascript; charset=utf-8'],'/mix-render.mjs':['studio/mix-render.mjs','text/javascript; charset=utf-8'],'/time-pitch.mjs':['studio/time-pitch.mjs','text/javascript; charset=utf-8'],'/audio-edit.mjs':['studio/audio-edit.mjs','text/javascript; charset=utf-8'],'/audio-worker.mjs':['studio/audio-worker.mjs','text/javascript; charset=utf-8'],'/audio-job.mjs':['studio/audio-job.mjs','text/javascript; charset=utf-8'],'/composer.mjs':['studio/composer.mjs','text/javascript; charset=utf-8'],'/recovery.mjs':['studio/recovery.mjs','text/javascript; charset=utf-8'],'/':['studio/create.html','text/html; charset=utf-8'],'/editor':['studio/index.html','text/html; charset=utf-8'],'/create.mjs':['studio/create.mjs','text/javascript; charset=utf-8'],'/creation-flow.mjs':['studio/creation-flow.mjs','text/javascript; charset=utf-8'],'/create.css':['studio/create.css','text/css; charset=utf-8'],'/app.mjs':['studio/app.mjs','text/javascript; charset=utf-8'],'/music.mjs':['studio/music.mjs','text/javascript; charset=utf-8'],'/arrangement.mjs':['studio/arrangement.mjs','text/javascript; charset=utf-8'],'/instruments.mjs':['studio/instruments.mjs','text/javascript; charset=utf-8'],'/transcribe-worker.mjs':['studio/transcribe-worker.mjs','text/javascript; charset=utf-8'],'/midi-import.mjs':['studio/midi-import.mjs','text/javascript; charset=utf-8'],'/session.mjs':['studio/session.mjs','text/javascript; charset=utf-8'],'/stems.mjs':['studio/stems.mjs','text/javascript; charset=utf-8'],'/mastering.mjs':['studio/mastering.mjs','text/javascript; charset=utf-8'],'/style.css':['studio/style.css','text/css; charset=utf-8']};
const headers={'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; connect-src 'self' blob:; worker-src 'self'; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'",'Referrer-Policy':'no-referrer','Permissions-Policy':'microphone=(self), camera=(), geolocation=()'};
const MAX_BODY=1000000;
function json(res,status,value){if(!res.destroyed&&!res.writableEnded){res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))}}
function readJson(req,max=MAX_BODY){return new Promise((resolve,reject)=>{let size=0,parts=[],failed=false;const tooLarge=()=>{failed=true;parts=[];reject(Object.assign(Error('Project too large'),{status:413}))};if(Number(req.headers['content-length'])>max){tooLarge();req.resume();return}req.on('data',chunk=>{if(failed)return;size+=chunk.length;if(size>max)tooLarge();else parts.push(chunk)});req.on('end',()=>{if(!failed)try{resolve(JSON.parse(Buffer.concat(parts).toString('utf8')))}catch{reject(Object.assign(Error('Invalid JSON'),{status:400}))}});req.on('error',reject);req.on('aborted',()=>reject(Error('Request aborted')))})}
export function createApp(options={}){
  const engine=sampledEngine(options),ml=options.pitchProvider??pitchEngine(options),generation=options.preview?{configured:false}:generationEngine(options),separator=options.separationProvider??separationEngine(options);let rendering=false,transcribing=false,separating=false,generationSubmitting=false;
  const server=createServer(async(req,res)=>{
    if(options.preview){
      const decision=options.preview(req);
      if(decision.health){res.writeHead(200,{...headers,'Content-Type':'text/plain; charset=utf-8'});return res.end(req.method==='HEAD'?undefined:'ok')}
      if(!decision.allow){req.resume();res.writeHead(decision.status,{...headers,...(decision.status===401?{'WWW-Authenticate':'Basic realm="Resonance private preview", charset="UTF-8"'}:{})});return res.end()}
      // Never invoke native audio workers on the cloud-preview service.
      if(req.url==='/api/transcription')return json(res,200,{neural:false});
      if(req.url==='/api/instruments')return json(res,200,{sampled:false});
      if(req.url==='/api/generation')return json(res,200,{configured:false});
      if(req.url==='/api/creation/engine')return json(res,200,{configured:false,connected:false,model:null});
      if(req.url==='/api/separation')return json(res,200,{configured:false});
    }
    if(req.url==='/api/separation'&&req.method==='GET')return json(res,200,{configured:loopbackRequest(req)&&await separator.available()});
    if(req.url==='/api/separate'&&req.method==='POST'){
      if(!loopbackRequest(req)){req.resume();return json(res,403,{error:'Separation is restricted to the local studio'})}
      if(req.headers['content-type']?.split(';')[0].trim()!=='audio/wav'){req.resume();return json(res,415,{error:'Expected audio/wav'})}
      if(separating){req.resume();return json(res,429,{error:'A source separation is already running'})}
      separating=true;const abort=new AbortController();res.on('close',()=>{if(!res.writableEnded)abort.abort()});
      try{let input;try{input=prepareSeparation(await readSeparation(req))}catch(e){return json(res,e.status||400,{error:e.message})}
        if(abort.signal.aborted)return;const ready=await waitForReady(()=>separator.available(),abort.signal);if(abort.signal.aborted)return;if(!ready)return json(res,503,{error:'Local Demucs runtime is not configured'});
        if(abort.signal.aborted)return;const bytes=await separator.separate(input,abort.signal);if(!res.destroyed){res.writeHead(200,{...headers,'Content-Type':'application/octet-stream','Content-Length':bytes.length});res.end(bytes)}
      }catch{json(res,500,{error:'Local source separation failed'})}finally{separating=false}return;
    }
    if(req.url==='/api/creation/engine'&&req.method==='GET'){
      if(!loopbackRequest(req)||!generation.configured)return json(res,200,{configured:false,connected:false,model:null});
      return json(res,200,await generation.readiness());
    }
    if(req.url==='/api/generation'&&req.method==='GET'){const configured=loopbackRequest(req)&&generation.configured;const current=configured?generation.current():null;return json(res,200,{configured,...(current?{job:current}:{})})}
    if(['/api/generate','/api/generation/status','/api/generation/audio'].includes(req.url)&&req.method==='POST'){
      if(!loopbackRequest(req)){req.resume();return json(res,403,{error:'Music generation is restricted to the local studio'})}
      if(!generation.configured){req.resume();return json(res,503,{error:'Local ACE-Step engine is not configured'})}
      if(req.headers['content-type']?.split(';')[0].trim()!=='application/json'){req.resume();return json(res,415,{error:'Expected application/json'})}
      const submitting=req.url==='/api/generate';if(submitting&&generationSubmitting){req.resume();return json(res,429,{error:'A generation submission is already running'})}if(submitting)generationSubmitting=true;
      try{
        const body=await readJson(req,req.url==='/api/generate'?MAX_GENERATION_BODY:MAX_BODY);
        if(req.url==='/api/generate')return json(res,202,await generation.start(body));
        if(req.url==='/api/generation/status')return json(res,200,await generation.status(body?.id));
        const bytes=await generation.audio(body?.id);if(!res.destroyed){res.writeHead(200,{...headers,'Content-Type':'audio/wav','Content-Length':bytes.length});res.end(bytes)}
      }catch(e){json(res,e.status||502,{error:e.status?e.message:'Local music engine request failed'})}finally{if(submitting)generationSubmitting=false}
      return;
    }
    if(req.url==='/api/transcription'&&req.method==='GET')return json(res,200,{neural:loopbackRequest(req)&&await ml.available()});
    if(req.url==='/api/transcribe'&&req.method==='POST'){
      if(!loopbackRequest(req)){req.resume();return json(res,403,{error:'Neural transcription is restricted to the local studio'})}
      if(req.headers['content-type']?.split(';')[0].trim()!=='audio/wav'){req.resume();return json(res,415,{error:'Expected audio/wav'})}
      if(transcribing){req.resume();return json(res,429,{error:'A transcription is already running'})}
      transcribing=true;const abort=new AbortController();res.on('close',()=>{if(!res.writableEnded)abort.abort()});
      try{
        let input;
        try{input=prepareAudio(await readAudio(req),Number(req.headers['x-resonance-bpm']),readPitchOptions(req.headers))}catch(e){return json(res,e.status||400,{error:e.message})}
        if(abort.signal.aborted)return;
        const ready=await waitForReady(()=>ml.available(),abort.signal);if(abort.signal.aborted)return;if(!ready)return json(res,503,{error:'Neural transcription is not configured'})
        if(abort.signal.aborted)return;
        const notes=await ml.predict(input,abort.signal);
        return json(res,200,{notes});
      }catch{json(res,500,{error:'Neural transcription failed; original audio is retained'})}finally{transcribing=false}
      return;
    }
    if(req.url==='/api/instruments'&&req.method==='GET')return json(res,200,{sampled:loopbackRequest(req)&&await engine.available()});
    if(req.url==='/api/render'&&req.method==='POST'){
      if(!loopbackRequest(req)){req.resume();return json(res,403,{error:'Sampled rendering is restricted to the local studio'})}
      if(req.headers['content-type']?.split(';')[0].trim()!=='application/json'){req.resume();return json(res,415,{error:'Expected application/json'})}
      if(rendering){req.resume();return json(res,429,{error:'A sampled render is already running; try again shortly'})}
      rendering=true;const abort=new AbortController();res.on('close',()=>{if(!res.writableEnded)abort.abort()});
      try{
        let prepared;
        try{prepared=prepareRender(await readJson(req))}catch(e){return json(res,e.status||400,{error:e.message})}
        if(abort.signal.aborted)return;
        const ready=await waitForReady(()=>engine.available(),abort.signal);if(abort.signal.aborted)return;if(!ready)return json(res,503,{error:'Sampled instruments are not configured on this server'})
        if(abort.signal.aborted)return;
        const audio=await engine.render(prepared,abort.signal);
        if(!res.destroyed){res.writeHead(200,{...headers,'Content-Type':'audio/wav','Content-Length':audio.length});res.end(audio)}
      }catch{json(res,500,{error:'Sampled audio rendering failed'})}finally{rendering=false}
      return;
    }
    const route=Object.hasOwn(routes,req.url)?routes[req.url]:null;if(!['GET','HEAD'].includes(req.method)||!route){res.writeHead(404,headers);return res.end('Not found')}try{const body=await readFile(new URL(route[0],import.meta.url));res.writeHead(200,{...headers,'Content-Type':route[1],'Content-Length':body.length});res.end(req.method==='HEAD'?undefined:body)}catch{res.writeHead(500,headers);res.end('Server error')}
  });
  server.on('close',()=>ml.close?.());
  server.requestTimeout=15000;server.headersTimeout=10000;
  return server;
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){const config=startupConfig();createApp({preview:config.preview}).listen(config.port,config.host)}
