# panel-watchdog-launch.py - start the panel watchdog with no console window at all, and let its verdict out.
#
# WHY THIS EXISTS. The scheduled task used to run
#   wscript.exe //B //Nologo panel-watchdog-launch.vbs  ->  cmd /c panel-watchdog.cmd  ->  pwsh
# purely to keep a console from flashing on the desktop every five minutes. That hidden
# script-host chain is the exact shape Microsoft Defender's behavioral rule
# `masqueraded_process` blocks (status c0400067), and it blocked it repeatedly.
#
# WHY NOT `pwsh.exe -WindowStyle Hidden` STRAIGHT FROM THE TASK. The console host can still be
# created for an instant before PowerShell hides its own window, so the flash comes back.
#
# WHY pythonw. pythonw.exe is a real windowless interpreter: it has no console of its own, and
# CREATE_NO_WINDOW on the child means the pwsh it starts does not get one either. Nothing is
# drawn, no script host is involved, and the panel's log and pid paths stay the user's own.
#
# WHY THE EXIT CODE MATTERS (row 1572). The task's Last Result IS the exit code of this process,
# and this process is what the task starts. The first version of this file called
# subprocess.run() and dropped the result, so the task reported 0 whatever the check said: the
# tick check could have failed on every pass and Task Scheduler would still have read "The
# operation completed successfully". A watchdog that cannot report its own failure is worse than
# one that is missing, because nothing looks for it. The child's code is now this process's code,
# so 1 (a failed check) and 2 (a usage or shell error) appear in `schtasks /Query /V` as the
# task's Last Result, beside the FAIL line the check writes to its log.
#
# THE FOURTH CODE, AND WHY IT EXISTS (row 1801). On this host six of eight passes read
# "FAIL launcher: pwsh did not finish in 240 s and was killed" while every pass that actually ran
# measured a healthy panel (deltas of 87 to 92 against an expected 100). The task recorded
# Last Result 1 for those killed passes - the same 1 a frozen panel records - so the board could
# not tell "the check did not run" from "the panel did not answer", and the alert listed four
# panel faults for a pass that never asked the panel anything. The two facts are now two codes:
#
#   0  the check ran and passed
#   1  the check ran and failed (a timeout, an unreachable panel, a stale tick, a stopped sampler)
#   2  a usage error, or the check refused the shell it was started under
#   3  THE CHECK DID NOT RUN: pwsh was killed at the ceiling, or could not be started at all, or
#      the script was not there. No request was answered and no tick was counted, so a Last
#      Result of 3 says nothing about the panel and must never be reported as a panel fault.
#
# Code 3 is this launcher's own and tools/panel-watchdog.ps1 never returns it. lib/watchdog-result.js
# reads 3 as its own outcome ('the panel watchdog did not run') with its own sentence, so the
# board says which of the two happened.
#
# THE CEILING (row 1801 part 3). It was 240 s against a five-minute schedule, so one hang ate most
# of a cycle and the next pass started late. A healthy pass is pwsh's startup plus one
# -TickWindowSeconds window (10 s by default) and two reads: about 13 s on this host. The ceiling
# is 60 s - room for the check's worst honest pass (a window, a re-baseline window and four 3 s
# reads, about 32 s), a fifth of the cadence, and a number a healthy pass cannot approach.
#
# THE STARTUP COST IS WHAT TELLS THE TWO HANGS APART. This launcher records its own spawn instant,
# passes it in PANEL_WATCHDOG_LAUNCH_MS, and reads the one machine-readable line the check prints
# at its first GET (PANEL-WATCHDOG-FIRST-GET at=<epoch ms>). So a killed pass says either "it
# reached its first GET after N ms and then a request did not return" or "it never reached its
# first GET, so the hang was in pwsh's startup" - the question row 1801 asked and the log could
# not answer. A slow startup (over -SlowStartupSeconds, 8 s) is logged as a WARN on a pass that
# finishes, so the next hang has a baseline to be compared with.
#
# EVERY MILLISECOND OF A KILLED PASS IS ACCOUNTED FOR. A pass can cost more than the ceiling - the
# 13:09 pass on this host was killed after 83,315 ms against a 60 s ceiling - because process
# creation and the wait for a killed process's output are not the child's run. So the launcher
# times the three parts separately and names the two that are large: `the process took N ms to
# appear, so the pass cost M ms in all` and `its output took a further N ms to close after the
# kill`. A reader who adds them up gets the total, and no part of it is a number nobody explains.
#
# Installed as: AgentWorktreeGui_PanelWatchdog, action
#   "<pythonw.exe>" "%USERPROFILE%\.wag\panel-watchdog-launch.py"
# Deployed by `npm run watchdog:sync`, which also deploys the script this starts and verifies the
# sha256 of both; `npm run watchdog:check` says whether the deployed pair is still the repo's.
# The task's ACTION does not change when this file changes, so a fix here needs `watchdog:sync`
# and no re-install. Revert to a plain visible run (flash included) with:
#   schtasks /Change /TN AgentWorktreeGui_PanelWatchdog /TR "\"<pwsh 7 path>\" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"%USERPROFILE%\.wag\panel-watchdog.ps1\""
# Remove the check entirely with:
#   schtasks /Delete /TN AgentWorktreeGui_PanelWatchdog /F
# and, if the panel is going away with it, delete %USERPROFILE%\.wag\panel-watchdog-launch.py,
# %USERPROFILE%\.wag\panel-watchdog.ps1 and %USERPROFILE%\.wag\logs\panel-watchdog.log. Nothing
# else on the host belongs to this check, and nothing else reads those paths.

