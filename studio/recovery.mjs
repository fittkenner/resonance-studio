import {validateArrangement} from './arrangement.mjs';
const KEY='latest-notes',DATABASE='resonance-recovery',STORE='drafts';
export function recoveryRecord(project,savedAt=Date.now()){
  if(!Number.isSafeInteger(savedAt)||savedAt<0)throw Error('Invalid recovery timestamp');
  return {version:1,savedAt,project:validateArrangement(project)};
}
export function validateRecovery(record){
  if(!record||record.version!==1||!Number.isSafeInteger(record.savedAt)||record.savedAt<0)throw Error('Invalid recovery snapshot');
  return recoveryRecord(record.project,record.savedAt);
}
// Save one atomic, notes-only snapshot. No microphone audio or model output
// is written by this module. A failed transaction leaves the previous record.
export function indexedRecovery(indexedDB){
  let opening;
  function open(){
    if(!indexedDB) return Promise.reject(Error('Browser storage unavailable'));
    return opening??=new Promise((resolve,reject)=>{
      const req=indexedDB.open(DATABASE,1);
      req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE)};
      req.onerror=()=>reject(req.error||Error('Recovery storage unavailable'));
      req.onblocked=()=>reject(Error('Recovery storage is blocked by another tab'));
      req.onsuccess=()=>{const db=req.result;db.onversionchange=()=>{db.close();opening=undefined};resolve(db)};
    }).catch(error=>{opening=undefined;throw error});
  }
  async function transact(mode,action){const db=await open();return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,mode),req=action(tx.objectStore(STORE));
    tx.oncomplete=()=>resolve(req.result);tx.onerror=()=>reject(tx.error||Error('Recovery transaction failed'));tx.onabort=()=>reject(tx.error||Error('Recovery transaction aborted'));
  })}
  return {read:()=>transact('readonly',store=>store.get(KEY)),write:r=>transact('readwrite',store=>store.put(r,KEY)),clear:()=>transact('readwrite',store=>store.delete(KEY))};
}
// Coalesce updates while a write is pending, without losing the newest edit.
// Explicit enable/disable; never silently replace an existing saved draft.
export function recoveryController(store,{onStatus=()=>{},clock=Date.now}={}){
  let enabled=false,pending=null,running=null,inFlight=null,last=null,failed=null;
  function notify(status){try{onStatus(status)}catch{}}
  async function drain(){
    while(pending&&enabled){const next=pending;pending=null;inFlight=next.key;
      try{const record=recoveryRecord(next.project,clock());await store.write(record);last=next.key;failed=null;notify({kind:'saved',savedAt:record.savedAt})}
      catch{failed=next;notify({kind:'error'});if(!pending)break}
      finally{inFlight=null}
    }
  }
  function start(){if(!running)running=drain().finally(()=>{running=null;if(pending&&enabled)start()});return running}
  function queue(project){if(!enabled)return;const valid=validateArrangement(project),key=JSON.stringify(valid);if(key===pending?.key||(!running&&key===last&&!failed))return;if(key===inFlight){pending=null;return}pending={project:valid,key};start()}
  async function flush(){while(running)await running;return !failed}
  async function disable(){enabled=false;pending=null;await flush();last=null;failed=null;notify({kind:'off'})}
  return {
    get enabled(){return enabled},
    async read(){const value=await store.read();return value===undefined||value===null?null:validateRecovery(value)},
    enable(){enabled=true;last=null;failed=null;notify({kind:'ready'})},
    queue,flush,disable,
    async forget(){await disable();await store.clear();notify({kind:'cleared'})}
  };
}
