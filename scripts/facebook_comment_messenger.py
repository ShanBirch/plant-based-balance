"""Verified comment-to-Messenger delivery using the sole native Messenger owner."""

import asyncio
from datetime import datetime, timezone
from hashlib import sha256
import re

from facebook_lead_intake import comment_route, personal_post_comment, profile_key

OPENER = "Hey, thanks for your comment about coaching. Happy to chat through what might fit for you. What would you like a hand with?"
ACKNOWLEDGEMENT = "Hey, thanks for your comment about coaching. Happy to chat through what might fit for you."
EMPTY_NOTICE = re.compile(r"^(?:No messages(?: yet)?|Start (?:a|the) conversation|Send (?:your|the) first message)[.!]?$", re.I)
BASIC_INTEREST = re.compile(
    r"^(?:(?:hi|hey)[, .]+)?(?:christmas|coaching|personal training|(?:i(?:'m| am) )?(?:interested|keen))[!.? 🎄]*$",
    re.I,
)
FRESH_COMMENT_WINDOW_SECONDS = 24 * 60 * 60


def choose_opener(text):
    return OPENER if BASIC_INTEREST.fullmatch(text.strip()) else ACKNOWLEDGEMENT


async def deliver_comment(guard, native, source):
    """Exactly one reservation, activation and saved delivery verification."""
    result = {"status": "not_started", "messages_sent": 0}
    owner = await asyncio.to_thread(guard.command, "acquire")
    if owner.get("acquired") is not True:
        return {**result, "status": "messenger_owner_busy"}
    token = owner["token"]
    reservation = None
    activated = False
    try:
        evidence = await native.review(source)
        if evidence.get("status") != "empty_thread_verified":
            return {**result, **evidence}
        payload = evidence["payload"]
        draft = choose_opener(evidence["text"])
        verified = await asyncio.to_thread(guard.dry_preflight, payload)
        if verified.get("hold") or verified.get("draft_review_only") is not True:
            return {**result, "status": "existing_messenger_guard_hold"}
        saved = await asyncio.to_thread(guard.command, "reserve", token=token,
                                        data={**payload, "final_text": draft})
        if saved.get("status") != "reserved" or saved.get("source_hash") != verified.get("source_hash"):
            return {**result, "status": "reservation_requires_reconciliation"}
        reservation = saved["id"]
        if not await native.prepare_composer(draft):
            return {**result, "status": "exact_composer_unavailable"}
        current = await native.review(source)
        if (current.get("status") != "empty_thread_verified"
                or current["payload"]["thread"] != payload["thread"]
                or current["payload"]["comment_source"]["text_sha256"] != payload["comment_source"]["text_sha256"]
                or not await native.same_composer_ready(draft)):
            return {**result, "status": "source_or_inbox_changed_before_activation"}
        activated = True
        claim = await asyncio.to_thread(guard.command, "activate", token=token,
                                        data={**current["payload"], "id": reservation, "final_text": draft})
        if claim != {"id": reservation, "activated": True, "one_native_send_only": True}:
            return {**result, "status": "activation_requires_reconciliation", "messages_sent": None}
        if not await native.same_composer_ready(draft):
            return {**result, "status": "activated_composer_changed", "messages_sent": None}
        await native.activate_once()
        proof = await native.reload_and_verify(draft)
        if (not proof or proof.get("native_reload_verified") is not True
                or proof.get("account") != payload["account"] or proof.get("recipient") != payload["recipient"]
                or proof.get("thread") != payload["thread"] or proof.get("final_text") != draft
                or not proof.get("outbound_id")):
            return {**result, "status": "native_delivery_requires_reconciliation", "messages_sent": None}
        confirmed = await asyncio.to_thread(guard.command, "confirm", token=token,
                                             data={**proof, "id": reservation})
        if confirmed != {"id": reservation, "confirmed": True}:
            return {**result, "status": "receipt_requires_reconciliation", "messages_sent": None}
        canonical = await asyncio.to_thread(guard.command, "receipt", token=token, data={"id": reservation})
        if (canonical.get("id") != reservation or canonical.get("status") != "confirmed"
                or canonical.get("outbound_id") != proof["outbound_id"]):
            return {**result, "status": "receipt_requires_reconciliation", "messages_sent": None}
        return {"status": "delivery_verified", "messages_sent": 1, "reservation_id": reservation,
                "outbound_id": proof["outbound_id"], "thread": proof["thread"], "recipient": proof["recipient"]}
    except (OSError, RuntimeError, ValueError, KeyError) as error:
        return {**result, "status": "messenger_opener_requires_recheck", "failure_type": type(error).__name__,
                "messages_sent": None if activated else 0}
    finally:
        try:
            if reservation and not activated and await native.proven_unsent():
                await asyncio.to_thread(guard.command, "cancel", token=token, data={
                    "id": reservation, "proven_not_sent": True,
                    "evidence_ref": source["permalink"], "reason": "source or exact composer needs fresh review",
                })
        finally:
            await asyncio.to_thread(guard.command, "release", token=token)


