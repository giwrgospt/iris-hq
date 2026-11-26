# Iris HQ update splash (shown while the app is closed for the install). Same look as the in-app splash:
# logo, status line and a violet progress bar. Installer mode waits for the old app to exit, runs the NSIS
# installer silently, then closes once the new app window is up. Patch mode extracts app.asar + hq into
# Resources with backup/restore and waits for ok.json health signal.
param(
  [string]$Installer = '',
  [string]$Patch = '',
  [string]$Resources = '',
  [string]$Logo = '',
  [string]$Version = '',
  [int]$WaitPid = 0,
  [string]$AppExe = ''
)
if (-not $Installer -and -not $Patch) { throw 'Either -Installer or -Patch must be specified' }
if ($Patch -and -not $Resources) { throw '-Resources is required for patch mode' }
$isPatch = [bool]$Patch
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
# Own taskbar identity: without it the window groups under powershell.exe and shows the PowerShell logo.
Add-Type -Namespace IrisHq -Name Shell -MemberDefinition '[DllImport("shell32.dll")] public static extern int SetCurrentProcessExplicitAppUserModelID([MarshalAs(UnmanagedType.LPWStr)] string id);'
[void][IrisHq.Shell]::SetCurrentProcessExplicitAppUserModelID('local.iris.hq.update')
[System.Windows.Forms.Application]::EnableVisualStyles()

$bg = [Drawing.Color]::FromArgb(13, 13, 18); $ink = [Drawing.Color]::FromArgb(230, 222, 237)
$muted = [Drawing.Color]::FromArgb(161, 149, 176); $track = [Drawing.Color]::FromArgb(36, 29, 46)
$accent = [Drawing.Color]::FromArgb(139, 92, 246); $border = [Drawing.Color]::FromArgb(48, 40, 59)
$W = 300; $H = 340

$form = New-Object Windows.Forms.Form
$form.FormBorderStyle = 'None'; $form.StartPosition = 'CenterScreen'; $form.Size = New-Object Drawing.Size($W, $H)
$form.BackColor = $bg; $form.TopMost = $false; $form.Text = 'Iris HQ'; $form.ShowInTaskbar = $true
$path = New-Object Drawing.Drawing2D.GraphicsPath; $r = 28
$path.AddArc(0, 0, $r, $r, 180, 90); $path.AddArc($W - $r, 0, $r, $r, 270, 90)
$path.AddArc($W - $r, $H - $r, $r, $r, 0, 90); $path.AddArc(0, $H - $r, $r, $r, 90, 90); $path.CloseFigure()
$form.Region = New-Object Drawing.Region($path)
$form.Add_Paint({ param($s, $e) $e.Graphics.SmoothingMode = 'AntiAlias'; $pen = New-Object Drawing.Pen($border, 2); $e.Graphics.DrawPath($pen, $path) })

$pic = New-Object Windows.Forms.PictureBox
$pic.SizeMode = 'Zoom'; $pic.Size = New-Object Drawing.Size(150, 150); $pic.Location = New-Object Drawing.Point(75, 52); $pic.BackColor = $bg
# Loaded from memory (FromFile keeps the file locked); the same image is the taskbar icon.
if ($Logo -and (Test-Path -LiteralPath $Logo)) {
  $pic.Image = New-Object Drawing.Bitmap((New-Object IO.MemoryStream(,[IO.File]::ReadAllBytes($Logo))))
  try { $form.Icon = [Drawing.Icon]::FromHandle((New-Object Drawing.Bitmap($pic.Image, 64, 64)).GetHicon()) } catch {}
}

function New-Label($text, $size, $color, $y, $bold) {
  $l = New-Object Windows.Forms.Label
  $l.Text = $text; $l.ForeColor = $color; $l.BackColor = $bg; $l.TextAlign = 'MiddleCenter'
  $l.Font = New-Object Drawing.Font('Segoe UI', $size, $(if ($bold) { [Drawing.FontStyle]::Bold } else { [Drawing.FontStyle]::Regular }))
  $l.Size = New-Object Drawing.Size($W, 24); $l.Location = New-Object Drawing.Point(0, $y); $l
}
$title = New-Label 'Iris HQ' 12.5 $ink 214 $true
$statusText = if ($isPatch) { "Εφαρμογή ενημέρωσης $Version…" } else { "Εγκατάσταση ενημέρωσης $Version…" }
$status = New-Label $statusText.Replace('  ', ' ') 9 $muted 240 $false

$bar = New-Object Windows.Forms.Panel; $bar.BackColor = $track; $bar.Size = New-Object Drawing.Size(200, 4); $bar.Location = New-Object Drawing.Point(50, 282)
$seg = New-Object Windows.Forms.Panel; $seg.BackColor = $accent; $seg.Size = New-Object Drawing.Size(70, 4); $seg.Location = New-Object Drawing.Point(-70, 0)
$bar.Controls.Add($seg)
$form.Controls.AddRange(@($pic, $title, $status, $bar))

