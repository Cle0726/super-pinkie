// 真的操作 Windows 软件：只在专门的 CI 机器上跑。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createCuaComputerTool} from '../services/mode-architecture/computer-tool.mjs';
import {startWorker} from '../services/mode-architecture/live-screen.mjs';

const root = process.env.PINKIE_LIVE_REAL_ROOT;
const until = async (read, message, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 100))) { const value = await read(); if (value) return value; } throw new Error(message); };
const FORM = `param($Out, $Title, $X)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$f = New-Object Windows.Forms.Form; $f.Text = $Title; $f.StartPosition = 'Manual'; $f.Location = "$X,100"; $f.Size = '420,300'
$b = New-Object Windows.Forms.Button; $b.Text = '保存文件'; $b.Location = '20,20'; $b.Size = '200,60'
$t = New-Object Windows.Forms.TextBox; $t.AccessibleName = '标题'; $t.Location = '20,120'; $t.Size = '340,40'
$script:clicks = 0; $script:active = $false; $f.Controls.AddRange(@($b, $t))
function Save { [IO.File]::WriteAllText("$Out.tmp", (@{ clicks = $script:clicks; text = $t.Text; active = $script:active } | ConvertTo-Json -Compress)); Move-Item -Force "$Out.tmp" $Out }
$b.Add_Click({ $script:clicks++; Save }); $t.Add_TextChanged({ Save }); $f.Add_Activated({ $script:active = $true; Save }); $f.Add_Deactivate({ $script:active = $false; Save }); $f.Add_Shown({ Save })
[void]$f.ShowDialog()`;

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
  // 屏幕上是碧琪自己的指针，用户的鼠标没有动。
  const pointer = (await driver.run({op: 'tool', tool: 'get_agent_cursor_state', args: {}})).data;
  t.diagnostic(`碧琪的指针 ${JSON.stringify({session: pointer.session, enabled: pointer.enabled, position: pointer.position})}`);
  assert.equal(pointer.session, '碧琪'); assert.equal(pointer.enabled, true);
  if (process.env.PINKIE_POINTER_SHOT) fs.writeFileSync(process.env.PINKIE_POINTER_SHOT, Buffer.from((await driver.run({op: 'tool', tool: 'get_desktop_state', args: {}})).images[0].data, 'base64'));

  const refused = await computer.execute('1', {action: 'click', arguments: {...at, element_token: 's00000000:1'}});
  assert.equal(refused.isError, true);
  assert.match((await act('list_tools')).content[0].text, /run_steps/);
});
