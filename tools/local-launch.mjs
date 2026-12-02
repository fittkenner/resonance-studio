// Start the free local studio. No installation, network requests or model
// downloads. Only discover existing, separately installed components.
import {statSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp} from '../server.mjs';
import {startupConfig} from '../backend/preview.mjs';
import {localDoctor} from './local-doctor.mjs';
const ROOT=fileURLToPath(new URL('../',import.meta.url));
const isFile=path=>{try{return statSync(path).isFile()}catch{return false}};
const canPython=path=>{try{const r=spawnSync(path,['-c','import sys;raise SystemExit(0 if sys.version_info.major==3 else 1)'],{timeout:5000,stdio:'ignore',windowsHide:true});return !r.error&&r.status===0}catch{return false}};
export function localLaunchConfig({env=process.env,args=[],platform=process.platform,root=ROOT,exists=isFile,hasPython=canPython}={}){
  const selected={...env};if(selected.RESONANCE_MODE&&selected.RESONANCE_MODE!=='local')throw Error('Local launcher cannot run preview mode');
  selected.RESONANCE_MODE='local';let diagnose=false,autoFont=true;
  for(const arg of args){if(arg==='--diagnose'){diagnose=true;continue}if(arg==='--no-auto-font'){autoFont=false;continue}if(arg==='--ace-local'){selected.RESONANCE_ACE_URL=selected.RESONANCE_ACE_URL||'http://127.0.0.1:8001';continue}const m=/^--(port|soundfont|python|ml-python|demucs-python)=(.+)$/.exec(arg);if(!m)throw Error('Unknown or incomplete local launcher option');const key={port:'PORT',soundfont:'RESONANCE_SOUNDFONT',python:'RESONANCE_PYTHON','ml-python':'RESONANCE_ML_PYTHON','demucs-python':'RESONANCE_DEMUCS_PYTHON'}[m[1]];selected[key]=m[2]}
  const config=startupConfig(selected),discovered=[];
  if(!selected.RESONANCE_SOUNDFONT&&autoFont){const candidates=[join(root,'assets','GeneralMIDI.sf2')];if(platform==='linux')candidates.push('/usr/share/sounds/sf2/TimGM6mb.sf2','/usr/share/sounds/sf2/default-GM.sf2');const font=candidates.find(exists);if(font){selected.RESONANCE_SOUNDFONT=font;discovered.push('Installed local General MIDI SoundFont found')}}
  if(selected.RESONANCE_SOUNDFONT&&!selected.RESONANCE_PYTHON){const python=(platform==='win32'?['python','python3']:['python3','python']).find(hasPython);if(python){selected.RESONANCE_PYTHON=python;discovered.push('Local Python 3 found for sampled instruments')}}
  // Auto-detect only the named, already installed project-local environments.
  // Do not test arbitrary global packages or download weights.
  for(const [folder,key] of [['.venv-pitch','RESONANCE_ML_PYTHON'],['.venv-demucs','RESONANCE_DEMUCS_PYTHON']]){
    if(selected[key]||(folder==='.venv-pitch'&&platform!=='linux'))continue;const path=join(root,folder,platform==='win32'?'Scripts':'bin',platform==='win32'?'python.exe':'python');if(exists(path)&&hasPython(path)){selected[key]=path;discovered.push(`Existing ${folder} Python found; model readiness unverified`)}}
  const hostname=config.host.includes(':')?`[${config.host}]`:config.host;
  return {env:selected,config,diagnose,discovered,url:`http://${hostname}:${config.port}`};
}
export async function startLocal(options={}){
  const launch=localLaunchConfig(options);if(launch.diagnose)return {launch,report:localDoctor({env:launch.env})};
  // Pass selected executable paths and model URLs explicitly; CLI workers
  // inherit the existing process environment for other runtime settings.
  const server=createApp({soundfont:launch.env.RESONANCE_SOUNDFONT||'',python:launch.env.RESONANCE_PYTHON||'python3',mlPython:launch.env.RESONANCE_ML_PYTHON||'',demucsPython:launch.env.RESONANCE_DEMUCS_PYTHON||'',aceUrl:launch.env.RESONANCE_ACE_URL||'',aceToken:launch.env.RESONANCE_ACE_TOKEN||''});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(launch.config.port,launch.config.host,()=>{server.off('error',reject);resolve()})});
  return {launch,server};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const result=await startLocal({args:process.argv.slice(2)});for(const message of result.launch.discovered)console.log(message);if(result.report){console.log(JSON.stringify(result.report,null,2));if(result.report.checks.core.state==='missing')process.exitCode=1}else{console.log(`Resonance Studio is running locally: ${result.launch.url}`);console.log('Open this address in your browser. No external inference or automatic downloads. Press Ctrl+C to stop.');const close=()=>{result.server.close();result.server.closeAllConnections()};process.once('SIGINT',close);process.once('SIGTERM',close)}}catch(error){console.error(error.code==='EADDRINUSE'?'The local port is already in use. Choose another with --port=8766.':error.message);process.exitCode=1}
}
