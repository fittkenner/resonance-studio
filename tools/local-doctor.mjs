// Offline diagnostics only: no packages, model weights, network or credentials.
import {statSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {homedir,totalmem,availableParallelism} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {startupConfig} from '../backend/preview.mjs';
import {generationEngine} from '../backend/generation.mjs';
const ROOT=fileURLToPath(new URL('../',import.meta.url));
const MODEL_FILE='955717e8-8726e21a.th';
function fileExists(path){try{return !!path&&statSync(path).isFile()}catch{return false}}
function pyInfo(executable){
  if(!executable)return null;
  const code="import importlib.util,json,sys;print(json.dumps({'version':list(sys.version_info[:3]),'modules':{n:importlib.util.find_spec(n) is not None for n in ['basic_pitch','demucs','torch','torchaudio','soundfile']}}))";
  const result=spawnSync(executable,['-c',code],{encoding:'utf8',timeout:5000,maxBuffer:16384,windowsHide:true});
  if(result.error||result.status!==0)return null;
  try{return JSON.parse(result.stdout)}catch{return null}
}
function checkpointPath(env){const base=env.TORCH_HOME||join(env.XDG_CACHE_HOME||join(homedir(),'.cache'),'torch');return join(base,'hub','checkpoints',MODEL_FILE)}
function status(state,message){return {state,message}}
export function localDoctor({env=process.env,platform=process.platform,version=process.versions.node,root=ROOT,inspectPython=pyInfo,isFile=fileExists}={}){
  const report={policy:'offline diagnostics; no downloads or network requests',platform,node:version,architecture:process.arch,memoryGiB:Math.round(totalmem()/1024**3*10)/10,logicalCpus:availableParallelism(),checks:{}};
  const c=report.checks;
  c.core=Number(version.split('.')[0])>=20?status('ready','Node.js core meets the minimum version. Run npm run qa for validation.'):status('missing','Install free Node.js 20 or newer.');
  try{const cfg=startupConfig(env);c.server=cfg.preview?status('preview','Protected preview configuration; no native model processing.'):status('ready',`Local bind ${cfg.host}:${cfg.port}.`)}catch(e){c.server=status('invalid',e.message)}
  const py=inspectPython(env.RESONANCE_PYTHON|| (platform==='win32'?'python':'python3'));
  const font=env.RESONANCE_SOUNDFONT;
  const candidates=[join(root,'assets','GeneralMIDI.sf2'),'/usr/share/sounds/sf2/TimGM6mb.sf2','/usr/share/sounds/sf2/default-GM.sf2'];
  const found=candidates.find(isFile);
  c.sampled=!font?status('optional',found?'A local SoundFont was found. Configure RESONANCE_SOUNDFONT to enable and probe it.':'Install a freely licensed General MIDI SoundFont and FluidSynth if desired.'):!isFile(font)?status('missing','Configured SoundFont is missing.'):!py?status('missing','Configured SoundFont exists, but Python is unavailable.'):status('configured','SoundFont and Python found. Studio readiness probe must verify FluidSynth and the full instrument bank.');
  const pitch=inspectPython(env.RESONANCE_ML_PYTHON);
  c.neural=platform!=='linux'?status('optional','Current Basic Pitch bridge is verified on Linux only; use fast browser transcription.'):!env.RESONANCE_ML_PYTHON?status('optional','Configure the separate Linux CPython 3.10 Basic Pitch environment if desired.'):!pitch?.modules?.basic_pitch?status('missing','Configured Python cannot find Basic Pitch.'):status('configured','Basic Pitch package found; actual model load and inference are not checked by doctor.');
  const demucs=inspectPython(env.RESONANCE_DEMUCS_PYTHON);
  c.separation=!env.RESONANCE_DEMUCS_PYTHON?status('optional','Configure a local Demucs environment if desired.'):!demucs||!['demucs','torch','torchaudio','soundfile'].every(m=>demucs.modules?.[m])?status('missing','Configured Python is missing a required Demucs package.'):!isFile(checkpointPath(env))?status('missing','Official Demucs weights not found. Run the explicit free checkpoint preparation command.'):status('configured','Checkpoint filename and packages found; studio must validate checksum and load the model.');
  try{c.generation=generationEngine({aceUrl:env.RESONANCE_ACE_URL||'',aceToken:env.RESONANCE_ACE_TOKEN||''}).configured?status('configured','Local ACE-Step endpoint configured; server availability, weights and inference have not been checked.'):status('optional','Start your own compatible free local ACE-Step server to enable waveform generation.')}catch{c.generation=status('invalid','ACE-Step configuration must use a loopback HTTP endpoint and a valid local token.')}
  return report;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const report=localDoctor();if(process.argv.includes('--json'))console.log(JSON.stringify(report,null,2));else{console.log('Resonance local setup check (no network or downloads)');console.log(`${report.platform} ${report.architecture}; Node ${report.node}; ${report.memoryGiB} GiB RAM; ${report.logicalCpus} logical CPUs`);for(const [name,item] of Object.entries(report.checks))console.log(`${name.padEnd(12)} ${item.state.padEnd(11)} ${item.message}`);console.log('Optional engine configuration is not proof of working inference. See README.md.');}if(['missing','invalid'].includes(report.checks.core.state)||report.checks.server.state==='invalid')process.exitCode=1;
}
