// Windows 上的电脑操控执行器：一段 PowerShell，读一份 JSON 步骤清单，按顺序做完，把每一步的结果写回 JSON。
// 整段只用 ASCII（Windows 自带的 PowerShell 5.1 会把没有 BOM 的脚本当成本地编码读，中文会乱）；
// 中文参数走 UTF-8 的 JSON 文件，不走命令行。只用 5.1 支持的语法（没有三元运算符和 ??）。
export const DESK_PS1 = String.raw`param([string]$InPath, [string]$OutPath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public class PkWin {
  delegate bool Visit(IntPtr h, IntPtr state);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visit callback, IntPtr state);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h,out int pid);
  public class Window { public string title,app; public int pid; public IntPtr handle; }
  public static Window[] All() {
    var items = new System.Collections.Generic.List<Window>();
    EnumWindows(delegate(IntPtr h, IntPtr state) {
      if (!IsWindowVisible(h)) return true;
      var text = new StringBuilder(2048);
      if (GetWindowText(h,text,text.Capacity) <= 0) return true;
      int owner;
      GetWindowThreadProcessId(h,out owner);
      try {
        using (var proc = System.Diagnostics.Process.GetProcessById(owner))
          items.Add(new Window {title=text.ToString(),app=proc.ProcessName,pid=owner,handle=h});
      } catch (Exception) { /* The window may have just closed. */ }
      return true;
    },IntPtr.Zero);
    return items.ToArray();
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
[void][PkWin]::SetProcessDPIAware()
$AE = [System.Windows.Automation.AutomationElement]
$TS = [System.Windows.Automation.TreeScope]

function Get-Wins { return [PkWin]::All() }
$bound = @{}
function Find-Win([string]$q) {
  if (-not $q.Trim()) { throw 'NO_WINDOW: explicit window required' }
  $wins = @(Get-Wins)
  $hit = @($wins | Where-Object { $_.title -eq $q })
  if (-not $hit.Count) { $hit = @($wins | Where-Object { $_.app -eq $q }) }
  if ($hit.Count -ne 1) { throw 'NO_WINDOW: expected exactly one title or app; inspect windows again' }
  $w = $hit[0]
  $key = "$($w.pid):$($w.handle)"
  if ($bound.ContainsKey($q) -and $bound[$q] -ne $key) { throw 'STALE_WINDOW: inspect again' }
  $bound[$q] = $key
  return $w
}
function Capabilities($e) {
  $ops = @()
  $p = $null
  if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p) -and !$p.Current.IsReadOnly) { $ops += 'ui_set' }
  foreach ($kind in @('InvokePattern','TogglePattern','SelectionItemPattern','ExpandCollapsePattern')) {
    $t = ('System.Windows.Automation.' + $kind) -as [type]
    if ($e.TryGetCurrentPattern($t::Pattern, [ref]$p)) { $ops += 'ui_click'; break }
  }
  return $ops
}
function El-Info($e) {
  $r = $e.Current.BoundingRectangle
  $box = $null
  if (-not $r.IsEmpty) { $box = @([int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height) }
  return [pscustomobject]@{ name = $e.Current.Name; type = ($e.Current.ControlType.ProgrammaticName -replace '^ControlType\.', ''); id = $e.Current.AutomationId; enabled = $e.Current.IsEnabled; rect = $box; actions = @(Capabilities $e) }
}
function Find-Els($w, [string]$name, [string]$type) {
  $root = $AE::FromHandle($w.handle)
  $all = $root.FindAll($TS::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  $exact = @(); $loose = @()
  foreach ($e in $all) {
    try {
      $n = $e.Current.Name; $t = ($e.Current.ControlType.ProgrammaticName -replace '^ControlType\.', ''); $id = $e.Current.AutomationId
      if ($type -and $t -ne $type) { continue }
      if (-not $name) { $loose += $e; continue }
      if ($n -eq $name -or $id -eq $name) { $exact += $e } elseif ($n -and $n.IndexOf($name,[StringComparison]::OrdinalIgnoreCase) -ge 0) { $loose += $e }
    } catch {}
  }
  if ($exact.Count) { return $exact }
  return $loose
}
function Run-Step($s) {
  switch ($s.op) {
    'windows' { return @{ windows = @(Get-Wins | ForEach-Object { @{ title = $_.title; app = $_.app; pid = $_.pid; window_id = $_.handle.ToInt64() } }) } }
    { $_ -in @('ui_click','ui_set','open_app','open','close_app','focus','window_set','keys','type','click','clipboard_set','clipboard_get') } {
      throw 'BACKGROUND_UNAVAILABLE: foreground and global input disabled'
    }
    'wait_window' {
      $limit = 10000; if ($s.timeout) { $limit = [int]$s.timeout }
      $sw = [Diagnostics.Stopwatch]::StartNew()
      while ($sw.ElapsedMilliseconds -lt $limit) {
        $hit = @(Get-Wins | Where-Object { $_.title -eq $s.window -or $_.app -eq $s.window })
        if ($hit.Count) { $w = Find-Win $s.window; return @{ window = $w.title; waited = [int]$sw.ElapsedMilliseconds } }
        Start-Sleep -Milliseconds 250
      }
      throw "TIMEOUT: no window matching '$($s.window)' appeared within $limit ms"
    }
    'ui' {
      $w = Find-Win $s.window
      $max = 120; if ($s.max) { $max = [int]$s.max }
      $els = @(Find-Els $w ([string]$s.filter) ([string]$s.type))
      $list = @()
      foreach ($e in $els) {
        try {
          $i = El-Info $e
          if (-not $i.name -and -not $i.id) { continue }
          if (!$i.actions.Count -and $i.type -in @('Pane', 'Group', 'Custom', 'Image', 'Separator', 'ScrollBar', 'Thumb', 'TitleBar') -and -not $s.all) { continue }
          $list += $i
          if ($list.Count -ge $max) { break }
        } catch [System.Windows.Automation.ElementNotAvailableException] {}
      }
      return @{ window = $w.title; total = $els.Count; elements = $list }
    }
    'screenshot' {
      if ($s.window) { throw 'BACKGROUND_UNAVAILABLE: use computer get_window_state instead' }
      $v = [System.Windows.Forms.SystemInformation]::VirtualScreen
      $bmp = New-Object System.Drawing.Bitmap $v.Width, $v.Height
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      try {
        $g.CopyFromScreen($v.X, $v.Y, 0, 0, $v.Size)
        $dir = Split-Path -Parent $s.path
        if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
        $bmp.Save($s.path, [System.Drawing.Imaging.ImageFormat]::Png)
      } finally { $g.Dispose(); $bmp.Dispose() }
      return @{ path = $s.path; origin = @($v.X, $v.Y); size = @($v.Width, $v.Height) }
    }
    'wait' { Start-Sleep -Milliseconds ([int]$s.ms); return @{ waited = [int]$s.ms } }
    default { throw "UNKNOWN_OP: $($s.op)" }
  }
}

$steps = @((Get-Content -LiteralPath $InPath -Raw -Encoding UTF8 | ConvertFrom-Json).steps)
$results = @()
foreach ($s in $steps) {
  try {
    $r = Run-Step $s
    $r.op = $s.op; $r.ok = $true
    $results += $r
  } catch {
    $results += @{ op = $s.op; ok = $false; error = $_.Exception.Message }
    break
  }
  if ($null -ne $s.after) { Start-Sleep -Milliseconds ([int]$s.after) }
}
$out = @{ results = $results } | ConvertTo-Json -Depth 8 -Compress
[System.IO.File]::WriteAllText($OutPath, $out, (New-Object System.Text.UTF8Encoding $false))
`;

