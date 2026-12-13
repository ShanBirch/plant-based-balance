import csv
from contextlib import closing
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import time
import unittest
from unittest.mock import AsyncMock, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from facebook_community_join import (discovery_rotation, membership_region, pending_approval_queue,
                                     recheck_approval, scoped_membership_controls, truthful_answer, update_membership)
from facebook_community_support import (ROTATION, equivalent_support_title, next_group, support_group_held,
                                       support_rules_verified, supported_source)
from facebook_group_publisher import (LOCAL_OWNER_RULE, due_publisher_reconciliation, group_offer_route,
                                      retryable_group_proposal)
from facebook_publisher_guidance import (calendar_has_explicit_constraints, calendar_next_window,
                                         checkpoint_for_review, native_about_route_key, publisher_candidate_order,
                                         publisher_review_plan, resume_publisher_scan, verified_silent_guidance)


class CommunityCampaignTest(unittest.TestCase):
    def test_support_title_spacing_preserves_all_name_components(self):
        saved = "Currumbin-Tugun-Palm Beach-Elanora Non Conformist Community Page"
        self.assertTrue(equivalent_support_title(saved, "Currumbin-Tugun-Palm Beach -Elanora Non Conformist Community Page"))
        self.assertFalse(equivalent_support_title(saved, "Currumbin-Tugun-Palm Beach-Elanora Residents Only"))
        self.assertFalse(equivalent_support_title(saved, "Currumbin-Tugun-Elanora Non Conformist Community Page"))

    def test_support_requires_complete_native_checks_when_the_rules_section_is_absent(self):
        native = {"rules_status": "rules_section_not_rendered"}
        guidance = {"formal_status": "rules_section_not_rendered", "formal_lines": [],
                    "about_status": "native_about_description_absent_verified", "about_lines": [],
                    "featured_status": "native_featured_not_offered", "featured_lines": []}
        self.assertTrue(support_rules_verified(native, guidance))
        self.assertFalse(support_rules_verified(native, {**guidance, "featured_status": "featured_end_unverified"}))
        self.assertFalse(support_rules_verified({**native, "rules_status": "about_or_rules_timeout"}, guidance))
        self.assertFalse(support_rules_verified({"rules_status": "rules_text_for_review",
                                                 "rule_lines": ["No new comments."]}))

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

    async def test_pending_request_promotes_same_csv_only_after_native_joined_readback(self):
        from unittest.mock import patch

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

            def shared_inventory():
                with ledger.open(encoding="utf-8-sig", newline="") as stream:
                    return list(csv.DictReader(stream))

            def publisher_inventory():
                rows = [{"group_id": row["Facebook URL"].rstrip("/").rsplit("/", 1)[1]}
                        for row in shared_inventory() if row["Membership status"] == "Joined"]
                return publisher_candidate_order({"all_inventory_review_groups": rows}, {})

            identity = {"title": "Gold Coast Test Community", "region": "Gold Coast"}
            self.assertTrue(update_membership(root, "55777", "test-owner", identity, "request_pending", "request"))
            self.assertEqual(publisher_inventory(), [])
            now = datetime.now(timezone.utc)
            request = {"group_id": "55777", "action_kind": "group_membership", "status": "request_pending",
                       "action_id": "request", "reconciles_action_id": "original",
                       "verified_at": (now - timedelta(hours=3)).isoformat()}
            backlog = pending_approval_queue([request], shared_inventory(), now)
            self.assertEqual(len(backlog), 1)
            self.assertEqual(pending_approval_queue([{**request, "verified_at": now.isoformat()}],
                                                    shared_inventory(), now), [])
            guard = Mock()
            guard.command.return_value = {"owned": True}
            guard.append.return_value = {"saved": True}
            controls = {"Joined": Mock(count=AsyncMock(return_value=0)),
                        "Cancel request": Mock(count=AsyncMock(return_value=1))}
            with patch("facebook_community_join.native_join_controls", AsyncMock(return_value=controls)):
                result = await recheck_approval(None, guard, "test-owner", root, backlog[0], [request])
            self.assertEqual(result["status"], "native_request_still_pending")
            self.assertEqual(publisher_inventory(), [])
            controls["Joined"].count.return_value = 1
            controls["Cancel request"].count.return_value = 0
            with patch("facebook_community_join.native_join_controls", AsyncMock(return_value=controls)):
                result = await recheck_approval(None, guard, "test-owner", root, backlog[0], [request])
            self.assertEqual(result["status"], "pending_approval_promoted_to_joined")
            self.assertEqual(publisher_inventory(), [{"group_id": "55777"}])
            self.assertEqual(pending_approval_queue([request], shared_inventory(), now), [])
            self.assertEqual(guard.append.call_args.args[-1]["request_receipt_id"], "request")


