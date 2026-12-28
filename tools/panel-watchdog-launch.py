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
# Installed as: AgentWorktreeGui_PanelWatchdog, action
#   "<pythonw.exe>" "%USERPROFILE%\.wag\panel-watchdog-launch.py"
# Deployed by `npm run watchdog:sync`, which also deploys the script this starts and verifies the
# sha256 of both; `npm run watchdog:check` says whether the deployed pair is still the repo's.
# Revert to a plain visible run (flash included) with:
#   schtasks /Change /TN AgentWorktreeGui_PanelWatchdog /TR "\"<pwsh 7 path>\" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"%USERPROFILE%\.wag\panel-watchdog.ps1\""

import os
import shutil
import subprocess
import sys
from datetime import datetime

HOME = os.environ.get("USERPROFILE") or os.path.expanduser("~")
WAG = os.path.join(HOME, ".wag")
WATCHDOG = os.path.join(WAG, "panel-watchdog.ps1")
LOG = os.path.join(WAG, "logs", "panel-watchdog.log")

# Win32 process creation flag: give the child no console window.
CREATE_NO_WINDOW = 0x08000000

# A hung pwsh is killed at this point and reported as a failure. It is above the check's worst
# honest pass (two windows of 10 s plus a re-baseline, and three 3 s reads) with room to spare.
TIMEOUT_SECONDS = 240

USAGE = (
    "panel-watchdog-launch: usage: panel-watchdog-launch.py [--script <path>] [--pwsh <path>] "
    "[--log <path>] [--watchdog-arg <arg>]..."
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
    options = {"script": WATCHDOG, "pwsh": "", "log": LOG, "extra": []}
    index = 0
    while index < len(argv):
        arg = argv[index]
        if arg in ("--script", "--pwsh", "--log", "--watchdog-arg"):
            if index + 1 >= len(argv):
                return None, "%s needs a value" % arg
            value = argv[index + 1]
            if arg == "--watchdog-arg":
                options["extra"].append(value)
            else:
                options[arg[2:]] = value
            index += 2
            continue
        if arg in ("-h", "--help"):
            return None, "help"
        return None, "unknown argument %s" % arg
    return options, None


def main(argv):
    options, problem = parse_args(argv)
    if problem == "help":
        print(USAGE)
        return 0
    if options is None:
        write_log(LOG, "FAIL", "launcher: %s. %s" % (problem, USAGE))
        return 2
    log_path = options["log"]

    pwsh = options["pwsh"] or find_pwsh()
    if not pwsh:
        write_log(log_path, "FAIL", "launcher: pwsh 7 was not found (Program Files or PATH); the check cannot run")
        return 1
    if not os.path.isfile(options["script"]):
        write_log(log_path, "FAIL", "launcher: the watchdog script %s does not exist" % options["script"])
        return 1

    command = [pwsh, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", options["script"]]
    command.extend(options["extra"])

    try:
        completed = subprocess.run(
            command,
            creationflags=CREATE_NO_WINDOW,
            timeout=TIMEOUT_SECONDS,
            check=False,
        )
        code = completed.returncode
    except subprocess.TimeoutExpired:
        write_log(log_path, "FAIL", "launcher: pwsh did not finish in %d s and was killed" % TIMEOUT_SECONDS)
        return 1
    except OSError as error:
        write_log(log_path, "FAIL", "launcher: pwsh could not be started (%s)" % error)
        return 1

    # The task's Last Result is a 32-bit value, so a negative code (a crash) is reported as 1
    # rather than as a number nobody can read. 0, 1 and 2 pass through untouched: 1 is a failed
    # check, 2 is a usage or shell refusal.
    if code == 0:
        return 0
    if 0 < code < 256:
        return code
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
