import csv
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sqlite3
import sys
import tempfile
import time
import unittest
from unittest.mock import AsyncMock, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from facebook_community_join import discovery_rotation, membership_region, scoped_membership_controls, truthful_answer, update_membership
from facebook_community_support import ROTATION, next_group, support_group_held, supported_source
from facebook_group_publisher import LOCAL_OWNER_RULE, group_offer_route


class CommunityCampaignTest(unittest.TestCase):
    def test_join_eligibility_and_exact_known_answers(self):
        self.assertEqual(membership_region("Gold Coast Community", ["Welcome to the group"]), "Gold Coast")
        self.assertIsNone(membership_region("Gold Coast Community", ["Residents only please"]))
        self.assertIsNone(membership_region("Small business", ["Welcome"]))
        self.assertIsNone(membership_region("Gold Coast Networking Women Only", ["Welcome"]))
        self.assertEqual(membership_region(
            "Currumbin Creek - Currumbin Waters Residents Community Group Official",
            ["Be kind and courteous", "We're all in this together to create a welcoming environment."],
        ), "Currumbin")
        self.assertIsNone(membership_region(
            "Currumbin Waters Residents Community",
            ["Only residents of Currumbin Waters may join."],
        ))
        self.assertEqual(membership_region(
            "Currumbin Waters Residents Community",
            ["Membership is limited to residents of Currumbin Waters and surrounding suburbs."],
        ), "Currumbin")
        self.assertEqual(membership_region("Brisbane Neighbourhood Community", ["Welcome"]), "Brisbane")
        self.assertEqual(membership_region("Paradise Point and Gold Coast Community",
            ["To post as a business you must have an ABN registered with admins."]), "Gold Coast")
        self.assertIsNone(membership_region("Gold Coast Community",
            ["To join this group you must have an ABN."]))
        self.assertEqual(membership_region("Brisbane Business Networking", ["Open to all Australian businesses"]),
                         "Brisbane")
        self.assertEqual(truthful_answer("What city do you live in?"), "Gold Coast, Queensland")
        self.assertEqual(truthful_answer("What suburb do you live in?"), "Tugun, Gold Coast, Queensland")
        self.assertIsNone(truthful_answer("What is your home address?"))
        self.assertIsNone(truthful_answer("Which street in Nerang do you live on?"))

    def test_discovery_advances_after_the_last_exact_attempt(self):
        rows = [{"native_group_key": str(key)} for key in (10000, 10001, 10002)]
        self.assertEqual(discovery_rotation(rows, "local-native:10001"), [rows[2], rows[0], rows[1]])

    def test_membership_state_requires_the_original_group_and_role_claims(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            ledger = root / "facebook-group-memberships.csv"
            ledger.write_text("Group,Region,Facebook URL,Membership status,Batch,Posting notes,Last checked (Brisbane date)\n",
                              encoding="utf-8")
            with closing(sqlite3.connect(root / "community-role-claims.sqlite3")) as db, db:
                db.execute("CREATE TABLE claims(scope TEXT PRIMARY KEY, role TEXT, token TEXT, deadline REAL)")
                db.executemany("INSERT INTO claims VALUES(?,?,?,?)", [
                    ("discovery", "discovery", "test-owner", time.time() + 120),
                    ("group:55777", "discovery", "test-owner", time.time() + 120),
                ])
            candidate = {"title": "Gold Coast Test Community", "region": "Gold Coast"}
            with self.assertRaises(RuntimeError):
                update_membership(root, "55777", "wrong-owner", candidate, "joined", "fixture")
            self.assertTrue(update_membership(root, "55777", "test-owner", candidate, "request_pending", "fixture"))
            self.assertTrue(update_membership(root, "55777", "test-owner", candidate, "joined", "fixture-joined"))
            self.assertFalse(update_membership(root, "55777", "test-owner", candidate, "joined", "duplicate"))
            with ledger.open(encoding="utf-8-sig", newline="") as stream:
                rows = list(csv.DictReader(stream))
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["Membership status"], "Joined")

    def test_publisher_keeps_promotion_permission_and_cta_separate(self):
        sunday = datetime(2026, 12, 13, 10, tzinfo=timezone(timedelta(hours=10)))
        rules = [LOCAL_OWNER_RULE, "No Messenger links or inbox requests"]
        self.assertFalse(group_offer_route("Gold Coast Business", rules, LOCAL_OWNER_RULE, sunday)["messenger_cta"])
        self.assertIsNotNone(group_offer_route("Brisbane", rules, LOCAL_OWNER_RULE, sunday))
        day = "Members may promote local products on Fridays only"
        self.assertIsNone(group_offer_route("Australia", [day], day, sunday))
        allowed = "Members can promote their businesses on Sundays only"
        self.assertTrue(group_offer_route("Australia", [allowed], allowed, sunday)["messenger_cta"])
        ordinary = "Businesses may advertise their services"
        self.assertIsNotNone(group_offer_route("Currumbin Waters Community", [ordinary], ordinary, sunday))
        outside = "Local businesses and nearby businesses are welcome to advertise"
        self.assertIsNotNone(group_offer_route("Currumbin Waters Community", [outside], outside, sunday))
        restricted = "Only local resident businesses may advertise"
        self.assertIsNone(group_offer_route("Currumbin Waters Community", [restricted], restricted, sunday))

    def test_support_keeps_campaign_rotation_and_respects_moderation_and_prior_sources(self):
        self.assertEqual(next_group("archived"), ROTATION[0])
        self.assertEqual(next_group({"ignored": ROTATION[2]}), ROTATION[0])
        self.assertEqual(next_group(ROTATION[2]), ROTATION[2])
        self.assertFalse(support_group_held({"followup_hold": {"reason": "Pacing after verified publication"}}))
        self.assertTrue(support_group_held({"followup_hold": {"reason": "New participant review pending"}}))
        current = {"post_id": "10", "author_id": "20"}
        self.assertFalse(supported_source({"public_comment_receipts": [{"post_id": "10"}]}, {}, current))
        self.assertFalse(supported_source({"in_progress_actions": [
            {"author_id": "20", "status": "activation_intent", "action_id": "uncertain"},
        ]}, {}, current))
        self.assertTrue(supported_source({}, {}, current))


class MembershipHeaderTest(unittest.IsolatedAsyncioTestCase):
    async def test_joined_header_ignores_join_buttons_from_related_groups(self):
        heading = Mock()
        title_region = Mock()
        group_header = Mock()
        related_groups = Mock()
        heading.locator.return_value = title_region
        title_region.locator.return_value = group_header
        group_header.locator.return_value = related_groups

        def button(role, *, name, present):
            locator = Mock(count=AsyncMock(return_value=int(name.pattern == present)))
            locator.filter.return_value = locator
            return locator

        title_region.get_by_role.side_effect = lambda role, **kw: button(role, **kw, present=None)
        group_header.get_by_role.side_effect = lambda role, **kw: button(role, **kw, present="^Joined$")
        result = await scoped_membership_controls(heading)
        self.assertEqual(await result["Joined"].count(), 1)
        self.assertEqual(await result["Join group"].count(), 0)
        related_groups.get_by_role.assert_not_called()


if __name__ == "__main__":
    unittest.main()
