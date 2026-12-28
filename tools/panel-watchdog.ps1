# panel-watchdog.ps1 - prove the panel's event loop is RUNNING, not merely listening.
#
# WHY THIS FILE EXISTS (row 1571, finding from row 1569). The machine-level check this replaces
# (~/.wag/panel-watchdog.ps1, lines 11-13) asked Get-NetTCPConnection for a LISTENING socket on
# :7331 and exited 0 the moment it found one. A listening socket proves a process exists, not
# that its event loop is running. On 2026-12-28 the host slept and the panel's loop was held for
# 4h 40m 55s; all 58 five-minute passes in that window read the socket, wrote nothing and exited
# 0. The same blind spot covers a synchronous call, a huge JSON.parse, a stuck fs read, or any
# other hold on the one loop the panel serves every request from.
#
# WHAT THIS CHECK ASKS FOR. GET /api/diagnostics carries the loop-lag sampler's `samples`
# counter (lib/loop-lag.js): one increment per `sampleMs` timer tick, 250 ms by default. That
# counter can only advance while the loop runs. The check reads it twice, `-TickWindowSeconds`
# apart, and fails when it advanced by less than `-MinTicks`. A frozen loop cannot answer at
# all, so each read carries `-RequestTimeoutSeconds` and a TIMEOUT is a FAILURE, never a pass.
#
# THE THRESHOLD, NAMED AND JUSTIFIED. A 10 second window at 250 ms nominally carries about 40
# samples. The default floor is 2, which is 5 percent of nominal: ordinary timer jitter, one GC
# pause, or one long scan that releases inside the window cannot fail it, while a loop that is
# not running produces 0. A hold that covers almost the whole window leaves only the single
# coalesced timer firing (Node does not replay missed intervals), which is 1 and still fails.
# `-MinTicks 1` would accept that one coalesced tick, so 2 is the smallest honest floor.
#
# POLICY: LOG AND EXIT NON-ZERO. Exit 0 is a pass, 1 is a failure (timeout, unreachable, no
# stamp, sampler stopped, or a stale counter), 2 is a usage error or a shell this check refuses to
# run under. This file never starts, restarts or stops the panel. The case for and against an
# automatic restart is in the row's report; the choice is deliberately left to a reader.
#
# COST: two GETs of about 11 KB each and one sleep per pass. At the installed five-minute
# cadence that is a few seconds of wall clock per pass, and the check keeps no state between
# passes.
#
# INSTALL: the scheduled task AgentWorktreeGui_PanelWatchdog runs
# %USERPROFILE%\.wag\panel-watchdog-launch.py, which starts pwsh 7 against
# %USERPROFILE%\.wag\panel-watchdog.ps1. Deploy both with `npm run watchdog:sync`: it copies this
# file and its launcher to that folder and verifies the sha256 of what it wrote, and
# `npm run watchdog:check` answers whether the deployed copy is still this one. A hand copy is
# what row 1572 found stranded on the host: three versions later it was still running a Nov 28
# socket check that logged nothing and always exited 0.
#
# THE SHELL: this file needs PowerShell 7 because it passes -NoProxy. Windows PowerShell 5.1 does
# not have that parameter, so under powershell.exe every pass fails with a parameter error before
# it ever reaches the panel. The guard below refuses in one line instead of letting that surface
# as UNREACHABLE. The launcher propagates the exit code to the task's Last Result, so 1 (a failed
# check) and 2 (a usage or shell error) are visible in Task Scheduler, not only in the log.
#
# Nothing here starts, restarts or stops the panel, and nothing is written outside its log.
#
# USAGE
#   pwsh -NoProfile -NonInteractive -ExecutionPolicy Bypass -File tools/panel-watchdog.ps1
#   pwsh ... -File tools/panel-watchdog.ps1 -Port 7331 -TickWindowSeconds 10 -MinTicks 2
#   pwsh ... -File tools/panel-watchdog.ps1 -BaseUri http://127.0.0.1:7411 -LogFile <path>

[CmdletBinding()]
param(
  [int]$Port = 7331,
  [string]$BaseUri = "",
  [int]$TickWindowSeconds = 10,
  [int]$MinTicks = 2,
  [int]$RequestTimeoutSeconds = 3,
  [string]$LogFile = ""
)

$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'

if ([string]::IsNullOrWhiteSpace($BaseUri)) {
  $BaseUri = "http://127.0.0.1:$Port"
} else {
  $BaseUri = $BaseUri.TrimEnd('/')
}

if ($TickWindowSeconds -lt 1 -or $TickWindowSeconds -gt 300) {
  [Console]::Error.WriteLine('panel-watchdog: -TickWindowSeconds must be between 1 and 300')
  exit 2
}
if ($MinTicks -lt 1 -or $MinTicks -gt 1000000) {
  [Console]::Error.WriteLine('panel-watchdog: -MinTicks must be between 1 and 1000000')
  exit 2
}
if ($RequestTimeoutSeconds -lt 1 -or $RequestTimeoutSeconds -gt 60) {
  [Console]::Error.WriteLine('panel-watchdog: -RequestTimeoutSeconds must be between 1 and 60')
  exit 2
}
if (-not $BaseUri.StartsWith('http://') -and -not $BaseUri.StartsWith('https://')) {
  [Console]::Error.WriteLine('panel-watchdog: -BaseUri must start with http:// or https://')
  exit 2
}

