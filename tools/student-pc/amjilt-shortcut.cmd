@echo off
rem ==========================================================================
rem  Amjilt Kiber Surguuli - puts one "Amjilt" button on this computer's desktop.
rem  The button opens https://bagait.vercel.app in Chrome (or Edge) as an app
rem  window: no address bar, no tabs, the class list straight away.
rem
rem    amjilt-shortcut.cmd           make the button
rem    amjilt-shortcut.cmd /remove   take it away again
rem
rem  Run as administrator: the button appears for every user of the computer.
rem  Otherwise it appears only for the user who runs it.
rem  The PowerShell part below is plain ASCII on purpose: the Mongolian name of
rem  the button is built from character codes, so any code page can read this file.
rem ==========================================================================
set "AMJILT_ARGS=%*"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = [IO.File]::ReadAllText('%~f0'); iex $s.Substring($s.IndexOf('#' + 'PS-BEGIN'))"
timeout /t 6 >nul 2>&1
exit /b

#PS-BEGIN
$ErrorActionPreference = 'Stop'
$Url = 'https://bagait.vercel.app'
# the name of the button, "Amjilt" in Cyrillic letters
$Name = -join [char[]](0x0410, 0x043C, 0x0436, 0x0438, 0x043B, 0x0442)
$remove = "$env:AMJILT_ARGS" -match 'remove'

$identity = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
$admin = $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($env:AMJILT_DESKTOP) {
    # for trying the script out without touching the real desktop
    $desktop = $env:AMJILT_DESKTOP
    $dir = Join-Path $env:AMJILT_DESKTOP 'Amjilt'
} elseif ($admin) {
    $desktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
    $dir = Join-Path $env:PUBLIC 'Amjilt'
} else {
    $desktop = [Environment]::GetFolderPath('Desktop')
    $dir = Join-Path $env:LOCALAPPDATA 'Amjilt'
}
$link = Join-Path $desktop "$Name.lnk"
$icon = Join-Path $dir 'amjilt.ico'

if ($remove) {
    Remove-Item -LiteralPath $link -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "Removed: $link"
    return
}

# Chrome first, Edge if there is no Chrome (both open a site as an app window)
$browser = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if (-not $browser) { throw 'Chrome or Edge was not found on this computer.' }

# The school mark drawn here (blue tile, navy border, white "</>"), saved as an icon
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Add-Type -AssemblyName System.Drawing
function New-RoundRect([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $p.AddArc($x, $y, $d, $d, 180, 90)
    $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $p.CloseFigure()
    return $p
}
$ink = [System.Drawing.ColorTranslator]::FromHtml('#1f1c3d')
$blue = [System.Drawing.ColorTranslator]::FromHtml('#4458f2')
$bmp = New-Object System.Drawing.Bitmap 256, 256
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.Clear([System.Drawing.Color]::Transparent)
$g.FillPath((New-Object System.Drawing.SolidBrush $ink), (New-RoundRect 22 22 226 226 46))
$g.FillPath((New-Object System.Drawing.SolidBrush $blue), (New-RoundRect 8 8 226 226 46))
$g.DrawPath((New-Object System.Drawing.Pen $ink, 10), (New-RoundRect 8 8 226 226 46))
$font = New-Object System.Drawing.Font 'Consolas', 92, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
$center = New-Object System.Drawing.StringFormat
$center.Alignment = [System.Drawing.StringAlignment]::Center
$center.LineAlignment = [System.Drawing.StringAlignment]::Center
$g.DrawString('</>', $font, [System.Drawing.Brushes]::White, (New-Object System.Drawing.RectangleF 8, 8, 226, 226), $center)
$g.Dispose()
$png = New-Object IO.MemoryStream
$bmp.Save($png, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
$bytes = $png.ToArray()
# an .ico file holding one 256 x 256 PNG image
$ico = New-Object IO.MemoryStream
$w = New-Object IO.BinaryWriter $ico
$w.Write([UInt16]0); $w.Write([UInt16]1); $w.Write([UInt16]1)
$w.Write([byte]0); $w.Write([byte]0); $w.Write([byte]0); $w.Write([byte]0)
$w.Write([UInt16]1); $w.Write([UInt16]32); $w.Write([UInt32]$bytes.Length); $w.Write([UInt32]22)
$w.Write($bytes)
$w.Flush()
[IO.File]::WriteAllBytes($icon, $ico.ToArray())

# WScript.Shell cannot write a Cyrillic file name: save under a Latin name, then rename
$temp = Join-Path $desktop "amjilt-new.lnk"
$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut($temp)
$lnk.TargetPath = $browser
$lnk.Arguments = "--app=$Url --start-maximized"
$lnk.WorkingDirectory = Split-Path -Parent $browser
$lnk.IconLocation = "$icon,0"
$lnk.Description = 'Amjilt Kiber Surguuli'
$lnk.Save()
Remove-Item -LiteralPath $link -Force -ErrorAction SilentlyContinue
[IO.File]::Move($temp, $link)
Write-Host "Done: $link"
Write-Host "Opens $Url with $browser"
