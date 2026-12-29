# Windows installer for the partner build. First install and later updates use this same script.
#
#   irm https://github.com/allen365apple/new-era-boysss-cut/releases/latest/download/install.ps1 | iex
#
# KEEP THIS FILE PURE ASCII. Windows PowerShell 5.1 decodes a script piped through
# "irm | iex" as Latin-1, so any non-ASCII byte (even in a comment) can break it.
# Text shown to the user is stored as base64 of UTF-8; the meaning is in the comment beside it.
# The "last updated / who / what" note for this file is in install/README.md.
#
# What it does: download the latest build -> check the sha256 -> put it in
# %LOCALAPPDATA%\Programs\AIPodcastCut -> make Start Menu and Desktop shortcuts -> start it.
# No administrator rights needed.
#
# When the app itself starts this (the "update" button) it sets AICUT_INSTALL_DIR to the folder
# it runs from, AICUT_APP_PID to its own process id, and AICUT_UPDATE=1.
#
# For testing: AICUT_BASE (download source), AICUT_INSTALL_DIR (where to install),
# AICUT_NO_OPEN (do not start it, and make no shortcuts).

& {
    $ErrorActionPreference = 'Stop'
    # Invoke-WebRequest draws a progress bar that makes downloads many times slower in 5.1
    $ProgressPreference = 'SilentlyContinue'

    function T([string]$b64) { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64)) }
    $name = T '55u055S35oiw5aOr5Ymq6Lyv5Y+w'                     # the app's display name (same as STUDIO_NAME in src/brand.ts)
    $msgDownloading = T '5LiL6LyJ5Lit77yI5bm+5Y2BIE1C77yJ4oCm'  # Downloading (tens of MB)...
    $msgBadFile = T '5LiL6LyJ55qE5qqU5qGI5LiN5a6M5pW077yM6KuL5YaN6Kmm5LiA5qyh'  # The download is incomplete, please try again
    $msgBadContent = T '5LiL6LyJ55qE5qqU5qGI5YWn5a655LiN5bCN'  # The downloaded file is not what we expected
    $msgNeed64 = T '6YCZ5pSv5a6J6KOd56iL5byP6ZyA6KaBIDY0IOS9jeWFg+eahCBXaW5kb3dz'  # This installer needs 64-bit Windows
    $msgWebView = T '5q2j5Zyo5a6J6KOdIFdlYlZpZXcy77yIV2luZG93cyDnmoTntrLpoIHlhYPku7bvvInigKY='  # Installing WebView2 (a Windows web component)...
    $msgDone = T '6KOd5aW95LqG77yM54CP6Ka95Zmo5pyD6Ieq5bex5omT6ZaL5Ymq6Lyv5Y+w44CC5LmL5b6M6KaB55So77ya6bue5qGM6Z2i5oiW6ZaL5aeL5Yqf6IO96KGo55qE44CMezB944CN44CC'  # Installed. The browser opens the editor by itself. Later: click "{0}" on the Desktop or in the Start Menu.
    $msgDoneQuiet = T '6KOd5aW95LqG77yaezB9'  # Installed: {0}
    $msgFailed = T '5a6J6KOd5rKS5pyJ5a6M5oiQ77yaezB9'  # The install did not finish: {0}

    # Windows refuses to move a folder that is some process's current directory.
    # If this PowerShell was started inside the install folder, step out of it for the duration.
    $cwdBefore = [Environment]::CurrentDirectory
    [Environment]::CurrentDirectory = [IO.Path]::GetTempPath()
    Push-Location ([IO.Path]::GetTempPath())

    try {
        if (-not [Environment]::Is64BitOperatingSystem) { throw $msgNeed64 }
        # Older Windows 10 defaults to TLS 1.0, which GitHub refuses
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

        $repo = if ($env:AICUT_REPO) { $env:AICUT_REPO } else { 'allen365apple/new-era-boysss-cut' }
        $base = if ($env:AICUT_BASE) { $env:AICUT_BASE } else { "https://github.com/$repo/releases/latest/download" }
        $asset = 'cut-windows-x64.zip'
        $tmp = Join-Path ([IO.Path]::GetTempPath()) ('aicut-' + [Guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $tmp | Out-Null
        $zip = Join-Path $tmp $asset
        $sums = Join-Path $tmp 'SHA256SUMS'

        Write-Host $msgDownloading
        Invoke-WebRequest -UseBasicParsing -Uri "$base/$asset" -OutFile $zip
        Invoke-WebRequest -UseBasicParsing -Uri "$base/SHA256SUMS" -OutFile $sums
        $want = (Get-Content $sums | Where-Object { ($_ -split '\s+')[1] -eq $asset } | ForEach-Object { ($_ -split '\s+')[0] } | Select-Object -First 1)
        $got = (Get-FileHash -Algorithm SHA256 -Path $zip).Hash
        if (-not $want -or ($want -ne $got)) { throw $msgBadFile }   # -ne on strings ignores case

        $new = Join-Path $tmp 'new'
        Expand-Archive -Path $zip -DestinationPath $new
        if (-not (Test-Path (Join-Path $new 'ai-podcast-cut.exe'))) { throw $msgBadContent }

        # The program needs Microsoft's WebView2 runtime. Windows 11 has it; a few Windows 10 PCs do not.
        $wv = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
        $hasWv = $false
        foreach ($k in @("HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$wv", "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$wv", "HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$wv")) {
            $pv = (Get-ItemProperty -Path $k -Name pv -ErrorAction SilentlyContinue).pv
            if ($pv -and $pv -ne '0.0.0.0') { $hasWv = $true }
        }
        if (-not $hasWv) {
            Write-Host $msgWebView
            $boot = Join-Path $tmp 'MicrosoftEdgeWebview2Setup.exe'
            Invoke-WebRequest -UseBasicParsing -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $boot
            Start-Process -FilePath $boot -ArgumentList '/silent', '/install' -Wait
        }

        $dir = if ($env:AICUT_INSTALL_DIR) { $env:AICUT_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\AIPodcastCut' }
        $exe = Join-Path $dir 'ai-podcast-cut.exe'
        $old = Join-Path $tmp 'old'
        if (Test-Path $dir) {
            # Stop only the copy that runs from this folder (plus the one that asked for this update)
            $running = @(Get-Process -Name 'ai-podcast-cut' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe })
            if ($env:AICUT_APP_PID) { $running += @(Get-Process -Id ([int]$env:AICUT_APP_PID) -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -eq 'ai-podcast-cut' }) }
            foreach ($p in $running) {
                Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
                $p.WaitForExit(10000) | Out-Null
            }
            # Its helper programs (speech engine, ffmpeg) may hold files for a moment after it dies
            Start-Sleep -Milliseconds 500
            Move-Item -Path $dir -Destination $old
        }
        else {
            New-Item -ItemType Directory -Path (Split-Path $dir -Parent) -Force | Out-Null
        }
        try {
            Move-Item -Path $new -Destination $dir
        }
        catch {
            if (Test-Path $old) { Move-Item -Path $old -Destination $dir }
            throw
        }

        if ($env:AICUT_NO_OPEN) {
            Write-Host ($msgDoneQuiet -f $dir)
        }
        else {
            # WScript.Shell cannot save a shortcut whose name is outside the system code page,
            # so save it under a plain name and rename it.
            $ws = New-Object -ComObject WScript.Shell
            foreach ($folder in @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop'))) {
                if (-not $folder -or -not (Test-Path $folder)) { continue }
                $plain = Join-Path $folder 'AIPodcastCut.lnk'
                $lnk = $ws.CreateShortcut($plain)
                $lnk.TargetPath = $exe
                # Not the install folder: a program standing in it would block the next update
                $lnk.WorkingDirectory = $env:USERPROFILE
                $lnk.Save()
                Move-Item -Path $plain -Destination (Join-Path $folder "$name.lnk") -Force
            }
            # AICUT_UPDATE (set when the app itself started this) is inherited: the open page reconnects, no new tab
            Start-Process -FilePath $exe -WorkingDirectory $env:USERPROFILE
            if (-not $env:AICUT_UPDATE) { Write-Host ($msgDone -f $name) }
        }
        Remove-Item -Path $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
    catch {
        Write-Host ($msgFailed -f $_.Exception.Message) -ForegroundColor Red
        # No "exit": when pasted into a PowerShell window that would close the window
        $global:LASTEXITCODE = 1
    }
    finally {
        Pop-Location
        if (Test-Path $cwdBefore) { [Environment]::CurrentDirectory = $cwdBefore }
    }
}
