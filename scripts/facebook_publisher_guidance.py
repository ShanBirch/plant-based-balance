"""Evidence required for a Facebook group whose rules are silent on promotion."""

import csv
from hashlib import sha256
import json
import re
from calendar import day_name
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

POLICY_CUES = re.compile(
    r"\b(?:advertis\w*|promotion\w*|promot(?:e|ing) (?:your|a business|products?|services?)|"
    r"commercial|business posts?|business registr\w*|ABN|ACNC|QBCC|"
    r"(?:local businesses|local owners|local providers|residents?|members) only|only local|"
    r"keep (?:it|posts|content) local|must (?:be (?:locally )?based|live|reside|register)|"
    r"for sale|solicit\w*|self[- ]?promotion|selling|sell|marketplace|paid|sponsored|"
    r"megathread|approval|permission|moderation queue|once per|per day|per week|per month|"
    r"once (?:a day|a week|a month|daily|weekly|monthly)|"
    r"only (?:on )?(?:mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?)|"
    r"(?:mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?) only|"
    r"link(?:s)? only|register with (?:an? )?admin)\b", re.I,
)
FEATURED_COMPLETE = {"native_featured_not_offered", "native_featured_empty", "native_featured_cards_complete"}
FORMAL_COMPLETE = {"rules_text_for_review", "rules_section_not_rendered"}
ABOUT_COMPLETE = {"native_about_description_text_verified", "native_about_description_absent_verified"}


def verified_silent_guidance(evidence):
    if not isinstance(evidence, dict) or evidence.get("formal_status") not in FORMAL_COMPLETE:
        return False
    if (evidence.get("about_status") not in ABOUT_COMPLETE
            or evidence.get("featured_status") not in FEATURED_COMPLETE):
        return False
    collections = [evidence.get(name) for name in ("formal_lines", "about_lines", "featured_lines")]
    if any(not isinstance(part, list) or any(not isinstance(line, str) for line in part) for part in collections):
        return False
    formal, about, featured = collections
    if (bool(about) != (evidence["about_status"] == "native_about_description_text_verified")
            or bool(formal) != (evidence["formal_status"] == "rules_text_for_review")):
        return False
    if bool(featured) != (evidence["featured_status"] == "native_featured_cards_complete"):
        return False
    return not POLICY_CUES.search(" ".join(formal + about + featured))


