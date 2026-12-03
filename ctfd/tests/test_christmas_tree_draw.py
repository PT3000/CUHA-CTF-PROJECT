import importlib.util
import unittest
from collections import Counter
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4


PLUGIN = Path(__file__).resolve().parents[1] / "plugins" / "christmas_tree"
spec = importlib.util.spec_from_file_location("christmas_tree_draw", PLUGIN / "draw.py")
draw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(draw)


def old_snapshot(points):
    return {
        "points": points,
        "inventory": {},
        "purchasedEffects": [],
        "activeEffects": [],
        "pendingGifts": 0,
        "placements": [],
        "growth": 1,
        "layoutVersion": 0,
        "rewardedChallengeIds": [],
    }


def request():
    return {"action": "draw", "requestId": str(uuid4())}


def identity(item):
    if item.get("ornamentId"):
        return ("ornamentId", item["ornamentId"])
    return ("effect", item["effect"])


def own(snapshot, item):
    key, value = identity(item)
    if key == "effect":
        snapshot["purchasedEffects"].append(value)
    else:
        snapshot["inventory"][value] = 1


class DrawTests(unittest.TestCase):
    def test_catalogue(self):
        weights = {identity(item): item["weight"] for item in draw.DRAW_ITEMS}
        self.assertEqual(len(draw.DRAW_ITEMS), 51)
        self.assertEqual(len(weights), 51)
        self.assertTrue(all(type(weight) is int and weight > 0 for weight in weights.values()))
        self.assertEqual(sum(weights.values()), 10000)
        self.assertEqual(draw.DRAW_COST, 150)
        self.assertEqual(weights["ornamentId", "1"], 141)
        self.assertEqual(weights["ornamentId", "14"], 749)
        self.assertEqual(weights["ornamentId", "8"], 450)
        self.assertEqual(weights["effect", "fireplace"], 112)
        self.assertEqual(weights["effect", "santa-miku"], 50)

        legacy = {("ornamentId", str(i)) for i in range(1, 18) if i != 12}
        legacy.update(("effect", effect) for effect in (
            "fireplace", "indoor", "moon", "night", "snowcover", "snowfall", "stars", "window",
        ))
        self.assertEqual(sum(weights[key] for key in legacy), 8650)
        new_items = set(weights) - legacy
        self.assertEqual(len(new_items), 27)
        self.assertTrue(all(weights[key] == 50 for key in new_items))

    def test_every_initial_ticket_reaches_its_weighted_reward(self):
        payload = request()
        outcomes = Counter()
        expected = {identity(item): item["weight"] for item in draw.DRAW_ITEMS}
        tickets = iter(range(10000))

        def next_ticket(total):
            self.assertEqual(total, 10000)
            return next(tickets)

        with patch.object(draw, "randbelow", next_ticket):
            for _ in range(10000):
                reward = draw.apply_draw(old_snapshot(150), payload)
                outcomes[identity(reward)] += 1
        self.assertEqual(outcomes, expected)

    def test_149_points_does_not_change_old_state(self):
        snapshot = old_snapshot(149)
        before = deepcopy(snapshot)
        with self.assertRaises(draw.DrawError) as error:
            draw.apply_draw(snapshot, request())
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(snapshot, before)

    def test_exact_price_and_replay_after_balance_reaches_zero(self):
        snapshot = old_snapshot(150)
        payload = request()
        with patch.object(draw, "randbelow", return_value=0) as random_ticket:
            reward = draw.apply_draw(snapshot, payload)
            self.assertEqual(snapshot["points"], 0)
            key, value = identity(reward)
            if key == "effect":
                self.assertEqual(snapshot["purchasedEffects"], [value])
            else:
                self.assertEqual(snapshot["inventory"], {value: 1})
            after_first = deepcopy(snapshot)
            self.assertEqual(draw.apply_draw(snapshot, dict(payload)), reward)
            self.assertEqual(snapshot, after_first)
            random_ticket.assert_called_once()

    def test_delayed_retry_after_another_draw(self):
        snapshot = old_snapshot(450)
        first_request = request()
        first_reward = draw.apply_draw(snapshot, first_request)
        second_reward = draw.apply_draw(snapshot, request())
        self.assertNotEqual(identity(first_reward), identity(second_reward))
        before_retry = deepcopy(snapshot)
        self.assertEqual(draw.apply_draw(snapshot, first_request), first_reward)
        self.assertEqual(snapshot, before_retry)
        self.assertEqual(snapshot["points"], 150)

    def test_owned_ornaments_and_inactive_backgrounds_are_excluded(self):
        remaining = {("ornamentId", "14"), ("effect", "santa-miku")}
        snapshot = old_snapshot(300)
        for item in draw.DRAW_ITEMS:
            if identity(item) not in remaining:
                own(snapshot, item)
        snapshot["inventory"]["1"] = 3
        snapshot["pendingGifts"] = 2
        snapshot["placements"] = [{"ornamentId": "1", "x": 0.5, "y": 0.5, "size": 100}]
        snapshot["rewardedChallengeIds"] = [19]
        before = deepcopy(snapshot)
        outcomes = Counter()
        tickets = iter(range(799))
        payload = request()

        def next_ticket(total):
            self.assertEqual(total, 799)
            return next(tickets)

        with patch.object(draw, "randbelow", next_ticket):
            for _ in range(799):
                state = deepcopy(snapshot)
                reward = draw.apply_draw(state, payload)
                outcomes[identity(reward)] += 1
                self.assertEqual(state["points"], 150)
                for field in ("placements", "pendingGifts", "rewardedChallengeIds", "activeEffects"):
                    self.assertEqual(state[field], before[field])
                self.assertEqual(state["inventory"]["1"], 3)
                if identity(reward)[0] == "effect":
                    self.assertEqual(state["purchasedEffects"].count("santa-miku"), 1)
                else:
                    self.assertEqual(state["inventory"]["14"], 1)
        self.assertEqual(outcomes, {("ornamentId", "14"): 749, ("effect", "santa-miku"): 50})

    def test_last_reward_then_sold_out_and_replay(self):
        snapshot = old_snapshot(450)
        last_item = ("effect", "santa-miku")
        for item in draw.DRAW_ITEMS:
            if identity(item) != last_item:
                own(snapshot, item)
        payload = request()
        reward = draw.apply_draw(snapshot, payload)
        self.assertEqual(identity(reward), last_item)
        self.assertEqual(snapshot["points"], 300)
        before = deepcopy(snapshot)
        with self.assertRaises(draw.DrawError) as error:
            draw.apply_draw(snapshot, request())
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(snapshot, before)
        self.assertEqual(draw.apply_draw(snapshot, payload), reward)
        self.assertEqual(snapshot, before)


if __name__ == "__main__":
    unittest.main()
