import {masterWav} from './mastering.mjs';
import {editSource} from './audio-edit.mjs';
self.onmessage=({data})=>{
  try{
    let result;
    if(data.kind==='master')result={wav:masterWav(data.bytes,data.settings)};
    else if(data.kind==='edit')result=editSource(data.channels,data.settings);
    else throw Error('Unknown audio operation');
    self.postMessage(result,[result.wav.buffer]);
  }catch(e){self.postMessage({error:e.message})}
};
