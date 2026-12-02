// Versioned, bounded transcription settings. Balanced + full range is identical
// to the previous Basic Pitch invocation; alternative profiles are experimental.
export const PITCH_PROFILES=Object.freeze(['balanced','clean','sensitive']);
export const PITCH_FRAME_OVERHEAD=7;
const MAGIC=Buffer.from('RNP1');
const invalid=()=>Object.assign(Error('Invalid neural transcription settings'),{status:400});
export function pitchOptions(profile='balanced',minPitch=0,maxPitch=127){
  if(!PITCH_PROFILES.includes(profile)||!Number.isInteger(minPitch)||!Number.isInteger(maxPitch)||minPitch<0||maxPitch>127||minPitch>maxPitch)throw invalid();
  return {profile,minPitch,maxPitch};
}
export function readPitchOptions(headers={}){
  const integer=(value,fallback)=>{if(value===undefined)return fallback;if(typeof value!=='string'||! /^(0|[1-9]\d{0,2})$/.test(value))throw invalid();return Number(value)};
  return pitchOptions(headers['x-resonance-neural-profile'],integer(headers['x-resonance-min-pitch'],0),integer(headers['x-resonance-max-pitch'],127));
}
export function pitchFrame(wav,options={}){
  const {profile,minPitch,maxPitch}=pitchOptions(options.profile,options.minPitch,options.maxPitch);
  if(!Buffer.isBuffer(wav))throw invalid();
  if(profile==='balanced'&&minPitch===0&&maxPitch===127)return wav;
  return Buffer.concat([MAGIC,Buffer.from([PITCH_PROFILES.indexOf(profile),minPitch,maxPitch]),wav]);
}