if ([string]::IsNullOrWhiteSpace($LogFile)) {
  $LogFile = Join-Path $env:USERPROFILE '.wag\logs\panel-watchdog.log'
}

# VERSION GUARD (row 1572). -NoProxy exists only in PowerShell 6 and later. Under Windows
# PowerShell 5.1 Invoke-WebRequest rejects it as an unknown parameter, so every pass fails with
# "A parameter cannot be found that matches parameter name 'NoProxy'" - against a live port and a
# dead one alike - and that failure reads as a broken panel rather than a broken check. Refusing
# here, in one line that names the command to use, is the honest answer: a check that reports
# UNREACHABLE for the wrong reason is worse than no check at all. The line also goes to the log,
# because under the scheduled task stderr has no console to reach.
if ($PSVersionTable.PSVersion.Major -lt 7) {
  $guardLine = 'panel-watchdog: this check needs PowerShell 7 (pwsh) because it passes -NoProxy, which Windows PowerShell 5.1 does not have; run it as: pwsh -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $PSCommandPath + '"'
  [Console]::Error.WriteLine($guardLine)
  try {
    $guardDir = Split-Path -Parent $LogFile
    if ($guardDir -and -not (Test-Path -LiteralPath $guardDir)) {
      New-Item -ItemType Directory -Path $guardDir -Force | Out-Null
    }
    Add-Content -LiteralPath $LogFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' FAIL ' + $guardLine) -Encoding utf8
  } catch {
    # A log that cannot be written is still a refusal: the exit code and the stderr line carry it.
  }
  exit 2
}

# [Console] rather than Write-Output: a helper that writes to the success stream would pollute
# the value a caller captures, and this file has helpers that return stamps and verdicts.
function Write-WatchdogLine {
  param([string]$Level, [string]$Message)
  $line = "{0} {1} {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Message
  [Console]::Out.WriteLine($line)
  try {
    $dir = Split-Path -Parent $LogFile
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    Add-Content -LiteralPath $LogFile -Value $line -Encoding utf8
  } catch {
    # A log that cannot be written must not turn a failure into a pass. The verdict is carried
    # by the exit code and the console line as well.
  }
}

function Trim-WatchdogLog {
  try {
    $lines = @(Get-Content -LiteralPath $LogFile -ErrorAction SilentlyContinue)
    if ($lines.Count -gt 500) {
      $lines | Select-Object -Last 500 | Set-Content -LiteralPath $LogFile -Encoding utf8
    }
  } catch {
    # Trimming is housekeeping; a failure here changes no verdict.
  }
}

# One read of the panel's tick. Ok is checked explicitly rather than by PowerShell truthiness: a
# stamp object with samples 0 is still a real answer, and callers test Ok before anything else.
function Read-PanelStamp {
  $uri = "$BaseUri/api/diagnostics"
  $watch = [System.Diagnostics.Stopwatch]::StartNew()
  try {
    $response = Invoke-WebRequest -Uri $uri -TimeoutSec $RequestTimeoutSeconds -NoProxy -ErrorAction Stop
    $watch.Stop()
    $doc = $response.Content | ConvertFrom-Json -ErrorAction Stop
  } catch {
    $watch.Stop()
    $exception = $_.Exception
    $kind = 'UNREACHABLE'
    if ($exception -is [System.Threading.Tasks.TaskCanceledException] -or
        $exception.Message -match 'HttpClient.Timeout' -or
        $exception.Message -match 'timed out') {
      $kind = 'TIMEOUT'
    }
    return [pscustomobject]@{
      Ok        = $false
      Kind      = $kind
      ElapsedMs = $watch.ElapsedMilliseconds
      Uri       = $uri
      Detail    = $exception.Message
    }
  }

  $loop = $doc.loopLag
  if ($null -eq $loop) {
    return [pscustomobject]@{
      Ok        = $false
      Kind      = 'NO-STAMP'
      ElapsedMs = $watch.ElapsedMilliseconds
      Uri       = $uri
      Detail    = 'the diagnostics answer carries no loopLag object'
    }
  }
  if ($null -eq $loop.samples) {
    return [pscustomobject]@{
      Ok        = $false
      Kind      = 'NO-STAMP'
      ElapsedMs = $watch.ElapsedMilliseconds
      Uri       = $uri
      Detail    = 'the loopLag object carries no samples counter'
    }
  }

  $sampleMs = 0
  if ($null -ne $loop.sampleMs) { $sampleMs = [int]$loop.sampleMs }
  $uptimeSeconds = -1
  if ($null -ne $doc.uptimeSeconds) { $uptimeSeconds = [long]$doc.uptimeSeconds }

  return [pscustomobject]@{
    Ok            = $true
    Kind          = 'OK'
    ElapsedMs     = $watch.ElapsedMilliseconds
    Uri           = $uri
    Pid           = [int]$doc.pid
    Version       = [string]$doc.version
    Samples       = [long]$loop.samples
    SampleMs      = $sampleMs
    Running       = [bool]$loop.running
    UptimeSeconds = $uptimeSeconds
    Activity      = [string]$doc.activity
  }
}