def guidance_hash(evidence):
    return sha256(json.dumps(evidence, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def exact_group_route(url, group, sections):
    address = urlsplit(url)
    root = f"/groups/{group}"
    return ((address.scheme, address.netloc) == ("https", "www.facebook.com")
            and address.path.rstrip("/") in {root + section for section in sections})


def native_about_route_key(native, group):
    if native.get("native_group_key") != group:
        return None
    address = urlsplit(native.get("about_url") or "")
    path = re.fullmatch(r"/groups/([a-zA-Z0-9][a-zA-Z0-9_.-]*)/about/?", address.path)
    if ((address.scheme, address.netloc) != ("https", "www.facebook.com")
            or address.query or address.fragment or not path):
        return None
    key = path[1]
    return key if key == group or not key.isdigit() else None


def publisher_candidate_order(rotation, checkpoints):
    """Use the full original joined rotation, oldest eligible check first."""
    buckets = ("all_prior_week_groups", "all_first_post_groups", "all_inventory_review_groups")
    candidates = {}
    for key in buckets:
        for row in rotation.get(key, ()):
            group = str(row.get("group_id", ""))
            if (not re.fullmatch(r"[0-9]{5,30}", group) or row.get("hold")
                    or (key == "all_prior_week_groups" and row.get("status") != "needs_native_preflight")):
                continue
            candidates.setdefault(group, row)
    # Python's stable sort preserves the legacy local/repeat/inventory order for ties.
    return sorted(candidates.values(), key=lambda row: checkpoints.get(str(row["group_id"]), {}).get("saved_at", ""))


def resume_publisher_scan(candidates, deferred_after):
    """Advance past bounded metadata-only sweeps without changing eligibility ordering."""
    offset = next((index + 1 for index, row in enumerate(candidates)
                   if str(row["group_id"]) == deferred_after), 0)
    return candidates[offset:] + candidates[:offset]


def saved_publisher_time(value):
    try:
        time = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None
    return time if time.utcoffset() is not None else None


def operative_publisher_holds(followup, preflight, now):
    holds = list(preflight or ())
    if followup:
        until = saved_publisher_time(followup.get("retry_at") or followup.get("recheck_at"))
        reason = str(followup.get("reason") or "")
        # An elapsed pacing-only note can return to native review. The sender still checks actual pacing.
        pacing = re.fullmatch(
            r"Pacing (?:deferral for quiet group,[^.]+|deferral after verified [^.]+|"
            r"deferral only\. Identical evergreen was published [^.]+)\.", reason, re.I)
        if not pacing or until is None or until > now:
            holds.append(followup)
    return holds


def publisher_inventory_snapshot(roles, state):
    aliases = state.get("next_work", {}).get("weekly_followup_20261130", {}).get("canonical_group_aliases", {})

    def group_for_url(value):
        address = urlsplit(value or "")
        match = re.match(r"^/groups/([^/]+)(?:/|$)", address.path)
        if (address.scheme, address.netloc) != ("https", "www.facebook.com") or not match:
            return None
        group = str(aliases.get(match[1], match[1]))
        return group if re.fullmatch(r"[0-9]{5,30}", group) else None

    names, joined, calendars = {}, set(), {}
    with (roles / "facebook-group-memberships.csv").open(encoding="utf-8-sig", newline="") as file:
        for row in csv.DictReader(file):
            group = group_for_url(row.get("Facebook URL"))
            title = (row.get("Group") or "").strip()
            if not group or not title:
                continue
            status = row.get("Membership status") or ""
            names.setdefault(group, set()).add(title)
            if (re.match(r"^(Joined|Member)\b", status, re.I)
                    and not re.search(r"pending|screening|question|unsubmitted|uncertain|prohibited|blocked|declined",
                                      status, re.I)):
                joined.add(group)
    calendar = json.loads((roles / "facebook-group-posting-calendar.json").read_text(encoding="utf-8-sig"))
    for row in calendar.get("groups", ()):
        if group := group_for_url(row.get("Facebook URL")):
            calendars.setdefault(group, []).append(row)
    titles = {group: next(iter(choices)) for group, choices in names.items() if group in joined and len(choices) == 1}
    return titles, calendars


def publisher_receipt_index(state, now, verified_receipts, receipt_dates, pending_intents):
    contexts = {}
    collections = ("automated_action_receipts", "moderation_reconciliation_receipts", "in_progress_actions")
    for key in collections:
        for row in state.get(key, ()):
            if isinstance(row, dict) and (group := str(row.get("group_id") or "")):
                contexts.setdefault(group, {field: [] for field in collections})[key].append(row)
    published, pending = {}, set()
    for group, context in contexts.items():
        dates = receipt_dates(verified_receipts(context, group), now)
        known = [time for row in dates.values()
                 if (time := saved_publisher_time(row.get("published_at") or row.get("verified_live_by")))]
        if known:
            published[group] = max(known)
        if pending_intents(context, group)[0]:
            pending.add(group)
    return published, pending


def publisher_review_plan(ordered, state, titles, calendars, publications, now, pending=()):
    work = state.get("next_work", {})
    legacy = work.get("weekly_followup_20261130", {}).get("holds", {})
    checkpoints = work.get("publisher_checkpoints", {})
    preflight = {}
    for row in work.get("preflight_holds", ()):
        if isinstance(row, dict):
            preflight.setdefault(str(row.get("group_id")), []).append(row)
    moderation = {str(group) for group in state.get("moderation_pending_group_ids", ())}
    held, future, unknown, repeat, first = [], [], [], [], []
    pending_count = 0
    for row in ordered:
        group = str(row["group_id"])
        if group in moderation or group in pending:
            pending_count += 1
            continue
        if operative_publisher_holds(legacy.get(group), preflight.get(group), now):
            continue
        title = titles.get(group)
        if not title:
            unknown.append(group)
            continue
        prior = publications.get(group)
        next_window = publisher_group_next_window(calendars.get(group, ()), prior, now)
        if next_window:
            future.append({"group_id": group, "next_eligible_at": next_window.isoformat()})
            continue
        candidate = {**row, "name": title}
        (repeat if prior else first).append(candidate)

    for group in legacy.keys() | preflight.keys():
        if group not in titles or group in moderation or group in pending:
            continue
        active = operative_publisher_holds(legacy.get(group), preflight.get(group), now)
        if not active:
            continue
        dates = [time for item in active if (time := saved_publisher_time(item.get("retry_at") or item.get("recheck_at")))]
        checkpoint = checkpoints.get(group, {})
        if (checkpoint.get("step") == "publisher_hold_recheck"
                or "\nLatest publisher hold recheck:" in checkpoint.get("reason", "")):
            date = saved_publisher_time(checkpoint.get("retry_at"))
            if date:
                dates.append(date)
        reason = " | ".join(str(item.get("reason") or "Saved publisher hold") for item in active)
        restrictive = re.search(r"\b(?:prohibits?|requires?|limits?|restricts?|only|not allowed|bans?)\b", reason, re.I)
        delay = timedelta(days=7) if restrictive else timedelta(days=1)
        held.append({"group_id": group, "name": titles[group], "hold_reason": reason,
                     "recheck_at": max(dates, default=datetime.min.replace(tzinfo=timezone.utc)),
                     "recheck_delay": delay})

    # Give verified repeats two slots and reserve one first-post slot ahead of the remaining repeats.
    live = repeat[:1] + first[:1] + repeat[1:2] + repeat[2:] + first[1:]
    due_holds = sorted((row for row in held if row["recheck_at"] <= now),
                       key=lambda row: (row["recheck_at"], row["group_id"]))
    return live, due_holds, {"held": len(held), "window_deferred": len(future), "title_unverified": len(unknown),
                             "due_repeat": len(repeat), "due_first": len(first), "awaiting_reconciliation": pending_count,
                             "future_windows": future[:4]}


def publisher_group_next_window(rows, last_post, now):
    rows = tuple(rows)
    future = [window] if (window := calendar_next_window(rows, now)) else []
    brisbane = now.astimezone(timezone(timedelta(hours=10)))
    midnight = brisbane.replace(hour=0, minute=0, second=0, microsecond=0)
    if last_post and last_post >= midnight:
        future.append(midnight + timedelta(days=1))
    for row in rows:
        frequency = str(row.get("Frequency") or "").strip()
        rate = re.fullmatch(r"(?:once|one (?:business |promotional )?post) (?:per|a|each) (day|week)", frequency, re.I)
        if last_post and rate:
            interval = timedelta(days=7 if rate[1].lower() == "week" else 1)
            if last_post + interval > now:
                future.append(last_post + interval)
        days = str(row.get("Posting days") or "").strip()
        weekday = next((index for index, name in enumerate(day_name)
                        if re.fullmatch(name + r"s?(?: only)?", days, re.I)), None)
        if weekday is not None and weekday != brisbane.weekday():
            future.append(midnight + timedelta(days=(weekday - brisbane.weekday()) % 7))
    return max(future, default=None)


def calendar_has_explicit_constraints(rows):
    for row in rows:
        days = str(row.get("Posting days") or "").strip()
        frequency = str(row.get("Frequency") or "").strip()
        conditions = str(row.get("Required conditions / rule summary") or "")
        if (re.search(r"\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekday|weekend)\b", days, re.I)
                or re.search(r"\b(?:weekly|daily|monthly|once|every)\b", frequency, re.I)
                or re.search(r"\b(?:must (?:include|use|be located|be based|register|live|reside|obtain)|"
                             r"residents? only|registration|ABN|ACNC|pre.approv\w*|remove old|"
                             r"Australian mobile|website required|not (?:allowed|permit\w*)|"
                             r"no (?:commercial posts?|self.promotion|promotions?|advertising) allowed)\b",
                             conditions, re.I)):
            return True
    return False


def calendar_next_window(rows, now):
    future = []
    for row in rows:
        value = str(row.get("Next eligible Brisbane date/window") or "").strip()
        clock = re.fullmatch(r"(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d)\s*[–-]\s*\d\d:\d\d", value)
        try:
            start = (datetime.fromisoformat("T".join(clock.groups())).replace(
                tzinfo=timezone(timedelta(hours=10))) if clock else datetime.fromisoformat(value))
        except ValueError:
            continue
        if start.utcoffset() is not None and start > now:
            future.append(start)
    return min(future, default=None)


def checkpoint_for_review(finding, evidence_ref, now=None, prior=None):
    now = now or datetime.now(timezone.utc)
    status = (finding.get("native_rule_coverage") or finding.get("rules_status")
              or finding.get("native_group_status") or "native_recheck_required")
    history = finding.get("native_moderation_readback") or {}
    if history.get("native_published_without_matching_ledger_receipt"):
        reason = "Native publication history contains an unmatched post. Reconcile the exact history."
    else:
        reason = "Native publisher review: " + status
    known = finding.get("last_verified_post_at")
    if known:
        reason += " Last verified publication evidence is dated " + known + "."
    if finding.get("read_only_hold"):
        marker = "\nLatest publisher hold recheck:"
        base = prior or {"group_id": finding["group_id"], "step": "publisher_hold_recheck",
                         "next_step": "hold_recheck", "evidence_ref": str(evidence_ref),
                         "reason": finding["hold_reason"]}
        return {**base, "retry_at": finding["next_recheck_at"],
                "reason": base["reason"].split(marker, 1)[0] + marker + " " + reason}
    if prior and prior.get("step") != "publisher_native_review":
        # Refresh rotation age without changing the prior step, evidence or hold.
        marker = "\nLatest scheduled publisher review: "
        return {**prior, "reason": prior["reason"].split(marker, 1)[0] + marker + reason
                + " Evidence: " + str(evidence_ref)}
    return {"group_id": finding["group_id"], "step": "publisher_native_review", "next_step": "native_recheck",
            "evidence_ref": str(evidence_ref), "reason": reason,
            # No invented rule window: an elapsed timestamp leaves the group in the due rotation.
            "retry_at": finding.get("next_eligible_at") or now.isoformat()}


async def save_native_publisher_checkpoints(report, runs):
    import asyncio
    from tempfile import TemporaryDirectory
    from facebook_native_publisher import FacebookCommunityGuard
    from run_facebook_windows_review import existing_tool

    guard = FacebookCommunityGuard()
    owner = await asyncio.to_thread(guard.command, "begin")
    if not owner.get("acquired"):
        return 0
    token = owner["token"]
    checked = set(report.get("native_group_ids_checked", ()))
    evidence_dir = runs / "native-group-review"
    evidence_dir.mkdir(parents=True, exist_ok=True)
    saved = 0
    try:
        with TemporaryDirectory(prefix="balance-publisher-checkpoint-") as temporary:
            from pathlib import Path

            for finding in report.get("group_findings", []):
                group = finding.get("group_id")
                if group not in checked or not (await asyncio.to_thread(guard.command, "claim", token, group)).get("owned"):
                    continue
                current = await asyncio.to_thread(existing_tool, "community-role-context.py", "publisher", group)
                old = current.get("checkpoint") or {}
                active = operative_publisher_holds(current.get("followup_hold"), current.get("preflight_holds"),
                                                  datetime.now(timezone.utc))
                if bool(active) != bool(finding.get("read_only_hold")):
                    continue
                evidence = evidence_dir / f"{group}.json"
                stage = evidence.with_suffix(".tmp")
                stage.write_text(json.dumps(finding, ensure_ascii=False, indent=2), encoding="utf-8")
                stage.replace(evidence)
                checkpoint = checkpoint_for_review(finding, evidence, prior=old)
                file = Path(temporary) / f"{group}.json"
                file.write_text(json.dumps(checkpoint), encoding="utf-8")
                saved += int((await asyncio.to_thread(guard.command, "checkpoint", token, str(file))).get("saved") is True)
    finally:
        await asyncio.to_thread(guard.command, "finish", token)
    return saved


async def capture_featured_guidance(page, group, title):
    """Classify only a loaded tab rail, explicit empty state or complete Featured cards."""
    root = f"https://www.facebook.com/groups/{group}/"
    # The currently verified About page can expose Featured as a tab instead of a link.
    headings = page.get_by_role("heading", name=title, exact=True).filter(visible=True)
    about = page.get_by_role("heading", name="About this group", exact=True).filter(visible=True)
    if not exact_group_route(page.url, group, {"/about"}) or await headings.count() != 1 or await about.count() != 1:
        return {"status": "featured_parent_about_unverified", "lines": []}
    featured_name = re.compile(r"^(?:Featured|Announcements)$", re.I)

    def featured_control():
        return page.get_by_role("tab", name=featured_name).or_(
            page.get_by_role("link", name=featured_name)).filter(visible=True)

    controls = featured_control()
    if not await controls.count():
        await page.goto(root, wait_until="domcontentloaded", timeout=6500)
        await headings.first.wait_for(timeout=4000)
        if not exact_group_route(page.url, group, {"", "/discussion"}) or await headings.count() != 1:
            return {"status": "featured_landing_unverified", "lines": []}
        controls = featured_control()
        if not await controls.count():
            # No tab alone is insufficient: verify a loaded discussion and its full set of
            # familiar navigation affordances, and refuse uninspected inline Featured content.
            activity = page.get_by_role("article").filter(visible=True).or_(page.get_by_role(
                "button", name=re.compile(r"^Write something(?:[. …!?]|$)", re.I)).filter(visible=True))
            await activity.first.wait_for(timeout=4500)
            nav_complete = await page.evaluate(r"""group => {
                const visible = node => node.getClientRects().length && !node.closest('[aria-hidden=true],[inert]');
                const prefix = '/groups/' + group;
                const links = [...document.querySelectorAll('a[role=tab][href]')].filter(visible);
                const exact = (label, routes) => links.filter(link => {
                    const url = new URL(link.href);
                    return label.test(link.innerText.trim()) && url.origin === location.origin &&
                        routes.some(route => url.pathname.replace(/\/$/, '') === prefix + route);
                });
                const tabs = [exact(/^About$/i, ['/about']), exact(/^Discussion$/i, ['', '/discussion']),
                    exact(/^(?:People|Members)$/i, ['/people', '/members'])];
                if (tabs.some(group => group.length !== 1)) return false;
                let rail = tabs[0][0].parentElement;
                while (rail && !tabs.every(row => rail.contains(row[0]))) rail = rail.parentElement;
                if (!rail || rail === document.body ||
                    [...rail.querySelectorAll('button,[role=tab],[role=button],[role=progressbar],[aria-busy=true]')]
                        .some(node => visible(node) && (node.matches('[role=progressbar],[aria-busy=true]') ||
                            /^(?:More(?: tabs)?|Featured|Announcements)$/i.test(
                                (node.getAttribute('aria-label') || node.innerText).trim())))) return false;
                return ![...document.querySelectorAll('main :is(h1,h2,h3,h4,[role=heading],[role=button]),'
                    + '[role=main] :is(h1,h2,h3,h4,[role=heading],[role=button])')]
                    .some(node => visible(node) && /^(?:Featured|Announcements)$/i.test(node.innerText.trim()));
            }""", group)
            if nav_complete:
                return {"status": "native_featured_not_offered", "lines": []}
            return {"status": "featured_availability_unverified", "lines": []}
    if await controls.count() != 1:
        return {"status": "featured_entry_ambiguous", "lines": []}
    await controls.click(timeout=4500)
    featured_section = page.get_by_role("heading", name=featured_name).filter(visible=True)
    await featured_section.first.wait_for(timeout=5500)
    if (not exact_group_route(page.url, group, {"/featured", "/announcements"})
            or await headings.count() != 1 or await featured_section.count() != 1):
        return {"status": "featured_exact_surface_unverified", "lines": []}
    articles = page.get_by_role("article").filter(visible=True)
    empty = page.get_by_text(re.compile(r"^(?:No (?:featured posts|announcements)(?: yet)?|Nothing featured yet)[.!]?$", re.I)).filter(visible=True)
    await articles.or_(empty).first.wait_for(timeout=4800)
    if await empty.count() == 1 and not await articles.count():
        return {"status": "native_featured_empty", "lines": []}
    if await empty.count() or not 1 <= await articles.count() <= 8:
        return {"status": "featured_content_not_bounded", "lines": []}

    # A visible disclosure, pagination or media-only rule post leaves the surface incomplete.
    # We do not classify the lack of a visible rule heading as proof of a silent group.
    more = page.get_by_role("button", name=re.compile(
        r"^(?:See more|Show more|View more|See all|Next items|Load more|More featured posts)$", re.I)).filter(visible=True)
    if await more.count() or await page.get_by_role("progressbar").filter(visible=True).count():
        return {"status": "featured_content_partial", "lines": []}
    if not await page.get_by_text(re.compile(r"^(?:End of featured posts|No more featured posts|You.re all caught up)[.!]?$", re.I)).filter(visible=True).count():
        return {"status": "featured_end_unverified", "lines": []}
    raw = await articles.evaluate_all(r"""rows => rows.map(row => {
        const visible = n => n.getClientRects().length;
        const media = [...row.querySelectorAll('video,iframe,img')].some(n =>
            visible(n) && (n.tagName !== 'IMG' || (n.clientWidth >= 96 && n.clientHeight >= 70)));
        return media ? null : (row.innerText || '').trim();
    })""")
    if any(not text or len(text) > 5000 or re.search(r"(?:\\.\\.\\.|…)\\s*$", text) for text in raw):
        return {"status": "featured_card_content_incomplete", "lines": []}
    return {"status": "native_featured_cards_complete", "lines": raw}


async def read_publisher_guidance(page, group, title, native):
    from playwright.async_api import Error as BrowserError
    from run_facebook_windows_review import publisher_about_description

    formal = native.get("rules_status")
    lines = native.get("rule_lines") or []
    result = {"formal_status": formal, "formal_lines": lines, "about_status": None, "about_lines": [],
              "featured_status": None, "featured_lines": []}
    if (native.get("native_group_key") != group or native.get("membership_control") != "Joined"
            or formal not in FORMAL_COMPLETE):
        return result
    # Existing affirmative and restrictive rules still use the explicit-rule path.
    if formal == "rules_text_for_review" and POLICY_CUES.search(" ".join(lines)):
        return result
    try:
        route_key = native_about_route_key(native, group)
        if route_key is None:
            return result
        about = await publisher_about_description(page, route_key, title)
        result.update(about_status=about["status"], about_lines=about.get("lines", []))
        if about.get("status") not in ABOUT_COMPLETE:
            return result
        featured = await capture_featured_guidance(page, route_key, title)
        result.update(featured_status=featured["status"], featured_lines=featured["lines"])
    except (BrowserError, TimeoutError, OSError, ValueError):
        result["featured_status"] = "native_guidance_needs_recheck"
    return result
