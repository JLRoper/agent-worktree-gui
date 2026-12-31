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
# all, so each read carries a bound and a TIMEOUT is a FAILURE, never a pass.
#
# BOTH BOUNDS ARE REAL BOUNDS (row 1801). The read used to be an Invoke-WebRequest with
# -TimeoutSec 3, and this host recorded "TIMEOUT after 12918ms - The request was canceled due to
# the configured HttpClient.Timeout of 3 seconds elapsing": a 3 s setting that observed 12.9 s is
# not a bound, it is a hope. A library timeout does not stop the connect, and a connect to an
# address that never answers is where a stalled pass actually sits. So this file owns the socket
# handler and sets BOTH numbers on it:
#   -ConnectionTimeoutSeconds   the connect (SocketsHttpHandler.ConnectTimeout), 3 by default
#   -RequestTimeoutSeconds      the whole request (HttpClient.Timeout), 3 by default
# and it adds a third, harder one: the check waits on its own task with a deadline of
# max(connect, request) + 250 ms and reports a TIMEOUT itself if nothing has settled by then. So
# a pass returns at about its bound whatever the runtime does with its own timers. The failure
# line prints the elapsed time BESIDE the bounds, because "how long did it really wait" is the
# question row 1801 was filed on: `TIMEOUT after 3006ms (bound 3000ms, connect 3000ms)`.
#
# THE THRESHOLD, NAMED AND JUSTIFIED. A 10 second window at 250 ms nominally carries about 40
# samples. The default floor is 2, which is 5 percent of nominal: ordinary timer jitter, one GC
# pause, or one long scan that releases inside the window cannot fail it, while a loop that is
# not running produces 0. A hold that covers almost the whole window leaves only the single
# coalesced timer firing (Node does not replay missed intervals), which is 1 and still fails.
# `-MinTicks 1` would accept that one coalesced tick, so 2 is the smallest honest floor.
#
# THE STARTUP COST IS MEASURED AND LOGGED (row 1801 part 3). The launcher waits for pwsh, and a
# pwsh that is slow to start is indistinguishable from a request that hangs unless something says
# which it was. The launcher passes its own spawn instant in PANEL_WATCHDOG_LAUNCH_MS; this file
# prints one machine-readable line to stdout at the moment before its first GET -
#   PANEL-WATCHDOG-FIRST-GET at=<epoch ms>
# - which is what lets the LAUNCHER say "pwsh reached its first GET after N ms and then a request
# did not return" or "it never reached its first GET". When the launch instant is known the same
# number goes into every verdict line as `startupMs=`, so a healthy pass carries what pwsh's
# startup cost and the next hang has a baseline to be compared with.
#
# POLICY: LOG AND EXIT NON-ZERO. Exit 0 is a pass, 1 is a failure THIS CHECK OBSERVED (timeout,
# unreachable, no stamp, sampler stopped, or a stale counter), 2 is a usage error or a shell this
# check refuses to run under. Code 3 never comes from this file: it is the LAUNCHER's own code for
# "this check did not run" (a killed or unstartable pwsh), which is a different fact from a panel
# fault and must never arrive on the board as one. This file never starts, restarts or stops the panel.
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
# THE SHELL: this file needs PowerShell 7 because it builds a System.Net.Http.SocketsHttpHandler -
# the only object on this host that carries a connect bound separately from a request bound - and
# that type is .NET Core only. Windows PowerShell 5.1 has no such type, so under powershell.exe
# every pass would fail with a type error before it ever reached the panel. The guard below
# refuses in one line instead of letting that surface as UNREACHABLE. The launcher propagates the
# exit code to the task's Last Result, so 1 (a failed check) and 2 (a usage or shell error) are
# visible in Task Scheduler, not only in the log.
#
# Nothing here starts, restarts or stops the panel, and nothing is written outside its log.
#
# USAGE
#   pwsh -NoProfile -NonInteractive -ExecutionPolicy Bypass -File tools/panel-watchdog.ps1
#   pwsh ... -File tools/panel-watchdog.ps1 -Port 7331 -TickWindowSeconds 10 -MinTicks 2
#   pwsh ... -File tools/panel-watchdog.ps1 -BaseUri http://127.0.0.1:7411 -LogFile <path>
#   pwsh ... -File tools/panel-watchdog.ps1 -ConnectionTimeoutSeconds 2 -RequestTimeoutSeconds 2

