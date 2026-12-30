#Requires -Version 7.0
<#
.SYNOPSIS
  Runs the built desktop app against a stand-in game window and checks the overlay's real behavior.

.DESCRIPTION
  The overlay finds the game by its exact window title, so a plain window titled "Path of Exile 2"
  exercises the same native code as the game. The checks read the overlay's actual window state from
  Windows (position, click-through style, z-order, foreground window) and send real mouse and key
  input. The app runs with a temporary profile.

  Not covered: the game itself, exclusive fullscreen, several monitors and display scaling. Use
  scripts/overlay-check.ps1 for those.

  Run from an unlocked desktop session after `npm run build`, and leave the mouse and keyboard alone
  while it runs (about 20 seconds). Exits with code 1 if any check fails.
#>
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Requires Windows' }

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class Win32 {
  public struct Rect { public int Left, Top, Right, Bottom; }
  private delegate bool EnumProc(IntPtr hwnd, IntPtr param);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc callback, IntPtr param);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);
  [DllImport("user32.dll")] private static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int index);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);

  /// Returns the process's largest Chromium top-level window (the overlay), or zero.
  public static IntPtr FindOverlay(uint processId) {
    IntPtr best = IntPtr.Zero;
    long bestArea = 0;
    EnumWindows((hwnd, _) => {
      GetWindowThreadProcessId(hwnd, out uint pid);
      var name = new StringBuilder(64);
      GetClassName(hwnd, name, name.Capacity);
      if (pid == processId && name.ToString() == "Chrome_WidgetWin_1" && GetWindowRect(hwnd, out Rect r)) {
        long area = (long)(r.Right - r.Left) * (r.Bottom - r.Top);
        if (area > bestArea) { bestArea = area; best = hwnd; }
      }
      return true;
    }, IntPtr.Zero);
    return best;
  }

  public static bool HasExStyle(IntPtr hwnd, long style) {
    return (GetWindowLongPtr(hwnd, -20).ToInt64() & style) == style;
  }
}
'@

$ClickThrough = 0x20  # WS_EX_TRANSPARENT
$TopMost = 0x8        # WS_EX_TOPMOST
$failures = 0

# Waits while keeping the stand-in windows responsive.
function Wait-Until([scriptblock]$Condition, [int]$TimeoutMs = 4000) {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  do {
    [System.Windows.Forms.Application]::DoEvents()
    if (& $Condition) { return $true }
    Start-Sleep -Milliseconds 20
  } while ($watch.ElapsedMilliseconds -lt $TimeoutMs)
  return $false
}

function Assert-Check([string]$Name, [scriptblock]$Condition, [int]$TimeoutMs = 4000) {
  $ok = Wait-Until $Condition $TimeoutMs
  if (-not $ok) { $script:failures++ }
  Write-Host ("{0}  {1}" -f ($ok ? 'PASS' : 'FAIL'), $Name)
  if (-not $ok) { Write-Host "      $(Get-OverlayState)" }
}

