import {masterSettings} from './mastering.mjs';
// Realtime Web Audio audition graph, not the deterministic offline master.
// All nodes are owned by the graph and disconnected on stop. Fixed feedback
// below unity, conservative input headroom, and a final safety compressor.
export function createLiveEffects(context,settings={},destination=context.destination){
  const nodes=[],make=(name,...args)=>{const n=context[name](...args);nodes.push(n);return n};
  const initial=masterSettings(settings);let closed=false;
  const input=make('createGain'),hp=make('createBiquadFilter'),low=make('createBiquadFilter'),mid=make('createBiquadFilter'),high=make('createBiquadFilter'),compressor=make('createDynamicsCompressor');
  const d=make('createDelay',.6),feedback=make('createGain'),dDry=make('createGain'),dWet=make('createGain'),echo=make('createGain');
  const room=make('createConvolver'),rDry=make('createGain'),rWet=make('createGain'),out=make('createGain'),safety=make('createDynamicsCompressor');
  input.gain.value=.45;hp.type='highpass';hp.Q.value=.707;low.type='lowshelf';low.frequency.value=180;mid.type='peaking';mid.frequency.value=1200;mid.Q.value=.9;high.type='highshelf';high.frequency.value=6500;
  compressor.threshold.value=-18;compressor.knee.value=6;compressor.attack.value=.008;compressor.release.value=.1;
  safety.threshold.value=-3;safety.knee.value=0;safety.ratio.value=20;safety.attack.value=.003;safety.release.value=.08;feedback.gain.value=.25;
  // Deterministic, short stereo room impulse. No external impulse asset.
  const length=Math.round(context.sampleRate*.8),impulse=context.createBuffer(2,length,context.sampleRate);let seed=0x5245534f;
  for(let ch=0;ch<2;ch++){const a=impulse.getChannelData(ch);for(let i=0;i<length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;a[i]=(seed/2147483648-1)*(1-i/length)**3*.3}a[0]+=.25;}
  room.buffer=impulse;room.normalize=true;
  input.connect(hp).connect(low).connect(mid).connect(high).connect(compressor);
  compressor.connect(dDry).connect(echo);compressor.connect(d);d.connect(feedback).connect(d);d.connect(dWet).connect(echo);
  echo.connect(rDry).connect(out);echo.connect(room).connect(rWet).connect(out);out.connect(safety).connect(destination);
  function set(param,value,now,instant){if(instant)param.value=value;else{param.cancelScheduledValues(now);param.setTargetAtTime(value,now,.025)}}
  function update(raw,instant=false){if(closed)throw Error('Live effects graph is closed');const v=masterSettings(raw),now=context.currentTime;
    set(hp.frequency,v.lowCut?35:10,now,instant);set(low.gain,v.lowDb,now,instant);set(mid.gain,v.midDb,now,instant);set(high.gain,v.highDb,now,instant);set(compressor.ratio,v.compression,now,instant);
    set(d.delayTime,v.delayMs/1000,now,instant);set(dDry.gain,1-v.delay,now,instant);set(dWet.gain,v.delay,now,instant);set(rDry.gain,1-v.reverb,now,instant);set(rWet.gain,v.reverb,now,instant);
    // Silence a disabled feedback path so toggling delay does not replay old wet signal.
    set(feedback.gain,v.delay>0?.25:0,now,instant);
  }
  function close(){if(closed)return;closed=true;for(const node of nodes)try{node.disconnect()}catch{}}
  try{update(initial,true)}catch(e){close();throw e}
  return {input,update,close,tailSeconds:2.6};
}
