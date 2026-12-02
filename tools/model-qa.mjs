// Explicit, offline-first local acceptance runner. Never installs a runtime,
// downloads weights, invokes hosted CI, or treats a skipped model as a pass.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {localLaunchConfig} from './local-launch.mjs';
import {localDoctor} from './local-doctor.mjs';
const ROOT=fileURLToPath(new URL('../',import.meta.url));
export const ENGINES=Object.freeze(['sampled','neural','separation','generation']);
const TESTS={
  sampled:{files:['tests/sampled.test.mjs'],pattern:'^(real FluidSynth stereo rendering|actual sampled HTTP WAV output|real sampled mixer|real standard GM percussion|actual sampled performance edits|real sampled automation)',count:6,timeout:300000},
  neural:{files:['tests/pitch.test.mjs','tests/model-benchmark.test.mjs'],pattern:'^(actual Basic Pitch neural inference|real Basic Pitch characterization|actual Basic Pitch on sampled)',count:3,timeout:1500000},
  separation:{files:['tests/separation.test.mjs'],pattern:'^actual optional Demucs model',count:1,timeout:420000},
  generation:{files:['tests/generation.test.mjs','tests/generation-edit.test.mjs','tests/creator.test.mjs'],pattern:'^(actual optional ACE-Step model|actual ACE-Step (cover|repaint) inference|actual ACE-Step simple creator reference inference)',count:4,timeout:2500000}
};
export function qaArgs(args){
  let selected=null,confirmAce=false;
  for(const arg of args){if(arg==='--confirm-local-ace'){if(confirmAce)throw Error('Repeated ACE-Step confirmation');confirmAce=true;continue}const match=/^--run=(all|sampled|neural|separation|generation)$/.exec(arg);if(!match||selected)throw Error('Use --run=sampled|neural|separation|generation|all and optionally --confirm-local-ace');selected=match[1]}
  return {selected:selected==='all'||!selected?[...ENGINES]:[selected],run:!!selected,confirmAce};
}
export function modelPlan({selected,confirmAce=false,checks,env}){
  // Do not let stale test-only environment variables select a different model
  // or activate the more expensive generation tests behind the user's back.
  const base={...env};for(const key of ['RESONANCE_TEST_SOUNDFONT','RESONANCE_TEST_ML_PYTHON','RESONANCE_TEST_DEMUCS_PYTHON','RESONANCE_TEST_ACE_URL','RESONANCE_TEST_ACE_EDIT'])delete base[key];
  return selected.map(engine=>{
    const test=TESTS[engine];if(!test)throw Error('Unknown model acceptance group');
    const config={...base};let reason=null;
    if(checks.core.state!=='ready'||checks.server.state!=='ready')reason='Valid local core/server configuration required.';
    else if(checks[engine].state!=='configured')reason=checks[engine].message;
    else if(engine==='neural'&&checks.sampled.state!=='configured')reason='Configure a General MIDI SoundFont as well for the full sampled transcription benchmark.';
    else if(engine==='generation'&&!confirmAce)reason='Confirm the loopback ACE-Step server uses only installed local models, with no external generation or paid services, using --confirm-local-ace.';
    if(engine==='sampled'||engine==='neural')config.RESONANCE_TEST_SOUNDFONT=base.RESONANCE_SOUNDFONT;
    if(engine==='neural')config.RESONANCE_TEST_ML_PYTHON=base.RESONANCE_ML_PYTHON;
    if(engine==='separation')config.RESONANCE_TEST_DEMUCS_PYTHON=base.RESONANCE_DEMUCS_PYTHON;
    if(engine==='generation'){config.RESONANCE_TEST_ACE_URL=base.RESONANCE_ACE_URL;config.RESONANCE_TEST_ACE_EDIT='1'}
    // A report never includes env or tokens; the private execution plan does.
    return {engine,reason,env:config,args:['--test','--test-concurrency=1','--test-reporter=tap','--test-name-pattern='+test.pattern,...test.files],expected:test.count,timeout:test.timeout};
  });
}
export function summarizeTest(result,expected){
  const output=String(result.stdout??'');const counts={};for(const name of ['tests','pass','fail','cancelled','skipped','todo']){const matches=[...output.matchAll(new RegExp(`^# ${name} (\\d+)\\r?$`,'gm'))];counts[name]=matches.length===1?Number(matches[0][1]):null}
  const success=!result.error&&result.status===0&&counts.tests===expected&&counts.pass===expected&&['fail','cancelled','skipped','todo'].every(k=>counts[k]===0);
  return {state:success?'passed':'failed',expected,...counts,...(result.error?{reason:result.error.code==='ETIMEDOUT'?'Local acceptance timed out.':'Local acceptance process could not run.'}:!success?{reason:'Required test count or result mismatch; inspect the individual local test suite.'}:{})};
}
export function runModelPlan(plan,{run=false,execute=spawnSync}={}){
  const results=[];
  for(const item of plan){
    if(item.reason){results.push({engine:item.engine,state:'blocked',reason:item.reason});continue}
    if(!run){results.push({engine:item.engine,state:'configured',reason:'Not executed. Configuration is not verified inference.'});continue}
    const started=Date.now();
    const result=execute(process.execPath,item.args,{cwd:ROOT,env:item.env,encoding:'utf8',maxBuffer:4*1024*1024,timeout:item.timeout,windowsHide:true});
    const summary=summarizeTest(result,item.expected);results.push({engine:item.engine,...summary,elapsedMs:Date.now()-started});
  }
  return results;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const args=qaArgs(process.argv.slice(2)),launch=localLaunchConfig({}),doctor=localDoctor({env:launch.env}),plan=modelPlan({...args,checks:doctor.checks,env:launch.env});const results=runModelPlan(plan,args);console.log(JSON.stringify({policy:'Local acceptance only; no automatic installs, model downloads or hosted compute. External model server must be independently configured for local inference.',executed:args.run,results},null,2));if(args.run&&results.some(x=>x.state!=='passed'))process.exitCode=1}catch(e){console.error('Local model QA configuration error:',e.message);process.exitCode=1}
}