const VK = Object.freeze({
  ctrl: 0x11, control: 0x11, shift: 0x10, alt: 0x12, win: 0x5B, cmd: 0x11, mod: 0x11,
  enter: 0x0D, return: 0x0D, tab: 0x09, esc: 0x1B, escape: 0x1B, space: 0x20, backspace: 0x08, delete: 0x2E, del: 0x2E,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, left: 0x25, up: 0x26, right: 0x27, down: 0x28, insert: 0x2D,
  ',': 0xBC, '.': 0xBE, '/': 0xBF, ';': 0xBA, "'": 0xDE, '[': 0xDB, ']': 0xDD, '\\': 0xDC, '-': 0xBD, '=': 0xBB, '`': 0xC0,
});

// "ctrl+shift+s" → [0x11, 0x10, 0x53]。认不出的键抛错，不瞎按。
export function comboToVk(combo = '') {
  return String(combo).toLowerCase().split('+').map(part => part.trim()).filter(Boolean).map(key => {
    if (VK[key] != null) return VK[key];
    if (/^f([1-9]|1[0-2])$/.test(key)) return 0x6F + Number(key.slice(1));
    if (/^[a-z]$/.test(key)) return key.toUpperCase().charCodeAt(0);
    if (/^[0-9]$/.test(key)) return key.charCodeAt(0);
    throw new Error(`不认识的按键「${key}」。可用：ctrl、shift、alt、win、enter、tab、esc、space、backspace、delete、方向键 left/right/up/down、home、end、pageup、pagedown、f1–f12、字母和数字。`);
  });
}
