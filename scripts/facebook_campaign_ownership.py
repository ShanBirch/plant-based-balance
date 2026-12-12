"""Share the original Facebook surface guard with legacy local operators."""

from contextlib import contextmanager
import json
import os
from pathlib import Path
import shutil
import subprocess
from uuid import uuid4


class LegacyCampaignBusy(RuntimeError):
    pass


def campaign_powershell():
    configured = Path(__file__).resolve().parent / "runtime/facebook-pwsh-path.txt"
    pinned = configured.read_text(encoding="utf-8-sig").strip() if configured.is_file() else None
    for path in (pinned, shutil.which("pwsh.exe")):
        if path and Path(path).is_file():
            return path

    # Windows Task Scheduler may have no pwsh on PATH, and Codex upgrades replace the pinned package.
    windows = Path(os.environ.get("SystemRoot", r"C:\Windows"))
    built_in = windows / "System32" / "WindowsPowerShell" / "v1.0" / "powershell.exe"
    if built_in.is_file():
        result = subprocess.run(
            [str(built_in), "-NoProfile", "-NonInteractive", "-Command",
             "[Console]::OutputEncoding = [Text.Encoding]::UTF8; "
             "Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime.*' | Sort-Object Version -Descending | "
             "Select-Object -First 1 | ForEach-Object { "
             "Join-Path $_.InstallLocation 'dependencies/native/powershell/pwsh.exe' }"],
            timeout=8, capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW, check=False,
        )
        candidate = result.stdout.decode("utf-8-sig").strip()
        if result.returncode == 0 and candidate and Path(candidate).is_file():
            return candidate
    raise RuntimeError("PowerShell 7 for the Facebook campaign guard is unavailable.")


@contextmanager
def legacy_campaign_claim(roles, role):
    owner = f"BalanceFara community {role}"
    identifier = uuid4().hex
    shell = campaign_powershell()

    def command(action):
        return subprocess.run(
            [shell, "-NoProfile", "-NonInteractive", "-File", str(roles / "facebook-ownership-guard.ps1"),
             "-Action", action, "-Owner", owner, "-ClaimId", identifier, "-LeaseMinutes", "9"],
            timeout=12, capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW, check=False,
        )

    acquired = command("claim")
    if not acquired.stdout.strip():
        raise RuntimeError("The original campaign guard returned no claim result.")
    result = json.loads(acquired.stdout.decode("utf-8-sig"))
    if result.get("status") == "contended":
        raise LegacyCampaignBusy("An existing Facebook campaign operator owns the surface.")
    if acquired.returncode or result.get("status") != "claimed" or result.get("claim", {}).get("claim_id") != identifier:
        raise RuntimeError("The original Facebook campaign surface claim could not be verified.")
    try:
        yield
    finally:
        released = command("release")
        proof = json.loads(released.stdout.decode("utf-8-sig"))
        if released.returncode or proof.get("status") != "released" or proof.get("claim_id") != identifier:
            raise RuntimeError("The original Facebook campaign surface release requires verification.")
