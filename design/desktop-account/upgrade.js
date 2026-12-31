// Non-billing preview. The celebratory transition accepts a confirmed membership, never a selected option.
(() => {
  const {icon,button} = window.Pinkie.accountDesign;
  const plans = [
    {id:'free',name:'Free',times:1,models:['Hy4 Flash','DeepSeek V4.1 Flash','GLM 5.3 Flash','MiniMax M3']},
    {id:'plus',name:'Plus',times:8,models:['免费档全部','GLM 5.3','Kimi K3','DeepSeek V4 Pro','GPT-6 Luna']},
    {id:'pro',name:'Pro',times:30,models:['Plus 全部','GPT-6 Sol','GPT-6.1 Terra','GPT-6.2 Sol']},
    {id:'max',name:'Max',times:100,models:['Pro 全部','GPT-6.3 Astra','AWS Smart']},
  ];
  const reduced = () => document.documentElement.hasAttribute('data-pinkie-reduce-motion');
  const target = (before,after) => {
    if (!before?.loggedIn || before.expired || !before.username || before.username !== after?.username ||
        !after.loggedIn || after.error || after.expired || before.membership?.plan !== 'free') return null;
    const member = after.membership;
    if (!Array.isArray(member?.plans) || !['plus','pro','max'].includes(member.plan)) return null;
    const plan = member.plans.find(item => item?.id === member.plan);
    return plan && Number.isFinite(plan.times) && plan.times > 1 ? plan : null;
  };
  // A tiny rose engraved in the centre of the wax seal.
  const rose = Array.from({length:6},(_,i)=>`<path transform="rotate(${60*i})" d="M0 0Q-8-5-4-10Q-1-14 0-11Q4-14 5-9Q6-4 0 0ZM0-2V-8"/>`).join('');
  function seal() {
    const node = document.createElement('div');
    node.className = 'seal';
    node.setAttribute('aria-hidden','true');
    node.innerHTML = `<svg viewBox="-24 -24 48 48"><circle r="21"/><circle r="17" stroke-dasharray="1 2.5"/>${rose}<circle r="2.2" fill="currentColor"/></svg>`;
    return node;
  }
  // Layered plate engraving: only the drawing is compressed, never the actual multiplier.
  const level = n => Math.round(6 + Math.log(n)/Math.log(100)*86);
  const engraving = times => {
    const h = level(times);
    let lines = '';
    for(let i=0;i<=h;i+=4) lines += `<path d="M10 ${110-i}q38 18 76 0"/>`;
    return `<svg class="tower" viewBox="0 0 96 126" aria-hidden="true">
      <ellipse cx="48" cy="115" rx="45" ry="10" fill="currentColor" opacity=".09" stroke="none"/>
      <g class="layers">${lines}</g>
      <g class="lid" transform="translate(48,${110-h})">
        <ellipse rx="38" ry="10" fill="var(--paper)"/><ellipse rx="34" ry="7.3" stroke-width=".7"/>
        <path fill="currentColor" stroke="none" d="M-16 0Q0-1 0-6Q0-1 16 0Q0 1 0 6Q0 1-16 0Z"/>
      </g></svg>`;
  };

  // The single stamp moves between the two real DOM positions, including in a two-row layout.
  function celebrate(root,from,to,stamp) {
    if (reduced() || !stamp.animate) return;
    const box = to.getBoundingClientRect();
    const old = from.getBoundingClientRect();
    const dx = old.left - box.left, dy = old.top - box.top;
    const arc = Math.min(98,box.top*.45);
    const play = (node,frames,duration,delay=0,easing='cubic-bezier(.22,.75,.22,1)') =>
      node.animate(frames,{duration,delay,easing,fill:'backwards'});
    const at = (p,lift,scale,rotation) => `translate(${dx*p}px,${dy*p-lift}px) scale(${scale}) rotate(${rotation}deg)`;
    if (Math.abs(dy)<1 && dx<-100) {
      // Trace the path of the moving seal with a brief thread of ink.
      const thread = root.querySelector('.thread');
      const bounds = root.getBoundingClientRect(), centre=stamp.getBoundingClientRect();
      const x = centre.left + centre.width/2 - bounds.left;
      const y = centre.top + centre.height/2 - bounds.top;
      const trace = thread.firstElementChild;
      trace.setAttribute('d',`M${x+dx} ${y} C${x+dx*.82} ${y-arc*1.29} ${x+dx*.07} ${y-arc*1.35} ${x} ${y}`);
      play(trace,[{strokeDashoffset:1,opacity:0},{strokeDashoffset:.5,opacity:.88,offset:.46},
        {strokeDashoffset:0,opacity:.48,offset:.8},{strokeDashoffset:0,opacity:0}],1080,0,'ease-in-out');
    }
    play(stamp,[
      {transform:at(1,0,1,-10),offset:0,easing:'ease-out'},
      {transform:at(.88,arc*.58,1.1,-19),offset:.21},
      {transform:at(.42,arc,1.32,8),offset:.49,easing:'ease-out'},
      {transform:at(0,30,1.52,3),offset:.72,easing:'cubic-bezier(.5,0,1,.6)'},
      {transform:at(0,0,.88,-13),offset:.85,easing:'ease-out'},
      {transform:at(0,2,1.07,-9),offset:.93},
      {transform:at(0,0,1,-10)}
    ],1100,0,'linear');
    const tower = to.querySelector('.tower');
    const rise = level(Number(to.dataset.times))-level(1);
    play(tower.querySelector('.layers'),[{clipPath:`inset(${rise}px 0 0)`},{clipPath:'inset(0px 0 0)'}],660,160);
    play(tower.querySelector('.lid'),[{translate:`0 ${rise}px`},{translate:'0 0'}],660,160);
    play(to.querySelector('.multiple'),[{opacity:.32,transform:'translateY(8px)'},{opacity:1,transform:'none'}],450,470);
    play(to.querySelector('.wash'),[{transform:'scaleY(0)'},{transform:'scaleY(1)'}],720,190);
    play(to.querySelector('.current'),[{opacity:0},{opacity:1}],230,920);
    play(to.querySelector('.ripple'),[{opacity:0,transform:'scale(.7)'},{opacity:.68,offset:.1},{opacity:0,transform:'scale(2.2)'}],640,928);
    play(root.querySelector('.receipt'),[{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'none'}],460,910);
    for (const [i,s] of [...to.querySelectorAll('.spark')].entries()) {
      const angle = Math.PI*2*i/10;
      const distance = i%2 ? 48 : 63;
      const shift = r => `translate(${r*Math.cos(angle)}px,${r*Math.sin(angle)}px)`;
      play(s,[{opacity:0,transform:shift(18)+' scale(.2)'},{opacity:1,offset:.32,transform:shift(distance*.74)+' scale(1)'},
        {opacity:0,transform:shift(distance)+' scale(.1) rotate(43deg)'}],630+(i%3)*87,938+i*9);
    }
  }

  function preview(root,tools) {
    let selected='pro', round=0;
    const stamp=seal();
    const free={loggedIn:true,username:'example',membership:{plan:'free',plans}};
    root.innerHTML=`<header class="topline"><div><div class="kicker">会员</div><h1>选择套餐 <em>Membership</em></h1></div>
      <div class="receipt" role="status" aria-live="polite"></div></header>
      <svg class="thread" aria-hidden="true"><path pathLength="1" stroke-dasharray="1"/></svg>
      <div class="tiers"></div><div class="testline"></div>`;
    const tiers=root.querySelector('.tiers'), receipt=root.querySelector('.receipt'), area=root.querySelector('.testline');
    const cards=new Map();
    for(const plan of plans){
      const tier=document.createElement('article');
      tier.className='tier';
      tier.dataset.plan=plan.id;
      tier.dataset.times=plan.times;
      tier.innerHTML=`<span class="wash"></span><h2>${plan.name}</h2><div class="spot" aria-hidden="true"><span class="ripple"></span>${'<i class="spark"></i>'.repeat(10)}</div>
        ${engraving(plan.times)}
        <div class="multiple">×${plan.times}</div><p>${plan.id==='free'?'基础周用量':`免费档的 ${plan.times} 倍周用量`}</p>
        <ul>${plan.models.map(m=>`<li>${m}</li>`).join('')}</ul><div class="foot"></div>`;
      cards.set(plan.id,tier);
      tiers.append(tier);
    }
    function setCurrent(id) {
      for(const [key,tier] of cards){
        const active=key===id;
        const foot=tier.querySelector('.foot');
        foot.replaceChildren();
        tier.removeAttribute('aria-current');
        if(active){
          tier.setAttribute('aria-current','true');
          tier.querySelector('.spot').append(stamp);
          foot.innerHTML=`<span class="current">${icon('check')} 当前档位</span>`;
        }else if(key!=='free'){
          const name=tier.querySelector('h2').textContent;
          button(foot,'演示升级',()=>{selected=key; replay(true)}).setAttribute('aria-label',`演示升级到 ${name}`);
        }
      }
    }
    function clear() {
      ++round;
      root.getAnimations({subtree:true}).forEach(a=>a.cancel());
      setCurrent('free');
      receipt.textContent='当前为 Free 免费档';
      area.innerHTML=`<form class="ticket"><label for="demo-code">演示码</label><input id="demo-code" aria-label="演示码" autocomplete="off" maxlength="18"><button type="submit" class="primary">模拟兑换 ${icon('arrow')}</button></form>`;
      const input=area.querySelector('input');
      input.value=`DEMO-${selected.toUpperCase()}`;
      area.querySelector('form').onsubmit=e=>{
        e.preventDefault();
        const plan=plans.find(p=>p.id!=='free'&&input.value.trim().toUpperCase()==='DEMO-'+p.id.toUpperCase());
        if(!plan){receipt.textContent='演示码有误，请用 DEMO-PLUS、DEMO-PRO 或 DEMO-MAX。';input.focus();return}
        selected=plan.id;
        replay(false);
      };
    }
    function replay(reset) {
      if(reset) clear();
      const token=++round;
      const chosen=selected;
      for(const b of area.querySelectorAll('button,input')) b.disabled=true;
      receipt.textContent='正在核对演示码…';
      setTimeout(()=>{
        if(token!==round || !tiers.isConnected || root.hidden) return;
        const next={...free,membership:{plan:chosen,plans}};
        const plan=target(free,next);
        if(!plan) return clear();
        const tier=cards.get(plan.id);
        setCurrent(plan.id);
        receipt.innerHTML=`<b>Free ${icon('arrow')} <em>${plan.name}</em></b>已升级 · 周用量为免费档的 ${plan.times} 倍`;
        area.replaceChildren();
        button(area,'再看一次',()=>replay(true),'again','primary');
        button(area,'返回免费档',clear,'back');
        if(tier.getBoundingClientRect().top<0 || tier.getBoundingClientRect().top>innerHeight-110)
          tier.scrollIntoView({block:'center',behavior:'instant'});
        celebrate(root,cards.get('free'),tier,stamp);
        area.querySelector('button').focus({preventScroll:true});
      },360);
    }
    clear();
    button(tools,'播放升级动画',()=>replay(true),'play');
    button(tools,'重置',clear,'again');
  }
  window.Pinkie.upgradeDesign={preview,target,celebrate,plans};
})();