import os
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime

HOME = os.environ.get("USERPROFILE") or os.path.expanduser("~")
WAG = os.path.join(HOME, ".wag")
WATCHDOG = os.path.join(WAG, "panel-watchdog.ps1")
LOG = os.path.join(WAG, "logs", "panel-watchdog.log")

# Win32 process creation flag: give the child no console window.
CREATE_NO_WINDOW = 0x08000000

# A hung pwsh is killed at this point and reported as "the check did not run". Above the check's
# worst honest pass (two 10 s windows and four 3 s reads, about 32 s), far below the five-minute
# cadence: one hang costs a minute, not most of a cycle.
TIMEOUT_SECONDS = 60

# A startup slower than this is logged even on a pass that finishes: it is the number the next
# hang is compared with.
SLOW_STARTUP_SECONDS = 8

# The one machine-readable line the check prints at its first GET.
FIRST_GET = re.compile(r"PANEL-WATCHDOG-FIRST-GET at=(\d+)")

# The code this launcher uses for "the check did not run". See the exit-code table above.
DID_NOT_RUN = 3

# How long to wait for a killed pwsh to let go of its own output. A ceiling followed by an unbounded
# wait is not a ceiling; this is the second half of the launcher's own bound.
REAP_SECONDS = 5

USAGE = (
    "panel-watchdog-launch: usage: panel-watchdog-launch.py [--script <path>] [--pwsh <path>] "
    "[--log <path>] [--ceiling <seconds>] [--watchdog-arg <arg>]..."
)


def write_log(log_path, level, message):
    """Best effort: the exit code is the verdict, this line is the explanation."""
    try:
        folder = os.path.dirname(log_path)
        if folder and not os.path.isdir(folder):
            os.makedirs(folder, exist_ok=True)
        with open(log_path, "a", encoding="utf-8") as handle:
            handle.write("%s %s %s\n" % (datetime.now().strftime("%Y-%m-%d %H:%M:%S"), level, message))
    except OSError:
        pass


def find_pwsh():
    """pwsh 7 where the installer puts it, else whatever is first on PATH."""
    program_files = os.environ.get("ProgramFiles")
    if program_files:
        candidate = os.path.join(program_files, "PowerShell", "7", "pwsh.exe")
        if os.path.isfile(candidate):
            return candidate
    return shutil.which("pwsh") or ""