$anim = New-Object Windows.Forms.Timer; $anim.Interval = 16
$anim.Add_Tick({ $x = $seg.Left + 4; if ($x -gt 200) { $x = -70 }; $seg.Left = $x })

$script:phase = 'wait-old'; $script:t0 = Get-Date; $script:proc = $null; $script:retries = 0
$steps = New-Object Windows.Forms.Timer; $steps.Interval = 250
$steps.Add_Tick({
  $elapsed = ((Get-Date) - $script:t0).TotalSeconds
  switch ($script:phase) {
    'wait-old' {
      $alive = $WaitPid -gt 0 -and (Get-Process -Id $WaitPid -ErrorAction SilentlyContinue)
      if (-not $alive -or $elapsed -gt 20) {
        if ($isPatch) {
          # Patch mode: wait for app.asar to be releasable (Electron may hold it briefly after exit)
          $asarPath = Join-Path $Resources 'app.asar'
          $canRename = $false
          try {
            $tmp = $asarPath + '.test'
            if (Test-Path $asarPath) {
              Rename-Item -LiteralPath $asarPath -NewName $tmp -ErrorAction Stop
              Rename-Item -LiteralPath $tmp -NewName $asarPath -ErrorAction Stop
            }
            $canRename = $true
          } catch { }
          if ($canRename -or $script:retries -gt 80) {
            if (-not $canRename) {
              $status.Text = 'Δεν μπορώ να ενημερώσω — ανοίγω ξανά το Iris HQ.'; $status.ForeColor = [Drawing.Color]::FromArgb(255, 161, 174)
              $script:phase = 'failed'; $script:t0 = Get-Date
            } else {
              $script:phase = 'patch'; $script:t0 = Get-Date
            }
          } else { $script:retries++ }
        } else {
          $script:proc = Start-Process -FilePath $Installer -ArgumentList '/S', '--force-run' -PassThru
          $script:phase = 'install'; $script:t0 = Get-Date
        }
      }
    }
    'patch' {
      # Patch mode: backup, extract, verify, cleanup
      try {
        $asarPath = Join-Path $Resources 'app.asar'
        $hqPath = Join-Path $Resources 'hq'
        $asarBak = $asarPath + '.bak'
        $hqBak = $hqPath + '.bak'
        # Delete old backups
        if (Test-Path $asarBak) { Remove-Item -LiteralPath $asarBak -Force }
        if (Test-Path $hqBak) { Remove-Item -LiteralPath $hqBak -Recurse -Force }
        # Backup current
        if (Test-Path $asarPath) { Rename-Item -LiteralPath $asarPath -NewName (Split-Path $asarBak -Leaf) -ErrorAction Stop }
        if (Test-Path $hqPath) { Rename-Item -LiteralPath $hqPath -NewName (Split-Path $hqBak -Leaf) -ErrorAction Stop }
        # Extract patch (prefer Windows tar over Expand-Archive for speed and correctness)
        $tar = if (Test-Path 'C:\Windows\System32\tar.exe') { 'C:\Windows\System32\tar.exe' } else { $null }
        if ($tar) {
          & $tar -x -f $Patch -C $Resources 2>&1 | Out-Null
          if ($LASTEXITCODE -ne 0) { throw "tar exit $LASTEXITCODE" }
        } else {
          Expand-Archive -LiteralPath $Patch -DestinationPath $Resources -Force -ErrorAction Stop
        }
        # Verify extraction succeeded
        if (-not (Test-Path $asarPath)) { throw 'app.asar not extracted' }
        if (-not (Test-Path $hqPath)) { throw 'hq not extracted' }
        $status.Text = 'Ξεκινά το Iris HQ…'; $script:phase = 'launch-patch'; $script:t0 = Get-Date
      } catch {
        # Restore backups on failure
        $asarPath = Join-Path $Resources 'app.asar'; $hqPath = Join-Path $Resources 'hq'
        $asarBak = $asarPath + '.bak'; $hqBak = $hqPath + '.bak'
        if (Test-Path $asarPath) { Remove-Item -LiteralPath $asarPath -Force -ErrorAction SilentlyContinue }
        if (Test-Path $hqPath) { Remove-Item -LiteralPath $hqPath -Recurse -Force -ErrorAction SilentlyContinue }
        if (Test-Path $asarBak) { Rename-Item -LiteralPath $asarBak -NewName (Split-Path $asarPath -Leaf) -ErrorAction SilentlyContinue }
        if (Test-Path $hqBak) { Rename-Item -LiteralPath $hqBak -NewName (Split-Path $hqPath -Leaf) -ErrorAction SilentlyContinue }
        $status.Text = 'Η ενημέρωση απέτυχε — ανοίγω ξανά το Iris HQ.'; $status.ForeColor = [Drawing.Color]::FromArgb(255, 161, 174)
        $script:phase = 'failed'; $script:t0 = Get-Date
      }
    }
    'launch-patch' {
      # Delete old ok.json before launching
      $okPath = Join-Path $PSScriptRoot 'ok.json'
      if (Test-Path $okPath) { Remove-Item -LiteralPath $okPath -Force -ErrorAction SilentlyContinue }
      if ($AppExe -and (Test-Path -LiteralPath $AppExe)) { Start-Process -FilePath $AppExe }
      $script:phase = 'verify-patch'; $script:t0 = Get-Date
    }
    'verify-patch' {
      # Wait for ok.json with matching version (up to 30s)
      $okPath = Join-Path $PSScriptRoot 'ok.json'
      $success = $false
      if ((Test-Path $okPath) -and $elapsed -lt 30) {
        try {
          $ok = Get-Content -LiteralPath $okPath -Raw -ErrorAction Stop | ConvertFrom-Json
          if ($ok.version -eq $Version) { $success = $true }
        } catch { }
      }
      if ($success) {
        # Patch verified, delete backups
        $asarBak = Join-Path $Resources 'app.asar.bak'
        $hqBak = Join-Path $Resources 'hq.bak'
        if (Test-Path $asarBak) { Remove-Item -LiteralPath $asarBak -Force -ErrorAction SilentlyContinue }
        if (Test-Path $hqBak) { Remove-Item -LiteralPath $hqBak -Recurse -Force -ErrorAction SilentlyContinue }
        $form.Close()
      } elseif ($elapsed -gt 30) {
        # Timeout: kill the app, restore backups, relaunch old version
        Get-Process -Name 'Iris HQ' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $AppExe } | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2  # let Windows release the file locks before restoring
        $asarPath = Join-Path $Resources 'app.asar'; $hqPath = Join-Path $Resources 'hq'
        $asarBak = $asarPath + '.bak'; $hqBak = $hqPath + '.bak'
        if (Test-Path $asarPath) { Remove-Item -LiteralPath $asarPath -Force -ErrorAction SilentlyContinue }
        if (Test-Path $hqPath) { Remove-Item -LiteralPath $hqPath -Recurse -Force -ErrorAction SilentlyContinue }
        if (Test-Path $asarBak) { Rename-Item -LiteralPath $asarBak -NewName (Split-Path $asarPath -Leaf) -ErrorAction SilentlyContinue }
        if (Test-Path $hqBak) { Rename-Item -LiteralPath $hqBak -NewName (Split-Path $hqPath -Leaf) -ErrorAction SilentlyContinue }
        $status.Text = 'Η ενημέρωση απέτυχε — ανοίγω ξανά το Iris HQ.'; $status.ForeColor = [Drawing.Color]::FromArgb(255, 161, 174)
        $script:phase = 'failed'; $script:t0 = Get-Date
      }
    }
    'install' {
      if ($script:proc.HasExited) {
        if ($script:proc.ExitCode -ne 0) {
          $status.Text = 'Η ενημέρωση απέτυχε — ανοίγω ξανά το Iris HQ.'; $status.ForeColor = [Drawing.Color]::FromArgb(255, 161, 174)
          $script:phase = 'failed'; $script:t0 = Get-Date
        } else { $status.Text = 'Ξεκινά το Iris HQ…'; $script:phase = 'launch'; $script:t0 = Get-Date }
      } elseif ($elapsed -gt 300) { $script:phase = 'failed'; $script:t0 = Get-Date; $status.Text = 'Η εγκατάσταση αργεί πολύ.' }
    }
    'launch' {
      $up = Get-Process -Name 'Iris HQ' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
      if ($up) { $form.Close() }
      elseif ($elapsed -gt 20) {
        # the installer did not reopen the app: open it ourselves (same path, now the new version)
        if ($AppExe -and (Test-Path -LiteralPath $AppExe)) { Start-Process -FilePath $AppExe }
        $form.Close()
      }
    }
    'failed' {
      if ($elapsed -gt 4) {
        # nothing was replaced: reopen the app the user had open
        if ($AppExe -and (Test-Path -LiteralPath $AppExe)) { Start-Process -FilePath $AppExe }
        $form.Close()
      }
    }
  }
})
# Started hidden (windowsHide), Windows applies SW_HIDE to the FIRST ShowWindow of this process, so the
# form never appeared and Shown never fired. Show it explicitly twice: the first call takes the startup
# flag, the second really shows the window.
Add-Type -Namespace IrisHq -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int n);'
$form.Add_Load({ [void][IrisHq.Win]::ShowWindow($form.Handle, 5); [void][IrisHq.Win]::ShowWindow($form.Handle, 5); $form.Activate() })
$form.Add_Shown({ $anim.Start(); $steps.Start() })
[void]$form.ShowDialog()
