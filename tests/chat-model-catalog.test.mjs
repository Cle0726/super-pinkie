import test from 'node:test';
import assert from 'node:assert/strict';
import {createModelSynchronizer} from '../services/mode-architecture/model-sync.mjs';
import {createModelCapabilityTool,registerModelSetup} from '../services/mode-architecture/model-setup.mjs';

function fixture() {
  const config={models:{providers:{
    alpha:{apiKey:'private-key',baseUrl:'https://alpha.example/v1',models:[{id:'gpt-old',name:'我的名称'}]},
    other:{apiKey:'other-secret',baseUrl:'https://other.example/v1',models:[]}
  }},agents:{defaults:{model:{primary:'alpha/gpt-old'}}}};
  const calls=[];
  const api={runtime:{config:{current:()=>structuredClone(config),
    async mutateConfigFile({mutate,base}){
      assert.equal(base,'source');
      const draft=structuredClone(config);
      mutate(draft);
      Object.assign(config,draft);
      return {nextConfig:draft};
    }}}, registerGatewayMethod(){}};
  const sync=createModelSynchronizer(api,{fetchImpl:async(url,opts)=>{
    calls.push(url.href);
    assert.equal(opts.redirect,'error');
    if(url.hostname==='other.example')throw Error('other-secret');
    return Response.json({data:['gpt-old','gpt-test-3','acme/acme-small','tts-1'].map(id=>({id}))});
  }});
  const tool=createModelCapabilityTool(registerModelSetup(api,sync));
  return {config,calls,run:async params=>{
    const result=await tool.execute('test',params);
    assert.doesNotMatch(JSON.stringify(result),/private-key|other-secret|baseUrl|apiKey/);
    return result.details;
  }};
}

test('chat sync uses live catalog, scopes by provider and reports partial failures',async()=>{
  const {config,run,calls}=fixture();
  const before=structuredClone(config);
  const first=await run({action:'sync',providerId:'alpha'});
  assert.deepEqual(first.addedModels,['alpha/gpt-test-3']);
  assert.deepEqual(calls,['https://alpha.example/v1/models']);
  const second=await run({action:'sync'});
  assert.equal(second.added,0);
  assert.equal(second.ok,false);
  assert.deepEqual(second.failedProviders,['other']);
  assert.equal(calls.length,3);
  assert.deepEqual(config.agents,before.agents);
  assert.deepEqual(config.models.providers.alpha.models[0],before.models.providers.alpha.models[0]);
});

test('chat add accepts one advertised ID including nested names and refuses unrelated config or secrets',async()=>{
  const {config,run,calls}=fixture();
  const params={action:'add',providerId:'alpha',model:'acme/acme-small'};
  for(const bad of [{apiKey:'x'},{baseUrl:'https://other.example'},{model:'tts-1'},{model:'../x'},
    {providerId:''},{providerId:'not-configured'},{model:null},{vision:true}]){
    assert.equal((await run({...params,...bad})).ok,false);
  }
  assert.equal(calls.length,0);
  assert.equal((await run({...params,model:'gpt-missing'})).ok,false);
  assert.equal(config.models.providers.alpha.models.length,1);
  const first=await run(params);
  assert.equal(first.added,1);
  assert.equal((await run(params)).alreadyPresent,true);
  assert.deepEqual(config.models.providers.alpha.models.map(m=>m.id),['gpt-old','acme/acme-small']);
  assert.equal(config.agents.defaults.model.primary,'alpha/gpt-old');
});
