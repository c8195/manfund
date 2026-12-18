"""Drop administrator privileges for a disposable PostgreSQL single-user backend."""
import os
import subprocess
import sys

import win32api
import win32con
import win32event
import win32process
import win32security as security

exe, *args = sys.argv[1:]
if os.path.basename(exe).lower() != "postgres.exe" or args[:1] != ["--single"]:
    sys.exit("Only postgres.exe --single is supported")

rights = win32con.TOKEN_DUPLICATE | win32con.TOKEN_QUERY | win32con.TOKEN_ASSIGN_PRIMARY
token = security.OpenProcessToken(win32api.GetCurrentProcess(), rights)
groups = [security.WinBuiltinAdministratorsSid, security.WinBuiltinPowerUsersSid]
disabled = [(security.CreateWellKnownSid(group, None), 0) for group in groups]
restricted = security.CreateRestrictedToken(token, 1, disabled, [], [])
startup = win32process.STARTUPINFO()
startup.dwFlags = win32con.STARTF_USESTDHANDLES
for name, stream in [('hStdInput', -10), ('hStdOutput', -11), ('hStdError', -12)]:
    handle = win32api.GetStdHandle(stream)
    os.set_handle_inheritable(handle, True)
    setattr(startup, name, handle)
process, thread, _, _ = win32process.CreateProcessAsUser(
    restricted, exe, subprocess.list2cmdline([exe, *args]), None, None, True,
    0, None, None, startup
)
win32event.WaitForSingleObject(process, win32event.INFINITE)
sys.exit(win32process.GetExitCodeProcess(process))