function Send-Key([byte[]]$Keys) {
  foreach ($key in $Keys) { [Win32]::keybd_event($key, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30 }
  [array]::Reverse($Keys)
  foreach ($key in $Keys) { [Win32]::keybd_event($key, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30 }
}

# Windows only lets a process take the foreground right after it received input, so tap a key first.
function Set-Foreground($Form) {
  Send-Key @(0x87) # F24, which nothing here binds
  [void][Win32]::SetForegroundWindow($Form.Handle)
  $Form.Activate()
}

function Get-OverlayRect {
  $rect = New-Object Win32+Rect
  [void][Win32]::GetWindowRect($overlay, [ref]$rect)
  return $rect
}

function Test-OverlayCoversGame {
  $rect = Get-OverlayRect
  $client = $game.RectangleToScreen($game.ClientRectangle)
  $offsets = ($rect.Left - $client.Left), ($rect.Top - $client.Top),
    ($rect.Right - $client.Right), ($rect.Bottom - $client.Bottom)
  return -not ($offsets | Where-Object { [Math]::Abs($_) -gt 2 })
}

function Test-Visible { [Win32]::IsWindowVisible($overlay) }
function Test-ClickThrough { [Win32]::HasExStyle($overlay, $ClickThrough) }
function Test-GameInFront { [Win32]::GetForegroundWindow() -eq $game.Handle }
function Test-OverlayInFront { [Win32]::GetForegroundWindow() -eq $overlay }

function Get-OverlayState {
  $rect = Get-OverlayRect
  "visible=$(Test-Visible) clickThrough=$(Test-ClickThrough) gameInFront=$(Test-GameInFront) " +
    "overlayInFront=$(Test-OverlayInFront) overlay=$($rect.Left),$($rect.Top),$($rect.Right),$($rect.Bottom) " +
    "game=$($game.IsDisposed ? 'closed' : $game.RectangleToScreen($game.ClientRectangle))"
}

# Clicks the middle of the game window and reports whether the click reached it.
function Test-ClickReachesGame {
  $before = $script:gameClicks
  $client = $game.RectangleToScreen($game.ClientRectangle)
  [void][Win32]::SetCursorPos($client.Left + $client.Width / 2, $client.Top + $client.Height / 2)
  Start-Sleep -Milliseconds 50
  [Win32]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
  [Win32]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
  return Wait-Until { $script:gameClicks -gt $before } 1000
}

function New-Window([string]$Title, [int]$X, [int]$Y, [int]$Width, [int]$Height) {
  $form = [System.Windows.Forms.Form]::new()
  $form.Text = $Title
  $form.StartPosition = 'Manual'
  $form.Bounds = [System.Drawing.Rectangle]::new($X, $Y, $Width, $Height)
  $form.Show()
  return $form
}

$root = Split-Path $PSScriptRoot
$entry = Join-Path $root 'apps/desktop/out/main/index.js'
if (-not (Test-Path $entry)) { throw 'Run npm run build first' }
$profileDir = Join-Path ([IO.Path]::GetTempPath()) "poetoolkit-standin-$PID"
$log = "$profileDir.log"
# The first run also prints a download message, so keep only the path.
$electron = node -p "require('electron')" | Select-Object -Last 1
$env:ELECTRON_RUN_AS_NODE = $null
$env:ELECTRON_RENDERER_URL = $null

$app = $null
$game = $null
$other = $null
$script:gameClicks = 0
try {
  $app = Start-Process $electron -ArgumentList "--user-data-dir=`"$profileDir`"", "`"$entry`"" `
    -WorkingDirectory $root -PassThru -RedirectStandardOutput $log -RedirectStandardError "$log.err"
  $overlay = [IntPtr]::Zero
  $started = Wait-Until {
    $script:overlay = [Win32]::FindOverlay($app.Id)
    $script:overlay -ne [IntPtr]::Zero -and [Win32]::IsWindowVisible($script:overlay)
  } 20000
  if (-not $started) { throw 'The app never showed its window' }

  $game = New-Window 'Path of Exile 2' 40 40 960 620
  $game.Add_MouseDown({ $script:gameClicks++ })
  Set-Foreground $game
  if (-not (Wait-Until { Test-GameInFront })) { throw 'No usable desktop: the stand-in window cannot take focus' }

  Write-Host "`nAttach"
  Assert-Check 'overlay covers the game window' { (Test-Visible) -and (Test-OverlayCoversGame) }
  Assert-Check 'overlay is on top and click-through' { [Win32]::HasExStyle($overlay, $TopMost) -and (Test-ClickThrough) }
  Assert-Check 'game keeps focus' { Test-GameInFront }
  Assert-Check 'a click reaches the game' { Test-ClickReachesGame }

  Write-Host "`nMove and resize"
  $game.Location = [System.Drawing.Point]::new(90, 70)
  Assert-Check 'overlay follows a move' { Test-OverlayCoversGame }
  $game.Size = [System.Drawing.Size]::new(820, 560)
  Assert-Check 'overlay follows a resize' { Test-OverlayCoversGame }

  Write-Host "`nInteractive mode"
  Send-Key @(0x10, 0x78) # Shift+F9
  Assert-Check 'hotkey gives the overlay focus and clicks' { (Test-OverlayInFront) -and -not (Test-ClickThrough) }
  Send-Key @(0x1B) # Escape
  Assert-Check 'Escape returns focus to the game' { (Test-GameInFront) -and (Test-ClickThrough) }
  Assert-Check 'a click reaches the game again' { Test-ClickReachesGame }

  Write-Host "`nSwitch windows"
  $other = New-Window 'Another app' 200 160 420 300
  Set-Foreground $other
  Assert-Check 'overlay hides behind another app' { -not (Test-Visible) }
  Set-Foreground $game
  Assert-Check 'overlay returns, still click-through' { (Test-Visible) -and (Test-ClickThrough) -and (Test-GameInFront) }

  Write-Host "`nMinimize and close"
  $game.WindowState = 'Minimized'
  Set-Foreground $other
  Assert-Check 'overlay hides when the game is minimized' { -not (Test-Visible) }
  $game.WindowState = 'Normal'
  Set-Foreground $game
  Assert-Check 'overlay returns after restore' { (Test-Visible) -and (Test-OverlayCoversGame) }
  $game.Close()
  Assert-Check 'overlay hides when the game closes' { -not (Test-Visible) }
  Assert-Check 'the app keeps running' { -not $app.HasExited }
} catch {
  $failures++
  Write-Host "ERROR  $_"
} finally {
  if ($failures -and (Test-Path $log)) {
    Write-Host "`nApp log (overlay and input lines)"
    Get-Content $log, "$log.err" | Select-String 'OVERLAY|INPUT|bootstrap|rror' | Select-Object -Last 40 | Out-Host
  }
  if ($app -and -not $app.HasExited) { $app.Kill($true); $app.WaitForExit(5000) | Out-Null }
  foreach ($form in $game, $other) { if ($form -and -not $form.IsDisposed) { $form.Dispose() } }
  Remove-Item $profileDir, $log, "$log.err" -Recurse -Force -ErrorAction SilentlyContinue
}

if ($failures) { Write-Host "`n$failures failed"; exit 1 }
Write-Host "`nAll overlay checks passed"
