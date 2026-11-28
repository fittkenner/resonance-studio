import {transcribe} from './music.mjs';
self.onmessage = ({data}) => {
  try { self.postMessage({notes:transcribe(new Float32Array(data.samples),data.rate,data.bpm)}); }
  catch (error) { self.postMessage({error:error.message}); }
};