class CommentMessengerBrowser:
    """One owned Chrome context with separate source and Messenger tabs."""

    def __init__(self, comment_page, thread_page, account_cookie):
        self.comment_page = comment_page
        self.thread_page = thread_page
        self.account_cookie = account_cookie
        self.transport = None

    async def source_review(self, source):
        from run_facebook_public_reply_review import observe_source
        from run_facebook_windows_review import group_context

        row = personal_post_comment(source["permalink"]) if not source.get("group_id") else {
            "group_id": source["group_id"], "post_id": source["post_id"], "inbound_id": source["comment_id"],
            "parent_comment_id": source.get("parent_comment_id"),
            "source_link_to_reverify": source["permalink"],
        }
        if not row:
            return None
        observed = await observe_source(self.comment_page, row)
        evidence = observed.get("_private_evidence")
        if (not evidence or evidence.get("owned_post") is not True
                or profile_key(evidence["author"]) != profile_key(source["profile"])
                or comment_route(evidence["text"], owned_post=True, post_text=evidence["post_text"]) != "messenger"):
            return None
        native_age = evidence.get("freshest_age_seconds")
        if not isinstance(native_age, (int, float)) or not 0 <= native_age <= FRESH_COMMENT_WINDOW_SECONDS:
            return None
        if not source.get("group_id"):
            return evidence
        from run_windows_discovery_review import inspect_group

        group = source["group_id"]
        if not re.fullmatch(r"\d{1,70}", group):
            return None
        current = await asyncio.to_thread(group_context, "publisher", group)
        if (not current.get("recorded_group_title") or not current.get("existing_membership_review")
                or any(current.get(key) for key in ("existing_review_hold_present", "existing_pending_group_action",
                                                     "existing_moderation_pending"))):
            return None
        native = await inspect_group(self.comment_page,
                                     {"url": f"https://www.facebook.com/groups/{group}/",
                                      "title": current["recorded_group_title"]})
        lines = native.get("rule_lines") or []
        if (native.get("native_group_key") != group or native.get("membership_control") != "Joined"
                or native.get("rules_status") != "rules_text_for_review" or not lines
                or re.search(r"\b(?:dm|dms|private messages?|direct messages?|inbox|messenger|solicit\w*)\b",
                             " ".join(lines), re.I)):
            return None
        return evidence

    async def open_native_thread(self, source):
        from messenger_local_delivery import MessengerNativeDelivery
        from messenger_native_threads import conversation_profile_verified, native_route

        page = self.thread_page
        await page.goto(source["profile"], wait_until="domcontentloaded", timeout=12_000)
        if profile_key(page.url) != profile_key(source["profile"]):
            return "native_profile_alias_requires_review"
        main = page.get_by_role("main").filter(visible=True)
        controls = main.get_by_role("button", name="Message", exact=True).or_(
            main.get_by_role("link", name="Message", exact=True)).filter(visible=True)
        await controls.first.wait_for(timeout=6500)
        if await controls.count() != 1:
            return "unique_native_profile_message_control_required"
        await controls.click(timeout=5000)
        for _ in range(8):
            route = native_route(page.url)
            if route:
                break
            dialogs = page.get_by_role("dialog").filter(visible=True)
            if await dialogs.count() == 1:
                topic = dialogs.get_by_role("link", name=re.compile(r"^(?:Open|See|View) in Messenger$", re.I)).filter(visible=True)
                if await topic.count() == 1:
                    href = await topic.evaluate("link => link.href")
                    if native_route(href):
                        await page.goto(href, wait_until="domcontentloaded", timeout=10_000)
                        route = native_route(page.url)
                        break
            await page.wait_for_timeout(350)
        pin = page.get_by_text(re.compile(r"^(?:Enter your PIN|Restore your chat history)$", re.I)).filter(visible=True)
        if not route or not await conversation_profile_verified(page, source["profile"]) or await pin.count():
            return "exact_messenger_thread_requires_operator"
        action = {"thread": "https://www.facebook.com" + route, "recipient": source["profile"]}
        self.transport = MessengerNativeDelivery(page, route, action, pin, account_cookie=self.account_cookie)
        return None

    async def review(self, source):
        from messenger_native_threads import conversation_profile_verified

        evidence = await self.source_review(source)
        if not evidence:
            return {"status": "comment_source_needs_current_exact_review"}
        if self.transport is None:
            issue = await self.open_native_thread(source)
            if issue:
                return {"status": issue}
        native = self.transport
        if not await native.exact_surface() or not await conversation_profile_verified(self.thread_page, source["profile"]):
            return {"status": "messenger_identity_or_account_changed"}
        page = self.thread_page
        log = page.get_by_role("log").filter(visible=True)
        exact_thread = {"thread": native.action["thread"], "recipient": native.action["recipient"]}
        if await log.count() != 1:
            return {"status": "messenger_history_surface_unverified", **exact_thread}
        if await log.locator('[role=article],[data-message-id]').count():
            return {"status": "existing_messenger_history_requires_operator", **exact_thread,
                    "verified_coaching_comment": True, "current_comment_text": evidence["text"]}
        if (await log.get_by_text(EMPTY_NOTICE).filter(visible=True).count() != 1
                or await page.get_by_role("progressbar").filter(visible=True).count()):
            return {"status": "messenger_empty_history_unverified", **exact_thread}
        now = datetime.now(timezone.utc).isoformat()
        comment = {"id": source["comment_id"], "post_id": source["post_id"], "group_id": source.get("group_id"),
                   "permalink": source["permalink"], "author": evidence["author"],
                   "text_sha256": sha256(evidence["text"].encode("utf-8")).hexdigest(), "verified_at": now,
                   "own_post_verified": True, "public_route": "messenger", "group_private_contact_clear": True}
        payload = {**exact_thread, "account": "shazbirch", "source_id": "facebook:" + source["source"],
                   "reviewed_at": now, "evidence_ref": source["permalink"], "folder": "comment_entry",
                   "inbound": [], "preceding_outbound": None, "comment_source": comment, "empty_thread_verified": True,
                   "identity_verified": True, "history_reviewed": True, "holds_checked": True, "business_enquiry": True}
        return {"status": "empty_thread_verified", "payload": payload, "text": evidence["text"]}

    async def prepare_composer(self, text):
        return await self.transport.prepare_composer(text)

    async def same_composer_ready(self, text):
        return await self.transport.same_composer_ready(text)

    async def proven_unsent(self):
        return self.transport is None or await self.transport.proven_unsent()

    async def activate_once(self):
        return await self.transport.activate_once()

    async def reload_and_verify(self, text):
        return await self.transport.reload_and_verify(text)
