/* Pinkie browser control v3. Embedded into BrowserControl.swift; no external
 * browser, account, executable page snippets or background polling required.
 * Community design references: agent-browser snapshot refs; Playwright MCP
 * structured observations. This implementation targets the existing WKWebView.
 */
(() => {
  'use strict';
  if (globalThis.__pinkieBrowserControl?.version === 3) return;
  const selector = 'a[href],button,input:not([type="hidden"]),textarea,select,summary,label[for],[contenteditable="true"],[onclick],[tabindex]:not([tabindex="-1"]),[role="button"],[role="link"],[role="textbox"],[role="searchbox"],[role="combobox"],[role="checkbox"],[role="radio"],[role="switch"],[role="tab"],[role="menuitem"],[role="option"],[role="slider"],[role="spinbutton"],[role="treeitem"]';
  const page = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2,7);
  const state = {refs:new Map(), ids:new WeakMap(), seq:0, revision:0, fingerprint:'', stable:new Map()};
  const clean = (v,n=240) => String(v??'').replace(/\s+/g,' ').trim().slice(0,n);
  const bound = (v,d,max) => Math.max(1,Math.min(max,Number(v)||d));
  const role = el => el.getAttribute('role') || ({A:'link',BUTTON:'button',TEXTAREA:'textbox',SELECT:'combobox',SUMMARY:'button',LABEL:'label',INPUT:({checkbox:'checkbox',radio:'radio',button:'button',submit:'button',search:'searchbox',range:'slider',number:'spinbutton'}[el.type]||'textbox')}[el.tagName]) || (el.isContentEditable?'textbox':'button');
  function name(el) {
    const explicit=el.getAttribute('aria-label');if(explicit)return clean(explicit);
    const labels=el.getAttribute('aria-labelledby');if(labels){const text=labels.split(/\s+/).map(id=>el.ownerDocument.getElementById(id)?.textContent||'').join(' ');if(clean(text))return clean(text);}
    return clean(el.labels?.[0]?.textContent || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || el.textContent || (['button','submit'].includes(el.type)?el.value:''));
  }
  function geometry(el,viewport=false) {
    if(!el?.isConnected || el.closest?.('[hidden],[inert],[aria-hidden="true"]'))return null;
    const rect=el.getBoundingClientRect(),win=el.ownerDocument.defaultView;
    if(!rect.width||!rect.height||!win)return null;
    if(viewport&&(rect.bottom<=0||rect.right<=0||rect.top>=win.innerHeight||rect.left>=win.innerWidth))return null;
    const style=win.getComputedStyle(el);
    if(style.visibility==='hidden'||style.visibility==='collapse'||style.display==='none'||Number(style.opacity)===0)return null;
    if(typeof el.checkVisibility==='function'&&!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return null;
    return rect;
  }
  function refFor(el) {let ref=state.ids.get(el);if(!ref){ref=page+'e'+(++state.seq);state.ids.set(el,ref);state.refs.set(ref,el);}return ref;}
  function prune() {if(state.refs.size>600)for(const [ref,el]of state.refs)if(!el.isConnected)state.refs.delete(ref);if(state.stable.size>64)state.stable.clear();}
  function walk(root,visit,{maxNodes=14000}={}) {
    const seen=new Set();let nodes=0,truncated=false,stopped=false;
    function descend(current,depth) {
      if(!current||seen.has(current)||stopped||depth>12)return;seen.add(current);
      const doc=current.ownerDocument||current,walker=doc.createTreeWalker(current,1);
      let el=current.nodeType===1?current:walker.nextNode();
      while(el&&!stopped){
        if(++nodes>maxNodes){truncated=stopped=true;break;}
        if(visit(el)===false){truncated=stopped=true;break;}
        if(el.shadowRoot)descend(el.shadowRoot,depth+1);
        if(el.tagName==='IFRAME'){try{if(el.contentDocument?.documentElement&&geometry(el))descend(el.contentDocument,depth+1);}catch{}}
        el=walker.nextNode();
      }
    }
    descend(root,0);return {nodes,truncated};
  }
  function readText(root,maxChars) {
    if(!root)return '';
    const output=[],doc=root.ownerDocument||root,walker=doc.createTreeWalker(root,4);let n,count=0,size=0,previous;
    const visible=new WeakMap();
    while((n=walker.nextNode())&&count++<18000&&size<maxChars){const el=n.parentElement;if(!el||el.closest('script,style,noscript,template,svg,[hidden],[inert],[aria-hidden="true"]'))continue;
      const value=clean(n.nodeValue,maxChars-size);if(!value)continue;
      if(!visible.has(el))visible.set(el,Boolean(geometry(el)));if(!visible.get(el))continue;
      const sep=previous===el?' ':'\n';output.push(sep+value);size+=sep.length+value.length;previous=el;
    }
    return output.join('').trim().slice(0,maxChars);
  }
  function textRoot() {return [...document.querySelectorAll('main,article,[role="main"]')].find(el=>geometry(el))||document.body;}
  // Explicit draft calls only. Never infer "empty" from a normalized,
  // truncated or protected value. No focus, keyboard, scroll or submission.
  function draftField(el) {
    if(el.ownerDocument!==document || !(el.tagName==='TEXTAREA'||(el.tagName==='INPUT'&&el.type==='text')) ||
       el.matches(':disabled,[readonly],[aria-readonly="true"],[aria-disabled="true"]') ||
       !geometry(el,true) || el===document.activeElement || clean(el.value,200)!==el.value)return false;
    return !/密码|口令|验证码|卡号|密钥|token|pass(?:word|code)|secret|cc-|card.?number|one.time|\botp\b|cvc|cvv/i.test(
      [name(el),el.name,el.id,el.autocomplete,el.placeholder].join(' '));
  }
  function snapshot(p={}) {
    const start=performance.now(),compact=p.compact!==false,limit=bound(p.maxElements,compact?80:200,300),maxChars=bound(p.maxChars,compact?2400:12000,30000),elements=[],frames=[];let optionBudget=32;
    const target=(p.ref||p.selector)?resolve(p):{el:document};if(target.reason)return target;
    const stats=walk(target.el,el=>{if(el.tagName==='IFRAME'&&geometry(el,p.scope!=='page')){let accessible=false;try{accessible=Boolean(el.contentDocument);}catch{}frames.push({ref:refFor(el),title:name(el),accessible});}if(!el.matches(selector))return;const r=geometry(el,p.scope!=='page');if(!r)return;
      const item={ref:refFor(el),role:role(el),name:name(el)};
      if(el.disabled||el.getAttribute('aria-disabled')==='true')item.disabled=true;
      if('checked'in el&&['checkbox','radio'].includes(el.type))item.checked=el.checked;
      if(['INPUT','TEXTAREA','SELECT'].includes(el.tagName)&&el.type!=='password')item.value=clean(el.value,200);
      if(el.type==='password')item.protected=true;
      if(p.draftCheck && item.role==='textbox' && draftField(el)){item.draftReady=true;item.draftMax=el.maxLength;}
      if(el.type==='range')item.slider=sliderMetrics(el);
      if(el.tagName==='SELECT'){
        const options=el.options,shown=Array.from({length:Math.min(options.length,12,optionBudget)},(_,i)=>options[i]);optionBudget-=shown.length;
        item.options=shown.map(o=>({value:clean(o.value,80),label:clean(o.label,72),...(o.disabled?{disabled:true}:{})}));
        if(options.length>shown.length)item.optionsTruncated=true;
      }
      if(p.includeRects)item.rect={x:r.x,y:r.y,width:r.width,height:r.height};
      elements.push(item);if(elements.length>=limit)return false;
    });
    const root=target.el===document?textRoot():target.el;
    const text=p.includeText===false?'':readText(root,maxChars),fingerprint=JSON.stringify([p.scope||'viewport',text,elements,frames]);
    if(fingerprint!==state.fingerprint){state.revision++;state.fingerprint=fingerprint;}
    const snapshotId=page+':'+state.revision,unchanged=p.since===snapshotId;prune();
    return {title:document.title,snapshotId,readyState:document.readyState,scope:p.scope==='page'?'page':'viewport',text:unchanged?'':text,elements:unchanged?[]:elements,frames:unchanged?[]:frames,unchanged,truncated:stats.truncated,scannedNodes:stats.nodes,elementCount:elements.length,durationMs:Math.round((performance.now()-start)*10)/10};
  }
  function locate(p) {
    const matches=[],limit=bound(p.limit,8,40),needle=clean(p.name||p.text||'',500).toLocaleLowerCase();
    const stats=walk(document,el=>{if(p.selector?!el.matches(p.selector):!el.matches(selector))return;if(p.role&&role(el)!==p.role)return;
      const value=name(el),text=value.toLocaleLowerCase();if(needle&&(p.exact?text!==needle:!text.includes(needle)))return;
      const rect=geometry(el);if(!rect)return;matches.push({ref:refFor(el),role:role(el),name:value,inViewport:Boolean(geometry(el,true))});if(matches.length>=limit)return false;
    });
    return {matches,ambiguous:matches.length>1,truncated:stats.truncated,scannedNodes:stats.nodes};
  }
  function resolve(p) {
    if(p.ref){const el=state.refs.get(p.ref);if(!el?.isConnected)return {reason:'元素引用已失效，请重新 snapshot 或 locate；没有执行操作。',code:'stale-ref'};return {el};}
    if(p.selector){const found=[];walk(document,el=>{if(el.matches(p.selector)){found.push(el);if(found.length>1)return false;}});if(found.length>1)return {reason:'selector 匹配了多个控件，请使用唯一 ref 或更具体的 selector。'};return found[0]?{el:found[0]}:{reason:'目标控件还没有出现。',retryable:true};}
    if(p.name||p.role){const found=locate({...p,limit:2});if(found.matches.length!==1)return {reason:found.matches.length?'有多个同名控件，请用快照 ref 明确目标。':'目标控件还没有出现。',retryable:!found.matches.length};return {el:state.refs.get(found.matches[0].ref)};}
    if(Number.isFinite(p.x)&&Number.isFinite(p.y))return {el:document.elementFromPoint(p.x,p.y)};
    return {reason:'请提供快照 ref、selector 或唯一的 role/name。'};
  }
  function point(el) {
    const win=el.ownerDocument.defaultView,box=r=>({x:(Math.max(0,r.left)+Math.min(win.innerWidth,r.right))/2,y:(Math.max(0,r.top)+Math.min(win.innerHeight,r.bottom))/2,r});
    const full=box(el.getBoundingClientRect()),rects=el.getClientRects?.();
    if(rects&&rects.length>1&&!hitTest(el,full.x,full.y))for(const r of rects)if(r.width>0&&r.height>0&&r.right>0&&r.left<win.innerWidth&&r.bottom>0&&r.top<win.innerHeight){const c=box(r);if(hitTest(el,c.x,c.y))return c;}
    return full;
  }
  function includes(el,hit) {for(let n=hit;n;n=n.parentElement||n.getRootNode?.().host)if(n===el)return true;return false;}
  function hitTest(el,x,y) {
    const root=el.getRootNode(),hit=(root.elementFromPoint?.(x,y)||el.ownerDocument.elementFromPoint(x,y));
    if(!includes(el,hit)&&!(root.host&&hit===root.host))return null;
    let win=el.ownerDocument.defaultView,px=x,py=y,sx=1,sy=1;
    try {while(win.frameElement){const frame=win.frameElement,rect=frame.getBoundingClientRect(),fx=rect.width/frame.offsetWidth,fy=rect.height/frame.offsetHeight;px=rect.left+(px+frame.clientLeft)*fx;py=rect.top+(py+frame.clientTop)*fy;sx*=fx;sy*=fy;const cover=frame.ownerDocument.elementFromPoint(px,py);if(!includes(frame,cover))return null;win=win.parent;}}
    catch{return null;}
    return {x:px,y:py,sx,sy};
  }
  function targetPoint(el,p={}) {
    const center=point(el);
    if(!p.ref&&!p.selector&&!p.name&&!p.role&&Number.isFinite(p.x)&&Number.isFinite(p.y))return {...center,x:p.x,y:p.y};
    return center;
  }
  function pointerInfo(el,p={}) {
    const {x,y,r}=targetPoint(el,p),hit=hitTest(el,x,y);
    if(!hit)return null;
    return {x:hit.x,y:hit.y,rect:{x:hit.x-(x-r.left)*hit.sx,y:hit.y-(y-r.top)*hit.sy,width:r.width*hit.sx,height:r.height*hit.sy},viewport:{width:innerWidth,height:innerHeight}};
  }
  function sliderMetrics(el) {
    if(el.tagName!=='INPUT'||el.type!=='range')return null;
    const parsedMin=Number(el.min||0),parsedMax=Number(el.max||100),parsedStep=Number(el.step||1);
    const min=Number.isFinite(parsedMin)?parsedMin:0,max=Number.isFinite(parsedMax)?parsedMax:100,value=Number(el.value),step=el.step==='any'?0:Number.isFinite(parsedStep)&&parsedStep>0?parsedStep:1,style=el.ownerDocument.defaultView.getComputedStyle(el);
    const vertical=style.writingMode.startsWith('vertical')||String(style.webkitAppearance).includes('vertical');
    const reverse=vertical?(style.writingMode.startsWith('vertical')?style.direction==='rtl':true):style.direction==='rtl';
    return {min,max,value,step,orientation:vertical?'vertical':'horizontal',reverse};
  }
  function pointerPlan(p) {
    const target=resolve(p);if(target.reason)return target;
    const el=target.el;if(!el||!geometry(el))return {reason:'目标暂时不可见。',retryable:true};
    el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    if(['click','drag','set_slider'].includes(p.operation)&&(el.disabled||el.getAttribute('aria-disabled')==='true'))return {reason:'目标控件暂时不可用。',retryable:true};
    let slider,sliderFrom,sliderTo;
    if(p.operation==='set_slider'){
      slider=sliderMetrics(el);
      if(!slider)return {reason:'set_slider适用于原生range滑杆；自定义滑杆请用drag和回读数值。'};
      const requested=Number(p.sliderValue);if(!Number.isFinite(requested)||requested<slider.min||requested>slider.max||slider.max<=slider.min)return {reason:'滑杆目标超出有效范围。'};
      const r=el.getBoundingClientRect(),vertical=slider.orientation==='vertical',length=vertical?r.height:r.width,inset=Math.min(8,length/8);
      const target=slider.step>0?Math.min(slider.max,slider.min+Math.round((requested-slider.min)/slider.step)*slider.step):requested;
      const spot=value=>{let ratio=(value-slider.min)/(slider.max-slider.min);if(slider.reverse)ratio=1-ratio;return vertical?{x:r.left+r.width/2,y:r.top+inset+ratio*(length-2*inset)}:{x:r.left+inset+ratio*(length-2*inset),y:r.top+r.height/2};};
      sliderFrom=spot(slider.value);sliderTo=spot(target);slider={...slider,target,requested,tolerance:slider.step>0?slider.step*.49:(slider.max-slider.min)/Math.max(1,length)*1.5};
    }
    const info=pointerInfo(el,sliderFrom||p);if(!info)return {reason:'目标被其他内容遮住，尚未操作。',retryable:true};
    const id=String(p.id||'pointer'),old=state.stable.get(id);
    if(['click','drag','set_slider'].includes(p.operation)){
      const value={el,x:info.x,y:info.y,w:info.rect.width,h:info.rect.height};state.stable.set(id,value);
      if(!old||old.el!==el||['x','y','w','h'].some(k=>Math.abs(old[k]-value[k])>1))return {reason:'目标位置还在变化，等待稳定。',retryable:true};
      state.stable.delete(id);
    }
    let to;
    if(sliderTo){to=pointerInfo(el,sliderTo);if(!to)return {reason:'滑杆终点被遮挡，尚未操作。'};}
    if(p.operation==='drag'){
      const endParams={ref:p.toRef,selector:p.toSelector,name:p.toName,role:p.toRole,exact:p.toExact,x:p.toX,y:p.toY},end=resolve(endParams);
      if(end.reason)return end;
      if (p.deskGuard && sensitive({...endParams,operation:'drag'})) return {reason:'拖拽终点需要本人确认，请接管。',code:'handoff'};
      if(!end.el || end.el.disabled || end.el.getAttribute('aria-disabled')==='true' || !geometry(end.el,true))return {reason:'拖拽终点不在当前可见区域，请先滚动后重新定位。'};
      to=pointerInfo(end.el,endParams);if(!to)return {reason:'拖拽终点被遮挡，尚未按下鼠标。'};
      if(p.holdMs)to.ref=refFor(end.el);
    }
    return {...info,...(to?{to}:{}),...(slider?{slider}:{}),ref:refFor(el),documentToken:page};
  }
  // Never scroll or resolve a replacement by name while the button is down.
  function dragCheck(p) {
    const {plan}=p;
    for(const [point,coords] of [[plan,{x:p.x,y:p.y}],[plan.to,{x:p.toX,y:p.toY}]]){
      const el=state.refs.get(point.ref);
      if(!el?.isConnected || el.disabled || el.getAttribute('aria-disabled')==='true' ||
         (p.deskGuard && sensitive({operation:'drag',ref:point.ref})))return {stable:false};
      const hit=pointerInfo(el,coords);
      if(!hit || Math.abs(hit.x-point.x)>1 || Math.abs(hit.y-point.y)>1)return {stable:false};
    }
    return {stable:true};
  }
  function key(el,value) {
    const codes={Enter:13,Escape:27,Tab:9,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40};if(!(value in codes))return false;
    const win=el.ownerDocument.defaultView,event=new win.KeyboardEvent('keydown',{key:value,code:value,keyCode:codes[value],which:codes[value],bubbles:true,cancelable:true,composed:true});
    const allowed=el.dispatchEvent(event);el.dispatchEvent(new win.KeyboardEvent('keyup',{key:value,code:value,bubbles:true,composed:true}));
    if(value==='Enter'&&allowed){const form=el.closest('form');form?.requestSubmit?.();}
    return true;
  }
  // A manual handoff never replays a pending click. Resolve the actual node,
  // including coordinate targets, rather than trusting a model-provided label.
  function sensitive(p) {
    const op=p.operation || p.action;
    if (!['click','press','type','drag'].includes(op)) return false;
    const current=op==='press' && !p.ref && !p.selector && !p.name;
    const el=current ? document.activeElement : resolve(p).el;
    if(!el) return false;
    if (op==='type' && (el.type==='password'||/one-time-code|cc-number|cc-csc/.test(el.autocomplete))) return true;
    if ((op==='type'&&p.submit)||(op==='press'&&p.key==='Enter'&&el.closest('form'))) return true;
    if (op==='type'||(op==='press'&&p.key!=='Enter')) return false;
    const button=el.closest('a,button,input,[role="button"],[role="menuitem"],[onclick]') || el;
    return (button.type==='submit' && !!button.form) ||
      /付款|支付|下单|购买|转账|汇款|充值|提交|确认订单|删除|清空|注销|永久移除|发帖|发送邮件|\b(pay|purchase|checkout|delete|submit|place order|transfer|send money|buy now)\b/i.test(name(button));
  }
  function applyDraft(p) {
    const d=p.draftWrite;
    if(!d || p.submit || typeof d.value!=='string'||!d.value.trim()||d.value.length>180||
       d.url!==location.href || typeof d.name!=='string' || !d.name || !p.ref)
      return {reason:'草稿目标未确认。'};
    const now=snapshot({draftCheck:true,scope:'page',maxElements:120,maxChars:4200});
    const matches=now.elements.filter(e=>e.name===d.name && e.role==='textbox');
    const el=state.refs.get(p.ref);
    if(now.truncated || now.frames.length || now.snapshotId!==d.snapshotId || matches.length!==1 ||
       matches[0].ref!==p.ref || !matches[0].draftReady || !el || !draftField(el) || el.value!=='' ||
       (el.maxLength>=0 && d.value.length>el.maxLength))return {draftChanged:true};
    const proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto,'value').set.call(el,d.value);
    el.dispatchEvent(new InputEvent('input',{bubbles:true,composed:true,inputType:'insertText',data:d.value}));
    return {draftWritten:true};
  }
  const statusSelector='[role=status],[role=alert],[aria-live],output,[role=dialog],.error';
  const completedText=/已上传|上传(成功|完成)|附件已添加|\buploaded\b|upload complete/i;
  function auditFiles(p) {
    const groups=[],status=[],progress=[],recipients=[],extra=[],chips=[],fresh=[];
    const visible=el=>!!geometry(el);
    const picked=state.attachments||new Map();
    const meta=list=>Array.from(list||[],f=>({name:f.name,size:f.size}));
    const controls=walk(document,el=>{
      if(el.matches('input[type=file]')&&el.files.length&&!picked.has(el))extra.push(true);
      if(!visible(el))return;
      if(el.matches(statusSelector)){
        const value=clean(el.innerText,300),old=state.priorStatus?.get(el);
        status.push(value);
        if(!old||old.value!==value||old.node!==el.firstChild)fresh.push(value);
      }
      if(el.matches('[data-filename],[data-file-name]'))chips.push(el.dataset.filename||el.dataset.fileName);
      if(el.matches('progress,[role=progressbar]'))progress.push(Math.round(100*(el.value??el.getAttribute('aria-valuenow'))/(el.max||el.getAttribute('aria-valuemax')||100)));
      if(el.matches('[contenteditable],input,textarea,[data-email],[role=option]')&&
        /收件人|抄送|密送|recipient|\b(to|cc|bcc)\b|e-?mail/i.test([name(el),el.name,el.type,el.getAttribute('aria-label')].join(' ').trim()))
        recipients.push(clean(el.getAttribute('data-email')||el.value||el.innerText,300));
    });
    const text=status.join(' '),body=document.body?.innerText||'';
    for(const [el,row] of picked){
      const actual=el.isConnected&&el.files?.length?meta(el.files):row.files.every(f=>body.includes(f.name))?row.files:[];
      groups.push({field:row.field,files:actual});
    }
    const blocked=/登录已过期|重新登录|请登录|扫码登录|验证码|滑块验证|sign in again|captcha/i.test(body)||!!document.querySelector('input[type=password]:not([hidden])');
    const conflict=/同名|已存在|覆盖|替换文件|already exists|overwrite/i.test(text);
    const failed=!navigator.onLine||/失败|格式不符|文件过大|已取消|网络错误|failed|too large|cancelled/i.test(text);
    const busy=progress.some(n=>n<100)||/正在上传|上传中|uploading/i.test(text);
    const done=fresh.some(s=>completedText.test(s)&&!/未上传|尚未|未完成|not (?:yet )?uploaded|incomplete/i.test(s));
    if(chips.length&&JSON.stringify(chips)!==JSON.stringify(groups.flatMap(g=>g.files.map(f=>f.name))))extra.push(true);
    const stage=blocked?'handoff':conflict?'conflict':failed?'failed':busy?'uploading':done?'complete':'unknown';
    const addresses=recipients.filter(Boolean).flatMap(s=>s.split(/[;；,，\n]+/)).map(s=>s.trim()).filter(Boolean);
    return {stage,progress,documentToken:page,origin:location.origin,groups,extra:!!extra.length||controls.truncated,
      recipientOK:p.recipient?addresses.length===1&&addresses[0]===p.recipient:!addresses.length};
  }
  // Generated only in the session's isolated world. The two CDP transports
  // consume the same bounded list, with no caller-supplied method names.
  function inputPlan(p){
    const op=p.operation, events=[];
    const mods=p.modifiers||[];
    if(!Array.isArray(mods)||mods.some(k=>!['Ctrl','Shift','Alt'].includes(k)))return {reason:'修饰键无效。'};
    const modifiers=mods.reduce((m,k)=>m|({Alt:1,Ctrl:2,Shift:8}[k]),0);
    const mouse=(type,{x,y},extra={})=>({method:'dispatchMouseEvent',params:{type,x,y,modifiers,...extra}});
    if(op==='type'||op==='press'){
      const current=op==='press'&&!p.ref&&!p.selector&&!p.name;
      const el=current?document.activeElement:resolve(p).el;
      if(!el||el.disabled||el.readOnly||el.type==='password'||/one-time-code|cc-number|cc-csc/.test(el.autocomplete))
        return {reason:'输入目标不可用，请接管。'};
      if(!current){
        el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
        if(!pointerInfo(el))return {reason:'输入控件被遮挡。'};
        el.focus({preventScroll:true});
      }
      if(el.ownerDocument.activeElement!==el||!el.isConnected||sensitive({...p,ref:refFor(el)}))
        return {reason:'网页焦点已变化，请接管。'};
      const ref=refFor(el);
      if(op==='type'){
        if(!el.matches('textarea,input[type=text],input:not([type]),input[type=search],input[type=tel],input[type=url]')||
          p.submit||!p.text||p.text.length>8192)return {reason:'独立输入需要普通文本框和非空文字。'};
        el.select();
        if(el.ownerDocument.activeElement!==el||el.selectionStart!==0||el.selectionEnd!==el.value.length)
          return {reason:'文本框选区已变化。'};
        events.push({method:'insertText',params:{text:p.text}});
        return {events,ref};
      }
      const key=p.key, vk={Enter:13,Escape:27,Tab:9,ArrowLeft:37,ArrowUp:38,ArrowRight:39,ArrowDown:40,
        Home:36,End:35,a:65,b:66,i:73,u:85,z:90,y:89}[key];
      if(!Number.isInteger(vk)||(key.length===1&&!(modifiers&2)))return {reason:'不支持此网页快捷键。'};
      const spec={key,code:key.length===1?'Key'+key.toUpperCase():key,windowsVirtualKeyCode:vk,modifiers};
      const release={method:'dispatchKeyEvent',params:{...spec,type:'keyUp'}};
      events.push({method:'dispatchKeyEvent',params:{...spec,type:'rawKeyDown'},release},release);
      return {events,ref};
    }
    const plan=pointerPlan(p);
    if(plan.reason)return plan;
    const {x,y,to}=plan;
    if(op==='scroll'){
      events.push(mouse('mouseWheel',plan,{deltaX:p.dx||0,deltaY:p.dy||0}));
      return {events};
    }
    events.push(mouse('mouseMoved',plan));
    const button=p.button||'left',buttons=button==='right'?2:1;
    const up=(pt,count=1)=>mouse('mouseReleased',pt,{button,buttons:0,clickCount:count});
    const down=count=>({...mouse('mousePressed',plan,{button,buttons,clickCount:count}),release:up(plan,count)});
    if(op==='click'){
      for(let i=1;i<=(p.clickCount||1);i++)events.push(down(i),up(plan,i));
      return {events};
    }
    if(op!=='drag'||!to)return {reason:'无法定位终点。'};
    const data={items:[{mimeType:'text/plain',data:p.dragText}],dragOperationsMask:1};
    const html=typeof p.dragText==='string';
    const drag=(type,{x,y})=>({method:'dispatchDragEvent',params:{type,x,y,data,modifiers}});
    const cancel=drag('dragCancel',plan);
    events.push(html?{...drag('dragEnter',plan),release:cancel}:down(1));
    let from={x,y};
    if(p.holdMs)events.push({wait:p.holdMs,stable:true});
    for(const pt of [...(p.via||[]),{x:to.x,y:to.y,ms:p.durationMs??320}]){
      if(!Number.isFinite(pt.x)||!Number.isFinite(pt.y)||pt.x<0||pt.y<0||pt.x>=innerWidth||pt.y>=innerHeight||
         sensitive({operation:'drag',x:pt.x,y:pt.y}))return {reason:'路径超出可见区域或需要本人接管。'};
      const ms=pt.ms??200,n=Math.max(2,Math.ceil(ms/24));
      for(let i=1;i<=n;i++){
        const pos={x:from.x+(pt.x-from.x)*i/n,y:from.y+(pt.y-from.y)*i/n};
        events.push({wait:ms/n});
        events.push(html?drag('dragOver',pos):{...mouse('mouseMoved',pos,{button,buttons}),release:up(pos)});
      }
      if(pt.pause)events.push({wait:pt.pause});
      from=pt;
    }
    events.push(html?drag('drop',to):up(to));
    return {events,plan};
  }
  function action(p) {
    if(p.action==='snapshot'&&p.fileAudit)return auditFiles(p);
    if(p.fileSubmit&&p.action==='click'){
      const proof=auditFiles(p);
      if(proof.stage!=='complete'||!proof.recipientOK||proof.extra||JSON.stringify(proof)!==p.fileSubmit||state.submitted)
        return {reason:'网页、收件人或附件已变化，请重新核对，未提交。'};
    }
    if(state.attachments?.size&&['click','press'].includes(p.operation||p.action)){
      const el=resolve(p).el,target=el?.closest('button,a,[role=button],input,[onclick]')||el,final=target&&/^(发送|发送邮件|提交|交作业|提交作业|发布|Send|Submit|Publish|Post)$/i.test(name(target));
      if(p.fileSubmit&&!final||!p.fileSubmit&&(final||p.key==='Enter'||target?.type==='submit'&&target.form))return {reason:'请先核对收件人、附件和上传结果，用 submit_files 提交。'};
    }
    if (state.attachments?.size&&p.submit || p.deskGuard && sensitive(p) && !p.fileSubmit) return {reason:'这一步需要本人确认，请在「网页」点接管并手动完成，交还后重新观察。',code:'handoff'};
    if(p.deskGuard && p.action==='independent-input')return inputPlan(p);
    if(p.deskGuard && p.action==='input-check'){
      const el=state.refs.get(p.ref);
      return {verified:!!el?.isConnected && el.value===p.text};
    }
    if(p.action==='type' && p.draftWrite)return applyDraft(p);
    if(p.action==='pointer-plan')return pointerPlan(p);
    if(p.action==='drag-check')return dragCheck(p);
    if(p.action==='pointer-state'){const target=resolve(p);if(target.reason)return target;return {hovered:target.el.matches(':hover')};}
    if(p.action==='slider-value'){const target=resolve(p);if(target.reason)return target;if(p.focus)target.el.focus?.({preventScroll:true});return {slider:sliderMetrics(target.el)};}
    if(p.action==='snapshot')return snapshot(p);
    if(p.action==='locate')return locate(p);
    if(p.action==='read'){const target=(p.ref||p.selector)?resolve(p):{el:textRoot()};if(target.reason)return target;return {title:document.title,text:readText(target.el,bound(p.maxChars,10000,30000))};}
    if(p.action==='wait'){
      const desired=p.waitFor||'visible',hasTarget=Boolean(p.ref||p.selector||p.name||p.role),target=hasTarget?resolve(p):{el:textRoot()};
      if(target.reason){if(target.retryable||target.code==='stale-ref')return {matched:['hidden','detached'].includes(desired)};return target;}
      const el=target.el,visible=Boolean(geometry(el));
      let matched=!hasTarget||({attached:Boolean(el?.isConnected),detached:!el?.isConnected,hidden:!visible,visible,enabled:visible&&!el.disabled&&el.getAttribute('aria-disabled')!=='true'&&!el.readOnly}[desired]??visible);
      if(p.text)matched=matched&&readText(el,30000).includes(String(p.text));return {matched};
    }
    if(p.action==='scroll'&&!p.ref&&!p.selector){if(!Number.isFinite(p.dy)&&!Number.isFinite(p.dx))return {reason:'请提供滚动距离或元素编号。'};window.scrollBy({top:p.dy||0,left:p.dx||0,behavior:'instant'});return {scrolled:true,x:scrollX,y:scrollY};}
    if(p.action==='press'&&!p.ref&&!p.selector&&!p.name){const el=document.activeElement||document.body;if(!key(el,p.key))return {reason:'只支持回车、退出、制表和方向键。'};if(p.key==='Tab'){const list=[];walk(document,n=>{if(n.matches(selector)&&geometry(n)&&!n.disabled&&n.tabIndex>=0)list.push(n);});list[(list.indexOf(el)+1)%list.length]?.focus({preventScroll:true});}return {pressed:p.key};}
    const target=resolve(p);if(target.reason)return target;const el=target.el;if(!el)return {reason:'没有找到目标。'};
    if(!geometry(el))return {reason:'目标暂时不可见。',retryable:true};
    if(p.action==='scroll'&&(Number.isFinite(p.dy)||Number.isFinite(p.dx))){el.scrollBy({top:p.dy||0,left:p.dx||0,behavior:'instant'});return {scrolled:true,ref:refFor(el),x:el.scrollLeft,y:el.scrollTop};}
    el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    if(p.action==='scroll')return {scrolled:true,ref:refFor(el)};
    if(el.disabled||el.getAttribute('aria-disabled')==='true')return {reason:'目标控件暂时不可用。',retryable:true};
    if(['type','select','press'].includes(p.action)){const {x,y}=point(el);if(!hitTest(el,x,y))return {reason:'目标被其他内容遮住，尚未操作。',retryable:true};}
    if(p.action==='click'){
      const {x,y,r}=targetPoint(el,p),globalPoint=hitTest(el,x,y);if(!globalPoint)return {reason:'目标被其他内容遮住，尚未点击。',retryable:true};
      const id=String(p.id||p.ref||p.selector||'click'),old=state.stable.get(id),now=performance.now();state.stable.set(id,{el,x,y,w:r.width,h:r.height,time:old?.time||now});
      if(p.stable!==false&&(!old||old.el!==el||Math.abs(old.x-x)>1||Math.abs(old.y-y)>1||Math.abs(old.w-r.width)>1||Math.abs(old.h-r.height)>1)){state.stable.set(id,{el,x,y,w:r.width,h:r.height,time:now});return {reason:'目标位置还在变化，等待稳定。',retryable:true};}
      state.stable.delete(id);el.focus?.({preventScroll:true});const win=el.ownerDocument.defaultView;
      for(const type of ['pointerdown','mousedown','pointerup','mouseup']){el.dispatchEvent(new (type.startsWith('pointer')?win.PointerEvent:win.MouseEvent)(type,{bubbles:true,cancelable:true,composed:true,clientX:x,clientY:y,button:0}));if(!el.isConnected)return {reason:'控件在按下时被页面替换，请先重新观察页面；操作可能已生效。',mayHaveExecuted:true};}
      if(p.fileSubmit){
        if(!/^(发送|发送邮件|提交|交作业|提交作业|发布|Send|Submit|Publish|Post)$/i.test(name(el))||JSON.stringify(auditFiles(p))!==p.fileSubmit)return {reason:'提交入口或附件已变化。'};
        state.submitted=true;
      }
      const pointer=pointerInfo(el,p);el.click();return {clicked:true,ref:refFor(el),x:globalPoint.x,y:globalPoint.y,pointer};
    }
    if(p.action==='select'){
      if(el.tagName!=='SELECT')return {reason:'select 只适用于原生下拉框；自定义下拉框请定位选项后点击。'};
      const options=[...el.options],exact=p.value!==undefined?options.filter(o=>o.value===String(p.value)):[],labels=options.filter(o=>clean(o.label)===clean(p.text??p.value)),matches=exact.length?exact:labels,option=matches.length===1?matches[0]:null;
      if(!option||option.disabled)return {reason:'没有唯一可用的匹配选项。可用选项：'+options.filter(o=>!o.disabled).slice(0,10).map(o=>clean(o.label,60)+' (value='+clean(o.value,80)+')').join('；')};const pointer=pointerInfo(el);el.value=option.value;const win=el.ownerDocument.defaultView;for(const event of ['input','change'])el.dispatchEvent(new win.Event(event,{bubbles:true,composed:true}));return {selected:true,value:option.value,label:option.label,pointer};
    }
    if(p.action==='type'){
      if(typeof p.text!=='string'||p.text.length>131072)return {reason:'输入内容为空或过长。'};if(el.readOnly)return {reason:'目标输入框是只读的。'};
      el.focus?.({preventScroll:true});const win=el.ownerDocument.defaultView;
      if(el.isContentEditable)el.textContent=p.text;
      else {const proto=el.tagName==='TEXTAREA'?win.HTMLTextAreaElement.prototype:el.tagName==='INPUT'?win.HTMLInputElement.prototype:null;if(!proto||el.type==='file')return {reason:'这个控件不支持自动输入。'};Object.getOwnPropertyDescriptor(proto,'value').set.call(el,p.text);}
      const pointer=pointerInfo(el);el.dispatchEvent(new win.InputEvent('input',{bubbles:true,composed:true,inputType:'insertText',data:p.text}));el.dispatchEvent(new win.Event('change',{bubbles:true,composed:true}));if(p.submit)key(el,'Enter');return {typed:true,length:p.text.length,ref:refFor(el),pointer};
    }
    if(p.action==='press')return key(el,p.key)?{pressed:p.key}:{reason:'按键不支持。'};
    return {reason:'不支持这个页面操作。'};
  }
  // Only locators and basenames cross into the isolated page world.
  function fileTarget(p) {
    if(p.name&&!p.ref&&!p.selector){
      const found=[];
      walk(document,el=>{if(el.matches('input[type=file],button,label,[role=button],[ondrop]')&&name(el)===p.name)found.push(el);});
      if(found.length===1&&!found[0].matches(':disabled,[aria-disabled=true]'))return found[0];
      if(found.length>1)throw Error('同名控件不唯一。');
    }
    const {el}=resolve(p);
    if(!el||!el.isConnected||el.matches(':disabled,[aria-disabled=true]'))throw Error('上传控件不可用。');
    return el;
  }
  function filePlan(el,p){
    if(location.origin!==p.origin||el.ownerDocument.location.origin!==p.origin)return {reason:'网页已变化，请核对网站。'};
    const input=el.matches('input[type=file]');
    if(!input&&(sensitive({...p,operation:'click'})||el.matches('input[type=password],input[type=submit]')||
      /^(?:发送|发布|付款|删除|分享|Send|Publish|Pay|Delete)$/i.test(name(el))))return {reason:'这一步需要本人核对，请接管。'};
    if(input){
      const accept=el.accept.toLowerCase().split(',').map(s=>s.trim()).filter(Boolean);
      if(!!el.webkitdirectory!==!!p.directory)return {reason:'目录和单个文件的选择方式不匹配。'};
      if(!el.multiple&&!p.directory&&p.items.length>1)return {reason:'这里只能传一个文件。'};
      if(accept.length&&p.items.some(f=>!accept.some(a=>a.startsWith('.')?f.name.toLowerCase().endsWith(a):
        a==='*/*'||a===f.type||(a.endsWith('/*')&&f.type?.startsWith(a.slice(0,-1))))))return {reason:'文件格式不符合要求，请选择 '+clean(el.accept)};
    }
    let pos;
    if(!input){
      el.scrollIntoView({block:'center',behavior:'instant'});
      const {x,y}=point(el);
      pos=hitTest(el,x,y);
      if(!pos)return {reason:'上传入口被遮挡。'};
    }
    const mode=input?'input':p.drop||!el.matches('button,[role=button],label,a,input[type=button]')?'drop':'chooser';
    state.endPick?.();state.picked=[];
    state.priorStatus=new Map();
    for(const doc of new Set([document,el.ownerDocument]))
      for(const node of doc.querySelectorAll(statusSelector))if(geometry(node))state.priorStatus.set(node,{node:node.firstChild,value:clean(node.innerText,300)});
    const event=mode==='drop'?'drop':'change';
    const capture=e=>{
      if(event==='drop'?!includes(el,e.target):input&&e.target!==el)return;
      const files=e.dataTransfer?.files||e.target?.files;
      if(files){
        state.picked=Array.from(files,f=>({name:f.name,size:f.size}));
        (state.attachments||=new Map()).set(event==='drop'?el:e.target,{field:p.ref||p.selector||p.name,files:state.picked});
      }
    };
    el.ownerDocument.addEventListener(event,capture,true);
    const end=()=>el.ownerDocument.removeEventListener(event,capture,true);
    state.endPick=end;setTimeout(end,12000);
    return {mode,...pos};
  }
  function fileReceipt(el){
    state.endPick?.();const selected=state.picked?.length?state.picked:Array.from(el?.files||[],f=>({name:f.name,size:f.size}));
    const page=el?.ownerDocument||document;
    const result=Array.from(page.querySelectorAll('[role=status],[role=alert],progress,[aria-live],output'))
      .filter(e=>geometry(e)).slice(0,6).map(e=>clean(e.innerText||e.getAttribute('aria-valuetext')||e.value,120))
      .flatMap(s=>s.match(/上传成功|上传完成|上传失败|正在上传|上传中|已上传|已取消|已存在|请登录|文件过大|附件已添加|upload complete|upload failed|uploading|uploaded|cancelled|\d{1,3}%/ig)||[]);
    return {selected,count:selected.length,visibleResult:result,uploadComplete:null,documentToken:globalThis.__pinkieBrowserControl.documentToken};
  }
  globalThis.__pinkieBrowserControl={fileTarget,filePlan,fileReceipt,version:3,documentToken:page,run(p){try{return action(p||{});}catch{return {reason:'网页控件已变化或参数无效，请重新获取快照。'};}}};
})();
