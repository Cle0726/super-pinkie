// Short-lived, process-local review tickets. Never serialize window titles,
// field names, values, UIA tokens, session keys or executable operations.
// All access is inside the same exclusive desktop lease.
import {createHmac,randomBytes,randomUUID} from 'node:crypto';

const stores=new WeakMap();
const lifetime=15*60_000;
const limit=64;
const invalid=()=>{throw Error('接力断点不存在、已过期或不属于本次会话与窗口。先重新核对，不自动重发。');};

export function openRelayCheckpoint(owner,plan,id){
  if(id!==undefined&&(typeof id!=='string'||id.length!==36))invalid();
  const {driver,sessionKey,workspaceDir}=owner||{};
  if(!driver||typeof sessionKey!=='string'||!sessionKey.trim()){
    if(id!==undefined)invalid();
    return;
  }
  if(!stores.has(driver))stores.set(driver,{key:randomBytes(32),entries:new Map()});
  const {key,entries}=stores.get(driver);
  const digest=response=>createHmac('sha256',key).update(JSON.stringify(response)).digest('hex');
  const scope=digest(['relay',sessionKey,workspaceDir??'',
    plan.targets.map(w=>[w.pid,w.window_id,w.window_title,w.context_label??null]),
    plan.mapping.map(m=>[m.from,m.via,m.to])]);
  const fingerprint=values=>digest(['content',scope,values]);
  const now=Date.now();
  for(const [k,r] of entries)if(r.expires<=now)entries.delete(k);
  const old=entries.get(scope);
  if(id!==undefined&&old?.id!==id)invalid();
  const describe=r=>r?{resume_id:r.id,expiresAt:r.expires,reviewed:r.reviewed}:{};
  if(old&&(!id||(!plan.preview&&!old.reviewed))){
    old.reviewed=false;
    return {blocked:{ok:false,action:'window_relay',...describe(old),submitted:false,
      filled:0,mayHaveExecuted:false,error:'上次接力未完成。本次未写入。请先带原参数、resume_id 和 preview_only:true 只读核对；确认后才能继续。'}};
  }
  // A successful review is good for ONE attempt. Even a reviewed task is
  // rechecked from the live provider before any write.
  if(old)old.reviewed=false;
  return {
    held:old?.held||[],
    matches(values){return !old||(Date.now()<old.expires&&old.content===fingerprint(values));},
    interrupt(values,confirmed,pending,filled){
      if(pending<0&&!filled)return describe(old);
      // Include an unacknowledged dispatch. An empty field cannot prove
      // that its previous write did not land; it must never be replayed.
      const held=new Set([...(old?.held||[]),...confirmed]);
      if(pending>=0)held.add(pending);
      const entry={id:randomUUID(),expires:Date.now()+lifetime,reviewed:false,
        content:fingerprint(values),held:[...held]};
      entries.delete(scope);
      entries.set(scope,entry);
      if(entries.size>limit)entries.delete(entries.keys().next().value);
      return describe(entry);
    },
    complete(confirmed){
      if(!old)return {};
      if(plan.preview){
        old.held=[...new Set([...old.held,...confirmed])];
        old.reviewed=true;
        return {...describe(old),next:'只读复核通过。经确认后使用相同参数和 resume_id 继续，取消 preview_only。'};
      }
      entries.delete(scope);
      return {resumed:true};
    }
  };
}
