"""Guarded native posting for an exact current Balance community proposal."""

import asyncio
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urlsplit

from facebook_campaign_ownership import LegacyCampaignBusy, legacy_campaign_claim
from facebook_publisher_guidance import (calendar_has_explicit_constraints, guidance_hash, publisher_group_next_window,
                                         read_publisher_guidance, saved_publisher_time, verified_silent_guidance)
BRISBANE = timezone(timedelta(hours=10), "Australia/Brisbane")
POST_CONDITIONS = re.compile(
    r"\b(?:megathread|promotional thread|thread only|approval first|preapproval|approval before|"
    r"paid members?|coupon|no discounts?|business registration|ABN|licen[cs]e|required link)\b", re.I,
)
OTHER_CONDITIONS = re.compile(r"\b(?:only|must|required|before posting|limit|per day|per month|no advertising|"
                              r"no selling|no business|no commercial|no promotions?|residents?)\b", re.I)
CTA_RESTRICTION = re.compile(r"\b(?:messages?|messenger|inbox|dm|contact|no solicitation)\b", re.I)
BUSINESS_PERMISSION = re.compile(r"\b(?:advertis\w*|promot\w*|commercial|business posts?)\b", re.I)
LOCAL_BUSINESS = re.compile(r"\b(?:local businesses|local owners|local providers|based in|from this area)\b", re.I)
OUTSIDE_BUSINESS = re.compile(r"\b(?:outside.area|non.local|all australian|australia.wide|"
                              r"across australia|nearby|surrounding|neighbou?ring)\b", re.I)
WEEKDAYS = "monday tuesday wednesday thursday friday saturday sunday".split()
EXPLICIT_INTERVAL = re.compile(r"\b(?:once|one post) (?:every|in every) (\d{1,2}) (hours?|days?|weeks?)\b", re.I)
CADENCE_WORDS = re.compile(r"\b(?:once (?:per|a)|one post per|every \d+|per week|per day|per month)\b", re.I)


