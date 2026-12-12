import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from facebook_comment_messenger import deliver_comment
from facebook_inbound_source import build_facebook_inbound
from run_facebook_lead_worker import identify_batch, reviewed_qualification_text


class CommentDeliveryTest(unittest.IsolatedAsyncioTestCase):
    def exact_native(self):
        source = {"source": "comment:12345", "permalink": "fixture-comment"}
        payload = {"thread": "fixture-thread", "recipient": "fixture-profile", "account": "shazbirch",
                   "comment_source": {"text_sha256": "fixture-source"}}
        history = {"status": "empty_thread_verified", "payload": payload, "text": "Christmas"}
        native = Mock(review=AsyncMock(return_value=history), prepare_composer=AsyncMock(return_value=True),
                      same_composer_ready=AsyncMock(return_value=True), activate_once=AsyncMock(),
                      proven_unsent=AsyncMock(return_value=True))

        async def reload(text):
            result = {**payload, "final_text": text, "outbound_id": "fixture-outbound", "native_reload_verified": True}
            return result

        native.reload_and_verify = AsyncMock(side_effect=reload)
        return source, history, native

    def exact_guard(self):
        replies = {
            "acquire": {"acquired": True, "token": "fixture-owner"},
            "reserve": {"status": "reserved", "id": "fixture-reservation", "source_hash": "fixture-hash"},
            "activate": {"id": "fixture-reservation", "activated": True, "one_native_send_only": True},
            "confirm": {"id": "fixture-reservation", "confirmed": True},
            "receipt": {"id": "fixture-reservation", "status": "confirmed", "outbound_id": "fixture-outbound"},
            "release": {"released": True},
            "cancel": {"cancelled": True},
        }
        return Mock(command=Mock(side_effect=lambda operation, **kwargs: replies[operation]),
                    dry_preflight=Mock(return_value={"draft_review_only": True, "source_hash": "fixture-hash"}))

    async def test_exact_comment_reaches_single_native_click_and_canonical_readback(self):
        source, _, native = self.exact_native()
        guard = self.exact_guard()
        result = await deliver_comment(guard, native, source)
        self.assertEqual(result["messages_sent"], 1)
        native.activate_once.assert_awaited_once()
        self.assertEqual([call.args[0] for call in guard.command.call_args_list],
                         ["acquire", "reserve", "activate", "confirm", "receipt", "release"])

    async def test_inbound_appearing_before_activation_suppresses_comment_opener(self):
        source, history, native = self.exact_native()
        native.review.side_effect = [history, {"status": "existing_messenger_history_requires_operator"}]
        guard = self.exact_guard()
        self.assertEqual((await deliver_comment(guard, native, source))["messages_sent"], 0)
        native.activate_once.assert_not_awaited()
        self.assertEqual([call.args[0] for call in guard.command.call_args_list],
                         ["acquire", "reserve", "cancel", "release"])

    async def test_unknown_native_delivery_stays_activated_without_retry_or_cancel(self):
        source, _, native = self.exact_native()
        native.reload_and_verify.side_effect = None
        native.reload_and_verify.return_value = None
        guard = self.exact_guard()
        self.assertIsNone((await deliver_comment(guard, native, source))["messages_sent"])
        native.activate_once.assert_awaited_once()
        self.assertEqual([call.args[0] for call in guard.command.call_args_list],
                         ["acquire", "reserve", "activate", "release"])


class LeadWakeTest(unittest.TestCase):
    def test_idle_queue_and_unsettled_deliveries_do_not_wake_codex(self):
        now = datetime.now(timezone.utc)
        self.assertEqual(identify_batch([], {}, now), [])
        leads = [{"sources": [{"source": "comment:1"}]}]
        self.assertEqual(identify_batch(leads, {"comment:1": ("native_reconciliation", now, 1)}, now), [])
        self.assertEqual(len(identify_batch(leads, {}, now)), 1)

    def test_real_beginning_proof_or_exact_continuation_is_required(self):
        now = datetime.now(timezone.utc)
        action = {"recipient": "fixture", "thread": "fixture", "folder": "Chats"}
        inbound = {"id": "in", "direction": "in", "text": "Do you offer coaching?",
                   "time": (now - timedelta(minutes=10)).isoformat()}
        self.assertIsNone(build_facebook_inbound([inbound], action, True, now.isoformat()))
        first = build_facebook_inbound([inbound], {**action, "allow_first_coaching_inbound": True}, True, now.isoformat())
        self.assertEqual(first["source_id"], "in")
        self.assertIsNone(first["preceding_outbound"])
        paired = {**action, "allow_first_coaching_inbound": True, "verified_coaching_comment": True}
        self.assertIsNotNone(build_facebook_inbound([{**inbound, "text": "Hey"}], paired, True, now.isoformat()))
        self.assertIsNone(build_facebook_inbound([{**inbound, "text": "No thanks"}], paired, True, now.isoformat()))
        outbound = {"id": "out", "direction": "out", "text": "When would you like to get started?"}
        continuation = {**inbound, "text": "Next month"}
        next_turn = build_facebook_inbound([outbound, continuation],
            {**action, "outbound_id": "out", "final_text": outbound["text"]}, True, now.isoformat())
        self.assertEqual(next_turn["source_id"], "in")

    def test_call_offer_requires_answer_about_start_timing(self):
        response = {"decision": "call_offer"}
        current = {"preceding_outbound": {"text": "When would you like to get started?"},
                   "inbound": [{"text": "Next week would work"}]}
        self.assertIn("quick call", reviewed_qualification_text(response, current))
        current["inbound"][0]["text"] = "Maybe next week, not sure"
        self.assertEqual(reviewed_qualification_text(response, current), "")
        current["inbound"][0]["text"] = "Next week"
        current["preceding_outbound"]["text"] = "What shifts are you working?"
        self.assertEqual(reviewed_qualification_text(response, current), "")


if __name__ == "__main__":
    unittest.main()