[CmdletBinding()]
param(
  [int]$Port = 7331,
  [string]$BaseUri = "",
  [int]$TickWindowSeconds = 10,
  [int]$MinTicks = 2,
  [int]$RequestTimeoutSeconds = 3,
  [int]$ConnectionTimeoutSeconds = 3,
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
if ($ConnectionTimeoutSeconds -lt 1 -or $ConnectionTimeoutSeconds -gt 60) {
  [Console]::Error.WriteLine('panel-watchdog: -ConnectionTimeoutSeconds must be between 1 and 60')
  exit 2
}
if (-not $BaseUri.StartsWith('http://') -and -not $BaseUri.StartsWith('https://')) {
  [Console]::Error.WriteLine('panel-watchdog: -BaseUri must start with http:// or https://')
  exit 2
}

if ([string]::IsNullOrWhiteSpace($LogFile)) {
  $LogFile = Join-Path $env:USERPROFILE '.wag\logs\panel-watchdog.log'
}

# VERSION GUARD (row 1572). This check builds System.Net.Http.SocketsHttpHandler, which is a .NET
# Core type: Windows PowerShell 5.1 runs on .NET Framework and has no such class, so every pass
# there fails with a type error - against a live port and a dead one alike - and that failure
# reads as a broken panel rather than a broken check. Refusing here, in one line that names the
# command to use, is the honest answer: a check that reports UNREACHABLE for the wrong reason is
# worse than no check at all. The line also goes to the log, because under the scheduled task
# stderr has no console to reach.
if ($PSVersionTable.PSVersion.Major -lt 7) {
  $guardLine = 'panel-watchdog: this check needs PowerShell 7 (pwsh): it bounds the connect with a System.Net.Http.SocketsHttpHandler, which is .NET Core only; run it as: pwsh -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $PSCommandPath + '"'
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

# Walk the whole exception chain: a failed connect, a killed request and a hard deadline all
# arrive wrapped in something different, and the word TIMEOUT has to be true rather than typed.
function Test-TimeoutException {
  param($Exception)
  $current = $Exception
  $guard = 0
  while ($null -ne $current -and $guard -lt 8) {
    if ($current -is [System.TimeoutException]) { return $true }
    if ($current -is [System.Threading.Tasks.TaskCanceledException]) { return $true }
    if ($current -is [System.Net.Sockets.SocketException] -and $current.SocketErrorCode -eq [System.Net.Sockets.SocketError]::TimedOut) { return $true }
    $message = [string]$current.Message
    if ($message -match 'HttpClient\.Timeout' -or $message -match 'timed out' -or $message -match 'timeout' -or $message -match 'had not settled' -or $message -match 'had not been read') { return $true }
    $current = $current.InnerException
    $guard += 1
  }
  return $false
}

# One read of the panel's tick. Ok is checked explicitly rather than by PowerShell truthiness: a
# stamp object with samples 0 is still a real answer, and callers test Ok before anything else.
#
# BOTH BOUNDS LIVE HERE (row 1801). The handler carries the connect bound and the client carries
# the request bound; the task is then waited on with a hard deadline of its own, so the elapsed
# time this returns is bounded by a number this file can point at rather than by whatever the
# runtime did with its timers.
function Read-PanelStamp {
  $uri = "$BaseUri/api/diagnostics"
  $watch = [System.Diagnostics.Stopwatch]::StartNew()
  $handler = $null
  $client = $null
  try {
    $handler = [System.Net.Http.SocketsHttpHandler]::new()
    $handler.ConnectTimeout = [TimeSpan]::FromMilliseconds($script:ConnectBoundMs)
    $handler.UseProxy = $false
    $handler.AllowAutoRedirect = $false
    $client = [System.Net.Http.HttpClient]::new($handler)
    $client.Timeout = [TimeSpan]::FromMilliseconds($script:RequestBoundMs)

    $task = $client.GetAsync($uri)
    if (-not $task.Wait($script:HardDeadlineMs)) {
      # No CancelPendingRequests() here: the finally below disposes the client, which cancels the
      # pending request on its own, and on this host that call costs about 2 s - time that would land
      # in the elapsed this line is supposed to report honestly.
      throw [System.TimeoutException]::new(("the request had not settled {0} ms after it was made, past its own {1} ms bound, so this check stopped waiting for it" -f $script:HardDeadlineMs, $script:RequestBoundMs))
    }
    $response = $task.GetAwaiter().GetResult()
    try {
      $bodyTask = $response.Content.ReadAsStringAsync()
      if (-not $bodyTask.Wait($script:HardDeadlineMs)) {
        throw [System.TimeoutException]::new(("the answer's body had not been read {0} ms after the request was made, past its own {1} ms bound" -f $script:HardDeadlineMs, $script:RequestBoundMs))
      }
      $content = $bodyTask.GetAwaiter().GetResult()
    } finally {
      $response.Dispose()
    }
    $watch.Stop()
    $doc = $content | ConvertFrom-Json -ErrorAction Stop
  } catch {
    $watch.Stop()
    $exception = $_.Exception
    if ($exception -is [System.Management.Automation.RuntimeException] -and $null -ne $exception.InnerException) {
      # A `throw` inside this function arrives wrapped; the type that matters is the inner one.
      $exception = $exception.InnerException
    }
    if ($exception -is [System.AggregateException]) {
      # Wait() reports a faulted task as an aggregate; the sentence a reader needs is the first
      # inner one, not "One or more errors occurred".
      $flat = $exception.Flatten()
      if ($flat.InnerExceptions.Count -gt 0) { $exception = $flat.InnerExceptions[0] }
    }
    $kind = 'UNREACHABLE'
    if (Test-TimeoutException $exception) { $kind = 'TIMEOUT' }
    $detail = [string]$exception.Message
    return [pscustomobject]@{
      Ok              = $false
      Kind            = $kind
      ElapsedMs       = $watch.ElapsedMilliseconds
      Uri             = $uri
      Detail          = $detail
      RequestBoundMs  = $script:RequestBoundMs
      ConnectBoundMs  = $script:ConnectBoundMs
    }
  } finally {
    if ($null -ne $client) { $client.Dispose() }
    if ($null -ne $handler) { $handler.Dispose() }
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
    Write-WatchdogLine 'FAIL' ("{0} after {1}ms ({2}) - {3}; a held event loop cannot answer, so this is a failure, not a pass{4}" -f $kind, $elapsed, $script:BoundText, $detail, $script:StartupText)
    return $false
  }
  if (-not $Stamp.Running) {
    Write-WatchdogLine 'FAIL' ("NOT-RUNNING pid={0} version={1} loopLag.running={2}; the answer came back but the loop's sampler is stopped, so it proves no tick{3}" -f $Stamp.Pid, $Stamp.Version, $Stamp.Running, $script:StartupText)
    return $false
  }
  return $true
}

$script:RequestBoundMs = $RequestTimeoutSeconds * 1000
$script:ConnectBoundMs = $ConnectionTimeoutSeconds * 1000
# The third bound: the one this file enforces itself, 250 ms above the wider of the two, so a
# timeout is reported by this check and not only by the library's own timer.
$script:HardDeadlineMs = [Math]::Max($script:RequestBoundMs, $script:ConnectBoundMs) + 250
$script:BoundText = "bound {0}ms, connect {1}ms" -f $script:RequestBoundMs, $script:ConnectBoundMs

# THE STARTUP COST (row 1801 part 3). The launcher's spawn instant arrives in the environment, and
# the first GET is this check's own definition of "started": the marker line below is what lets
# the launcher tell a hung STARTUP from a hung REQUEST when it has to kill this process.
$launchMs = -1
if ($env:PANEL_WATCHDOG_LAUNCH_MS -match '^\d+$') { $launchMs = [long]$env:PANEL_WATCHDOG_LAUNCH_MS }
$firstGetAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
[Console]::Out.WriteLine("PANEL-WATCHDOG-FIRST-GET at=$firstGetAt")
$script:StartupMs = -1
$script:StartupText = ""
if ($launchMs -gt 0) {
  $script:StartupMs = $firstGetAt - $launchMs
  $script:StartupText = " startupMs=$($script:StartupMs)"
}

# The first read. A panel that is not listening at all lands here as UNREACHABLE (this host
# reports that as a refused or canceled connect). It is a failure, and this check does not start
# anything.
$first = Read-PanelStamp
if (-not (Test-PanelStamp $first)) {
  Write-WatchdogLine 'FAIL' ("check failed at {0} with window={1}s minTicks={2} timeout={3}s connect={4}s{5}" -f $BaseUri, $TickWindowSeconds, $MinTicks, $RequestTimeoutSeconds, $ConnectionTimeoutSeconds, $script:StartupText)
  Trim-WatchdogLog
  exit 1
}

Start-Sleep -Seconds $TickWindowSeconds

$second = Read-PanelStamp
if (-not (Test-PanelStamp $second)) {
  Write-WatchdogLine 'FAIL' ("check failed at {0} after the first read (samples {1}); window={2}s minTicks={3} timeout={4}s connect={5}s{6}" -f $BaseUri, $first.Samples, $TickWindowSeconds, $MinTicks, $RequestTimeoutSeconds, $ConnectionTimeoutSeconds, $script:StartupText)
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
    Write-WatchdogLine 'FAIL' ("check failed at {0} after a restart (pid {1}); window={2}s minTicks={3} timeout={4}s connect={5}s{6}" -f $BaseUri, $second.Pid, $TickWindowSeconds, $MinTicks, $RequestTimeoutSeconds, $ConnectionTimeoutSeconds, $script:StartupText)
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
  Write-WatchdogLine 'FAIL' ("STALE pid={0} version={1} {2} (min {3}, sampleMs={4}); the HTTP answer came back but the loop did not tick{5}" -f $baseline.Pid, $current.Version, $shape, $MinTicks, $current.SampleMs, $script:StartupText)
  Trim-WatchdogLog
  exit 1
}

Write-WatchdogLine 'PASS' ("pid={0} version={1} samples {2} -> {3} delta={4} min={5} window={6}s timeout={7}s connect={8}s sampleMs={9} readMs={10}{11}" -f $current.Pid, $current.Version, $baseline.Samples, $current.Samples, $delta, $MinTicks, $TickWindowSeconds, $RequestTimeoutSeconds, $ConnectionTimeoutSeconds, $current.SampleMs, $current.ElapsedMs, $script:StartupText)
Trim-WatchdogLog
exit 0