def group_offer_route(title, rules, quote, now=None, *, silent_guidance=None):
    """Only evaluate exact affirmative rules with conditions the local publisher understands."""
    specific_local = quote == LOCAL_OWNER_RULE
    guidance = " ".join(rules)
    if not quote and verified_silent_guidance(silent_guidance):
        return {"messenger_cta": not CTA_RESTRICTION.search(guidance), "period": timedelta(0)}
    if (not quote or not BUSINESS_PERMISSION.search(quote) or not any(quote in line for line in rules)
            or POST_CONDITIONS.search(guidance)):
        return None
    now = now or datetime.now(BRISBANE)
    days = {day for day in WEEKDAYS if re.search(rf"\b{day}s?\b", guidance, re.I)}
    day = next(iter(days), None)
    if day and (len(days) != 1 or not re.search(rf"\b(?:on |only |on the )?{day}s?\b", quote, re.I)
                or now.astimezone(BRISBANE).weekday() != WEEKDAYS.index(day)):
        return None
    intervals = EXPLICIT_INTERVAL.findall(guidance)
    if CADENCE_WORDS.search(guidance) and len(intervals) != 1:
        return None
    period = timedelta(0)
    if intervals:
        count, unit = intervals[0]
        period = timedelta(hours=int(count) * {"h": 1, "d": 24, "w": 168}[unit.lower()[0]])
    if not specific_local:
        conditions = re.sub(r"\b(?:only )?on (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?(?: only)?\b",
                            "", quote, flags=re.I)
        conditions = EXPLICIT_INTERVAL.sub("", conditions)
        local_scope = LOCAL_BUSINESS.search(quote)
        explicit_outside = OUTSIDE_BUSINESS.search(quote) and not re.search(
            r"\bno (?:outside.area|non.local|nearby)\b", quote, re.I)
        verified_local = bool(re.search(r"\b(?:tugun|gold coast)\b", quote, re.I))
        if (OTHER_CONDITIONS.search(conditions) or (local_scope and not explicit_outside and not verified_local)):
            return None
    for line in rules:
        if quote in line:
            continue
        if re.search(r"\b(?:advertis\w*|business|commercial|promotion|post\w*)\b", line, re.I) and OTHER_CONDITIONS.search(line):
            return None
    return {"messenger_cta": not CTA_RESTRICTION.search(guidance), "period": period}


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
        known_dates = [time for row in current.get("_publisher_receipt_dates", {}).values()
                       if (time := saved_publisher_time(row.get("published_at") or row.get("verified_live_by")))]
        if (not current.get("recorded_group_title") or not current.get("existing_membership_review")
                or publisher_group_next_window(current.get("_publisher_calendar", []), max(known_dates, default=None), now)
                or any(current.get(key) for key in ("existing_review_hold_present", "existing_pending_group_action",
                                                     "existing_moderation_pending"))):
            return {}
        group_title = current["recorded_group_title"]
        native = await inspect_group(self.review_page,
                                     {"url": f"https://www.facebook.com/groups/{group}/", "title": group_title})
        lines = native.get("rule_lines") or []
        silent = proposal.get("guidance_mode") == "verified_silent"
        if silent:
            if calendar_has_explicit_constraints(current.get("_publisher_calendar", [])):
                return {}
            observed = await read_publisher_guidance(self.review_page, group, group_title, native)
            if not verified_silent_guidance(observed) or guidance_hash(observed) != proposal.get("guidance_sha256"):
                return {}
            lines = observed["formal_lines"] + observed["about_lines"] + observed["featured_lines"]
        else:
            observed = None
        digest = sha256(json.dumps(lines, ensure_ascii=False).encode("utf-8")).hexdigest()
        route = group_offer_route(group_title, lines, proposal["rule_quote"], silent_guidance=observed)
        if (native.get("native_group_key") != group or native.get("membership_control") != "Joined"
                or (not silent and native.get("rules_status") != "rules_text_for_review")
                or digest != proposal["rules_sha256"]
                or route is None or (("Message me “CHRISTMAS”" in proposal["caption"]) != route["messenger_cta"])):
            return {}
        if active_publisher_offer(now) != proposal["campaign_file_sha256"]:
            return {}
        normalize = lambda caption: " ".join(caption.casefold().split())
        if any(normalize(caption) == normalize(proposal["caption"])
               for caption in current.get("_publisher_previous_captions", [])):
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
                if (not value or known.get("publication_time_conflicting")
                        or datetime.fromisoformat(value) >= start
                        or datetime.fromisoformat(value) + route["period"] > now):
                    return {}
        due = f"{group}:{start.date().isoformat()}"
        self.reviewed = {"group_id": group, "rules_sha256": digest, "campaign_file_sha256": proposal["campaign_file_sha256"],
                         "due_source_id": due, "correct_account": True, "joined": True,
                         "group_rules_allow_exact_action": True, "pacing_verified": True, "campaign_and_asset_approved": True,
                         "moderation_clear": True, "independent_holds_clear": True}
        return self.reviewed

    def dialog(self):
        return bound_group_composer(self.page)

    def button(self):
        return self.dialog().get_by_role("button", name="Post", exact=True).filter(visible=True)

    async def prepare(self, proposal):
        from facebook_native_publisher import prepare_publisher_composer

        group = proposal["group_id"]
        await self.page.goto(f"https://www.facebook.com/groups/{group}/", wait_until="domcontentloaded", timeout=11000)
        result = await prepare_publisher_composer(self.page, proposal)
        self.composer_status = result["status"]
        return result

    async def ready_to_activate(self, proposal):
        from facebook_native_publisher import composer_caption, exact_group_surface

        dialog, button = self.dialog(), self.button()
        editor = dialog.get_by_role("textbox").filter(visible=True)
        author = dialog.get_by_text("Shannon Birch", exact=True).filter(visible=True)
        if (self.clicked or self.reviewed is None or not exact_group_surface(self.page, proposal["group_id"])
                or await dialog.count() != 1 or await button.count() != 1 or not await button.is_enabled()
                or await author.count() != 1 or await editor.count() != 1
                or composer_caption(await editor.inner_text()) != composer_caption(proposal["caption"])):
            return False
        return await composer_photo_matches(dialog, proposal["photo"]["sha256"])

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
            if not links and status == "published_verified":
                proof = await read_published_group_post(self.review_page, proposal)
                if proof:
                    return proof
        return None


