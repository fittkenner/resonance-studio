// Wait for a shared readiness probe without retaining a cancelled request's
// inference lock. The probe itself may continue loading, but receives no audio.
export function waitForReady(check,signal){
  if(signal?.aborted)return Promise.resolve(false);
  return new Promise((resolve,reject)=>{
    let done=false;
    const finish=(error,value)=>{if(done)return;done=true;signal?.removeEventListener('abort',abort);if(error)reject(error);else resolve(value)};
    const abort=()=>finish(null,false);
    signal?.addEventListener('abort',abort,{once:true});
    Promise.resolve().then(check).then(value=>finish(null,Boolean(value)),error=>finish(error));
    if(signal?.aborted)abort();
  });
}
