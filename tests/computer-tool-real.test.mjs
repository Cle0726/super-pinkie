// 真的操作 Windows 软件：只在专门的 CI 机器上跑。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn, spawnSync} from 'node:child_process';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {runSteps} from '../services/mode-architecture/desk.mjs';
import {startWorker} from '../services/mode-architecture/live-screen.mjs';
import {agentHalo} from '../services/mode-architecture/windows-halo.mjs';

const root = process.env.PINKIE_LIVE_REAL_ROOT;
const until = async (read, message, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 100))) { const value = await read(); if (value) return value; } throw new Error(message); };
const FORM = `param($Out, $Title, $X)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$f = New-Object Windows.Forms.Form; $f.Text = $Title; $f.StartPosition = 'Manual'; $f.Location = "$X,100"; $f.Size = '420,300'
$b = New-Object Windows.Forms.Button; $b.Text = '保存文件'; $b.Location = '20,20'; $b.Size = '200,60'
$t = New-Object Windows.Forms.TextBox; $t.AccessibleName = '标题'; $t.Location = '20,120'; $t.Size = '340,40'
$script:clicks = 0; $script:active = $false; $script:lost = 0; $f.Controls.AddRange(@($b, $t))
function Save { [IO.File]::WriteAllText("$Out.tmp", (@{ clicks = $script:clicks; text = $t.Text; active = $script:active; lost = $script:lost } | ConvertTo-Json -Compress)); Move-Item -Force "$Out.tmp" $Out }
$b.Add_Click({ $script:clicks++; Save }); $t.Add_TextChanged({ Save }); $f.Add_Activated({ $script:active = $true; Save }); $f.Add_Deactivate({ $script:active = $false; $script:lost++; Save }); $f.Add_Shown({ Save })
[void]$f.ShowDialog()`;

const LOOK = `param($Out)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Look {
  delegate bool P(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll")] static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rr, B; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  public static string Of(HashSet<int> pids) { var o = new StringBuilder(); EnumWindows((h, l) => { int p; GetWindowThreadProcessId(h, out p); if (pids.Contains(p)) { uint a; GetWindowDisplayAffinity(h, out a); var c = new StringBuilder(200); GetClassName(h, c, 200); R r; GetWindowRect(h, out r); o.AppendFormat("{0} visible={1} affinity={2} {3},{4},{5},{6}; ", c, IsWindowVisible(h), a, r.L, r.T, r.Rr, r.B); } return true; }, IntPtr.Zero); return o.ToString(); }
}
'@
$ids = New-Object 'System.Collections.Generic.HashSet[int]'; Get-Process | Where-Object { $_.ProcessName -like 'cua-*' } | ForEach-Object { [void]$ids.Add($_.Id) }
'pointer windows: ' + [Look]::Of($ids)
$s = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $b = New-Object Drawing.Bitmap $s.Width, $s.Height; $g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(0, 0, 0, 0, $b.Size); $b.Save($Out, [Drawing.Imaging.ImageFormat]::Jpeg)`;