def parse_args(argv):
    """The task passes no arguments, so the defaults below are exactly what it runs. The flags
    exist so a reader (and the deploy test) can point this launcher at a fixture script without
    editing the installed file."""
    options = {"script": WATCHDOG, "pwsh": "", "log": LOG, "extra": [], "ceiling": TIMEOUT_SECONDS}
    index = 0
    while index < len(argv):
        arg = argv[index]
        if arg in ("--script", "--pwsh", "--log", "--watchdog-arg", "--ceiling"):
            if index + 1 >= len(argv):
                return None, "%s needs a value" % arg
            value = argv[index + 1]
            if arg == "--watchdog-arg":
                options["extra"].append(value)
            elif arg == "--ceiling":
                try:
                    seconds = int(value)
                except ValueError:
                    return None, "--ceiling needs a whole number of seconds, not %r" % value
                if seconds < 1 or seconds > 900:
                    return None, "--ceiling must be between 1 and 900 seconds"
                options["ceiling"] = seconds
            else:
                options[arg[2:]] = value
            index += 2
            continue
        if arg in ("-h", "--help"):
            return None, "help"
        return None, "unknown argument %s" % arg
    return options, None


def startup_ms_of(stdout, launch_ms):
    """pwsh's start to its first GET, from the marker line, or None when it never got there."""
    if not stdout or launch_ms <= 0:
        return None
    match = FIRST_GET.search(stdout)
    if not match:
        return None
    first_get = int(match.group(1))
    if first_get < launch_ms:
        return None
    return first_get - launch_ms


def ms(value):
    return "{:,}".format(int(value))


def relay(stream, text):
    """The child's own words on a by-hand run: under pythonw there is no stream to write to, and
    the check writes the same lines to its log anyway."""
    if not text or stream is None:
        return
    try:
        stream.write(text)
        stream.flush()
    except (OSError, ValueError):
        pass


