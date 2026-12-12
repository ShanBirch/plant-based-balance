"""Native adapter for routine, exact group replies already reviewed by Gemma."""

from datetime import datetime, timedelta, timezone
from hashlib import sha256
import re
from urllib.parse import parse_qs, urlsplit

from facebook_lead_intake import comment_route
from facebook_campaign_ownership import LegacyCampaignBusy, legacy_campaign_claim


class RoutineGroupReply:
    def __init__(self, review_page, page, reviewed):
        self.review_page = review_page
        self.page = page
        self.binding = reviewed["binding"]
        self.guard_checked_rules = False
        self.text = None
        self.clicked = False

    async def review(self):
        from run_facebook_public_reply_review import exact_reply_still_reviewable, observe_source
        from run_facebook_windows_review import group_context
        from run_windows_discovery_review import inspect_group

        binding = self.binding
        group = binding["group_id"]
        if binding["parent_comment_id"] is not None or not exact_reply_still_reviewable(binding):
            return None
        if not self.guard_checked_rules:
            context = group_context("publisher", group)
            title = context.get("recorded_group_title")
            if not title or any(context.get(key) for key in ("existing_review_hold_present", "existing_moderation_pending")):
                return None
            native = await inspect_group(self.review_page, {"url": f"https://www.facebook.com/groups/{group}/", "title": title})
            if (native.get("native_group_key") != group or native.get("membership_control") != "Joined"
                    or native.get("rules_status") != "rules_text_for_review" or not native.get("rule_lines")
                    or re.search(r"\b(?:comments?|repl(?:y|ies))\b", " ".join(native["rule_lines"]), re.I)):
                return None
            self.guard_checked_rules = True
        found = await observe_source(self.review_page, binding)
        evidence = found.get("_private_evidence")
        if (not evidence or evidence["author"] != binding["native_author_url"]
                or sha256(evidence["text"].encode("utf-8")).hexdigest() != binding["native_inbound_sha256"]
                or comment_route(evidence["text"], owned_post=True, post_text=evidence.get("post_text", "")) != "public_review"
                or not isinstance(evidence.get("freshest_age_seconds"), (int, float))
                or not 0 <= evidence["freshest_age_seconds"] <= 24 * 60 * 60):
            return None
        exact = self.review_page.locator(f'[data-balance-exact-inbound="{binding["inbound_id"]}"]').filter(visible=True)
        if await exact.count() != 1 or not await exact.evaluate(r"""article => {
            const parent = article.parentElement;
            if (!parent) return false;
            const controls = [...parent.querySelectorAll('button,[role=button],a')]
                .filter(e => e.getClientRects().length);
            return !parent.querySelector('[role=article][aria-label^="Reply by"]') &&
                !controls.some(e => /\b(?:view|show|see|hide)\b.*\b(?:reply|replies)\b/i.test(
                    (e.getAttribute('aria-label') || e.innerText || '').trim()));
        }"""):
            return None
        return {**binding, "native_parent_and_inbound_verified": True, "current_group_policy_allows_reply": True,
                "source_has_no_later_answer": True, "independent_holds_clear": True,
                "existing_intent_clear": True, "pacing_clear": True}

    def article(self):
        return self.page.locator(f'[data-balance-exact-inbound="{self.binding["inbound_id"]}"]').filter(visible=True)

    def area(self):
        return self.article().locator("..")

    def editor(self):
        return self.area().locator('[contenteditable=true][role=textbox]').filter(visible=True)

    def button(self):
        return self.area().get_by_role("button", name=re.compile(r"^(?:Post reply|Send reply|Comment)$", re.I)).filter(visible=True)

    async def prepare(self, binding, text):
        from run_facebook_public_reply_review import observe_source

        current = await observe_source(self.page, binding)
        evidence = current.get("_private_evidence")
        if not evidence or evidence["author"] != binding["native_author_url"] or (
                sha256(evidence["text"].encode("utf-8")).hexdigest() != binding["native_inbound_sha256"]):
            return False
        button = self.article().get_by_role("button", name="Reply", exact=True).filter(visible=True)
        if await self.article().count() != 1 or await button.count() != 1 or await self.editor().count():
            return False
        await button.click(timeout=3200)
        await self.editor().first.wait_for(timeout=4500)
        if await self.editor().count() != 1 or (await self.editor().inner_text()).strip():
            return False
        await self.editor().fill(text, timeout=3500)
        self.text = text
        return await self.same_composer_ready(binding, text)

    async def same_composer_ready(self, binding, text):
        if self.clicked or text != self.text or binding != self.binding or await self.article().count() != 1:
            return False
        editor, button = self.editor(), self.button()
        return (await editor.count() == 1 and await editor.inner_text() == text
                and await button.count() == 1 and await button.is_enabled())

    async def activate_once(self):
        if not await self.same_composer_ready(self.binding, self.text):
            raise RuntimeError("Public reply composer changed.")
        self.clicked = True
        await self.button().click(timeout=3000)

    async def reload_and_verify(self, binding, draft):
        from run_facebook_public_reply_review import observe_source, expand_exact_parent_replies

        # Reopen the exact inbound, then expand its replies if Facebook collapsed them.
        await observe_source(self.page, binding)
        group_path = "/groups/" + binding["group_id"]
        target = {"groupPath": group_path, "postsPath": group_path + "/posts/" + binding["post_id"],
                  "permalinkPath": group_path + "/permalink/" + binding["post_id"], "postId": binding["post_id"],
                  "parentId": binding["inbound_id"]}
        await expand_exact_parent_replies(self.page, target)
        articles = self.page.locator('[role=article][aria-label="Comment by Shannon Birch"],'
                                     '[role=article][aria-label="Reply by Shannon Birch"]').filter(visible=True)
        links = await articles.evaluate_all(r"""(rows, text) => rows.flatMap(row => {
            const own = [...row.querySelectorAll('a[href]')].some(a => {
                const u = new URL(a.href);
                return u.origin === location.origin && u.pathname.replace(/\/$/, '') === '/shazbirch';
            });
            if (!own || ![...row.querySelectorAll('div[dir=auto]')].some(n => n.innerText.trim() === text)) return [];
            return [...row.querySelectorAll('a[href*="reply_comment_id="]')].filter(a => a.closest('[role=article]') === row)
                .map(a => a.href);
        })""", draft)
        exact = {}
        for url in links:
            query = parse_qs(urlsplit(url).query)
            reply = query.get("reply_comment_id", [])
            if query.get("comment_id") == [binding["inbound_id"]] and len(reply) == 1:
                exact[reply[0]] = url
        if len(exact) != 1:
            return None
        outbound, url = next(iter(exact.items()))
        return {**binding, "comment_id": outbound, "permalink": url, "native_reply_to_id": binding["inbound_id"],
                "account": "shazbirch", "caption": draft, "native_reload_verified": True, "evidence_ref": url}


