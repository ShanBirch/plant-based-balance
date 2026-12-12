"""Guarded native posting for an exact current Balance community proposal."""

import asyncio
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
from zoneinfo import ZoneInfo

BRISBANE = ZoneInfo("Australia/Brisbane")
POST_CONDITIONS = re.compile(
    r"\b(?:megathread|promotional thread|thread only|admin approval|approval first|"
    r"monday|tuesday|wednesday|thursday|friday|saturday|sunday|once per|per week|every \d+|"
    r"paid members?|coupon|no links|no discounts?)\b", re.I,
)


class GroupPublisherBrowser:
    def __init__(self, page, review_page, proposal):
        self.page = page
        self.review_page = review_page
        self.proposal = proposal
        self.clicked = False
        self.reviewed = None

    async def review(self):
        from run_facebook_windows_review import active_publisher_offer, group_context, inspect_publisher_history
        from run_windows_discovery_review import inspect_group

        proposal = self.proposal
        group = proposal["group_id"]
        now = datetime.now(timezone.utc)
        current = await asyncio.to_thread(group_context, "publisher", group)
        if (not current.get("recorded_group_title") or not current.get("existing_membership_review")
                or any(current.get(key) for key in ("existing_review_hold_present", "existing_pending_group_action",
                                                     "existing_moderation_pending"))):
            return {}
        group_title = current["recorded_group_title"]
        native = await inspect_group(self.review_page,
                                     {"url": f"https://www.facebook.com/groups/{group}/", "title": group_title})
        lines = native.get("rule_lines") or []
        digest = sha256(json.dumps(lines, ensure_ascii=False).encode("utf-8")).hexdigest()
        if (native.get("native_group_key") != group or native.get("membership_control") != "Joined"
                or native.get("rules_status") != "rules_text_for_review" or digest != proposal["rules_sha256"]
                or POST_CONDITIONS.search(" ".join(lines))
                or proposal["rule_quote"] != LOCAL_OWNER_RULE
                or not any(LOCAL_OWNER_RULE in line for line in lines)):
            return {}
        if active_publisher_offer(now) != proposal["campaign_file_sha256"]:
            return {}
        history = await inspect_publisher_history(self.review_page, group, group_title,
            verified_posts=current["_verified_publisher_posts"], receipt_dates=current["_publisher_receipt_dates"])
        if (history.get("native_pending_explicitly_empty") is not True or history.get("native_published_tab_verified") is not True
                or history.get("native_published_without_matching_ledger_receipt") != 0):
            return {}
        start = now.astimezone(BRISBANE).replace(hour=0, minute=0, second=0, microsecond=0)
        dates = current["_publisher_receipt_dates"]
        if history.get("native_published_explicitly_empty") is not True:
            if len(dates) < history.get("native_published_matching_ledger_receipts", 0) or not dates:
                return {}
            for known in dates.values():
                value = known.get("published_at") or known.get("verified_live_by")
                if not value or known.get("publication_time_conflicting") or datetime.fromisoformat(value) >= start:
                    return {}
        due = f"{group}:{start.date().isoformat()}"
        self.reviewed = {"group_id": group, "rules_sha256": digest, "campaign_file_sha256": proposal["campaign_file_sha256"],
                         "due_source_id": due, "correct_account": True, "joined": True,
                         "group_rules_allow_exact_action": True, "pacing_verified": True, "campaign_and_asset_approved": True,
                         "moderation_clear": True, "independent_holds_clear": True}
        return self.reviewed

    def dialog(self):
        return self.page.get_by_role("dialog").filter(visible=True)

    def button(self):
        return self.dialog().get_by_role("button", name="Post", exact=True).filter(visible=True)

    async def prepare(self, proposal):
        from facebook_native_publisher import prepare_publisher_composer

        group = proposal["group_id"]
        await self.page.goto(f"https://www.facebook.com/groups/{group}/", wait_until="domcontentloaded", timeout=11000)
        return await prepare_publisher_composer(self.page, proposal)

    async def ready_to_activate(self, proposal):
        from facebook_native_publisher import composer_caption, exact_group_surface

        dialog, button = self.dialog(), self.button()
        editor = dialog.get_by_role("textbox").filter(visible=True)
        file = dialog.locator('input[type=file][accept*="image"]')
        author = dialog.get_by_text("Shannon Birch", exact=True).filter(visible=True)
        if (self.clicked or self.reviewed is None or not exact_group_surface(self.page, proposal["group_id"])
                or await dialog.count() != 1 or await button.count() != 1 or not await button.is_enabled()
                or await author.count() != 1 or await editor.count() != 1 or await file.count() != 1
                or composer_caption(await editor.inner_text()) != composer_caption(proposal["caption"])):
            return False
        digest = await file.evaluate("""async input => input.files.length === 1
            ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', await input.files[0].arrayBuffer()))]
                .map(b => b.toString(16).padStart(2, '0')).join('') : null""")
        return digest == proposal["photo"]["sha256"]

    async def activate_once(self):
        if not await self.ready_to_activate(self.proposal):
            raise RuntimeError("Exact group composer no longer matches.")
        self.clicked = True
        await self.button().click(timeout=3500)

    async def reload_and_reconcile(self, proposal):
        from facebook_reply_sources import exact_parent

        group = proposal["group_id"]
        for section, status in (("posted", "published_verified"), ("pending", "admin_pending_verified")):
            await self.review_page.goto(f"https://www.facebook.com/groups/{group}/my_{section}_content",
                                        wait_until="domcontentloaded", timeout=10000)
            tab = self.review_page.get_by_role("link", name=re.compile(r"^Published\b" if section == "posted" else r"^Pending\b", re.I)).filter(visible=True)
            await tab.first.wait_for(timeout=5000)
            if await tab.count() != 1 or await tab.get_attribute("aria-current") != "page":
                continue
            await self.review_page.wait_for_timeout(1100)
            payload = await self.review_page.evaluate(r"""caption => {
                const normalize = x => (x || '').replace(/\s+/g, ' ').trim();
                const matches = [...document.querySelectorAll('article,[role=article]')].filter(row =>
                    row.getClientRects().length && normalize(row.innerText).includes(normalize(caption)) &&
                    [...row.querySelectorAll('a[href]')].some(a => {
                        const u = new URL(a.href);
                        return u.origin === location.origin && u.pathname.replace(/\/$/, '') === '/shazbirch';
                    }) && [...row.querySelectorAll('img')].some(img => img.clientWidth >= 120 && img.clientHeight >= 120));
                return matches.length === 1 ? [...matches[0].querySelectorAll('a[href]')]
                    .filter(a => a.getClientRects().length).map(a => a.href) : [];
            }""", proposal["caption"])
            links = {}
            for url in payload:
                if link := exact_parent({"permalink": url, "group_id": group,
                                         "post_id": _post_id(url)}, kind="post"):
                    links[link["post_id"]] = url
            if len(links) == 1:
                post, url = next(iter(links.items()))
                return {"status": status, "account": "shazbirch", "group_id": group, "post_id": post,
                        "permalink": url, "caption": proposal["caption"], "photo_sha256": proposal["photo"]["sha256"],
                        "native_reload_verified": True, "evidence_ref": url}
        return None


