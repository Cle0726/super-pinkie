if (import.meta.main && (process.env.GITHUB_ACTIONS!=='true' || process.env.RUNNER_ENVIRONMENT!=='github-hosted')) throw Error('Hosted Actions only');
// 托管验收单独编译原版渲染器，避免把 PowerShell 冷启动、Add-Type
// 和绘制握手混在同一个截止时间里。正式客户端的启动方式不变。
import {execFileSync,spawn} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const assets=fileURLToPath(new URL('../../services/mode-architecture/',import.meta.url));
export function compileHalo(dir,source=join(assets,'PinkieHalo.cs')){
  const main=join(dir,'Entry.cs'),exe=join(dir,'DuetHalo.exe');
  writeFileSync(main,`using System;
public class Entry {
    [STAThread] public static int Main(string[] args) {
        try {
            Console.Error.WriteLine("halo: starting");
            PinkieHalo.Run(args[0]);
            return 0;
        } catch(Exception e) {
            Console.Error.WriteLine("halo: "+e.GetType().Name+" "+e.HResult);
            return 1;
        }
    }
}`);
  const csc=join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
  execFileSync(csc,['/nologo','/target:exe','/codepage:65001','/out:'+exe,
    '/reference:System.Drawing.dll,System.Windows.Forms.dll,System.Core.dll,System.Xml.dll',main,source],
    {windowsHide:true,timeout:60000,stdio:['ignore','inherit','inherit']});
  return (_exe,_args,options)=>{
    const child=spawn(exe,[join(assets,'pinkie-pointer.png')],options);
    child.stderr.on('data',data=>console.error(String(data).trim().slice(0,200)));
    child.on('error',error=>console.error('halo: spawn',error.code));
    child.on('exit',code=>console.log('halo: exit',code));
    return child;
  };
}
