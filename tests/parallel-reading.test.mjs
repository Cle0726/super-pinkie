import test from 'node:test';
import assert from 'node:assert/strict';
import {AppBrowserServers,createAppBrowserTool} from '../services/mode-architecture/app-browser.mjs';

function fixture(t) {
  const servers=new AppBrowserServers({environment:{PINKIE_BROWSER_DESK:'1'},memoryFile:'',systemBrowser:true});
  t.after(()=>servers.dispose());
  const tool=createAppBrowserTool({sessionKey:'agent:main:fixture'},{servers});
  const pages=[
    {tabId:'one',url:'https://site.test/info?a=PRIVATE',text:'仅限学生 FＲＥＥ [x]\n*.* 不可退款\n无关资料\nfree\nFREE',elements:[]},
    {tabId:'two',url:'https://site.test/faq',text:'支持退款\nFREE',elements:[]}
  ];
  const calls=[];
  servers.request=async(action,p)=>{
    calls.push({action,p});
    const data=pages.find(page=>page.tabId===p.tabId||page.url===p.url);
    return {ok:true,result:data};
  };
  const run=(template,params={})=>tool.execute('test',{action:'fast',url:pages[0].url,template,...params});
  return {run,pages,calls,tool};
}

test('find_text: independent evidence and missing phrases per page, no external search, regex or extra page content',async t=>{
  const {run,pages,calls,tool}=fixture(t);
  for(const name of ['find_text','prices'])assert.ok(tool.parameters.properties.template.enum.includes(name));
  const terms=[' [x] ','free','*.*','退款'];
  const response=await run('find_text',{url:undefined,pages:pages.map(({url})=>({url})),terms});
  assert.equal(response.isError,false);
  const [a,b]=response.details.pages;
  assert.deepEqual(a.evidence.matches.map(row=>row.matchingLines),[1,3,1,1]);
  assert.equal(a.evidence.matches[1].excerpts.length,2);
  assert.match(a.evidence.matches[1].excerpts[0].excerpt,/FＲＥＥ/);
  assert.match(a.evidence.matches[3].excerpts[0].excerpt,/不可退款/);
  assert.deepEqual(b.evidence.missing,['[x]','*.*']);
  assert.doesNotMatch(JSON.stringify(response),/无关资料|PRIVATE/);
  assert.deepEqual(calls.map(c=>c.action),['tab','tab']);
  assert.ok(calls.every(({p})=>p.focus===false&&!p.terms&&!p.query));
});

test('prices: quotes include currency and units, not dates, percentages, IDs, malformed decimals or bare numbers',async t=>{
  const {run,pages}=fixture(t);
  pages[0].text='年费\n￥1,298.00/年，学生 30元/次，优惠 25% 版本 1.77 2027/1/20 编号900\n'+
    '$19.99 €10 20美元 35港元 8元起\n￥1.234 1.2.3元 12元件 30元素 2026元旦 $25%';
  const read=async()=>(await run('prices')).details.pages[0].evidence;
  const {prices}=await read();
  assert.deepEqual(prices.map(p=>p.literal),['￥1,298.00/年','30元/次','$19.99','€10','20美元','35港元','8元起']);
  assert.match(prices[0].excerpt,/年费/);
  pages[0].text='30元/人\n'.repeat(20);
  const cap=await read();
  assert.equal(cap.prices.length,16);
  assert.equal(cap.partial,true);
  pages[0].text='免费';
  assert.equal((await read()).empty,true);
});

test('read-only plans reject ambiguous requests before opening any tabs',async t=>{
  const {run,calls}=fixture(t);
  for(const terms of [null,[],['A','Ａ'],[' '],['123\n45'],['登录'],['a'.repeat(49)],Array(7).fill('x')])
    assert.equal((await run('find_text',{terms})).isError,true);
  for(const params of [{columns:['price']},{terms:['price']},{vision:true},{query:'abc'},{steps:[{action:'click',name:'A'}]}])
    assert.equal((await run('prices',params)).isError,true);
  assert.equal(calls.length,0);
});

test('do not expose form contents, follow redirects, or conclude absence on clipped or framed pages',async t=>{
  const {run,calls,pages}=fixture(t);
  const a=pages[0];
  a.elements=[{role:'textbox',value:'TEST-VALUE'}];
  const handoff=await run('prices');
  assert.equal(handoff.details.pages[0].handoff,true);
  assert.doesNotMatch(JSON.stringify(handoff),/TEST-VALUE/);
  a.elements=[];
  a.text='x'.repeat(16000);
  const result=await run('find_text',{terms:['missing']});
  assert.equal(result.details.pages[0].evidence.partial,true);
  assert.match(result.details.pages[0].nextAction,/不推断/);
  assert.deepEqual(calls.map(c=>c.action),['tab','tab','snapshot']);
  a.text='x'.repeat(15997)+'￥12';
  assert.equal((await run('prices')).details.pages[0].evidence.empty,true);
  a.frames=[{accessible:false}];a.text='19元';
  assert.equal((await run('prices')).details.pages[0].evidence.partial,true);
  a.text='支付 19元';
  assert.equal((await run('prices')).details.pages[0].handoff,true);
});

test('do not merge the initial observation and a different page after expansion',async t=>{
  const servers=new AppBrowserServers({environment:{PINKIE_BROWSER_DESK:'1'},memoryFile:'',systemBrowser:true});
  t.after(()=>servers.dispose());
  const tool=createAppBrowserTool({sessionKey:'agent:main:fixture'},{servers});
  const url='https://site.test/plans';
  servers.request=async action=>({ok:true,result:{tabId:'one',elements:[],
    url:action==='tab'?url:url+'/different',text:action==='tab'?'x'.repeat(2000):'100元'}});
  const page=(await tool.execute('test',{action:'fast',url,template:'prices'})).details.pages[0];
  assert.equal(page.ok,false);
  assert.match(page.reason,/网页已变化/);
  assert.equal(page.evidence,undefined);
});

test('dates and links: distinguish missing evidence, duplicate entries and unsafe input; no raw page dump',async t=>{
  for(const template of ['dates','links']){
    const {run,pages,calls}=fixture(t);
    const a=pages[0];
    a.elements=[{role:'textbox',value:'TEST-VALUE'}];
    const handoff=await run(template);
    assert.equal(handoff.details.pages[0].handoff,true);
    assert.doesNotMatch(JSON.stringify(handoff),/TEST-VALUE/);
    a.text='版本 v2028.01.02，票价 12.30\n活动 2027-02-29，25:80';
    a.elements=[{role:'link',name:'隐藏',ref:'x',hidden:true}];
    const empty=(await run(template)).details.pages[0];
    assert.equal(empty.evidence.empty,true);
    assert.match(empty.nextAction,/不推断/);
    assert.doesNotMatch(JSON.stringify(empty),/隐藏|票价|PRIVATE/);
    a.frames=[{accessible:false}];
    a.text='2027-12-31 至 2028-01-01';
    a.elements=['a','b'].map(ref=>({role:'link',name:'资料',ref}));
    const p=(await run(template)).details.pages[0];
    assert.equal(p.evidence.partial,true);
    if(template==='dates')assert.deepEqual(p.evidence.dates.map(d=>d.literal),['2027-12-31','2028-01-01']);
    else assert.deepEqual(p.evidence.ambiguous,['资料']);
    assert.deepEqual(calls.map(c=>c.action),['tab','tab','tab']);
  }
});