def _post_id(url):
    match = re.search(r"(?:[?&]multi_permalinks=|/(?:posts|permalink)/)([0-9]+)(?:[/&?#]|$)", url)
    return match[1] if match else None


# This exact current rule has been independently read on the native group About tab.
LOCAL_OWNER_RULE = ("You must be the owner of the advertised business or have permission from the business owner "
                    "and also be local to the Gold Coast to promote, sell or advertise in this group.")
TARGET_GROUP = "2188104124629839"
OPENING = ("If your training keeps slipping when December gets busy, pick two short sessions you can actually fit in.\n\n"
           "Give each a regular spot in your week and keep a shorter version handy for the days work runs late.")
MARKER = "Balance offers live Zoom coaching and online programming."


async def send_current_group_proposal():
    from facebook_native_publisher import FacebookCommunityGuard, publish_owned_group
    from local_inference_lock import InferenceBusy, inference_lock
    from run_facebook_windows_review import (AUTOMATIONS, BROWSER_LOCK, PROFILE, RUNS, async_playwright, current_schedule,
                                             profile_checked)

    path = RUNS / "local-publisher-caption-review.json"
    if not path.exists() or current_schedule("publisher") != "PAUSED":
        return {"status": "no_local_publisher_takeover", "submissions": 0}
    proposal = json.loads(path.read_text(encoding="utf-8"))
    now = datetime.now(timezone.utc)
    age = now - datetime.fromisoformat(proposal["reviewed_at"])
    if (not timedelta(0) <= age <= timedelta(minutes=8) or proposal.get("group_id") != TARGET_GROUP
            or proposal.get("rule_quote") != LOCAL_OWNER_RULE or MARKER not in proposal.get("caption", "")):
        return {"status": "no_current_exact_reviewed_group_proposal", "submissions": 0}
    # Replace the draft's generalized exercise claims with an approved fitness-first practical suggestion.
    proposal["caption"] = OPENING + "\n\n" + MARKER + proposal["caption"].split(MARKER, 1)[1]
    controller = AUTOMATIONS / "outreach-efficiency-20261128/controller.py"

    def control(*args):
        return json.loads(subprocess.check_output([sys.executable.replace("pythonw.exe", "python.exe"),
                                                   str(controller), *args], timeout=8,
                                                 creationflags=subprocess.CREATE_NO_WINDOW))

    advice = await asyncio.to_thread(control, "begin", "facebook")
    if advice.get("decision") not in {"continue_discovery", "continue", "recover_cursor"}:
        return {"status": "existing_publisher_controller_deferred", "submissions": 0}

    async def execute():
        with inference_lock(path=BROWSER_LOCK, wait_seconds=8, owner="facebook_native_group_publisher"):
            async with asyncio.timeout(145), async_playwright() as p:
                browser = await p.chromium.launch_persistent_context(str(PROFILE), channel="chrome", headless=True,
                                                                      viewport={"width": 1440, "height": 900})
                try:
                    page = browser.pages[0]
                    if not await profile_checked(browser, page):
                        return {"status": "facebook_account_unverified", "submissions": 0}
                    transport = GroupPublisherBrowser(page, await browser.new_page(), proposal)

                    async def sole_owner():
                        return current_schedule("publisher") == "PAUSED" and not page.is_closed()

                    return await publish_owned_group(FacebookCommunityGuard(), transport, proposal, sole_owner, RUNS)
                finally:
                    await browser.close()

    try:
        outcome = await execute()
    except InferenceBusy:
        outcome = {"status": "facebook_profile_busy", "submissions": 0}
    except (TimeoutError, OSError, RuntimeError):
        outcome = {"status": "publisher_requires_exact_reconciliation", "submissions": None}
    report_path = RUNS / "local-native-publisher-outcome.json"
    report_path.write_text(json.dumps(outcome, indent=2), encoding="utf-8")
    count = int(outcome.get("submissions") == 1)
    controller_path = RUNS / "local-native-publisher-efficiency.json"
    controller_path.write_text(json.dumps({
        "run_id": "local-group-" + now.isoformat(),
        "outcome": "progress" if count else "incomplete",
        "reason": outcome["status"], "evidence_ref": str(report_path), "fresh_reviewed": 1,
        "new_sources": 0, "verified_actions": count, "pending_eligible": 0, "coverage_complete": False,
        "due_service": False,
    }), encoding="utf-8")
    await asyncio.to_thread(control, "finish", "facebook", "--report-file", str(controller_path))
    return outcome
