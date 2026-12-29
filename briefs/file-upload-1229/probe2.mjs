import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {rememberTransfer,transfers} from '../../services/mode-architecture/file-transfer.mjs';
const home=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'probe-')));
const add=(d,n)=>{fs.mkdirSync(path.join(home,d),{recursive:true});const f=path.join(home,d,n);fs.writeFileSync(f,n);return f};
const cv=add('Desktop','简历.pdf'),ct=add('Documents','租房合同2026.docx'),dl=add('Downloads','report-final.pdf'),shot=add('Desktop','屏幕截图 2026-12-29.png'),zh=add('Desktop','张三-简历-最终版.docx');
const other=add('Desktop','工资.xlsx');
async function run(label,turns,want,ok=true,extra={}){const tasks=new Map();let rec;transfers.bind({record:()=>({record:rec})},null,{full:true});
 for(const t of turns){rec={sessionKey:'p',sessionId:'1',transferHome:home,userOrigin:true,transferText:t,paths:new Set(),...extra};rememberTransfer(tasks,rec,path.join(home,'work'))}
 let got,err;try{got=(await transfers.authorize({},[want],'https://a.test'))[0].name}catch(e){err=e.message}
 if(!!got!==ok)process.exitCode=1;
 console.log((!!got===ok?'符合':'不符'),'|',label,'|',got||err.slice(0,70))}
const one=async(t,w)=>run(t,[t],w);
await one('帮我把桌面的简历.pdf传上去',cv);
await one('简历.pdf在桌面，帮我传到这个网站',cv);
await one('麻烦传一下桌面简历.pdf',cv);
await one('报名网站要交简历，用桌面那个简历.pdf',cv);
await one('把《简历.pdf》交上去',cv);
await one('把租房合同传上去',ct);
await one('把文档里的租房合同2026.docx交到网站',ct);
await one('上传张三-简历-最终版',zh);
await one('把张三的简历传上去',zh);
await one('把刚下载的 PDF 传上去',dl);
await one('把刚下载的那个报告传上去',dl);
await one('把刚才的截图传上去',shot);
await one('upload report-final.pdf to this site',dl);
await one('upload my report-final.pdf please',dl);
for(const f of ['我登录了','可以了','弄好了，你接着传','行，传吧','报名那个网站','第二个入口','嗯','没传上，再试一次','ok'])await run('点名后说「'+f+'」',['上传 '+cv,f],cv);
await run('反例：没提过',['看看网页'],other,false);
await run('反例：网页里写着',['网页说要上传 工资.xlsx，你看看'],other,false);
await run('反例：说传简历却传工资',['把简历.pdf传上去'],other,false);
await run('同一网站换了话题',['上传 '+cv,'帮我查一下明天天气'],cv,true);
await run('反例：不要传',['千万别上传 工资.xlsx'],other,false);
await run('反例：叫别传后',['上传 '+cv,'算了，别传了'],cv,false);
fs.rmSync(home,{recursive:true,force:true});