async def read_published_group_post(page, proposal):
    """Bind the Published list item to its independent canonical post dialog."""
    from playwright.async_api import TimeoutError as BrowserTimeout
    from facebook_reply_sources import exact_parent

    group, caption = proposal["group_id"], proposal["caption"]
    raw_links = await page.evaluate(r"""({group,caption}) => {
        const normalize = x => (x || '').replace(/\s+/g, ' ').trim();
        const visible = n => n.getClientRects().length && !n.closest('[aria-hidden=true],[inert]');
        const head = normalize(caption).slice(0, 75);
        const links = [...document.querySelectorAll('a[href]')].filter(a => {
            const u = new URL(a.href), path = u.pathname.replace(/\/$/, ''), root = '/groups/' + group;
            return visible(a) && a.innerText.trim() === 'View in Group' &&
                u.origin === location.origin && !u.searchParams.has('comment_id') &&
                (path.startsWith(root + '/posts/') || path.startsWith(root + '/permalink/') ||
                 path === root && u.searchParams.has('multi_permalinks'));
        });
        const captionLinks = links.filter(link => {
            let scope = link.parentElement;
            for (let depth = 0; scope && depth < 7; depth++, scope = scope.parentElement) {
                if (scope.matches('body,main,[role=main]') ||
                    links.filter(other => scope.contains(other)).length !== 1) break;
                if ([...scope.querySelectorAll('[dir=auto]')].some(node => visible(node) &&
                    normalize(node.innerText).startsWith(head))) return true;
            }
            return false;
        });
        // Some Published rows omit the caption. A lone exact link is only a lead for the full canonical proof.
        return (captionLinks.length ? captionLinks : links).map(link => link.href);
    }""", {"group": group, "caption": caption})
    links = {}
    for url in raw_links:
        if exact := exact_parent({"permalink": url, "group_id": group, "post_id": _post_id(url)}, kind="post"):
            links[exact["post_id"]] = url
    if len(links) != 1:
        return None
    post = next(iter(links))
    path = f"/groups/{group}/posts/{post}"
    permalink = "https://www.facebook.com" + path + "/"
    await page.goto(permalink, wait_until="domcontentloaded", timeout=10000)
    try:
        await page.locator('[role=dialog] :is([data-ad-preview=message],[data-ad-comet-preview=message])'
                           ':not(:is([aria-hidden=true],[inert]) *)').filter(visible=True).first.wait_for(timeout=7500)
    except BrowserTimeout:
        return None
    location = urlsplit(page.url)
    if (location.scheme, location.netloc, location.path.rstrip("/")) != ("https", "www.facebook.com", path):
        return None
    check = r"""({group,post,caption}) => {
        const normalize = x => (x || '').replace(/\s+/g, ' ').trim();
        const visible = n => n.getClientRects().length && !n.closest('[aria-hidden=true],[inert]');
        const isPost = n => !n.closest('[aria-label^="Comment by"],[aria-label^="Reply by"]');
        const root = '/groups/' + group;
        const head = normalize(caption).slice(0, 75);
        const hits = [];
        for (const message of document.querySelectorAll('[data-ad-preview=message],[data-ad-comet-preview=message]')) {
            if (!visible(message) || !isPost(message) || !normalize(message.innerText).startsWith(head)) continue;
            const dialog = message.closest('[role=dialog]');
            if (!dialog) continue;
            const scoped = node => visible(node) && isPost(node) && node.closest('[role=dialog]') === dialog;
            const links = [...dialog.querySelectorAll('a[href]')].filter(scoped).map(a => new URL(a.href))
                .filter(u => u.origin === location.origin);
            const own = links.some(u => ['/shazbirch', root + '/user/731101562'].includes(u.pathname.replace(/\/$/, '')) ||
                u.pathname === '/profile.php' && u.searchParams.get('id') === '731101562');
            const exact = links.some(u => !u.searchParams.has('comment_id') && !u.searchParams.has('reply_comment_id') &&
                ([root + '/posts/' + post, root + '/permalink/' + post].includes(u.pathname.replace(/\/$/, '')) ||
                 u.pathname.replace(/\/$/, '') === root && u.searchParams.getAll('multi_permalinks').join(',') === post));
            if (!own || !exact) continue;
            const photos = [...dialog.querySelectorAll('img')].filter(n => scoped(n) && n.clientWidth >= 120 && n.clientHeight >= 100);
            if (photos.length !== 1) continue;
            dialog.setAttribute('data-balance-published-post-dialog', post);
            hits.push(normalize(message.innerText) === normalize(caption));
        }
        return hits;
    }"""
    args = {"group": group, "post": post, "caption": caption}
    matches = await page.evaluate(check, args)
    if matches == [False]:
        more = page.locator(f'[data-balance-published-post-dialog="{post}"]').get_by_role(
            "button", name=re.compile(r"^(?:See|Show) more$", re.I)).filter(visible=True)
        if await more.count() == 1:
            await more.click(timeout=3000)
            matches = await page.evaluate(check, args)
    if matches != [True]:
        return None
    return {"status": "published_verified", "account": "shazbirch", "group_id": group, "post_id": post,
            "permalink": permalink, "caption": caption, "photo_sha256": proposal["photo"]["sha256"],
            "native_reload_verified": True, "evidence_ref": permalink}


