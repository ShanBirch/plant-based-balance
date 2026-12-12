"""Local guarded Facebook community discovery and membership requests."""

import asyncio
from contextlib import closing
import csv
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import sqlite3
import time
from urllib.parse import urlsplit

from facebook_lead_intake import FACEBOOK
from facebook_campaign_ownership import LegacyCampaignBusy, legacy_campaign_claim

BRISBANE = timezone(timedelta(hours=10))
AREA = re.compile(r"\b(?:gold coast|coolangatta|tweed(?: heads)?|tugun|currumbin|palm beach|elanora|"
                  r"burleigh|robina|mudgeeraba|reedy creek|nerang|helensvale|coomera|broadbeach|"
                  r"mermaid|miami|surfers paradise|brisbane|sunshine coast|tweed shire|byron bay|"
                  r"cairns|townsville|sydney|melbourne|adelaide|perth|darwin|canberra|hobart|newcastle|"
                  r"toowoomba|geelong|queensland|new south wales|victoria|australia)\b", re.I)
FIT = re.compile(r"\b(?:community|local(?:s)?|small business|networking|business owners|health|fitness|wellbeing)\b", re.I)
EXCLUSIVE = re.compile(r"\b(?:paid membership|membership fee|invite only|invitation only|women only|"
                       r"members must be verified|must have an ABN|"
                       r"licensed|registered health)\b", re.I)
TITLE_RESTRICTIONS = re.compile(r"\b(?:women only|ladies only|students only|"
                               r"members only|screened professionals|licen[cs]ed practitioners)\b", re.I)
RESIDENCY_REQUIREMENT = re.compile(r"\b(?:residents only|only residents|must (?:live|reside|be based)|"
                                  r"for (?:local )?residents of|membership (?:is )?limited to residents|"
                                  r"no (?:non.local|outside.area|non.resident) members)\b", re.I)
RESIDENCY_EXACT = re.compile(r"\b(?:tugun|gold coast)\b", re.I)
NEARBY = re.compile(r"\b(?:nearby|neighbou?ring|surrounding) (?:suburbs?|areas?|communities|regions?)\b", re.I)
POSTING_ONLY = re.compile(r"\b(?:before (?:you )?post(?:ing)?|to (?:post|advertise|promote)|"
                          r"(?:business|promotional|advertising) posts?)\b", re.I)
JOINING = re.compile(r"\b(?:to join|before joining|membership|new members?|join requests?)\b", re.I)
LOCATION_QUESTION = re.compile(r"^(?:where do you live|what suburb do you live in|what is your suburb|"
                               r"which suburb (?:do you live in|are you in)|where are you based)\s*\??$", re.I)
WHY = re.compile(r"^(?:why (?:do|would) you (?:want|like) to join(?: (?:this|our|the) group)?|"
                 r"why are you (?:joining|interested in joining)(?: (?:this|our|the) group)?)\s*\??$", re.I)
RULES = re.compile(r"^(?:I agree to (?:the )?group rules|Do you agree to (?:the )?group rules)\s*[?.]?$", re.I)
BASED = re.compile(r"^(?:where are you based|what city are you based in|what city do you live in)\s*\??$", re.I)
PENDING_STATUS = re.compile(r"^(?:membership request pending|pending request)\b", re.I)
APPROVAL_RECHECK = timedelta(minutes=30)


def membership_region(title, rules):
    location = AREA.search(title) or next((AREA.search(line) for line in rules if AREA.search(line)), None)
    guidance = " ".join(rules)
    joining_rules = [line for line in rules if not POSTING_ONLY.search(line) or JOINING.search(line)]
    if (not location or not FIT.search(title + " " + guidance) or EXCLUSIVE.search(" ".join(joining_rules))
            or TITLE_RESTRICTIONS.search(title)):
        return None
    for line in joining_rules:
        if not RESIDENCY_REQUIREMENT.search(line):
            continue
        mentions = {place[0].casefold() for place in AREA.finditer(line)}
        if RESIDENCY_EXACT.search(line) and mentions <= {"tugun", "gold coast"}:
            continue
        if re.search(r"\bcurrumbin waters\b", title, re.I) and NEARBY.search(line) and not re.search(
                r"\bcurrumbin waters residents only\b|\bno (?:non.local|outside.area|non.resident)\b", line, re.I):
            continue
        return None
    return location[0]


