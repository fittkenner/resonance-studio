import {creationRequest,decodeReference,validJob,localCall,readCreationJob,REFERENCE_LIMIT} from './creation-flow.mjs';
const $=id=>document.getElementById(id);
let engine=null,job=null,jobPrompt='',reference=null,referenceURL=null,resultURL=null,resultJobId=null;
let working=false,checking=false,preparing=false,requestingMic=false,recorder=null,stream=null,recordTimer=null,pollTimer=null,closed=false;
const pending=()=>job?.status==='pending';
const message=(text='')=>{$('createError').textContent=text;$('createError').hidden=!text};
function jobMessage(text='',retry=false){$('jobPanel').hidden=!text;$('jobStatus').textContent=text;$('retryJob').hidden=!retry;$('retryJob').disabled=working;$('emptyResult').hidden=!!resultURL||!!text||!engine?.model}
function controls(){const captureBusy=preparing||requestingMic||!!recorder;
  $('createMusic').disabled=!engine?.model||working||checking||captureBusy||pending()||!$('createPrompt').value.trim();
  $('createMusic').textContent=working&& !pending()?'Preparing music...':pending()?'Creating music...':'Create music';
  $('referenceFile').disabled=captureBusy||working;$('recordReference').disabled=preparing||requestingMic||working;$('removeReference').disabled=captureBusy||working;
  $('refreshEngine').disabled=checking||working;$('retryJob').disabled=working||checking;
}
function renderEngine(){const badge=$('engineBadge');badge.dataset.state=engine?.model?'connected':'offline';badge.textContent=engine?.model?'Local model connected':engine?.connected?'Model not loaded':engine?.configured?'Model not reachable':'Model not connected';
  $('setupPanel').hidden=!!engine?.model;$('emptyResult').hidden=!!resultURL||!engine?.model||!$('jobPanel').hidden;
  $('setupTitle').textContent=engine?.configured?'Start your local music model':'Connect your free music model';
  $('setupMessage').textContent=engine?.connected?'The local server responded but did not list a loaded default model. Finish initializing ACE-Step, then check again.':engine?.configured?'Resonance cannot reach the configured local ACE-Step server. Start it on your computer and check again.':'To create natural-sounding audio, connect the local ACE-Step engine. There is no ringtone or MIDI substitute in this creator.';
}
async function refresh({recover=true}={}){
  if(checking||working||closed)return;checking=true;controls();$('engineBadge').textContent='Checking model...';
  try{engine=await(await localCall('/api/creation/engine')).json();if(!engine||typeof engine.configured!=='boolean'||typeof engine.connected!=='boolean'||(engine.model!==null&&typeof engine.model!=='string'))throw Error('Invalid model status.');renderEngine();
    if(recover&&engine.configured){const info=await(await localCall('/api/generation')).json();if(info.job!==undefined&& !validJob(info.job))throw Error('Invalid current generation job.');if(info.job&&(!job||job.id!==info.job.id)){job=info.job;jobPrompt='';if(job.status==='pending')jobMessage('Your local model is creating music. This may take a while.');else if(job.status==='ready')jobMessage('Recovering your generated music...');else jobMessage('')}
      else if(!info.job&&job){job=null;jobMessage('')}
    }
  }catch(e){engine=null;renderEngine();message(e.message||'Could not check the local model.')}finally{checking=false;controls()}
  if(job&&(job.status==='pending'||job.status==='ready'&&job.id!==resultJobId)&&engine?.model)await poll();
}
function cancelPoll(){if(pollTimer!==null)clearTimeout(pollTimer);pollTimer=null}
function schedulePoll(){cancelPoll();if(!closed)pollTimer=setTimeout(()=>{pollTimer=null;void poll()},2000)}
function present(blob){const nextURL=URL.createObjectURL(blob),player=$('resultPlayer');player.pause();player.src=nextURL;$('downloadMusic').href=nextURL;$('resultName').textContent=jobPrompt||'Generated instrumental';$('resultPanel').hidden=false;$('emptyResult').hidden=true;if(resultURL)URL.revokeObjectURL(resultURL);resultURL=nextURL;resultJobId=job.id;}
async function poll(){
  if(working||checking||closed||!job||job.status==='failed')return;cancelPoll();working=true;controls();message();
  try{jobMessage(job.status==='pending'?'Your local model is creating music. This may take a while.':'Retrieving your generated audio...');const result=await readCreationJob(job);if(closed)return;job=result.job;
    if(job.status==='pending'){jobMessage('Your local model is creating music. This may take a while.');schedulePoll()}
    else if(job.status==='failed'){jobMessage('');message('The local model could not finish this generation. Try a different description or reference. Your previous audio is kept.')}
    else{present(result.blob);jobMessage('')}
  }catch(e){jobMessage('Connection interrupted. Your model may still be generating.',true);message(e.message||'Could not retrieve the audio.')}finally{working=false;controls()}
}
async function reconnect(){message();await refresh({recover:true});if(job?.status==='failed')jobMessage('');if(!job)jobMessage('');else if(engine?.model&&job.status==='ready'&&!working&&!checking&&$('retryJob').hidden===false)await poll()}
function releaseReference(){const player=$('referencePlayer');player.pause();player.removeAttribute('src');player.load();player.hidden=true;if(referenceURL)URL.revokeObjectURL(referenceURL);referenceURL=null;reference=null;$('removeReference').hidden=true;$('referenceStatus').textContent='No reference added. You can create from text alone.';}
async function setReference(blob,name){if(preparing||closed)return;preparing=true;controls();message();$('referenceStatus').textContent='Reading reference audio...';
  try{const decoded=await decodeReference(blob);if(closed)return;const nextURL=URL.createObjectURL(blob);releaseReference();reference={...decoded,name};referenceURL=nextURL;$('referencePlayer').src=nextURL;$('referencePlayer').hidden=false;$('removeReference').hidden=false;$('referenceStatus').textContent=`${name} · ${decoded.duration.toFixed(1)} seconds · creative reference`;}
  catch(e){message(e.message||'Could not prepare this reference.');$('referenceStatus').textContent=reference?`${reference.name} · ${reference.duration.toFixed(1)} seconds · previous reference retained`:'No reference added. Try a different recording.'}
  finally{preparing=false;controls()}
}
function stopTracks(){if(recordTimer!==null)clearTimeout(recordTimer);recordTimer=null;stream?.getTracks().forEach(t=>t.stop());stream=null;recorder=null;$('recordReference').textContent='Record melody';}
$('recordReference').onclick=async()=>{
  if(recorder){if(recorder.state==='recording')recorder.stop();return}if(requestingMic||preparing||working||closed)return;
  if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){message('Microphone recording is unavailable in this browser. You can upload an audio file instead.');return}
  requestingMic=true;controls();message();
  try{const capture=await navigator.mediaDevices.getUserMedia({audio:true});if(closed){capture.getTracks().forEach(t=>t.stop());return}stream=capture;const active=new MediaRecorder(capture),chunks=[];recorder=active;let failed=false;
    active.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};active.onerror=()=>{failed=true;stopTracks();message('Microphone recording failed.');$('referenceStatus').textContent=reference?'Previous reference retained.':'No reference added.';controls()};
    active.onstop=()=>{stopTracks();if(failed||closed)return;void setReference(new Blob(chunks,{type:active.mimeType}),'Microphone recording');controls()};active.start();$('recordReference').textContent='Stop recording';$('referenceStatus').textContent='Recording your reference...';recordTimer=setTimeout(()=>{if(active.state==='recording')active.stop()},REFERENCE_LIMIT*1000-500);
  }catch(e){stopTracks();message('Could not access your microphone. Allow access or upload an audio file.');$('referenceStatus').textContent=reference?'Previous reference retained.':'No reference added.'}finally{requestingMic=false;controls()}
};
$('referenceFile').onchange=e=>{const file=e.target.files?.[0];e.target.value='';if(file)void setReference(file,file.name)};
$('removeReference').onclick=()=>{releaseReference();message();controls()};
$('createPrompt').oninput=controls;for(const el of document.querySelectorAll('.example'))el.onclick=()=>{$('createPrompt').value=el.dataset.prompt;controls();$('createPrompt').focus()};
$('refreshEngine').onclick=()=>{message();void refresh()};$('retryJob').onclick=()=>void reconnect();
$('createForm').onsubmit=async e=>{e.preventDefault();if($('createMusic').disabled||closed)return;
  working=true;controls();message();cancelPoll();const oldJobId=job?.id,previousJob=job,prompt=$('createPrompt').value.trim();let accepted=false;
  try{const body=creationRequest(prompt,reference?.base64??null);jobMessage('Sending your idea to the local model...');const next=await(await localCall('/api/generate',body)).json();if(!validJob(next)||next.status!=='pending')throw Error('Invalid generation submission.');job=next;jobPrompt=prompt;accepted=true;jobMessage('Your local model is creating music. This may take a while.');}
  catch(e){message(e.message||'Could not start the music generation.');job=previousJob;
    // A lost submission response may still have created a server job. Recover it
    // rather than automatically submitting a duplicate request.
    try{const info=await(await localCall('/api/generation')).json();if(validJob(info.job)&&info.job.id!==oldJobId){job=info.job;jobPrompt=prompt;accepted=job.status!=='failed'}}catch{}
    jobMessage(accepted?'Recovering your local generation job...':'',false);
  }finally{working=false;controls()}
  if(accepted)void poll();else void refresh({recover:false});
};
window.addEventListener('pagehide',event=>{cancelPoll();if(recorder?.state==='recording'){try{recorder.stop()}catch{}}stopTracks();if(event.persisted)return;closed=true;if(referenceURL)URL.revokeObjectURL(referenceURL);if(resultURL)URL.revokeObjectURL(resultURL)});
window.addEventListener('pageshow',event=>{if(event.persisted&&!closed)void refresh()});
controls();void refresh();
