// Pending handles use the server-verified stable owner scope. A fresh login
// can recover an earlier uncertain result; session tokens are never persisted.
const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
function tokenNamespace(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('登录已过期，请重新登录。');
  const words = [], bits = token.length * 8;
  for (let i=0;i<token.length;i++) words[i>>2] = (words[i>>2] || 0) | token.charCodeAt(i) << (24-(i%4)*8);
  words[bits>>5] = (words[bits>>5] || 0) | 0x80 << (24-bits%32);
  words[(((bits+64)>>9)<<4)+15] = bits;
  const h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const rot=(n,k)=>(n>>>k)|(n<<(32-k));
  for (let offset=0;offset<words.length;offset+=16) {
    const w=[];for(let i=0;i<64;i++)w[i]=i<16?(words[offset+i]||0):((rot(w[i-2],17)^rot(w[i-2],19)^(w[i-2]>>>10))+w[i-7]+(rot(w[i-15],7)^rot(w[i-15],18)^(w[i-15]>>>3))+w[i-16])|0;
    let [a,b,c,d,e,f,g,j]=h;
    for(let i=0;i<64;i++){const t=((rot(e,6)^rot(e,11)^rot(e,25))+((e&f)^(~e&g))+j+K[i]+w[i])|0;
      const u=((rot(a,2)^rot(a,13)^rot(a,22))+((a&b)^(a&c)^(b&c)))|0;
      j=g;g=f;f=e;e=(d+t)|0;d=c;c=b;b=a;a=(t+u)|0;}
    [a,b,c,d,e,f,g,j].forEach((v,i)=>{h[i]=(h[i]+v)|0;});
  }
  return h.map(v=>(v>>>0).toString(16).padStart(8,'0')).join('');
}
const validHandle = v => v && typeof v === 'object' && !Array.isArray(v)
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.operationId)
  && Number.isSafeInteger(v.issuedAtMs) && /^[0-9a-f]{64}$/.test(v.intentHash)
  && (v.expiresAtMs === undefined || Number.isSafeInteger(v.expiresAtMs));
const unavailable = () => new Error('发布结果正在核对，请稍后重试同一操作。');
let platform, pending = new Map();
function operationKey(origin,path,ownerScope) {
  if(typeof ownerScope!=='string'||!/^[0-9a-f]{64}$/.test(ownerScope))throw unavailable();
  return 'card:publication:v2:' + ownerScope + ':' + encodeURIComponent(origin + path);
}
async function runPublicationRequest(send,origin,path,options,retried=false) {
  const match = /^(\/api\/merchants\/[^/]+\/cards\/templates\/[^/]+)\/(publish|sync)$/.exec(path);
  if (!match) throw unavailable();
  const key=operationKey(origin,path,options.ownerScope), operation=match[2], controls=match[1]+'/operations';
  let handle;
  try { handle=wx.getStorageSync(key); } catch { throw unavailable(); }
  if (handle !== undefined && handle !== null && handle !== '' && !validHandle(handle)) throw unavailable();
  if (validHandle(handle)) {
    const query='?operation='+operation+'&issuedAtMs='+handle.issuedAtMs+'&intentHash='+handle.intentHash;
    const result=await send(controls+'/'+handle.operationId+query,{...options,method:'GET',data:undefined});
    if (result?.state==='committed') { try{wx.removeStorageSync(key);}catch{} return result.result; }
    if (result?.state!=='prepared') throw unavailable();
  } else {
    handle=await send(controls,{...options,method:'POST',data:{operation}});
    if(handle?.mode==='direct') return send(path,options);
    if(!validHandle(handle))throw unavailable();
    handle={operationId:handle.operationId,issuedAtMs:handle.issuedAtMs,intentHash:handle.intentHash,
      ...(handle.expiresAtMs===undefined?{}:{expiresAtMs:handle.expiresAtMs}),uncertain:false};
    try { wx.setStorageSync(key,handle); const saved=wx.getStorageSync(key);if(!validHandle(saved)||saved.intentHash!==handle.intentHash||saved.operationId!==handle.operationId)throw unavailable(); }
    catch { throw unavailable(); }
  }
  const wasUncertain=handle.uncertain!==false;
  // Persist the uncertainty fence before dispatch, including process death
  // between the network write and its response.
  handle={...handle,uncertain:true};
  try { wx.setStorageSync(key,handle);if(wx.getStorageSync(key)?.uncertain!==true)throw unavailable(); }
  catch { throw unavailable(); }
  try {
    const result=await send(path,{...options,extraHeaders:{'Idempotency-Key':handle.operationId,
      'X-Card-Operation-Issued-At':String(handle.issuedAtMs),'X-Card-Operation-Hash':handle.intentHash}});
    try{wx.removeStorageSync(key);}catch{ /* A later reconcile returns the frozen first receipt. */ }
    return result;
  } catch(error) {
    // Even a later 4xx cannot prove that an earlier unknown commit rolled back.
    // Keep the handle until authoritative recovery or an explicit abort.
    if(!wasUncertain&&!retried&&error.status===409&&error.code==='business_source_changed') {
      const query='?operation='+operation+'&issuedAtMs='+handle.issuedAtMs+'&intentHash='+handle.intentHash;
      const sealed=await send(controls+'/'+handle.operationId+query,{...options,method:'DELETE',data:undefined});
      if(sealed?.state==='committed') { try{wx.removeStorageSync(key);}catch{} return sealed.result; }
      if(sealed?.state==='aborted') { try{wx.removeStorageSync(key);}catch{throw unavailable();} return runPublicationRequest(send,origin,path,options,true); }
    }
    throw error;
  }
}
function publicationRequest(send,origin,path,options) {
  if(platform!==wx){platform=wx;pending=new Map();}
  let key;try{key=operationKey(origin,path,options.ownerScope);}catch(error){return Promise.reject(error);}
  if(pending.has(key))return pending.get(key);
  const work=runPublicationRequest(send,origin,path,options).finally(()=>{pending.delete(key);});
  pending.set(key,work);return work;
}
module.exports={publicationRequest,tokenNamespace};