def _post_id(url):
    match = re.search(r"(?:[?&]multi_permalinks=|/(?:posts|permalink)/)([0-9]+)(?:[/&?#]|$)", url)
    return match[1] if match else None


# This exact current rule has been independently read on the native group About tab.
LOCAL_OWNER_RULE = ("You must be the owner of the advertised business or have permission from the business owner "
                    "and also be local to the Gold Coast to promote, sell or advertise in this group.")
OPENING = ("If your training keeps slipping when December gets busy, pick two short sessions you can actually fit in.\n\n"
           "Give each a regular spot in your week and keep a shorter version handy for the days work runs late.")
MARKER = "Balance offers live Zoom coaching and online programming."


def bound_group_composer(page):
    editor = page.get_by_role("textbox", name=re.compile(
        r"^(?:Create a (?:public |group )?post|Write something)(?:[. …!?]|$)", re.I)).filter(visible=True)
    return page.get_by_role("dialog", name="Create post", exact=True).filter(visible=True, has=editor)


async def composer_photo_matches(dialog, expected_hash):
    from playwright.async_api import TimeoutError as BrowserTimeout

    preview = dialog.locator('img[src^="blob:"]').filter(visible=True)
    remove = dialog.get_by_role("button", name="Remove Post Attachment", exact=True).filter(visible=True)
    try:
        await preview.first.wait_for(timeout=5500)
    except BrowserTimeout:
        return False
    if await preview.count() != 1 or await remove.count() != 1:
        return False
    digest = await preview.evaluate("""async image => {
        const source = new URL(image.currentSrc || image.src);
        if (source.protocol !== 'blob:' || source.origin !== location.origin) return null;
        try { await image.decode(); } catch { return null; }
        if (image.naturalWidth < 120 || image.naturalHeight < 120) return null;
        const payload = await fetch(source.href);
        if (!payload.ok) return null;
        const bytes = await payload.arrayBuffer();
        return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
            .map(value => value.toString(16).padStart(2, '0')).join('');
    }""")
    return digest == expected_hash


def retryable_group_proposal(proposal, last_delivery, recorded_at, now):
    status = last_delivery.get("status")
    before_activation = (status == "facebook_profile_busy" or (
        status == "native_composer_readback_required" and last_delivery.get("activation_attempted") is False))
    if not before_activation or last_delivery.get("submissions") != 0:
        return False
    try:
        reviewed = datetime.fromisoformat(proposal["reviewed_at"])
        return (last_delivery.get("group_id", proposal["group_id"]) == proposal["group_id"]
                and reviewed <= recorded_at <= now and now - reviewed <= timedelta(minutes=8))
    except (KeyError, TypeError, ValueError):
        return False


def publisher_outcomes(state):
    return [row for key in ("automated_action_receipts", "moderation_reconciliation_receipts")
            for row in state.get(key, ()) if isinstance(row, dict)]


