// Bounded, single-request, reusable child-process protocol. No audio is persisted.
import {spawn} from 'node:child_process';
const OUTPUT_LIMIT=2*1024*1024;
const failure=()=>Error('Neural transcription worker failed');
export function createPitchWorker({python,script,idleMs=60000,timeoutMs=120000,maxInput=44+60*16000*2}={}){
  let worker=null,busy=false,closed=false;
  function clearIdle(w){clearTimeout(w.idle);w.idle=null}
  function settle(w,error,value){
    const p=w.pending;if(!p)return;w.pending=null;clearTimeout(p.timer);p.signal?.removeEventListener('abort',p.abort);
    if(error)p.reject(error);else p.resolve(value);
  }
  function terminate(w,error=failure()){
    if(w.dead)return;w.dead=true;clearIdle(w);settle(w,error);if(worker===w)worker=null;
    // Kill on cancellation rather than allow stale results into the next request.
    w.child.stdin.destroy();w.child.kill('SIGKILL');
  }
  function wait(w,signal){return new Promise((resolve,reject)=>{
    if(w.dead||w.pending)return reject(failure());
    const abort=()=>terminate(w,Error('Neural transcription cancelled'));
    w.pending={resolve,reject,signal,abort,timer:setTimeout(()=>terminate(w,Error('Neural transcription timed out')),timeoutMs)};
    signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  })}
  function receive(w,chunk){
    if(w.dead)return;
    if(w.buffer.length+chunk.length>OUTPUT_LIMIT)return terminate(w);
    w.buffer=Buffer.concat([w.buffer,chunk]);const i=w.buffer.indexOf(10);if(i<0)return;
    if(!w.pending||i!==w.buffer.length-1)return terminate(w);
    let value;try{value=JSON.parse(w.buffer.toString('utf8',0,i))}catch{return terminate(w)}
    w.buffer=Buffer.alloc(0);settle(w,null,value);
  }
  function idle(w){if(w.dead||busy)return;clearIdle(w);w.idle=setTimeout(()=>terminate(w),idleMs);w.idle.unref()}
  async function ensure(){
    if(closed||!python)throw failure();
    if(!worker){
      const child=spawn(python,[script,'serve'],{stdio:['pipe','pipe','ignore'],windowsHide:true,env:{...process.env,OMP_NUM_THREADS:'2',OPENBLAS_NUM_THREADS:'2',MKL_NUM_THREADS:'2',NUMBA_NUM_THREADS:'2'}});
      const w={child,dead:false,buffer:Buffer.alloc(0),pending:null,idle:null,ready:null};worker=w;
      child.on('error',()=>terminate(w));child.on('close',()=>terminate(w));child.stdin.on('error',()=>terminate(w));child.stdout.on('error',()=>terminate(w));child.stdout.on('data',chunk=>receive(w,chunk));
      w.ready=wait(w).then(result=>{if(result?.ready!==true){terminate(w);throw failure()}idle(w);return w});
    }
    const w=await worker.ready;if(w.dead||closed)throw failure();return w;
  }
  async function available(){try{const w=await ensure();idle(w);return true}catch{return false}}
  async function predict(input,signal){
    if(busy)throw Error('Neural transcription already running');
    if(!Buffer.isBuffer(input)||input.length<1||input.length>maxInput||signal?.aborted||closed)throw failure();
    busy=true;let w;const abort=()=>{if(worker)terminate(worker,Error('Neural transcription cancelled'))};
    signal?.addEventListener('abort',abort,{once:true});
    try{
      w=await ensure();clearIdle(w);if(signal?.aborted)throw failure();
      const response=wait(w,signal);const prefix=Buffer.alloc(4);prefix.writeUInt32BE(input.length);
      // A single frame, without an unbounded queue or multiple outstanding requests.
      w.child.stdin.write(prefix);w.child.stdin.write(input);
      const result=await response;if(!Array.isArray(result?.events)){terminate(w);throw failure()}return result.events;
    }catch(e){if(w)terminate(w);throw e}finally{signal?.removeEventListener('abort',abort);busy=false;if(worker)idle(worker)}
  }
  function close(){closed=true;if(worker)terminate(worker)}
  return {available,predict,close};
}
