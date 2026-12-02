import {transcribe} from './music.mjs';
import {transcribeExpressive} from './expressive-transcription.mjs';
self.onmessage = ({data}) => {
  try { const samples=new Float32Array(data.samples);self.postMessage(data.expressive===true?transcribeExpressive(samples,data.rate,data.bpm):{notes:transcribe(samples,data.rate,data.bpm)}); }
  catch (error) { self.postMessage({error:error.message}); }
};
