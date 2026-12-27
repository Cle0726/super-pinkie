// Offline-only adapter. No local storage, remote service or credentials.
(() => {
  const example = {email:'hello@example.test',username:'hello@example.test',invite:'DEMOA-BCDEF',name:'小满',code:'A3C7Q9',password:'Example#27'};
  const call = async (method,p) => {
    if (method === 'signupStatus') return {open:true};
    await new Promise(done => setTimeout(done,300));
    if (method === 'passwordCode') return {ok:true};
    if (method === 'signupCode') {
      if (p.invite !== example.invite) return {error:{code:'BAD_INVITE',message:'演示请使用「填入示例」中的邀请码。'}};
      return {ok:true,wait:60};
    }
    if (method === 'signup' && p.code.toUpperCase() !== example.code)
      return {error:{code:'BAD_CODE',message:'演示验证码为 A3C7Q9，也可以点击「填入示例」。'}};
    if (method === 'login' && (p.username !== example.username || p.password !== example.password))
      return {error:{message:'离线登录请用「填入示例」。'}};
    return {loggedIn:true,membership:{plan:'free',name:'免费',usedPercent:0}};
  };
  window.Pinkie.accountDesign.start({call,example,preview:true,showPlans:window.Pinkie.upgradeDesign.preview});
})();
