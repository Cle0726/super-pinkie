// An isolated desktop view. The host supplies only the official-service operations it supports.
(() => {
  const api = window.Pinkie = window.Pinkie || {};
  const $ = id => document.getElementById(id);
  const icon = id => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
  const button = (parent, label, handler, symbol = '', css = '') => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = css;
    if (symbol) b.innerHTML = icon(symbol);
    b.append(label);
    b.onclick = handler;
    parent.append(b);
    return b;
  };
  $('theme').onclick = () => {
    const night = document.documentElement.toggleAttribute('data-night');
    $('theme').innerHTML = icon(night ? 'sun' : 'moon');
    $('theme').setAttribute('aria-label', night ? '切换到日间模式' : '切换到夜间模式');
  };

  const motion = $('motion');
  const reduce = value => {
    document.documentElement.toggleAttribute('data-pinkie-reduce-motion',value);
    motion.setAttribute('aria-pressed',String(value));
    motion.title = value ? '开启动效' : '减少动效';
    if (value) $('upgrade').getAnimations({subtree:true}).forEach(anim => anim.cancel());
  };
  reduce(window.__pinkieMotion?.reduce ?? matchMedia('(prefers-reduced-motion: reduce)').matches);
  motion.onclick = () => reduce(motion.getAttribute('aria-pressed') !== 'true');

  async function start({call, preview = false, example, showPlans}) {
    let email = '', invite = '', cooldown = 0, tick, busy = false, open = false;
    const content = $('content'), message = $('status'), nav = $('switch'), tools = $('tools');
    const validEmail = value => value && $('email').validity.valid && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
    const info = (text, ok = false) => {
      message.textContent = text;
      message.toggleAttribute('data-ok', ok);
    };
    const fail = (id, text) => {
      const field = $(id);
      field.setAttribute('aria-invalid','true');
      field.focus();
      info(text);
    };
    function lock(value) {
      busy = value;
      $('account').setAttribute('aria-busy', String(value));
      document.querySelectorAll('#content :is(button,input),#tools button,#switch button').forEach(n => n.disabled = value);
      if ($('resend')) updateResend();
    }
    async function run(label, task) {
      if (busy) return;
      lock(true);
      info(label, true);
      try { await task(); }
      catch { info('暂时连不上账号服务，请稍后重试。'); }
      finally { lock(false); }
    }
    function updateResend() {
      clearTimeout(tick);
      const b = $('resend');
      if (!b) return;
      const left = Math.max(0, Math.ceil((cooldown - Date.now()) / 1000));
      b.disabled = busy || left > 0;
      b.textContent = left ? `重发（${left}s）` : '重新发送';
      if (left) tick = setTimeout(updateResend, 500);
    }
    function frame(view, step, title, sub) {
      clearTimeout(tick);
      document.body.dataset.view = view;
      $('account').hidden = false;
      $('upgrade').hidden = true;
      $('step').textContent = step;
      if (preview) $('notice').textContent = '离线预览 · 请用示例资料，不会发送邮件或创建账号。';
      $('title').textContent = title;
      $('title').focus({preventScroll:true});
      $('subtitle').textContent = sub;
      content.replaceChildren();
      tools.replaceChildren();
      nav.replaceChildren();
      info('');
      if (view === 'signup' || view === 'code') {
        nav.innerHTML = '<span>已有账号？</span>';
        button(nav,'去登录',login);
      } else if (view === 'forgot') {
        button(nav,'返回登录',login,'back');
      }
      if (preview) {
        if (!['done','reset-sent'].includes(view)) button(tools,'填入示例',() => {
          for (const field of content.querySelectorAll('input')) {
            field.value = example[field.id] || '';
            field.removeAttribute('aria-invalid');
          }
          info('');
          content.querySelector('.primary')?.focus();
        });
        else button(tools,'重新注册', reset, 'again');
        button(tools,'升级动画',plans,'play');
      }
    }
    const field = (id, label, symbol, placeholder, type, auto, max) => `
      <label for="${id}"><span>${label}</span><span class="control">${icon(symbol)}
        <input id="${id}" type="${type}" autocomplete="${auto}" placeholder="${placeholder}"
          autocapitalize="none" spellcheck="false" maxlength="${max}">
      </span></label>`;
    const password = create => `<div class="password">${field('password',create ? '设置密码' : '密码','lock',
      create ? '8 至 64 位' : '输入密码', 'password', create ? 'new-password' : 'current-password', 64)}
      <button type="button" class="icon" id="reveal" aria-label="显示密码">${icon('eye')}</button></div>`;
    function form(markup, action, handler) {
      content.innerHTML = `<form novalidate>${markup}<button class="primary" type="submit">${action} ${icon('arrow')}</button></form>`;
      const f = content.firstElementChild;
      f.onsubmit = event => { event.preventDefault(); if (!busy) handler(); };
      f.oninput = event => {
        event.target.removeAttribute('aria-invalid');
        info('');
      };
      if ($('reveal')) $('reveal').onclick = () => {
        const reveal = $('password').type === 'password';
        $('password').type = reveal ? 'text' : 'password';
        $('reveal').setAttribute('aria-label', reveal ? '隐藏密码' : '显示密码');
      };
    }
    function signup() {
      if (!open) return login();
      frame('signup','第 1 步　/　共 2 步','创建碧琪账号','用同一个账号登录电脑和手机。');
      form(field('email','邮箱','mail','你的邮箱地址','email','email',50) +
        field('invite','邀请码','ticket','输入收到的邀请码','text','off',40), '发送验证码', () => {
        email = $('email').value.trim().toLowerCase();
        invite = $('invite').value.trim();
        if (!validEmail(email)) return fail('email','请填写有效的邮箱地址。');
        if (!invite) return fail('invite','请填写邀请码。');
        send(false);
      });
      $('email').value = email;
      $('invite').value = invite;
    }
    function handleError(error) {
      if (error.code === 'SIGNUP_CLOSED') { open = false; login(); }
      if (['LOGIN_AFTER_SIGNUP','EMAIL_TAKEN'].includes(error.code)) { invite = ''; login(); }
      if (['INVITE_FULL','BAD_INVITE'].includes(error.code)) { signup(); return fail('invite',error.message); }
      if (error.code === 'BAD_CODE' && $('code')) return fail('code',error.message);
      info(error.message || '暂时未完成，请稍后再试。',error.code === 'LOGIN_AFTER_SIGNUP');
    }
    function send(again) {
      if (again && Date.now() < cooldown) return;
      run('正在发送验证码…', async () => {
        const reply = await call('signupCode', {email,invite});
        if (reply.error) return handleError(reply.error);
        if (!reply.ok) return info('未能确认发信结果，请稍后再试。');
        cooldown = Date.now() + (Number(reply.wait) || 60)*1000;
        if (!again) verify();
        else { $('code').value = ''; info('已重新发送验证码。',true); }
        updateResend();
        $('code').focus();
      });
    }
    function verify() {
      frame('code','第 2 步　/　共 2 步','验证邮箱',`验证码已发到 ${email}`);
      button($('subtitle'),'修改邮箱',signup);
      const code = field('code','邮箱验证码','mail','6 位验证码','text','one-time-code',6);
      form(`<div class="line">${code}<button type="button" id="resend">重新发送</button></div>` +
        field('name','名字<small>选填</small>','person','希望碧琪怎么称呼你？','text','nickname',20) + password(true), '注册并登录', () => {
        if (!/^[a-z0-9]{6}$/i.test($('code').value.trim())) return fail('code','请输入邮件中的 6 位验证码，可以包含字母。');
        if ($('password').value.length < 8) return fail('password','密码至少需要 8 位。');
        submit('signup',{email,invite,code:$('code').value.trim(),name:$('name').value.trim()});
      });
      $('resend').onclick = () => send(true);
    }
    function login() {
      invite = '';
      frame('login','账号登录','欢迎回来',open ? '输入你的账号或邮箱，继续使用碧琪。' : '暂未开放注册，已有账号可以登录。');
      form(field('username','账号或邮箱','person','账号或邮箱','text','username',80)+password(false),'登录', () => {
        const username = $('username').value.trim();
        if (!username) return fail('username','请填写账号或邮箱。');
        if (!$('password').value) return fail('password','请填写密码。');
        submit('login',{username});
      });
      $('username').value = email;
      const extra = document.createElement('div');
      extra.className = 'alternatives';
      const link = button(extra,'忘记密码？',() => {
        if ($('username').value.includes('@')) email = $('username').value.trim();
        forgot();
      });
      link.id = 'forgot';
      content.querySelector('form').insertBefore(extra,content.querySelector('.primary'));
      if (open) {
        const join = document.createElement('div');
        join.className = 'join';
        join.append('第一次使用碧琪？');
        button(join,'用邀请码注册',signup);
        content.append(join);
      }
    }
    function forgot() {
      frame('forgot','找回密码','重设密码','输入注册邮箱，我们会发送一封含有重设链接的邮件。');
      form(field('email','注册邮箱','mail','你的注册邮箱','email','email',50),'发送重设邮件',() => {
        email = $('email').value.trim().toLowerCase();
        if (!validEmail(email)) return fail('email','请填写有效的邮箱地址。');
        run('正在发送…',async () => {
          const reply = await call('passwordCode',{email});
          if (reply.error) return handleError(reply.error);
          if (!reply.ok) return info('未能确认发信结果，请稍后重试。');
          frame('reset-sent','找回密码','请查收邮件',preview ? '演示已完成，不会发送真实邮件。' : '如果该邮箱已注册，请在邮件里点开链接重设密码。');
          nav.replaceChildren();
          button(content,'返回登录',login,'back','primary');
        });
      });
      $('email').value = email;
    }
    function submit(method, params) {
      run(method === 'signup' ? '正在注册并登录…' : '正在登录…', async () => {
        const password = $('password');
        let result;
        try { result = await call(method, {...params,password:password.value}); }
        finally { password.value = ''; }
        if (result.error) return handleError(result.error);
        if (!result.loggedIn || result.expired) return info('未能确认登录状态，请重新登录。');
        invite = ''; email = '';
        frame('done','账号已登录',method === 'signup' ? '欢迎使用碧琪' : '登录成功',
          preview ? '可以试试从免费档升级，看看用量有什么变化。' : '已连接官方服务。关闭测试窗口后会自动退出本次登录。');
        const member = result.membership;
        if (member) {
          content.innerHTML = '<div class="result"><strong></strong><span></span></div>';
          content.querySelector('strong').textContent = member.plan === 'free' ? 'Free' : member.name;
          content.querySelector('span').textContent = `本周已用 ${member.usedPercent}%`;
        } else { info(result.message || '暂时没有读到会员档位。'); }
        if (preview) button(content,'查看会员档位',plans,'play','primary');
        else button(content,'退出测试账号',() => run('正在退出…',async () => {
          await call('logout'); login(); info('已退出本次测试。',true);
        }),'back','primary');
        $('title').focus();
      });
    }
    function reset() { email = ''; invite = ''; cooldown = 0; signup(); }
    function plans() {
      if (!preview || busy) return;
      clearTimeout(tick);
      content.replaceChildren();
      $('account').hidden = true;
      $('upgrade').hidden = false;
      document.body.dataset.view = 'plans';
      $('notice').textContent = '离线预览 · 仅模拟兑换，不会变更真实套餐。';
      nav.replaceChildren();
      tools.replaceChildren();
      button(nav,'返回注册',reset,'back');
      showPlans($('upgrade'),tools);
    }
    $('notice').textContent = preview ? '离线预览 · 请用示例资料，不会发送邮件或创建账号。' : '线上注册实测 · 将发送真实邮件，注册成功会使用一个邀请名额。';
    try {
      open = (await call('signupStatus')).open === true;
      if (preview && location.hash === '#upgrade') plans();
      else if (preview && (location.hash === '#login' || (!location.hash && document.body.dataset.start === 'login'))) login();
      else signup();
    } catch { login(); info('暂时无法获取注册状态，请稍后重试。'); }
  }
  api.accountDesign = {start, icon, button};
})();
