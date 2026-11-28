import {createHash,timingSafeEqual} from 'node:crypto';
const loopback=new Set(['127.0.0.1','::1','::ffff:127.0.0.1']);
const digest=s=>createHash('sha256').update(s).digest();

export function startupConfig(env=process.env){
  const mode=env.RESONANCE_MODE||'local',host=env.HOST||'127.0.0.1',port=Number(env.PORT||8765);
  if(!['local','preview'].includes(mode)||!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid server configuration');
  if(mode==='local'&&!loopback.has(host))throw Error('Local mode must bind a loopback address; use protected preview mode for a public bind');
  const preview=mode==='preview'?previewPolicy(env.RESONANCE_PREVIEW_PASSWORD,env.RESONANCE_PUBLIC_ORIGIN):null;
  return {host,port,preview};
}

// A deliberately narrow single-user preview, not a multi-user authentication system.
// The deployment MUST place this behind a TLS-terminating proxy.
export function previewPolicy(password,origin){
  if(typeof password!=='string'||password.length<32||password.length>128||!/^[A-Za-z0-9_-]+$/.test(password))throw Error('Preview requires a 32-128 character random URL-safe password');
  let url;try{url=new URL(origin)}catch{throw Error('Preview requires its exact public HTTPS origin')}
  if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Preview requires its exact public HTTPS origin');
  const expected=digest('Basic '+Buffer.from('studio:'+password).toString('base64'));
  return req=>{
    // Health checks intentionally reveal no operational details and do not invoke native providers.
    if(req.url==='/healthz'&&['GET','HEAD'].includes(req.method))return {health:true};
    if(req.headers.host!==url.host||req.headers['sec-fetch-site']==='cross-site'||(req.headers.origin&&req.headers.origin!==origin))return {status:403};
    const header=req.headers.authorization;
    if(typeof header!=='string'||header.length>256||!timingSafeEqual(digest(header),expected))return {status:401};
    if(!['GET','HEAD'].includes(req.method))return {status:403};
    return {allow:true};
  };
}