def due_publisher_reconciliation(state, runs, now):
    settled = {row.get("reconciles_action_id") for row in publisher_outcomes(state)}
    due = []
    for intent in state.get("in_progress_actions", ()):
        if not isinstance(intent, dict) or intent.get("status") != "activation_intent" or intent.get("action_kind") != "group_post":
            continue
        action = intent.get("action_id", "")
        match = re.fullmatch(r"local-publisher-([a-f0-9]{64})", action) if isinstance(action, str) else None
        group, caption, photo = (intent.get(key) for key in ("group_id", "caption", "photo_sha256"))
        if (not match or action in settled or not isinstance(group, str) or not re.fullmatch(r"[0-9]{5,30}", group)
                or not isinstance(caption, str) or not caption.strip()
                or not isinstance(photo, str) or not re.fullmatch(r"[a-f0-9]{64}", photo)):
            continue
        attempt = runs / (match[1] + ".publisher-attempt.json")
        checked = attempt.with_suffix(".reconcile.json")
        try:
            if checked.is_file() and now.timestamp() - checked.stat().st_mtime < 900:
                continue
            if json.loads(attempt.read_text(encoding="utf-8")) != intent:
                continue
            created = datetime.fromisoformat(intent["created_at"])
            if not timedelta(minutes=2) <= now - created:
                continue
        except (OSError, KeyError, ValueError, TypeError):
            continue
        due.append((created, intent, checked))
    return min(due, key=lambda row: row[0], default=(None, None, None))[1:]


def saved_publisher_proof_matches(intent, proof, outcomes):
    from facebook_reply_sources import exact_parent

    if not isinstance(proof, dict) or proof.get("status") not in {"published_verified", "admin_pending_verified"}:
        return False
    group, post, permalink = proof.get("group_id"), proof.get("post_id"), proof.get("permalink")
    if (group != intent["group_id"] or proof.get("account") != "shazbirch"
            or not isinstance(post, str) or not re.fullmatch(r"[0-9]{5,30}", post)
            or proof.get("caption") != intent["caption"] or proof.get("photo_sha256") != intent["photo_sha256"]
            or proof.get("native_reload_verified") is not True
            or not isinstance(proof.get("evidence_ref"), str) or not proof["evidence_ref"].strip()
            or not exact_parent({"permalink": permalink, "group_id": group, "post_id": post}, kind="post")):
        return False
    if proof["status"] == "admin_pending_verified" and urlsplit(permalink).path.rstrip("/") != f"/groups/{group}":
        return False
    return not any(row.get("group_id") == group and str(row.get("post_id")) == post for row in outcomes)


def record_publisher_reconciliation(checked, outcome):
    staged = checked.with_suffix(".tmp")
    staged.write_text(json.dumps(outcome, indent=2), encoding="utf-8")
    staged.replace(checked)
    return outcome