def main(argv):
    options, problem = parse_args(argv)
    if problem == "help":
        print(USAGE)
        return 0
    if options is None:
        write_log(LOG, "FAIL", "launcher: %s. %s" % (problem, USAGE))
        return 2
    log_path = options["log"]
    ceiling = options["ceiling"]

    pwsh = options["pwsh"] or find_pwsh()
    if not pwsh:
        write_log(log_path, "FAIL", "launcher: pwsh 7 was not found (Program Files or PATH); the check did not run, so this pass says nothing about the panel")
        return DID_NOT_RUN
    if not os.path.isfile(options["script"]):
        write_log(log_path, "FAIL", "launcher: the watchdog script %s does not exist; the check did not run, so this pass says nothing about the panel" % options["script"])
        return DID_NOT_RUN

    command = [pwsh, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", options["script"]]
    command.extend(options["extra"])

    environment = dict(os.environ)
    launch_ms = int(round(time.time() * 1000))
    environment["PANEL_WATCHDOG_LAUNCH_MS"] = str(launch_ms)

    # The child's output is captured rather than inherited: the marker line is the one thing this
    # launcher has to read, and communicate() drains both pipes so a talkative check cannot fill
    # one and hang on a write.
    started = time.monotonic()
    try:
        child = subprocess.Popen(
            command,
            creationflags=CREATE_NO_WINDOW,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            stdin=subprocess.DEVNULL,
            env=environment,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
    except OSError as error:
        write_log(log_path, "FAIL", "launcher: pwsh could not be started (%s); the check did not run, so this pass says nothing about the panel" % error)
        return DID_NOT_RUN

    # WHEN THE PROCESS ITSELF APPEARS is part of the launcher's startup cost, and on this host it is
    # the biggest part of a bad pass: the 13:09 pass was killed after 83,315 ms against a 60 s
    # ceiling, and nearly 20 s of that was Popen returning, not pwsh running. The ceiling is a bound on
    # the CHILD's run, so the spawn is measured beside it and named when it is large: every millisecond
    # in the line then belongs to something a reader can point at.
    spawned = time.monotonic()
    spawn_ms = int((spawned - started) * 1000)

    try:
        stdout, stderr = child.communicate(timeout=ceiling)
        elapsed_ms = int((time.monotonic() - spawned) * 1000)
        code = child.returncode
    except subprocess.TimeoutExpired:
        # THE CEILING IS READ BEFORE THE KILL, and the reap is bounded too: on 2026-12-31 a live
        # kill at the 60 s ceiling wrote its line 10 s later because a loaded host took that long to
        # let go of the killed process's pipes. A ceiling that is followed by an unbounded wait is
        # not a ceiling, so the wait for the corpse is REAP_SECONDS and the line says when it ran over.
        elapsed_ms = int((time.monotonic() - spawned) * 1000)
        child.kill()
        stdout, stderr = "", ""
        reaped = False
        try:
            stdout, stderr = child.communicate(timeout=REAP_SECONDS)
            reaped = True
        except subprocess.TimeoutExpired:
            # Nothing left to read: close the pipes rather than wait on a process that may never let
            # go of them. The task is not blocked on it - the exit code is already decided.
            for pipe in (child.stdout, child.stderr):
                try:
                    pipe.close()
                except (OSError, ValueError):
                    pass
            try:
                child.wait(timeout=REAP_SECONDS)
            except subprocess.TimeoutExpired:
                pass
        total_ms = int((time.monotonic() - started) * 1000)
        reap_ms = total_ms - spawn_ms - elapsed_ms
        startup = startup_ms_of(stdout, launch_ms)
        if startup is None:
            # No marker: pwsh never reached its first GET, so the ceiling was spent in startup.
            where = "it never reached its first GET, so the hang was in pwsh's own startup"
        else:
            where = "it reached its first GET %s ms after it was started and then a request did not return, so the hang was in the request" % ms(startup)
        spawn_said = ""
        if spawn_ms >= 1000:
            spawn_said = "; the process took %s ms to appear, so the pass cost %s ms in all" % (ms(spawn_ms), ms(total_ms))
        reap_said = ""
        if not reaped or reap_ms >= 1000:
            reap_said = "; its output took a further %s ms to close after the kill" % ms(max(0, reap_ms))
        write_log(
            log_path,
            "FAIL",
            "launcher: pwsh did not finish in %d s and was killed after %s ms%s%s; %s; the check did not run, so this is not evidence about the panel"
            % (ceiling, ms(elapsed_ms), spawn_said, reap_said, where),
        )
        return DID_NOT_RUN

    relay(sys.stdout, stdout)
    relay(sys.stderr, stderr)

    startup = startup_ms_of(stdout, launch_ms)
    if startup is not None and startup >= SLOW_STARTUP_SECONDS * 1000:
        write_log(
            log_path,
            "WARN",
            "launcher: pwsh's startup to its first GET took %s ms, over the %s ms threshold; a pass that later hangs near the %d s ceiling started slowly, so compare this number with it"
            % (ms(startup), ms(SLOW_STARTUP_SECONDS * 1000), ceiling),
        )

    # The task's Last Result is a 32-bit value, so a negative code (a crash) is reported as 1
    # rather than as a number nobody can read. 0, 1 and 2 pass through untouched: 1 is a failed
    # check, 2 a usage or shell refusal. 3 is this launcher's own and means the check did not run,
    # so a check that returned 3 by some accident is reported as 1 (it ran and failed) rather than
    # put a sentence about the launcher on a pass that asked the panel a question.
    if code == 0:
        return 0
    if code == DID_NOT_RUN:
        write_log(
            log_path,
            "WARN",
            "launcher: the check returned %d, which is this launcher's did-not-run code; it is reported as 1 so that 3 keeps meaning the check never ran" % DID_NOT_RUN,
        )
        return 1
    if 0 < code < 256:
        return code
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
