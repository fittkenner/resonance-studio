export function frequencyToMidi(hz){return 69+12*Math.log2(hz/440)}
export function detectPitch(frame,rate){
 const n=frame.length; let mean=0; for(const x of frame)mean+=x/n;
 const x=Float64Array.from(frame,v=>v-mean); let energy=0; for(const v of x)energy+=v*v;
 if(Math.sqrt(energy/n)<0.008)return null;
 const lo=Math.floor(rate/1000),hi=Math.min(Math.ceil(rate/65),Math.floor(n/2));
 const scores=new Float64Array(hi+1);
 for(let lag=lo;lag<=hi;lag++){let a=0,b=0,c=0;for(let i=0;i<n-lag;i++){a+=x[i]*x[i+lag];b+=x[i]*x[i];c+=x[i+lag]*x[i+lag]}scores[lag]=a/Math.sqrt(b*c||1)}
 let best=lo;for(let i=lo+1;i<=hi;i++)if(scores[i]>scores[best])best=i;
 if(scores[best]<.75)return null;
 for(let i=lo+1;i<hi;i++)if(scores[i]>=.9*scores[best]&&scores[i]>=scores[i-1]&&scores[i]>=scores[i+1]){best=i;break}
 return Math.round(frequencyToMidi(rate/best));
}
export function transcribe(samples,rate,bpm=120){
 const hop=Math.round(rate*.03),size=Math.round(rate*.045),notes=[];let pitch=null,start=0;
 function finish(end){if(pitch!==null&&end-start>=.09)notes.push({pitch,start:start*bpm/60,duration:(end-start)*bpm/60,velocity:.75})}
 for(let i=0;i+size<=samples.length;i+=hop){const p=detectPitch(samples.subarray(i,i+size),rate);if(p!==pitch){finish(i/rate);pitch=p;start=i/rate}}
 finish(samples.length/rate);return notes.filter(n=>n.pitch>=0&&n.pitch<=127);
}
export function quantize(notes,step=.25){return notes.map(n=>({...n,start:Math.round(n.start/step)*step,duration:Math.max(step,Math.round(n.duration/step)*step)}))}
export function midiFile(notes,bpm=120,program=0){
 const events=[];for(const n of notes){let t=Math.max(0,Math.round(n.start*480));events.push([t,0x90,n.pitch,Math.round(n.velocity*127)],[t+Math.max(1,Math.round(n.duration*480)),0x80,n.pitch,0])}
 events.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);const tempo=Math.round(60000000/bpm);const track=[0,255,81,3,tempo>>16&255,tempo>>8&255,tempo&255,0,192,program];let last=0;
 function vlq(x){const a=[x&127];while((x>>=7)>0)a.unshift((x&127)|128);return a}
 for(const [t,...data] of events){track.push(...vlq(t-last),...data);last=t}track.push(0,255,47,0);
 const l=track.length;return Uint8Array.from([77,84,104,100,0,0,0,6,0,0,0,1,1,224,77,84,114,107,l>>>24,l>>>16&255,l>>>8&255,l&255,...track]);
}