async def send_latest_gemma_reply():
    import asyncio
    import json

    from facebook_native_public_reply import reply_owned_comment
    from facebook_native_publisher import FacebookCommunityGuard
    from local_inference_lock import InferenceBusy, inference_lock
    from run_facebook_public_reply_review import BROWSER_LOCK, PROFILE, REPORT, ROLES, async_playwright, current_schedule, profile_checked

    if current_schedule("replies") != "PAUSED":
        return {"status": "another_public_reply_owner_is_enabled", "comments_submitted": 0}
    now = datetime.now(timezone.utc)
    candidates = sorted(REPORT.parent.glob("*.public-reply-draft.json"), key=lambda path: path.stat().st_mtime, reverse=True)
    for path in candidates[:8]:
        reviewed = json.loads(path.read_text(encoding="utf-8"))
        age = now - datetime.fromisoformat(reviewed["reviewed_at"])
        if age < timedelta(0) or age > timedelta(minutes=35) or reviewed["binding"]["parent_comment_id"]:
            continue
        if not re.fullmatch(r"\d{5,30}", reviewed["binding"]["inbound_id"]):
            continue
        try:
            async with asyncio.timeout(95):
                with (inference_lock(path=BROWSER_LOCK, wait_seconds=5, owner="facebook_native_public_reply"),
                      legacy_campaign_claim(ROLES, "replies")):
                    async with async_playwright() as p:
                        browser = await p.chromium.launch_persistent_context(str(PROFILE), channel="chrome", headless=True)
                        try:
                            page = browser.pages[0]
                            if not await profile_checked(browser, page):
                                return {"status": "facebook_account_unverified", "comments_submitted": 0}
                            transport = RoutineGroupReply(page, await browser.new_page(), reviewed)

                            async def sole_owner():
                                return current_schedule("replies") == "PAUSED" and not page.is_closed()

                            return await reply_owned_comment(FacebookCommunityGuard(role="replies"), transport,
                                                             reviewed, sole_owner, REPORT.parent)
                        finally:
                            await browser.close()
        except (InferenceBusy, LegacyCampaignBusy):
            return {"status": "facebook_profile_busy", "comments_submitted": 0}
    return {"status": "no_fresh_exact_routine_gemma_draft", "comments_submitted": 0}