test('real Windows app: find, read, act in the background, batch, verify', {skip: !root || process.platform !== 'win32', timeout: 100_000}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'computer-real-')), script = path.join(dir, 'form.ps1'), forms = [];
  // Windows PowerShell 5.1 只有带 BOM 才按 UTF-8 读脚本。
  fs.writeFileSync(script, '\ufeff' + FORM);
  const open = async (title, x) => {
    const out = path.join(dir, `${x}.json`);
    forms.push(spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script, out, title, String(x)], {stdio: 'inherit'}));
    const state = () => { try { return JSON.parse(fs.readFileSync(out, 'utf8')); } catch { return null; } };
    await until(state, `${title} 没有打开`);
    return state;
  };
  const driver = startWorker({root, pointer: true, idleMs: 60_000}), computer = createCuaComputerTool({}, undefined, {}, driver);
  t.after(() => { driver.stop(); for (const form of forms) form.kill(); });
  const act = async (action, args = {}) => {
    const at = Date.now(), result = await computer.execute('1', {action, arguments: args});
    t.diagnostic(`${action} ${Date.now() - at} ms`);
    assert.equal(result.isError, false, `${action}: ${result.content[0].text.slice(0, 1500)}`);
    return result;
  };
  const work = await open('pinkie-work', 60), user = await open('pinkie-user', 520);
  await until(() => user().active && !work().active, '用户的窗口没有在最前');

  const listed = await driver.run({op: 'tool', tool: 'list_windows', args: {}});
  const target = listed.data.windows.find(item => item.title === 'pinkie-work'), at = {pid: target.pid, window_id: target.window_id};
  const seen = await act('get_window_state', at), text = seen.content[0].text;
  assert.match(text, /保存文件/); assert.match(text, /标题/);
  assert.equal(seen.content[1].mimeType, 'image/jpeg');
  t.diagnostic(`说明 ${text.length} 字，截图 ${Math.round(seen.content[1].data.length * 0.75 / 1024)} KB`);
  const raw = await driver.run({op: 'tool', tool: 'get_window_state', args: {...at, include_screenshot: false}});
  const row = name => { const line = raw.data.tree_markdown.split('\n').find(item => item.includes(name)); return `${raw.data.snapshot_id}:${/\[(\d+)\]/.exec(line)[1]}`; };

  // 一轮连做：填字、点按钮。用户的窗口始终在最前。
  await act('run_steps', {...at, observe: {}, steps: [
    {tool: 'set_value', args: {...at, element_token: row('标题'), value: '你好 pinkie'}},
    {tool: 'click', args: {...at, element_token: row('保存文件')}},
  ]});
  await until(() => work().clicks === 1 && work().text === '你好 pinkie', `没有生效：${JSON.stringify(work())}`);
  assert.equal(user().active, true, '后台操作不能抢走用户的窗口');
  // 屏幕上是碧琪自己的光圈与指针，用户的鼠标没有动。
  const pointer = (await driver.run({op: 'tool', tool: 'get_agent_cursor_state', args: {}})).data;
  const spot = await driver.run({op: 'pointer'});
  t.diagnostic(`碧琪的指针 ${JSON.stringify({session: pointer.session, enabled: pointer.enabled, haloHeld: agentHalo.held, position: pointer.position})}`);
  assert.equal(pointer.session, '碧琪');
  assert.equal(pointer.enabled, !agentHalo.held, '自定义光圈开启时关闭原生指针，否则保留原生指针');
  assert.ok(Number.isFinite(spot?.x) && Number.isFinite(spot?.y), '驱动必须持续回报碧琪指针坐标');
  // 组件自己的截图不拍它的指针，所以用系统的办法拍，再看那个窗口在不在、是不是故意不让拍。
  if (process.env.PINKIE_POINTER_SHOT) {
    await act('get_window_state', at);
    const look = path.join(dir, 'look.ps1'); fs.writeFileSync(look, '\ufeff' + LOOK);
    t.diagnostic(spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', look, process.env.PINKIE_POINTER_SHOT], {encoding: 'utf8'}).stdout.trim());
  }

  const refused = await computer.execute('1', {action: 'click', arguments: {...at, element_token: 's00000000:1'}});
  assert.equal(refused.isError, true);
  assert.match((await act('list_tools')).content[0].text, /run_steps/);
});