# A read that did not come back, or came back without a running sampler, is a failure on its
# own. It returns $true or $false; every line it writes goes through [Console].
function Test-PanelStamp {
  param($Stamp)
  if ($null -eq $Stamp -or -not $Stamp.Ok) {
    $kind = 'NO-ANSWER'
    if ($null -ne $Stamp -and $Stamp.Kind) { $kind = $Stamp.Kind }
    $elapsed = 0
    if ($null -ne $Stamp) { $elapsed = $Stamp.ElapsedMs }
    $detail = 'no answer'
    if ($null -ne $Stamp -and $Stamp.Detail) { $detail = $Stamp.Detail }
    Write-WatchdogLine 'FAIL' ("{0} after {1}ms - {2}; a held event loop cannot answer, so this is a failure, not a pass" -f $kind, $elapsed, $detail)
    return $false
  }
  if (-not $Stamp.Running) {
    Write-WatchdogLine 'FAIL' ("NOT-RUNNING pid={0} version={1} loopLag.running={2}; the answer came back but the loop's sampler is stopped, so it proves no tick" -f $Stamp.Pid, $Stamp.Version, $Stamp.Running)
    return $false
  }
  return $true
}

# The first read. A panel that is not listening at all lands here as UNREACHABLE (this host
# reports that as a canceled request inside the timeout). It is a failure, and this check does
# not start anything.
$first = Read-PanelStamp
if (-not (Test-PanelStamp $first)) {
  Write-WatchdogLine 'FAIL' ("check failed at {0} with window={1}s minTicks={2} timeout={3}s" -f $BaseUri, $TickWindowSeconds, $MinTicks, $RequestTimeoutSeconds)
  Trim-WatchdogLog
  exit 1
}

Start-Sleep -Seconds $TickWindowSeconds

$second = Read-PanelStamp
if (-not (Test-PanelStamp $second)) {
  Write-WatchdogLine 'FAIL' ("check failed at {0} after the first read (samples {1}); window={2}s minTicks={3} timeout={4}s" -f $BaseUri, $first.Samples, $TickWindowSeconds, $MinTicks, $RequestTimeoutSeconds)
  Trim-WatchdogLog
  exit 1
}

$baseline = $first
$current = $second

# A restart between the reads is not a frozen loop, and the counter is not comparable across
# processes. Re-baseline once on the new pid: a panel that restarts twice inside one check is
# not holding a tick, it is restarting, and that is reported as a failure rather than guessed at.
if ($second.Pid -ne $first.Pid) {
  Write-WatchdogLine 'WARN' ("panel pid changed between reads ({0} -> {1}); re-baselining one more window" -f $first.Pid, $second.Pid)
  Start-Sleep -Seconds $TickWindowSeconds
  $third = Read-PanelStamp
  if (-not (Test-PanelStamp $third)) {
    Write-WatchdogLine 'FAIL' ("check failed at {0} after a restart (pid {1}); window={2}s minTicks={3} timeout={4}s" -f $BaseUri, $second.Pid, $TickWindowSeconds, $MinTicks, $RequestTimeoutSeconds)
    Trim-WatchdogLog
    exit 1
  }
  if ($third.Pid -ne $second.Pid) {
    Write-WatchdogLine 'FAIL' ("RESTARTING pid {0} -> {1} -> {2} inside one check; the panel is not holding a tick, it is restarting" -f $first.Pid, $second.Pid, $third.Pid)
    Trim-WatchdogLog
    exit 1
  }
  $baseline = $second
  $current = $third
}

$delta = $current.Samples - $baseline.Samples
if ($delta -lt $MinTicks) {
  if ($delta -eq 0) {
    $shape = "samples={0} unchanged over {1}s" -f $current.Samples, $TickWindowSeconds
  } else {
    $shape = "samples {0} -> {1} advanced by only {2} over {3}s" -f $baseline.Samples, $current.Samples, $delta, $TickWindowSeconds
  }
  Write-WatchdogLine 'FAIL' ("STALE pid={0} version={1} {2} (min {3}, sampleMs={4}); the HTTP answer came back but the loop did not tick" -f $baseline.Pid, $current.Version, $shape, $MinTicks, $current.SampleMs)
  Trim-WatchdogLog
  exit 1
}

Write-WatchdogLine 'PASS' ("pid={0} version={1} samples {2} -> {3} delta={4} min={5} window={6}s timeout={7}s sampleMs={8} readMs={9}" -f $current.Pid, $current.Version, $baseline.Samples, $current.Samples, $delta, $MinTicks, $TickWindowSeconds, $RequestTimeoutSeconds, $current.SampleMs, $current.ElapsedMs)
Trim-WatchdogLog
exit 0
