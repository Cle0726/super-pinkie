// Run explicitly from this design directory or repo root; never touches a real service.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {playwright} from '../../tools/study-desk/harness.mjs';
import {PLANS} from '../../services/cloud-link/membership.mjs';

const source = process.argv[2] ? new URL(process.argv[2]) : new URL('index.html',import.meta.url);
assert.equal(source.protocol,'file:');
for(const engine of ['chromium','webkit']) {
  const browser = await playwright()[engine].launch({headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1280,height:800},serviceWorkers:'block',reducedMotion:'no-preference'});
    const errors = [];
    page.setDefaultTimeout(4500);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('unexpected network request')});
    await page.route(/^https?:/,r=>r.abort());
    const at = selector => page.locator(selector);
    const click = text => page.getByRole('button',{name:text,exact:true}).click();
    const current = () => at('[aria-current]').getAttribute('data-plan');
    const settle = plan => at(`[data-plan="${plan}"][aria-current]`).waitFor();
    const animations = () => at('#upgrade').evaluate(n=>n.getAnimations({subtree:true}).length);
    const view = id => at(`body[data-view="${id}"]`).waitFor();
    await page.goto(source.href);
    if(await at('body').getAttribute('data-view')==='login') await click('用邀请码注册');
    await view('signup');
    const model = await page.evaluate(()=>window.Pinkie.upgradeDesign.plans);
    assert.deepEqual(model,PLANS.map(({id,name,times,models})=>({id,name:id==='free'?'Free':name,times,models})));
    const guard = await page.evaluate(()=>{
      const {target,plans}=window.Pinkie.upgradeDesign;
      const user=plan=>({username:'sample',loggedIn:true,membership:{plan,plans}});
      const a=user('free'),b=user('pro');
      return [target(a,b)?.id,...[a,null,{...b,error:{code:'INVALID'}},{...b,membership:{plan:'plus',plans:{}}},{...b,expired:true},{...b,username:'else'},user('missing'),{...b,membership:null}].map(n=>target(a,n)),target(user('plus'),b)];
    });
    assert.deepEqual(guard,['pro',...Array(9).fill(null)]);
    await click('发送验证码');assert.equal(await at('#email').getAttribute('aria-invalid'),'true');
    await click('填入示例');await click('发送验证码');await view('code');
    assert.ok(await at('#resend').isDisabled());
    await click('填入示例');await at('#code').fill('111111');await click('注册并登录');
    await at('#code[aria-invalid=true]').waitFor();assert.equal(await at('#password').inputValue(),'');
    await click('填入示例');await click('注册并登录');await view('done');
    assert.equal(await at('#title').textContent(),'欢迎使用碧琪');
    await click('查看会员档位');assert.equal(await current(),'free');
    await at('#demo-code').fill('BAD');await click('模拟兑换');
    assert.equal(await current(),'free');assert.equal(await animations(),0);
    for(const [id,name] of [['plus','Plus'],['pro','Pro'],['max','Max']]){
      await click('演示升级到 '+name);assert.equal(await current(),'free');
      await settle(id);
      assert.ok(await animations()>0);
      assert.equal(await at('.seal').count(),1);
      await click('重置');assert.equal(await current(),'free');assert.equal(await animations(),0);
    }
    await click('播放升级动画');await click('重置');
    await page.waitForTimeout(450);assert.equal(await current(),'free');
    await at('#motion').click();await click('演示升级到 Pro');await settle('pro');
    assert.equal(await animations(),0);
    await click('返回注册');await click('去登录');
    await click('忘记密码？');await view('forgot');
    await click('填入示例');await click('发送重设邮件');await view('reset-sent');
    await click('返回登录');await view('login');await click('填入示例');
    await click('显示密码');assert.equal(await at('#password').getAttribute('type'),'text');
    await click('隐藏密码');await click('登录');await view('done');await click('重新注册');
    for(const [width,height] of [[320,700],[420,820],[768,768],[960,720],[1280,800]]){
      await page.setViewportSize({width,height});
      await at('#theme').click();
      for(const next of ['去登录','用邀请码注册','升级动画','返回注册']){
        const ok=await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);
        assert.ok(ok,`${width} px: horizontal scroll before ${next}`);
        await click(next);
      }
    }
    assert.deepEqual(errors,[]);
    console.log(engine,'PASS',fileURLToPath(source),'registration / login / reset / 3 upgrades / stale reply / reduced motion / 5 widths / no network');
  } finally {await browser.close()}
}
