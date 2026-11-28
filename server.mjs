import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {prepareRender,sampledEngine} from './backend/sampled.mjs';
import {prepareAudio,pitchEngine,loopbackRequest,readAudio} from './backend/pitch.mjs';
const routes={'/':['studio/index.html','text/html; charset=utf-8'],'/app.mjs':['studio/app.mjs','text/javascript; charset=utf-8'],'/music.mjs':['studio/music.mjs','text/javascript; charset=utf-8'],'/arrangement.mjs':['studio/arrangement.mjs','text/javascript; charset=utf-8'],'/instruments.mjs':['studio/instruments.mjs','text/javascript; charset=utf-8'],'/transcribe-worker.mjs':['studio/transcribe-worker.mjs','text/javascript; charset=utf-8'],'/midi-import.mjs':['studio/midi-import.mjs','text/javascript; charset=utf-8'],'/session.mjs':['studio/session.mjs','text/javascript; charset=utf-8'],'/mastering.mjs':['studio/mastering.mjs','text/javascript; charset=utf-8'],'/style.css':['studio/style.css','text/css; charset=utf-8']};
const headers={'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; worker-src 'self'; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'",'Referrer-Policy':'no-referrer','Permissions-Policy':'microphone=(self), camera=(), geolocation=()'};
const MAX_BODY=1000000;
function json(res,status,value){if(!res.destroyed&&!res.writableEnded){res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))}}
function readJson(req){return new Promise((resolve,reject)=>{let size=0,parts=[],failed=false;const tooLarge=()=>{failed=true;parts=[];reject(Object.assign(Error('Project too large'),{status:413}))};if(Number(req.headers['content-length'])>MAX_BODY){tooLarge();req.resume();return}req.on('data',chunk=>{if(failed)return;size+=chunk.length;if(size>MAX_BODY)tooLarge();else parts.push(chunk)});req.on('end',()=>{if(!failed)try{resolve(JSON.parse(Buffer.concat(parts).toString('utf8')))}catch{reject(Object.assign(Error('Invalid JSON'),{status:400}))}});req.on('error',reject);req.on('aborted',()=>reject(Error('Request aborted')))})}
export function createApp(options={}){
  const engine=sampledEngine(options),ml=options.pitchProvider??pitchEngine(options);let rendering=false,transcribing=false;
  const server=createServer(async(req,res)=>{
    if(req.url==='/api/transcription'&&req.method==='GET')return json(res,200,{neural:loopbackRequest(req)&&await ml.available()});
    if(req.url==='/api/transcribe'&&req.method==='POST'){
      if(!loopbackRequest(req)){req.resume();return json(res,403,{error:'Neural transcription is restricted to the local studio'})}
      if(req.headers['content-type']?.split(';')[0].trim()!=='audio/wav'){req.resume();return json(res,415,{error:'Expected audio/wav'})}
      if(transcribing){req.resume();return json(res,429,{error:'A transcription is already running'})}
      transcribing=true;const abort=new AbortController();res.on('close',()=>{if(!res.writableEnded)abort.abort()});
      try{
        let input;
        try{input=prepareAudio(await readAudio(req),Number(req.headers['x-resonance-bpm']))}catch(e){return json(res,e.status||400,{error:e.message})}
        if(abort.signal.aborted)return;
        if(!await ml.available())return json(res,503,{error:'Neural transcription is not configured'})
        if(abort.signal.aborted)return;
        const notes=await ml.predict(input,abort.signal);
        return json(res,200,{notes});
      }catch{json(res,500,{error:'Neural transcription failed; original audio is retained'})}finally{transcribing=false}
      return;
    }
    if(req.url==='/api/instruments'&&req.method==='GET')return json(res,200,{sampled:await engine.available()});
    if(req.url==='/api/render'&&req.method==='POST'){
      if(req.headers['sec-fetch-site']==='cross-site'){req.resume();return json(res,403,{error:'Cross-site render requests are not allowed'})}
      if(req.headers['content-type']?.split(';')[0].trim()!=='application/json'){req.resume();return json(res,415,{error:'Expected application/json'})}
      if(rendering){req.resume();return json(res,429,{error:'A sampled render is already running; try again shortly'})}
      rendering=true;const abort=new AbortController();res.on('close',()=>{if(!res.writableEnded)abort.abort()});
      try{
        let prepared;
        try{prepared=prepareRender(await readJson(req))}catch(e){return json(res,e.status||400,{error:e.message})}
        if(abort.signal.aborted)return;
        if(!await engine.available())return json(res,503,{error:'Sampled instruments are not configured on this server'})
        if(abort.signal.aborted)return;
        const audio=await engine.render(prepared,abort.signal);
        if(!res.destroyed){res.writeHead(200,{...headers,'Content-Type':'audio/wav','Content-Length':audio.length});res.end(audio)}
      }catch{json(res,500,{error:'Sampled audio rendering failed'})}finally{rendering=false}
      return;
    }
    const route=Object.hasOwn(routes,req.url)?routes[req.url]:null;if(!['GET','HEAD'].includes(req.method)||!route){res.writeHead(404,headers);return res.end('Not found')}try{const body=await readFile(new URL(route[0],import.meta.url));res.writeHead(200,{...headers,'Content-Type':route[1],'Content-Length':body.length});res.end(req.method==='HEAD'?undefined:body)}catch{res.writeHead(500,headers);res.end('Server error')}
  });
  server.requestTimeout=15000;server.headersTimeout=10000;
  return server;
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1])createApp().listen(Number(process.env.PORT||8765),process.env.HOST||'127.0.0.1');