class PublisherCoverageTest(unittest.TestCase):
    def test_publisher_parks_historical_holds_before_budgeting_repeat_and_first_post_slots(self):
        now = datetime(2026, 12, 13, 2, tzinfo=timezone.utc)
        ids = [str(group) for group in range(100000, 100142)]
        ordered = [{"group_id": group} for group in ids]
        titles = {group: f"Group {group}" for group in ids}
        held = {group: {"reason": "Native rule requires residents only."} for group in ids[:22]}
        held[ids[22]] = {"reason": "Pacing deferral after verified 25 Nov business post in quiet group.",
                         "recheck_at": (now - timedelta(days=1)).isoformat()}
        held[ids[23]] = {"reason": "Only a route hold can change with native evidence.",
                         "recheck_at": (now + timedelta(days=1)).isoformat()}
        calendar = {ids[24]: [{"Next eligible Brisbane date/window": "2026-12-14 08:00–12:00"}],
                    ids[25]: [{"Frequency": "One business post per week"}]}
        past = now - timedelta(days=2)
        published = {group: past for group in ids[22:27]}
        state = {"next_work": {"weekly_followup_20261130": {"holds": held}},
                 "moderation_pending_group_ids": [ids[27]]}
        live, queued, count = publisher_review_plan(ordered, state, titles, calendar, published, now, {ids[28]})
        self.assertEqual([row["group_id"] for row in live[:3]], [ids[22], ids[29], ids[26]])
        self.assertEqual(count["held"], 23)
        self.assertEqual(count["window_deferred"], 2)
        self.assertEqual(len(queued), 22)
        self.assertIn("requires residents", queued[0]["hold_reason"])
        self.assertFalse(set(ids[:22]) & {row["group_id"] for row in live})
        first_seen = []
        remaining = live
        for _ in range(6):
            batch, _, _ = publisher_review_plan(remaining, state, titles, calendar, published, now)
            first_seen.append(batch[1]["group_id"])
            remaining = [row for row in remaining if row["group_id"] != batch[1]["group_id"]]
        self.assertEqual(first_seen, ids[29:35])

    def test_publisher_reconciles_only_an_unsettled_exact_local_intent(self):
        now = datetime.now(timezone.utc)
        identifier = "a" * 64
        intent = {"action_id": "local-publisher-" + identifier, "action_kind": "group_post",
                  "group_id": "123456", "status": "activation_intent", "caption": "Exact saved caption",
                  "photo_sha256": "b" * 64, "created_at": (now - timedelta(minutes=5)).isoformat()}
        state = {"in_progress_actions": [None, intent], "automated_action_receipts": [None]}
        with tempfile.TemporaryDirectory() as directory:
            runs = Path(directory)
            self.assertEqual(due_publisher_reconciliation(state, runs, now), (None, None))
            attempt = runs / (identifier + ".publisher-attempt.json")
            attempt.write_text(json.dumps({**intent, "caption": "Changed"}), encoding="utf-8")
            self.assertEqual(due_publisher_reconciliation(state, runs, now), (None, None))
            attempt.write_text(json.dumps(intent), encoding="utf-8")
            selected, checkpoint = due_publisher_reconciliation(state, runs, now)
            self.assertEqual(selected, intent)
            checkpoint.touch()
            self.assertEqual(due_publisher_reconciliation(state, runs, now), (None, None))
            self.assertEqual(due_publisher_reconciliation(state, runs, now + timedelta(minutes=16))[0], intent)
            state["moderation_reconciliation_receipts"] = [{"reconciles_action_id": intent["action_id"]}]
            self.assertEqual(due_publisher_reconciliation(state, runs, now + timedelta(minutes=16)), (None, None))

    def test_publisher_resumes_only_a_fresh_proposal_held_before_activation(self):
        start = datetime(2026, 12, 13, tzinfo=timezone.utc)
        proposal = {"group_id": "123456", "reviewed_at": start.isoformat()}
        busy = {"status": "facebook_profile_busy", "submissions": 0, "group_id": "123456"}
        observed = start + timedelta(seconds=20)
        now = start + timedelta(minutes=5)
        self.assertTrue(retryable_group_proposal(proposal, busy, observed, now))
        composer = {**busy, "status": "native_composer_readback_required", "activation_attempted": False}
        self.assertTrue(retryable_group_proposal(proposal, composer, observed, now))
        self.assertFalse(retryable_group_proposal(proposal, {**composer, "activation_attempted": True}, observed, now))
        self.assertFalse(retryable_group_proposal(proposal, {**busy, "group_id": "654321"}, observed, now))
        self.assertFalse(retryable_group_proposal(proposal, {**busy, "submissions": None}, observed, now))
        self.assertFalse(retryable_group_proposal(proposal, busy, observed, now + timedelta(minutes=4)))

    def test_publisher_binds_the_visible_about_alias_to_the_verified_group(self):
        native = {"native_group_key": "123456", "about_url": "https://www.facebook.com/groups/community.hub/about/"}
        self.assertEqual(native_about_route_key(native, "123456"), "community.hub")
        self.assertIsNone(native_about_route_key(native, "543210"))
        self.assertIsNone(native_about_route_key({**native,
                                                   "about_url": "https://www.facebook.com/groups/654321/about/"}, "123456"))

    def test_silent_rules_require_successful_about_and_featured_checks(self):
        evidence = {"formal_status": "rules_section_not_rendered", "formal_lines": [],
                    "about_status": "native_about_description_text_verified",
                    "about_lines": ["A community for sharing news and local events."],
                    "featured_status": "native_featured_not_offered", "featured_lines": []}
        self.assertTrue(verified_silent_guidance(evidence))
        self.assertTrue(verified_silent_guidance({**evidence, "about_status": "native_about_description_absent_verified",
                                                 "about_lines": []}))
        self.assertFalse(verified_silent_guidance({**evidence, "about_lines": []}))
        self.assertIsNone(group_offer_route("Community", evidence["about_lines"], ""))
        self.assertTrue(group_offer_route(
            "Community", evidence["about_lines"], "", silent_guidance=evidence)["messenger_cta"])
        for update in (
            {"formal_status": "rules_partial_expand_required"},
            {"about_status": "about_description_not_fully_rendered"},
            {"featured_status": "featured_end_unverified"},
            {"featured_status": "native_featured_cards_complete", "featured_lines": ["No self-promotion."]},
            {"about_lines": ["All businesses must register with admins before posting."]},
            {"about_lines": ["Keep posts local."]},
            {"about_lines": ["Local residents only."]},
            {"about_lines": ["Posts on Sundays only."]},
            {"formal_status": "rules_text_for_review", "formal_lines": ["Post once a week only."]},
        ):
            with self.subTest(update=update):
                self.assertFalse(verified_silent_guidance({**evidence, **update}))
        self.assertTrue(verified_silent_guidance({**evidence, "formal_status": "rules_text_for_review",
                                                 "formal_lines": ["Be kind. No spam. No external links."]}))
        self.assertTrue(verified_silent_guidance({**evidence,
                                                 "about_lines": ["News for local residents and local businesses."]}))
        self.assertFalse(calendar_has_explicit_constraints(
            [{"Required conditions / rule summary": "No clear permission for promotion; recheck."}]))
        self.assertTrue(calendar_has_explicit_constraints(
            [{"Required conditions / rule summary": "Business registration and ABN."}]))

    def test_full_joined_inventory_rotates_across_more_than_a_hundred_groups(self):
        groups = [{"group_id": str(index)} for index in range(100_000, 100_139)]
        rotation = {
            "all_prior_week_groups": [{**groups[0], "status": "needs_native_preflight"},
                                      {"group_id": "800000", "status": "verified_today"}],
            "all_first_post_groups": groups[1:12],
            "all_inventory_review_groups": groups[12:] + [{"group_id": "Facebook Page"},
                                                          {"group_id": "900000", "hold": "Explicit policy hold"}],
            "inventory_review": groups[12:20],
        }
        now = datetime(2026, 12, 13, tzinfo=timezone.utc)
        checkpoints, seen = {}, []
        for step in range(70):
            due = publisher_candidate_order(rotation, checkpoints)[:2]
            for row in due:
                group = row["group_id"]
                seen.append(group)
                stamp = now + timedelta(minutes=step * 5)
                record = checkpoint_for_review({"group_id": group, "native_rule_coverage": "verified_silent"},
                                               "native-proof", stamp)
                checkpoints[group] = {**record, "saved_at": stamp.isoformat()}
        self.assertEqual(len(set(seen[:139])), 139)
        self.assertEqual(seen[0], seen[139])
        self.assertNotIn("900000", seen)
        self.assertNotIn("800000", seen)
        self.assertEqual(resume_publisher_scan(groups, groups[11]["group_id"])[0], groups[12])

    def test_only_exact_future_group_windows_schedule_a_timed_recheck(self):
        now = datetime(2026, 12, 13, tzinfo=timezone.utc)
        future = calendar_next_window([{"Next eligible Brisbane date/window": "2026-12-14 08:00–12:00"}], now)
        self.assertEqual(future.isoformat(), "2026-12-14T08:00:00+10:00")
        self.assertIsNone(calendar_next_window([{"Next eligible Brisbane date/window": "Next Friday"}], now))
        checkpoint = checkpoint_for_review({"group_id": "123456", "next_eligible_at": future.isoformat()},
                                           "native group evidence", now)
        self.assertEqual(checkpoint["retry_at"], future.isoformat())

    def test_publisher_refreshes_legacy_rotation_check_without_releasing_hold(self):
        prior = {"group_id": "123456", "step": "Review pending", "evidence_ref": "prior-native-proof",
                 "next_step": "Verify exact moderation status", "reason": "Participation review open.",
                 "retry_at": "2026-12-14T10:00:00+10:00"}
        finding = {"group_id": "123456", "native_rule_coverage": "native_guidance_incomplete_or_restricted"}
        checked = checkpoint_for_review(finding, "first-review", prior=prior)
        checked = checkpoint_for_review(finding, "latest-review", prior=checked)
        self.assertEqual({key: checked[key] for key in prior if key != "reason"},
                         {key: prior[key] for key in prior if key != "reason"})
        self.assertIn(prior["reason"], checked["reason"])
        self.assertIn("latest-review", checked["reason"])
        self.assertNotIn("first-review", checked["reason"])


if __name__ == "__main__":
    unittest.main()
