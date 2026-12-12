"""Share the original Facebook surface guard with legacy local operators."""

from contextlib import contextmanager
import json
import subprocess
from uuid import uuid4


class LegacyCampaignBusy(RuntimeError):
    pass


@contextmanager
def legacy_campaign_claim(roles, role):
    owner = f"BalanceFara community {role}"
    identifier = uuid4().hex

    def command(action):
        return subprocess.run(
            ["pwsh.exe", "-NoProfile", "-File", str(roles / "facebook-ownership-guard.ps1"),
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
