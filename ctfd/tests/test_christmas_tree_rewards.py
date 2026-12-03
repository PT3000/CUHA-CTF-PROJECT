import importlib.util
import unittest
from copy import deepcopy
from pathlib import Path
from uuid import uuid4


PLUGIN = Path(__file__).resolve().parents[1] / "plugins" / "christmas_tree"


def load_module(name):
    spec = importlib.util.spec_from_file_location(name, PLUGIN / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


rewards = load_module("rewards")
draw = load_module("draw")


def snapshot(points=1000):
    return {
        "points": points, "inventory": {}, "purchasedEffects": [],
        "placements": [], "layoutVersion": 0, "pendingGifts": 0, "rewardedChallengeIds": [],
    }


class SolveRewardTests(unittest.TestCase):
    def test_gifts_fixed_before_opening_and_stable_across_retries(self):
        state = snapshot()
        solves = set(range(1, 7))
        rewards.sync_rewards(state, solves, solves, 500)
        gifts = rewards.pending_gifts(state)
        self.assertEqual(state["points"], 4000)
        self.assertEqual(len({g["id"] for g in gifts}), 6)
        self.assertEqual(rewards.reserved_ornaments(state), set(rewards.GIFT_ORNAMENT_IDS))
        forward, reverse = deepcopy(state), deepcopy(state)
        for team, order in [(forward, gifts), (reverse, list(reversed(gifts)))]:
            for gift in order:
                award = rewards.open_gift(team, gift["id"])
                after = deepcopy(team)
                self.assertEqual(award, rewards.open_gift(team, gift["id"]))
                self.assertEqual(after, team)
        self.assertEqual(forward, reverse)
        self.assertEqual(forward["points"], 4300)
        self.assertEqual(forward["inventory"], dict.fromkeys(rewards.GIFT_ORNAMENT_IDS, 1))
        self.assertFalse(rewards.rewards_need_sync(forward, solves, solves))

    def test_preowned_basics_never_turn_the_first_five_new_solves_into_bonus_points(self):
        state = snapshot()
        state["inventory"] = dict.fromkeys(rewards.GIFT_ORNAMENT_IDS, 1)
        solves = set(range(1, 6))
        rewards.sync_rewards(state, solves, solves, 500)
        for gift in rewards.pending_gifts(state):
            self.assertTrue(rewards.open_gift(state, gift["id"])["alreadyOwned"])
        self.assertEqual(state["points"], 3500)
        self.assertEqual(state["inventory"], dict.fromkeys(rewards.GIFT_ORNAMENT_IDS, 1))

    def test_no_cost_or_duplicates_for_gift_reserved_last_item(self):
        state = snapshot()
        rewards.sync_rewards(state, {10}, {10}, 500)
        reserved = rewards.reserved_ornaments(state)
        for item in draw.DRAW_ITEMS:
            if "effect" in item:
                state["purchasedEffects"].append(item["effect"])
            elif item["ornamentId"] not in reserved:
                state["inventory"][item["ornamentId"]] = 1
        before = deepcopy(state)
        with self.assertRaisesRegex(draw.DrawError, "선물"):
            draw.apply_draw(state, {"requestId": str(uuid4())}, reserved)
        self.assertEqual(state, before)
        rewards.open_gift(state, rewards.pending_gifts(state)[0]["id"])
        self.assertEqual(state["points"], 1500)

    def test_hidden_or_filtered_solve_keeps_credit_actual_withdrawal_cancels_unopened_gift(self):
        state = snapshot()
        rewards.sync_rewards(state, {4}, {4, 9}, 500)
        before = deepcopy(state)
        self.assertFalse(rewards.rewards_need_sync(state, set(), {4, 9}))
        rewards.sync_rewards(state, set(), {4, 9}, 999)
        self.assertEqual(state, before)
        gift_id = rewards.pending_gifts(state)[0]["id"]
        rewards.sync_rewards(state, set(), {9}, 999)
        self.assertEqual(state["points"], 1000)
        self.assertEqual(rewards.pending_gifts(state), [])
        with self.assertRaises(rewards.GiftError):
            rewards.open_gift(state, gift_id)
        rewards.sync_rewards(state, {4}, {4, 9}, 999)
        self.assertEqual(state, before)

    def test_spent_bonus_is_withdrawn_and_reinstated_only_once_at_original_rate(self):
        state = snapshot()
        solves = set(range(1, 7))
        rewards.sync_rewards(state, solves, solves, 500)
        gift_id = state["solveRewards"]["6"]["gift"]["id"]
        rewards.open_gift(state, gift_id)
        state["points"] = 50
        reversals = solves - {6}
        for _ in range(2):
            rewards.sync_rewards(state, reversals, reversals, 20)
            self.assertEqual(state["points"], -750)
            with self.assertRaises(draw.DrawError):
                draw.apply_draw(state, {"requestId": str(uuid4())}, rewards.reserved_ornaments(state))
            with self.assertRaises(rewards.GiftError):
                rewards.open_gift(state, gift_id)
            rewards.sync_rewards(state, solves, solves, 20)
            self.assertEqual(state["points"], 50)
            self.assertEqual(rewards.open_gift(state, gift_id), {"points": 300})
            self.assertEqual(state["points"], 50)

    def test_revocation_removes_granted_placement_but_never_a_separate_paid_item(self):
        state = snapshot()
        rewards.sync_rewards(state, {3}, {3}, 500)
        gift_id = rewards.pending_gifts(state)[0]["id"]
        ornament = rewards.open_gift(state, gift_id)["ornamentId"]
        state["placements"] = [{"ornamentId": ornament}, {"ornamentId": "14"}]
        rewards.sync_rewards(state, set(), set(), 500)
        self.assertNotIn(ornament, state["inventory"])
        self.assertEqual(state["placements"], [{"ornamentId": "14"}])
        self.assertEqual(state["layoutVersion"], 1)
        state["inventory"][ornament] = 1  # A separate paid draw while the solve was withdrawn.
        rewards.sync_rewards(state, {3}, {3}, 500)
        self.assertEqual(rewards.open_gift(state, gift_id), {"ornamentId": ornament, "alreadyOwned": True})
        rewards.sync_rewards(state, set(), set(), 500)
        self.assertEqual(state["inventory"][ornament], 1)

    def test_cancelling_early_solve_replaces_surplus_bonus_and_restoring_it_balances_again(self):
        state = snapshot()
        solves = set(range(1, 7))
        rewards.sync_rewards(state, solves, solves, 500)
        for gift in rewards.pending_gifts(state):
            rewards.open_gift(state, gift["id"])
        before = deepcopy(state)
        basic = state["solveRewards"]["2"]["gift"]["reward"]["ornamentId"]
        state["placements"] = [{"ornamentId": basic}]
        for _ in range(2):
            left = solves - {2}
            rewards.sync_rewards(state, left, left, 500)
            self.assertEqual(state["points"], 3500)
            self.assertEqual(state["solveRewards"]["6"]["gift"]["reward"], {"ornamentId": basic})
            self.assertEqual(state["inventory"], before["inventory"])
            self.assertEqual(state["placements"], [{"ornamentId": basic}])
            self.assertEqual(state["layoutVersion"], 0)
            rewards.sync_rewards(state, solves, solves, 500)
            self.assertEqual(state["points"], 4300)
            self.assertEqual(state["solveRewards"], before["solveRewards"])
            self.assertEqual(state["inventory"], before["inventory"])

    def test_legacy_mirrors_protect_downgrade_and_detect_unsourced_writes_on_return(self):
        state = snapshot()
        rewards.sync_rewards(state, {1, 2}, {1, 2}, 500)
        self.assertEqual(state["rewardedChallengeIds"], [1, 2])
        self.assertEqual(state["pendingGifts"], 2)
        rewards.open_gift(state, rewards.pending_gifts(state)[0]["id"])
        self.assertEqual(state["pendingGifts"], 1)
        rewards.sync_rewards(state, {1}, {1}, 500)
        self.assertEqual(state["rewardedChallengeIds"], [1, 2])
        self.assertEqual(state["pendingGifts"], 0)
        rewards.sync_rewards(state, {1, 2}, {1, 2}, 500)
        state["pendingGifts"] -= 1  # An old version opened a gift without a receipt.
        before = deepcopy(state)
        self.assertTrue(rewards.rewards_need_sync(state, {1, 2}, {1, 2}))
        with self.assertRaises(rewards.GiftError):
            rewards.sync_rewards(state, {1, 2}, {1, 2}, 500)
        self.assertEqual(state, before)

    def test_historical_pending_gifts_keep_unique_receipts_and_legacy_payouts_are_not_guessed(self):
        state = snapshot(12400)
        state["rewardedChallengeIds"] = [8, 12]
        state["inventory"] = {"3": 45}
        state["pendingGifts"] = 1
        rewards.sync_rewards(state, {8, 12}, {8, 12}, 500)
        self.assertEqual(state["points"], 12400)
        (gift,) = rewards.pending_gifts(state)
        self.assertNotEqual(gift["reward"]["ornamentId"], "3")
        rewards.open_gift(state, gift["id"])
        for solved in ({12}, {8, 12}):
            rewards.sync_rewards(state, solved, solved, 500)
        self.assertEqual(state["points"], 12400)
        self.assertEqual(state["inventory"]["3"], 45)
        self.assertEqual(rewards.pending_gifts(state), [])
        self.assertEqual(rewards.open_gift(state, gift["id"]), gift["reward"])
        for invalid in (None, [], str(uuid4()).replace("-", "")):
            with self.assertRaises(rewards.GiftError):
                rewards.open_gift(state, invalid)
