import {wavFile} from './music.mjs';
import {timePitch} from './time-pitch.mjs';
const RATE=44100,MAX_FRAMES=60*RATE;
const inRange=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max;
function validateChannels(channels){
  if(!Array.isArray(channels)||channels.length<1||channels.length>2||!(channels[0] instanceof Float32Array)||channels[0].length<1||channels[0].length>MAX_FRAMES||!channels.every(c=>c instanceof Float32Array&&c.length===channels[0].length))throw Error('Invalid source audio');
  return channels[0].length;
}
// Envelope preserves transient peaks from both channels, not just averages.
export function waveformPeaks(channels,bins=240){
  const frames=validateChannels(channels);if(!Number.isInteger(bins)||bins<1||bins>1024)throw Error('Invalid waveform resolution');
  const result=[];bins=Math.min(bins,frames);
  for(let i=0;i<bins;i++){let min=1,max=-1;const start=Math.floor(i*frames/bins),end=Math.floor((i+1)*frames/bins);
    for(let j=start;j<end;j++)for(const c of channels){const x=c[j];if(!Number.isFinite(x))throw Error('Invalid source sample');min=Math.min(min,x);max=Math.max(max,x)}
    result.push([Math.max(-1,Math.min(1,min)),Math.max(-1,Math.min(1,max))]);
  }return result;
}
// Crop with sample-accurate rounded boundaries; fades operate on the edited
// timeline, including when reversed. Never mutate decoded source channels.
export function editSource(channels,settings={}){
  const frames=validateChannels(channels),duration=frames/RATE;
  if(!settings||typeof settings!=='object'||Array.isArray(settings))throw Error('Invalid source settings');
  const {start=0,end=duration,gainDb=0,fadeIn=0,fadeOut=0,reverse=false,timeScale=1,semitones=0}=settings;
  if(!inRange(start,0,duration)||!inRange(end,0,duration)||end<=start||!inRange(gainDb,-24,12)||!inRange(fadeIn,0,5)||!inRange(fadeOut,0,5)||typeof reverse!=='boolean')throw Error('Invalid source edit range or settings');
  const a=Math.round(start*RATE),b=Math.min(frames,Math.round(end*RATE)),length=b-a;
  if(length<1)throw Error('Selection is too short');
  const selection=channels.map(()=>new Float32Array(length));
  for(let i=0;i<length;i++){const pos=reverse?b-1-i:a+i;for(let c=0;c<channels.length;c++){const x=channels[c][pos];if(!Number.isFinite(x))throw Error('Invalid source sample');selection[c][i]=x}}
  const out=timePitch(selection,timeScale,semitones),outputFrames=out[0].length,gain=10**(gainDb/20),fi=Math.round(fadeIn*RATE),fo=Math.round(fadeOut*RATE);let peak=0;
  for(let i=0;i<outputFrames;i++){
    const edge=Math.min(1,fi?i/fi:1,fo?(outputFrames-1-i)/fo:1);
    for(const c of out){c[i]*=gain*edge;if(!Number.isFinite(c[i]))throw Error('Invalid processed sample');peak=Math.max(peak,Math.abs(c[i]))}
  }
  // A single attenuation factor avoids clipping without moving the stereo image.
  const safetyGain=peak>.98?.98/peak:1;
  if(safetyGain<1)for(const c of out)for(let i=0;i<c.length;i++)c[i]*=safetyGain;
  return {wav:wavFile(out,RATE),duration:outputFrames/RATE,safetyGain};
}
