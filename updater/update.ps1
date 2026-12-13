# Q-notes updater: puts the newest Q-notes from GitHub into this folder.
#
# The folder this script sits in (updater\) is inside your Q-notes folder, the
# one Chrome loads "unpacked". Run by "Turn on auto-update.cmd" every 3 hours
# (Windows Task Scheduler, task "Q-notes updater"), or by hand.
#
#   - A git copy (the folder has .git): git pull.
#   - A downloaded copy: asks GitHub which version main is on; if it isn't the
#     one in build.json, downloads that version and copies its files over.
# build.json is written last: Q-notes sees it change, says "The new Q-notes is
# in your folder" and, when you're away and no Q-notes page is open, reloads.
#
# Your notes are not in this folder (Chrome keeps them), so nothing here can
# touch them. Files are only added or replaced, never deleted. The folder must
# stay where it is: Chrome ties an unpacked extension's notes to its path.
#
# Log: %LOCALAPPDATA%\Q-notes\updater.log

param(
  [switch]$Force,       # download even when build.json says up to date
  [switch]$Install,     # add the Task Scheduler task (and run once)
  [switch]$Uninstall    # remove the task
)

$ErrorActionPreference = 'Stop'
$Repo = 'Drylee234/QNotes'
$Branch = 'main'
$TaskName = 'Q-notes updater'
# Never copied into the extension folder (the server, notes for developers).
$SkipTop = @('server', 'docs', 'tools', 'site', '.github', '.gitignore', 'render.yaml')

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Split-Path -Parent $Here
$LogDir = $env:QNOTES_LOG_DIR
if (-not $LogDir) { $LogDir = if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Q-notes' } else { Join-Path ([IO.Path]::GetTempPath()) 'Q-notes' } }
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$Log = Join-Path $LogDir 'updater.log'

function Say($text) {
  $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm'), $text
  Write-Host $line
  Add-Content -Path $Log -Value $line
}
function Trim-Log {
  try { $l = Get-Content $Log; if ($l.Count -gt 300) { $l | Select-Object -Last 200 | Set-Content $Log } } catch {}
}
# update-status.json: how the last run went. Q-notes shows a failure in its
# update notice, so a stuck updater doesn't go unnoticed for weeks.
function Write-Status($ok, $message) {
  $o = [ordered]@{ ok = [bool]$ok; message = [string]$message; time = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
  try { [IO.File]::WriteAllText((Join-Path $Root 'update-status.json'), ($o | ConvertTo-Json -Compress) + "`n") } catch {}
}
# Runs git and returns its output as text; the exit code is in $script:GitCode.
# Windows PowerShell 5.1 turns anything a program writes to stderr into an
# error, and with ErrorActionPreference 'Stop' that error ends the script, even
# for git's harmless "From https://github.com/..." progress line (this is what
# stopped auto-update on 2026-12-12). So git runs with 'Continue' here and only
# its exit code decides.
function RunGit {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $out = & git -C $Root @args 2>&1 | ForEach-Object { "$_" } }
  finally { $script:GitCode = $LASTEXITCODE; $ErrorActionPreference = $old }
  return $out
}
function Write-Build($sha, $time) {
  # UTF-8 without a BOM (Windows PowerShell's Set-Content would add one).
  $json = '{"sha":"' + $sha + '","time":"' + $time + '"}'
  [IO.File]::WriteAllText((Join-Path $Root 'build.json'), $json + "`n")
}

# ---- the scheduled task ----------------------------------------------------
if ($Install -or $Uninstall) {
  try { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue } catch {}
  if ($Uninstall) { Say 'Auto-update turned off (task removed).'; exit 0 }
  # conhost --headless: no window flashes up every 3 hours.
  $taskArgs = '--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + $MyInvocation.MyCommand.Path + '"'
  $action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument $taskArgs
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Hours 3)
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 15)
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description 'Keeps Q-notes up to date from GitHub (every 3 hours). Remove with "Turn off auto-update.cmd".' | Out-Null
  Say ('Auto-update turned on for ' + $Root + ' (every 3 hours; also after the computer was off).')
}