def truthful_answer(question):
    question = " ".join(question.split())
    if WHY.fullmatch(question):
        return "I run Balance, an online coaching business, and I'd like to connect with the local community."
    if LOCATION_QUESTION.fullmatch(question):
        return "Tugun, Gold Coast, Queensland"
    if BASED.fullmatch(question):
        return "Gold Coast, Queensland"
    return None


def discovery_rotation(candidates, cursor):
    match = re.fullmatch(r"local-native:(\d{5,30})", str(cursor or ""))
    if match:
        offset = next((i + 1 for i, candidate in enumerate(candidates)
                       if candidate["native_group_key"] == match[1]), 0)
        return candidates[offset:] + candidates[:offset]
    return candidates


def update_membership(roles, group, token, candidate, outcome, receipt):
    """Update the original inventory under the same live discovery/group claim."""
    ledger = roles / "facebook-group-memberships.csv"
    with closing(sqlite3.connect(roles / "community-role-claims.sqlite3", timeout=5)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        if not all(db.execute("SELECT 1 FROM claims WHERE scope=? AND role='discovery' AND token=? AND deadline>?",
                              (scope, token, time.time())).fetchone() for scope in ("discovery", "group:" + group)):
            raise RuntimeError("Membership inventory requires the exact healthy discovery claim.")
        with ledger.open(encoding="utf-8-sig", newline="") as stream:
            reader = csv.DictReader(stream)
            fields, rows = reader.fieldnames, list(reader)
        url = f"{FACEBOOK}/groups/{group}/"
        entry = {
            "Group": candidate["title"], "Region": candidate["region"], "Facebook URL": url,
            "Membership status": "Joined" if outcome == "joined" else "Membership request pending",
            "Batch": "National signup",
            "Posting notes": f"Native {outcome} verified in {receipt}. Posting eligibility needs its own review.",
            "Last checked (Brisbane date)": datetime.now(BRISBANE).isoformat(),
        }
        lookup = next((row for row in rows if urlsplit(row["Facebook URL"]).path.rstrip("/") == f"/groups/{group}"), None)
        if lookup is not None:
            if not (PENDING_STATUS.match(lookup["Membership status"]) and outcome == "joined"):
                return False
            lookup["Membership status"] = "Joined"
            lookup["Last checked (Brisbane date)"] = entry["Last checked (Brisbane date)"]
            prior = lookup.get("Posting notes", "").strip()
            lookup["Posting notes"] = " ".join(filter(None, (prior, entry["Posting notes"])))
        else:
            rows.append(entry)
        staged = ledger.with_suffix(".discovery-staged")
        try:
            with staged.open("w", encoding="utf-8-sig", newline="") as stream:
                writer = csv.DictWriter(stream, fields, quoting=csv.QUOTE_ALL)
                writer.writeheader()
                writer.writerows(rows)
                stream.flush()
                os.fsync(stream.fileno())
            staged.replace(ledger)
        finally:
            staged.unlink(missing_ok=True)
    return True


async def current_candidate(page, candidate):
    from run_facebook_windows_review import publisher_about_description
    from run_windows_discovery_review import inspect_group

    group = candidate["native_group_key"]
    observed = await inspect_group(page, {"url": f"{FACEBOOK}/groups/{group}/", "title": candidate["title"]})
    rules = observed.get("rule_lines") or []
    if observed.get("native_group_key") == group and rules:
        try:
            async with asyncio.timeout(7):
                about = await publisher_about_description(page, group, candidate["title"])
        except TimeoutError:
            about = {}
        if about.get("status") == "native_about_description_text_verified":
            rules = [*rules, *about.get("lines", [])]
    region = membership_region(candidate["title"], rules)
    if (observed.get("native_group_key") != group or observed.get("native_group_status") != "title_and_route_confirmed"
            or observed.get("rules_status") != "rules_text_for_review" or not rules or not region):
        return None
    return {**candidate, "region": region, "rules": rules, "native": observed}


async def scoped_membership_controls(heading):
    """Use the nearest group-header ancestor, excluding other group's recommendations."""
    scope = heading
    for _ in range(7):
        scope = scope.locator("..")
        controls = {name: scope.get_by_role("button", name=re.compile("^" + name + "$", re.I)).filter(visible=True)
                    for name in ("Join group", "Joined", "Cancel request")}
        count = sum([await control.count() for control in controls.values()])
        if count:
            return controls if count == 1 else None
    return None


async def native_join_controls(page, candidate):
    from run_windows_discovery_review import group_key

    group = candidate["native_group_key"]
    await page.goto(f"{FACEBOOK}/groups/{group}/", wait_until="domcontentloaded", timeout=15000)
    heading = page.get_by_role("heading", name=candidate["title"], exact=True).filter(visible=True)
    await heading.first.wait_for(timeout=6500)
    if await heading.count() != 1:
        return None
    canonical = await page.locator('link[rel="canonical"]').evaluate_all("links => links.map(link => link.href)")
    observed = group_key(page.url)
    linked = {key for url in canonical if (key := group_key(url)) is not None}
    if not observed or (observed != group and linked != {group}) or linked - {observed, group}:
        return None
    for attempt in range(4):
        if controls := await scoped_membership_controls(heading):
            return controls
        if attempt != 3:
            await page.wait_for_timeout(400)
    return None


async def submit_known_questions(page, guard, token, candidate):
    dialog = page.get_by_role("dialog").filter(visible=True)
    if await dialog.count() != 1:
        return False
    header = await dialog.inner_text()
    if not re.search(r"\b(?:membership questions?|answer questions?|request to join|join group)\b", header, re.I):
        return False
    if re.search(r"\b(?:pay|payment|card number|proof of address|upload|government id)\b", header, re.I):
        return False
    boxes = await dialog.get_by_role("textbox").filter(visible=True).all()
    checks = await dialog.get_by_role("checkbox").filter(visible=True).all()
    if await dialog.get_by_role("radio").filter(visible=True).count() or await dialog.get_by_role("combobox").filter(visible=True).count():
        return False
    questions = []
    for box in boxes:
        label = await box.evaluate("""el => {
          const ids = (el.getAttribute('aria-labelledby') || '').split(/\\s+/).filter(Boolean);
          return el.getAttribute('aria-label') || ids.map(id => document.getElementById(id)?.innerText || '').join(' ').trim();
        }""")
        answer = truthful_answer(label or "")
        if not answer:
            return False
        questions.append((box, answer))
    if len(checks) > 1 or not boxes and not checks:
        return False
    for check in checks:
        label = await check.get_attribute("aria-label")
        if not label or not RULES.fullmatch(label.strip()):
            return False
    button = dialog.get_by_role("button", name=re.compile(r"^(?:Submit|Send request|Request to join)$", re.I)).filter(visible=True)
    if await button.count() != 1:
        return False
    for box, answer in questions:
        await box.fill(answer, timeout=3000)
    for check in checks:
        await check.check(timeout=3000)
    if (await asyncio.to_thread(guard.command, "check", token, candidate["native_group_key"])).get("owned") is not True:
        return False
    if not await button.is_enabled():
        return False
    await button.click(timeout=4000)
    return True


async def join_one(page, guard, token, candidate, roles):
    from run_facebook_windows_review import existing_tool
    from run_windows_discovery_review import discovery_hold_flags, known_fb

    group = candidate["native_group_key"]
    if not (await asyncio.to_thread(guard.command, "claim", token, group)).get("owned"):
        return {"status": "discovery_group_claim_busy"}
    context = await asyncio.to_thread(existing_tool, "community-role-context.py", "discovery", group)
    if discovery_hold_flags(context) or group in known_fb(roles):
        return {"status": "existing_membership_or_discovery_hold"}
    exact = await current_candidate(page, candidate)
    if not exact or exact["native"].get("membership_control") != "Join group":
        return {"status": "current_join_rules_or_membership_unverified"}
    controls = await native_join_controls(page, exact)
    if not controls or await controls["Join group"].count() != 1 or any(
        [await controls["Joined"].count(), await controls["Cancel request"].count()]
    ):
        return {"status": "exact_join_control_unavailable", "group_id": group,
                "native_state_counts": {key: await control.count() for key, control in (controls or {}).items()}}
    intent_id = f"discovery-local-{group}-membership"
    intent = {"group_id": group, "action_id": intent_id, "action_kind": "group_membership", "status": "intent",
              "title": exact["title"], "region": exact["region"], "url": exact["url"],
              "rules": exact["rules"], "created_at": datetime.now(timezone.utc).isoformat()}
    if not (await asyncio.to_thread(guard.append, token, "in_progress_actions", intent)).get("saved"):
        return {"status": "membership_intent_unverified"}
    if not (await asyncio.to_thread(guard.command, "check", token, group)).get("owned"):
        return {"status": "membership_intent_requires_reconciliation"}
    await controls["Join group"].click(timeout=4500)
    await page.wait_for_timeout(1100)
    if await controls["Joined"].count() == 1:
        return await reconcile_membership(page, guard, token, roles, intent)
    dialog = page.get_by_role("dialog").filter(visible=True)
    if await dialog.count():
        if not await submit_known_questions(page, guard, token, exact):
            return {"status": "membership_questions_require_operator", "group_id": group, "intent": intent_id}
        await page.wait_for_timeout(1100)
    return await reconcile_membership(page, guard, token, roles, intent)


async def reconcile_membership(page, guard, token, roles, intent):
    group = intent["group_id"]
    controls = await native_join_controls(page, {**intent, "native_group_key": group})
    if not controls:
        return {"status": "membership_intent_requires_reconciliation", "group_id": group}
    joined = await controls["Joined"].count() == 1
    pending = await controls["Cancel request"].count() == 1
    if joined == pending:
        return {"status": "membership_intent_requires_reconciliation", "group_id": group}
    outcome = "joined" if joined else "request_pending"
    current_fit = membership_region(intent["title"], intent["rules"])
    receipt_id = intent["action_id"] + "-" + outcome
    receipt = {**intent, "action_id": receipt_id, "reconciles_action_id": intent["action_id"],
               "status": outcome, "native_evidence": "Joined" if joined else "Cancel request",
               "current_membership_fit_verified": current_fit is not None,
               "verified_at": datetime.now(timezone.utc).isoformat()}
    if not (await asyncio.to_thread(guard.append, token, "in_progress_actions", receipt)).get("saved"):
        return {"status": "membership_receipt_requires_reconciliation", "group_id": group}
    if current_fit is not None:
        await asyncio.to_thread(update_membership, roles, group, token, intent, outcome, receipt_id)
    return {"status": outcome, "group_id": group, "action_id": receipt_id,
            "current_membership_fit_verified": current_fit is not None}


def pending_approval_queue(actions, inventory, now):
    last_checked, receipts, approved = {}, {}, set()
    for action in actions:
        group = action.get("group_id")
        if action.get("action_kind") == "group_membership" and action.get("status") == "joined":
            approved.add(group)
        if action.get("action_kind") == "membership_approval_recheck" or (
                action.get("action_kind") == "group_membership" and action.get("status") == "request_pending"):
            try:
                when = datetime.fromisoformat(action["verified_at"])
                if when.utcoffset() is not None and (group not in last_checked or when > last_checked[group]):
                    last_checked[group] = when
            except (KeyError, ValueError, TypeError):
                pass
        if action.get("action_kind") == "group_membership" and action.get("status") == "request_pending":
            receipts[group] = action
    pending = []
    for row in inventory:
        uri = urlsplit(row["Facebook URL"])
        match = re.fullmatch(r"/groups/(\d{5,30})/?", uri.path)
        if not PENDING_STATUS.match(row["Membership status"]) or uri.scheme != "https" or uri.netloc not in {
            "facebook.com", "www.facebook.com",
        } or not match:
            continue
        group = match[1]
        checked = last_checked.get(group)
        if checked and now - checked < APPROVAL_RECHECK and group not in approved:
            continue
        pending.append({"group_id": group, "title": row["Group"], "region": row["Region"],
                        "request_receipt": receipts.get(group), "last_approval_check": checked})
    # One group per run. The oldest exact check is always selected first.
    ordered = sorted(pending, key=lambda row: (
        row["last_approval_check"] or datetime.min.replace(tzinfo=timezone.utc), row["group_id"]))
    unique = {}
    for row in ordered:
        unique.setdefault(row["group_id"], row)
    return list(unique.values())


async def recheck_approval(page, guard, token, roles, candidate, actions):
    from playwright.async_api import Error as BrowserError

    group = candidate["group_id"]
    if not (await asyncio.to_thread(guard.command, "claim", token, group)).get("owned"):
        return {"status": "pending_approval_group_claim_busy", "group_id": group}
    try:
        async with asyncio.timeout(24):
            controls = await native_join_controls(page, {**candidate, "native_group_key": group})
    except (BrowserError, TimeoutError):
        controls = None
    if controls and await controls["Joined"].count() == 1:
        request = candidate["request_receipt"]
        receipt_id = f"discovery-local-{group}-membership-joined"
        receipt = next((row for row in actions if row.get("action_id") == receipt_id), None)
        if receipt is None:
            receipt = {"group_id": group, "title": candidate["title"], "region": candidate["region"],
                       "action_id": receipt_id, "action_kind": "group_membership", "status": "joined",
                       "reconciles_action_id": request.get("reconciles_action_id") if request else None,
                       "request_receipt_id": request.get("action_id") if request else None,
                       "prior_inventory_status": "request_pending",
                       "current_membership_fit_verified": True,
                       "native_evidence": "Joined on exact group header during read-only approval recheck",
                       "verified_at": datetime.now(timezone.utc).isoformat()}
            if not (await asyncio.to_thread(guard.append, token, "in_progress_actions", receipt)).get("saved"):
                return {"status": "pending_approval_receipt_requires_recheck", "group_id": group}
        updated = await asyncio.to_thread(update_membership, roles, group, token, candidate, "joined", receipt_id)
        status = "pending_approval_promoted_to_joined" if updated else "native_joined_inventory_unchanged"
        return {"status": status, "group_id": group, "action_id": receipt_id}
    status = ("native_request_still_pending" if controls and await controls["Cancel request"].count() == 1
              else "native_approval_not_verified")
    when = datetime.now(timezone.utc)
    event = {"group_id": group, "action_id": f"discovery-local-{group}-approval-recheck-{when.isoformat()}",
             "action_kind": "membership_approval_recheck", "status": status, "verified_at": when.isoformat()}
    if not (await asyncio.to_thread(guard.append, token, "in_progress_actions", event)).get("saved"):
        return {"status": "pending_approval_receipt_requires_recheck", "group_id": group}
    return {"status": status, "group_id": group}


async def apply_discovery(candidate_report):
    from facebook_native_publisher import FacebookCommunityGuard
    from local_inference_lock import InferenceBusy, inference_lock
    from run_facebook_windows_review import AUTOMATIONS, BROWSER_LOCK, PROFILE, ROLES, async_playwright, existing_tool, profile_checked
    from playwright.async_api import Error as BrowserError
    import tomllib

    owner = AUTOMATIONS / "discover-balance-facebook-groups/automation.toml"
    if tomllib.loads(owner.read_text(encoding="utf-8-sig"))["status"] != "PAUSED":
        return {"status": "legacy_discovery_owner_enabled"}
    candidates = [row for row in candidate_report.get("recent_candidates", [])
                  if re.fullmatch(r"\d{5,30}", row.get("native_group_key") or "")
                  and row.get("membership_control") == "Join group" and not row.get("shared_checkpoint_flags")
                  and row.get("rules_status") == "rules_text_for_review"
                  and membership_region(row["title"], row.get("rule_lines", []))]
    progress = json.loads((ROLES / "run-progress.json").read_text(encoding="utf-8-sig"))
    actions = progress.get("in_progress_actions", [])
    settled = {row.get("reconciles_action_id") for row in actions}
    pending = [row for row in actions if str(row.get("action_id", "")).startswith("discovery-local-")
               and row.get("status") == "intent" and row["action_id"] not in settled]
    with (ROLES / "facebook-group-memberships.csv").open(encoding="utf-8-sig", newline="") as stream:
        approvals = pending_approval_queue(actions, list(csv.DictReader(stream)), datetime.now(timezone.utc))
    if not candidates and not pending and not approvals:
        return {"status": "no_exact_join_eligible_candidate", "actions": []}
    guard = FacebookCommunityGuard(role="discovery")
    owner_claim = await asyncio.to_thread(guard.command, "begin")
    if owner_claim.get("acquired") is not True:
        return {"status": "discovery_role_busy"}
    token = owner_claim["token"]
    outcomes = []
    try:
        with (inference_lock(path=BROWSER_LOCK, wait_seconds=55, owner="facebook_group_discovery_live"),
              legacy_campaign_claim(ROLES, "discovery")):
            async with asyncio.timeout(160), async_playwright() as p:
                browser = await p.chromium.launch_persistent_context(str(PROFILE), channel="chrome", headless=True)
                try:
                    page = browser.pages[0]
                    if not await profile_checked(browser, page):
                        return {"status": "facebook_account_unverified"}
                    for intent in pending[:1]:
                        group = intent["group_id"]
                        if (await asyncio.to_thread(guard.command, "claim", token, group)).get("owned"):
                            recovered = await reconcile_membership(page, guard, token, ROLES, intent)
                            outcomes.append(recovered)
                            if recovered["status"] == "membership_intent_requires_reconciliation":
                                await asyncio.to_thread(guard.append, token, "in_progress_actions", {
                                    **intent, "action_id": intent["action_id"] + "-manual-reconciliation",
                                    "status": "membership_retry_held", "reconciles_action_id": intent["action_id"],
                                    "verified_at": datetime.now(timezone.utc).isoformat(),
                                })
                    for approval in approvals[:1]:
                        try:
                            async with asyncio.timeout(27):
                                outcomes.append(await recheck_approval(page, guard, token, ROLES, approval, actions))
                        except (BrowserError, OSError, RuntimeError, ValueError, TimeoutError) as error:
                            outcomes.append({"status": "native_approval_requires_recheck", "group_id": approval["group_id"],
                                             "failure_type": type(error).__name__})
                    cursor = await asyncio.to_thread(existing_tool, "community-role-context.py", "discovery")
                    last = None
                    for candidate in discovery_rotation(candidates, cursor.get("cursor"))[:3]:
                        last = candidate["native_group_key"]
                        try:
                            async with asyncio.timeout(40):
                                outcome = await join_one(page, guard, token, candidate, ROLES)
                        except (BrowserError, OSError, RuntimeError, ValueError, TimeoutError) as error:
                            outcome = {"status": "exact_group_join_requires_recheck", "group_id": last,
                                       "failure_type": type(error).__name__}
                        outcomes.append(outcome)
                        if outcome.get("intent") or outcome["status"] in {"joined", "request_pending"}:
                            break
                    if last:
                        await asyncio.to_thread(guard.command, "cursor", token, "local-native:" + last)
                    return {"status": "discovery_group_actions_checked", "actions": outcomes}
                finally:
                    await browser.close()
    except (InferenceBusy, LegacyCampaignBusy):
        return {"status": "facebook_profile_busy", "actions": outcomes}
    finally:
        await asyncio.to_thread(guard.command, "finish", token)