test('real Windows: computer_flow opens, clicks, types and presses keys with her own input; the user window keeps focus', {skip: !root || process.platform !== 'win32', timeout: 100_000}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'own-input-')), script = path.join(dir, 'form.ps1'), forms = [], oldState = process.env.PINKIE_STATE_ROOT;
  process.env.PINKIE_STATE_ROOT = dir;
  fs.writeFileSync(script, '\ufeff' + FORM);
  const open = async (title, x) => {
    const out = path.join(dir, `${x}.json`);
    forms.push(spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script, out, title, String(x)], {stdio: 'inherit'}));
    const state = () => { try { return JSON.parse(fs.readFileSync(out, 'utf8')); } catch { return null; } };
    await until(state, `${title} 没有打开`);
    return state;
  };
  const driver = startWorker({root, pointer: true, idleMs: 60_000});
  t.after(() => {
    driver.stop(); for (const form of forms) form.kill();
    spawnSync('taskkill', ['/F', '/IM', 'notepad.exe']);
    if (oldState === undefined) delete process.env.PINKIE_STATE_ROOT; else process.env.PINKIE_STATE_ROOT = oldState;
  });
  const flow = async steps => {
    const outcome = await runSteps(steps, {platform: 'win32', driver});
    t.diagnostic(JSON.stringify(outcome.results).slice(0, 1200));
    return outcome.results;
  };
  const allOk = results => assert.ok(results.every(item => item.ok), JSON.stringify(results));
  const work = await open('pinkie-work', 60), user = await open('pinkie-user', 520);
  await until(() => user().active && !work().active, '用户的窗口没有在最前');
  let lost = user().lost;
  const taken = [];
  // 每做一步都看一次用户的窗口：哪一步让它丢过焦点，最后一起报出来。
  // 只有打开软件例外：新软件可能自己跳一下前台、驱动马上还回去（记事本在这台测试机上就是这样），只要求还回来。
  const step = async (label, steps, {opens = false} = {}) => {
    const results = await flow(steps);
    await new Promise(r => setTimeout(r, 500));
    const now = user(), times = now.lost - lost;
    if (times) t.diagnostic(`${label}：用户的窗口丢过 ${times} 次焦点`);
    if (!now.active || (times && !opens)) taken.push(`${label}（丢了 ${times} 次，现在${now.active ? '已还回' : '没还回'}）`);
    lost = now.lost;
    return results;
  };
  const form = 'pinkie-work';

  // 坐标是这个窗口截图里的坐标：按钮在客户区 (20,20)-(220,80)，输入框在 y=120 起。
  allOk(await step('截图', [{op: 'screenshot', window: form}]));
  allOk(await step('点按钮', [{op: 'click', window: form, x: 120, y: 80}]));
  await until(() => work().clicks === 1, `点击没有生效：${JSON.stringify(work())}`);
  allOk(await step('点输入框', [{op: 'click', window: form, x: 100, y: 162}]));
  allOk(await step('打字', [{op: 'type', window: form, text: 'hello2'}]));
  allOk(await step('按键', [{op: 'keys', window: form, keys: 'backspace'}]));
  await until(() => work().text === 'hello', `打字或按键没有生效：${JSON.stringify(work())}`);

  // 后台发不出去的组合键要照实报，不能假装按过。
  const chord = await step('组合键', [{op: 'keys', window: form, keys: 'ctrl+a'}]);
  assert.equal(chord[0].ok, false);
  assert.match(chord[0].error, /系统限制/);
  assert.equal(work().text, 'hello');

  allOk(await step('打开记事本', [{op: 'open_app', name: 'notepad'}, {op: 'wait_window', window: 'notepad'}], {opens: true}));
  const listed = await driver.run({op: 'tool', tool: 'list_windows', args: {}});
  const pad = listed.data.windows.find(item => /notepad/i.test(item.title || ''));
  assert.ok(pad, JSON.stringify(listed.data.windows.map(item => item.title)));
  allOk(await step('记事本打字', [{op: 'type', window: pad.title, text: 'pinkie own keyboard'}]));
  await until(async () => (await driver.run({op: 'tool', tool: 'get_window_state', args: {pid: pad.pid, window_id: pad.window_id, include_screenshot: false}}))
    .data.tree_markdown.includes('pinkie own keyboard'), '记事本里没有打上字');
  assert.deepEqual(taken, [], '这些步骤让用户的窗口丢过焦点');
});
