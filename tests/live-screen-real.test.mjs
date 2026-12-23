// 真截屏、真点按：只在专门的 CI 机器上跑（会动鼠标键盘）。要先用 tools/live-driver/install.mjs 装好组件。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createLiveScreen, startWorker} from '../services/mode-architecture/live-screen.mjs';

const root = process.env.PINKIE_LIVE_REAL_ROOT;
const until = async (read, message, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 100))) { const value = read(); if (value) return value; } throw new Error(message); };

test('real desktop: see the screen, take over, click, type, hand back', {skip: !root || process.platform !== 'win32', timeout: 90_000}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-real-')), out = path.join(dir, 'state.json'), script = path.join(dir, 'form.ps1');
  fs.writeFileSync(script, `param($Out)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type 'using System.Runtime.InteropServices; public class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[void][D]::SetProcessDPIAware()
$f = New-Object Windows.Forms.Form; $f.TopMost = $true; $f.StartPosition = 'Manual'; $f.Location = '120,120'; $f.Size = '520,360'
$b = New-Object Windows.Forms.Button; $b.Location = '20,20'; $b.Size = '200,80'; $x = New-Object Windows.Forms.TextBox; $x.Location = '20,140'; $x.Size = '420,40'
$script:clicks = 0; $script:rights = 0; $f.Controls.AddRange(@($b, $x))
function Save { $s = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $p = $b.PointToScreen('100,40'); $q = $x.PointToScreen('60,8')
  $j = @{ w = $s.Width; h = $s.Height; button = @($p.X, $p.Y); box = @($q.X, $q.Y); clicks = $script:clicks; rights = $script:rights; text = $x.Text } | ConvertTo-Json -Compress
  [IO.File]::WriteAllText("$Out.tmp", $j); Move-Item -Force "$Out.tmp" $Out }
$b.Add_MouseUp({ if ($_.Button -eq 'Right') { $script:rights++ } else { $script:clicks++ }; $b.BackColor = 'Red'; Save }); $x.Add_TextChanged({ Save }); $f.Add_Shown({ $f.Activate(); Save })
[void]$f.ShowDialog()`);
  const form = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script, out], {stdio: 'inherit'});
  const worker = startWorker({root}), live = createLiveScreen({worker}), me = {who: 'ci', name: 'ci'};
  const state = () => { try { return JSON.parse(fs.readFileSync(out, 'utf8')); } catch { return null; } };
  t.after(() => { worker.stop(); form.kill(); });
  const start = await until(state, '测试窗口没有打开');
  const small = await live.frame({maxEdge: 640}, me);
  const jpeg = Buffer.from(small.data, 'base64');
  assert.deepEqual([...jpeg.subarray(0, 2)], [0xff, 0xd8]);
  assert.equal(Math.max(small.width, small.height), 640);
  assert.deepEqual([small.screenWidth, small.screenHeight], [start.w, start.h]);
  t.diagnostic(`小窗口一帧 ${jpeg.length >> 10} KB`);
  const large = await live.frame({maxEdge: 1280, quality: 60}, me);
  if (process.env.PINKIE_LIVE_SHOT) fs.writeFileSync(process.env.PINKIE_LIVE_SHOT, Buffer.from(large.data, 'base64'));
  live.control({action: 'take'}, me);
  const point = ([x, y]) => ({x: x / start.w, y: y / start.h});
  await live.input({kind: 'click', ...point(start.button)}, me);
  await until(() => state()?.clicks === 1, '左键没有点中');
  await live.input({kind: 'click', button: 'right', ...point(start.button)}, me);
  await until(() => state()?.rights === 1, '右键没有点中');
  assert.notEqual((await live.frame({maxEdge: 640, after: small.id, waitMs: 5000}, me)).id, small.id, '点完画面要变');
  await live.input({kind: 'click', ...point(start.box)}, me);
  await live.input({kind: 'text', text: '你好 pinkie'}, me);
  await until(() => state()?.text === '你好 pinkie', `文字不对：${state()?.text}`);
  await live.input({kind: 'key', keys: 'shift+home'}, me);
  await live.input({kind: 'key', keys: 'backspace'}, me);
  await until(() => state()?.text === '', `快捷键不对：${state()?.text}`);
  const times = [];
  for (let i = 0; i < 5; i += 1) { const at = Date.now(); await live.frame({maxEdge: 640}, me); times.push(Date.now() - at); }
  t.diagnostic(`每帧毫秒 ${times.join(' ')}`);
  live.control({action: 'release'}, me);
  assert.match(await live.gate('computer_flow'), /已经交还/);
});