# ---- update ------------------------------------------------------------------
try {
  if (-not (Test-Path (Join-Path $Root 'manifest.json'))) { throw "No manifest.json in $Root : this script must stay in the Q-notes folder's updater\ folder." }
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  # A git copy: pull.
  if ((Test-Path (Join-Path $Root '.git')) -and (Get-Command git -ErrorAction SilentlyContinue)) {
    $env:GIT_TERMINAL_PROMPT = '0'   # never wait for a password nobody will type
    # The repo was renamed Lazy-Notes -> QNotes: point old copies at the new name
    # (GitHub redirects for now, but a redirect can stop working).
    $url = (RunGit remote get-url origin) -join ''
    if ($script:GitCode -eq 0 -and $url -match 'Lazy-Notes') {
      RunGit remote set-url origin "https://github.com/$Repo.git" | Out-Null
      Say ('Remote moved to https://github.com/' + $Repo + '.git')
    }
    # Files that differ only in line endings (Windows CRLF vs the repo's LF)
    # look "changed" to git and make the pull refuse. They hold nothing of
    # yours, so put them back as they are on GitHub. Real edits are kept.
    RunGit diff HEAD --quiet | Out-Null
    if ($script:GitCode -ne 0) {
      RunGit diff HEAD --ignore-cr-at-eol --quiet | Out-Null
      if ($script:GitCode -eq 0) {
        $eol = @(RunGit diff HEAD --name-only)
        RunGit checkout HEAD -- . | Out-Null
        Say ('Line endings only, put back: ' + $eol.Count + ' file(s).')
      }
    }
    $before = ((RunGit rev-parse HEAD) -join '').Trim()
    $out = RunGit pull --ff-only
    if ($script:GitCode -ne 0) {
      $mine = @(RunGit diff HEAD --ignore-cr-at-eol --name-only)
      if ($mine.Count) { throw ('files changed in the Q-notes folder (' + (($mine | Select-Object -First 3) -join ', ') + '). Keep a copy of them and undo the changes, then run Update now.') }
      throw ('git pull failed: ' + ($out -join ' '))
    }
    $after = ((RunGit rev-parse HEAD) -join '').Trim()
    $bj = Join-Path $Root 'build.json'
    if ($before -eq $after -and -not $Force -and (Test-Path $bj)) { Say 'Up to date (git).'; Write-Status $true 'Up to date.'; Trim-Log; exit 0 }
    Write-Build $after (((RunGit log -1 --format=%cI) -join '').Trim())
    if ($before -eq $after) { Say 'Up to date (git); build.json written.' } else { Say ('Updated (git) ' + $before.Substring(0, 7) + ' -> ' + $after.Substring(0, 7) + '.') }
    Write-Status $true 'Updated.'
    Trim-Log; exit 0
  }

  # A downloaded copy: which version is main on?
  $headers = @{ 'User-Agent' = 'Q-notes-updater'; 'Accept' = 'application/vnd.github+json' }
  $c = Invoke-RestMethod -UseBasicParsing -Headers $headers -Uri "https://api.github.com/repos/$Repo/commits/$Branch"
  $sha = $c.sha
  $time = $c.commit.committer.date
  if ($time -is [datetime]) { $time = $time.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
  if (-not $sha) { throw 'GitHub gave no version.' }
  $mine = $null
  $bj = Join-Path $Root 'build.json'
  if (Test-Path $bj) { try { $mine = (Get-Content -Raw $bj | ConvertFrom-Json).sha } catch {} }
  if ($mine -eq $sha -and -not $Force) { Say ('Up to date (' + $sha.Substring(0, 7) + ').'); Write-Status $true 'Up to date.'; Trim-Log; exit 0 }

  # Download exactly that version, unpack it next to the log, check it.
  $tmp = Join-Path $LogDir ('download-' + $sha.Substring(0, 7))
  if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  $zip = Join-Path $tmp 'qnotes.zip'
  Invoke-WebRequest -UseBasicParsing -Headers @{ 'User-Agent' = 'Q-notes-updater' } -Uri "https://codeload.github.com/$Repo/zip/$sha" -OutFile $zip
  Expand-Archive -Path $zip -DestinationPath (Join-Path $tmp 'x') -Force
  $src = Get-ChildItem -Directory (Join-Path $tmp 'x') | Select-Object -First 1
  if (-not $src) { throw 'The download was empty.' }
  $src = $src.FullName
  $man = Get-Content -Raw (Join-Path $src 'manifest.json') | ConvertFrom-Json
  if ($man.manifest_version -ne 3) { throw 'The download has no proper manifest.json; nothing was changed.' }

  # Copy file by file (adds and replaces, never deletes).
  $n = 0
  Get-ChildItem -Path $src -Recurse -File -Force | ForEach-Object {
    $rel = $_.FullName.Substring($src.Length).TrimStart('\', '/')
    $top = ($rel -split '[\\/]')[0]
    if ($SkipTop -contains $top -or $top.StartsWith('.')) { return }
    if ($rel -notmatch '[\\/]' -and $rel -like '*.md') { return }   # README.md, CLAUDE.md
    $dest = Join-Path $Root $rel
    $dir = Split-Path -Parent $dest
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    Copy-Item -LiteralPath $_.FullName -Destination $dest -Force
    $n++
  }
  Write-Build $sha $time   # last: Q-notes takes this as "all the new files are in"
  Remove-Item -Recurse -Force $tmp
  $from = if ($mine) { $mine.Substring(0, 7) } else { 'unknown' }
  Say ('Updated ' + $from + ' -> ' + $sha.Substring(0, 7) + ' (' + $n + ' files).')
  Write-Status $true 'Updated.'
  Trim-Log
  exit 0
} catch {
  Say ('Could not update: ' + $_.Exception.Message)
  Write-Status $false $_.Exception.Message
  Trim-Log
  exit 1
}
