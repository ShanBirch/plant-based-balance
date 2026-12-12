import json
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from facebook_lead_intake import (
    bind_verified_thread, comment_route, pending_leads, personal_post_comment,
    queue_comment, queue_messenger, settle_source,
)


class FacebookLeadIntakeTests(unittest.TestCase):
    def test_coaching_interest_and_exact_keyword_are_private_only(self):
        self.assertEqual(comment_route("Do you offer online coaching?", owned_post=True), "messenger")
        self.assertEqual(comment_route("I'm interested", owned_post=True, post_text="Online coaching"), "messenger")
        self.assertEqual(comment_route("CHRISTMAS 🎄", owned_post=True,
                                       post_text="Comment “Christmas” for info"), "messenger")
        self.assertEqual(comment_route("Christmas", owned_post=True,
                                       post_text="Happy Christmas everyone"), "context_review")
        self.assertEqual(comment_route("Christmas", owned_post=True,
                                       post_text="Message me CHRISTMAS"), "context_review")
        self.assertEqual(comment_route("Do you offer coaching?", owned_post=False), "context_review")
        self.assertEqual(comment_route("No thanks, don't DM me about coaching", owned_post=True), "hold")
        self.assertEqual(comment_route("Where was this photo taken?", owned_post=True), "public_review")

    def test_exact_personal_notification_links(self):
        url = "https://www.facebook.com/shazbirch/posts/pfbidAb1?comment_id=22&reply_comment_id=33&notif_id=44"
        source = personal_post_comment(url)
        self.assertEqual(source["inbound_id"], "33")
        self.assertEqual(source["parent_comment_id"], "22")
        self.assertNotIn("notif_id", source["source_link_to_reverify"])
        self.assertIsNone(personal_post_comment(url.replace("shazbirch", "other-person")))
        self.assertIsNone(personal_post_comment(url.replace("www.facebook.com", "example.org")))
        self.assertIsNone(personal_post_comment(url + "&comment_id=99"))

    def test_both_entry_paths_join_only_after_verified_identity(self):
        with tempfile.TemporaryDirectory() as temp:
            queue = Path(temp) / "queue.sqlite3"
            comment = personal_post_comment("https://www.facebook.com/shazbirch/posts/101?comment_id=22")
            author = "https://www.facebook.com/people/Example-Person/123/"
            message = {"native_thread_route_id": "456", "native_preview_sha256": "3" * 64}
            self.assertTrue(queue_comment(queue, comment, author))
            self.assertFalse(queue_comment(queue, comment, author))
            self.assertTrue(queue_messenger(queue, message, "You may know"))
            self.assertFalse(queue_messenger(queue, message, "Chats"))
            self.assertEqual(len(pending_leads(queue)), 2)
            thread = "https://www.facebook.com/messages/e2ee/t/456"
            bind_verified_thread(queue, thread, "https://www.facebook.com/profile.php?id=123")
            leads = pending_leads(queue)
            self.assertEqual(len(leads), 1)
            self.assertEqual([row["kind"] for row in leads[0]["sources"]], ["messenger", "comment"])
            self.assertFalse(leads[0]["action_authorized"])
            with self.assertRaises(ValueError):
                bind_verified_thread(queue, thread, "https://www.facebook.com/profile.php?id=999")
            self.assertTrue(settle_source(queue, "comment:22", "continued"))
            self.assertFalse(settle_source(queue, "comment:22", "opened"))
            self.assertFalse(queue_comment(queue, comment, author))
            self.assertEqual([row["kind"] for row in pending_leads(queue)[0]["sources"]], ["messenger"])

    def test_exact_historical_opener_is_not_requeued(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            comment = personal_post_comment("https://www.facebook.com/shazbirch/posts/101?comment_id=22")
            author = "https://www.facebook.com/profile.php?id=123"
            receipt = root / "manual-fixture-22.json"
            receipt.write_text(json.dumps({"status": "verified_sent", "account": "shazbirch",
                                           "recipient": author, "source": comment["source_link_to_reverify"]}),
                               encoding="utf-8")
            self.assertFalse(queue_comment(root / "queue.sqlite3", comment, author, receipts=root))
            self.assertTrue(queue_comment(root / "queue.sqlite3", comment,
                                          "https://www.facebook.com/profile.php?id=456", receipts=root))

    def test_migrates_existing_numeric_profile_alias_without_losing_queued_source(self):
        with tempfile.TemporaryDirectory() as temp:
            queue = Path(temp) / "queue.sqlite3"
            thread = "https://www.facebook.com/messages/e2ee/t/456"
            bind_verified_thread(queue, thread, "https://www.facebook.com/profile.php?id=123")
            row = personal_post_comment("https://www.facebook.com/shazbirch/posts/101?comment_id=22")
            queue_comment(queue, row, "https://www.facebook.com/123")
            with closing(sqlite3.connect(queue)) as db, db:
                db.execute("UPDATE verified_thread SET person = 'handle:123'")
                db.execute("UPDATE intake SET identity = 'handle:123'")
            bind_verified_thread(queue, thread, "https://www.facebook.com/123")
            self.assertEqual(pending_leads(queue)[0]["lead_key"], "id:123")


if __name__ == "__main__":
    unittest.main()
