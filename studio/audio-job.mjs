// One bounded worker per render; no audio is sent over the network. Always
// terminate on success, failure, timeout or explicit cancellation.
export function runAudioJob(data,{signal,timeout=60000,createWorker=()=>new Worker('/audio-worker.mjs',{type:'module'}),transfer=[]}={}){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(Error('Audio processing cancelled'));return}
    let worker,timer,done=false;
    const finish=(error,result)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);worker?.terminate();if(error)reject(error);else resolve(result)};
    const cancel=()=>finish(Error('Audio processing cancelled'));
    try{
      worker=createWorker();worker.onmessage=({data:result})=>{if(result?.error)return finish(Error(String(result.error)));if(!(result?.wav instanceof Uint8Array)||result.wav.length<46)return finish(Error('Invalid audio processing result'));finish(null,result)};
      worker.onerror=()=>finish(Error('Audio processing failed'));worker.onmessageerror=()=>finish(Error('Invalid audio worker message'));
      signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)return cancel();
      timer=setTimeout(()=>finish(Error('Audio processing timed out')),timeout);
      worker.postMessage(data,transfer);
    }catch(e){finish(e)}
  });
}