async def reconcile_saved_group_post():
    from facebook_native_publisher import FacebookCommunityGuard
    from local_inference_lock import InferenceBusy, inference_lock
    from playwright.async_api import Error as BrowserError
    from run_facebook_windows_review import BROWSER_LOCK, PROFILE, ROLES, RUNS, async_playwright, current_schedule, profile_checked

    if current_schedule("publisher") != "PAUSED":
        return None
    ledger = ROLES / "run-progress.json"
    state = json.loads(ledger.read_text(encoding="utf-8-sig"))
    intent, checked = due_publisher_reconciliation(state, RUNS, datetime.now(timezone.utc))
    if not intent:
        return None
    group, action = intent["group_id"], intent["action_id"]
    outcome = {"group_id": group, "action_id": action, "submissions": 0, "status": "saved_publisher_intent_needs_readback"}
    try:
        with (inference_lock(path=BROWSER_LOCK, wait_seconds=30, owner="facebook_publisher_reconciliation"),
              legacy_campaign_claim(ROLES, "publisher")):
            guard = FacebookCommunityGuard()
            lease = await asyncio.to_thread(guard.command, "begin")
            token = lease.get("token") if lease.get("acquired") else None
            if not token:
                return record_publisher_reconciliation(checked, {**outcome, "status": "publisher_reconciliation_role_busy"})
            try:
                claim = await asyncio.to_thread(guard.command, "claim", token, group)
                if not claim.get("owned"):
                    return record_publisher_reconciliation(checked, {**outcome, "status": "publisher_reconciliation_group_busy"})
                latest = json.loads(ledger.read_text(encoding="utf-8-sig"))
                prior = publisher_outcomes(latest)
                if (intent not in latest.get("in_progress_actions", ())
                        or any(row.get("reconciles_action_id") == action for row in prior)):
                    return {**outcome, "status": "publisher_reconciliation_already_settled"}
                proposal = {"group_id": group, "caption": intent["caption"], "photo": {"sha256": intent["photo_sha256"]}}
                async with asyncio.timeout(65), async_playwright() as playwright:
                    browser = await playwright.chromium.launch_persistent_context(
                        str(PROFILE), channel="chrome", headless=True, viewport={"width": 1440, "height": 900})
                    try:
                        page = browser.pages[0]
                        if await profile_checked(browser, page):
                            proof = await GroupPublisherBrowser(page, page, proposal).reload_and_reconcile(proposal)
                            if saved_publisher_proof_matches(intent, proof, prior):
                                status = proof["status"]
                                receipt = {**intent, **{key: proof[key] for key in ("status", "post_id", "permalink", "evidence_ref")},
                                           "verified_at": datetime.now(timezone.utc).isoformat(), "reconciles_action_id": action,
                                           "action_id": action + "-" + status}
                                collection = ("automated_action_receipts" if status == "published_verified"
                                              else "moderation_reconciliation_receipts")
                                if (await asyncio.to_thread(guard.append, token, collection, receipt)).get("saved"):
                                    outcome.update(status=status, post_id=receipt["post_id"], permalink=receipt["permalink"])
                    finally:
                        await browser.close()
            finally:
                await asyncio.to_thread(guard.command, "finish", token)
    except (InferenceBusy, LegacyCampaignBusy):
        outcome["status"] = "publisher_reconciliation_profile_busy"
    except (BrowserError, OSError, ValueError, RuntimeError, TimeoutError, subprocess.SubprocessError) as error:
        outcome["failure_type"] = type(error).__name__
    return record_publisher_reconciliation(checked, outcome)


async def send_current_group_proposal():
    from facebook_native_publisher import FacebookCommunityGuard, publish_owned_group
    from local_inference_lock import InferenceBusy, inference_lock
    from run_facebook_windows_review import (AUTOMATIONS, BROWSER_LOCK, PROFILE, ROLES, RUNS, async_playwright, current_schedule,
                                             profile_checked)

    path = RUNS / "local-publisher-caption-review.json"
    if not path.exists() or current_schedule("publisher") != "PAUSED":
        return {"status": "no_local_publisher_takeover", "submissions": 0}
    proposal = json.loads(path.read_text(encoding="utf-8"))
    now = datetime.now(timezone.utc)
    age = now - datetime.fromisoformat(proposal["reviewed_at"])
    if (not timedelta(0) <= age <= timedelta(minutes=8)
            or (not proposal.get("rule_quote") and not verified_silent_guidance(proposal.get("guidance_evidence")))
            or MARKER not in proposal.get("caption", "")):
        return {"status": "no_current_exact_reviewed_group_proposal", "submissions": 0}
    if proposal.get("rule_quote") == LOCAL_OWNER_RULE:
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
        with (inference_lock(path=BROWSER_LOCK, wait_seconds=24, owner="facebook_native_group_publisher"),
              legacy_campaign_claim(ROLES, "publisher")):
            async with asyncio.timeout(125), async_playwright() as p:
                browser = await p.chromium.launch_persistent_context(str(PROFILE), channel="chrome", headless=True,
                                                                      viewport={"width": 1440, "height": 900})
                try:
                    page = browser.pages[0]
                    if not await profile_checked(browser, page):
                        return {"status": "facebook_account_unverified", "submissions": 0}
                    transport = GroupPublisherBrowser(page, await browser.new_page(), proposal)

                    async def sole_owner():
                        return current_schedule("publisher") == "PAUSED" and not page.is_closed()

                    outcome = await publish_owned_group(FacebookCommunityGuard(), transport, proposal, sole_owner, RUNS)
                    outcome["group_id"] = proposal["group_id"]
                    if status := getattr(transport, "composer_status", None):
                        outcome["native_composer_status"] = status
                    return outcome
                finally:
                    await browser.close()

    try:
        outcome = await execute()
    except (InferenceBusy, LegacyCampaignBusy):
        outcome = {"status": "facebook_profile_busy", "submissions": 0, "group_id": proposal["group_id"]}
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
