import importlib
import unittest
from contextlib import ExitStack
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from flask import Flask

try:
    from CTFd.plugins import christmas_tree as tree
except ModuleNotFoundError as error:
    if error.name != "CTFd":
        raise
    tree = None


@unittest.skipIf(tree is None, "Requires the CTFd plugin runtime")
class TreeSubmissionTests(unittest.TestCase):
    def setUp(self):
        contest = importlib.import_module(tree.__name__ + ".contest")
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.contest = contest
        self.database = stack.enter_context(patch.object(contest, "db")).session
        self.cached = self.database.query.return_value.join.return_value.filter.return_value.first
        self.cached.return_value = None
        stack.enter_context(patch.object(contest, "get_current_user", return_value=SimpleNamespace(id=3)))
        stack.enter_context(patch.object(contest, "_team_identity", return_value=(8, "팀")))
        self.phase = stack.enter_context(patch.object(contest, "_phase", return_value=SimpleNamespace(stage="submitting")))
        self.snapshot = {"growth": 2, "placements": [], "activeEffects": []}
        self.state = stack.enter_context(patch.object(contest, "_entry_state", return_value=(self.snapshot, 4)))
        self.render = stack.enter_context(patch.object(contest, "render_tree_webp", return_value=b"rendered"))
        self.entry = MagicMock()
        self.entry.id = "saved-entry"
        entries = stack.enter_context(patch.object(contest, "TreeEntry"))
        entries.query.filter_by.return_value.one_or_none.return_value = self.entry
        self.artwork = SimpleNamespace(image=b"previous")
        self.database.get.return_value = self.artwork
        app = Flask(__name__)
        app.register_blueprint(contest.contest)
        self.client = app.test_client()
        self.intent = {"teamId": 8, "layoutVersion": 2}

    def test_submission_saves_only_server_render(self):
        response = self.client.post("/christmas-tree/api/entry", json=self.intent)
        self.assertEqual(response.status_code, 200)
        self.render.assert_called_once_with(self.snapshot)
        self.assertEqual(self.artwork.image, b"rendered")
        self.assertEqual(self.state.call_count, 2)
        self.state.assert_called_with(8, 3, 2)

    def test_unchanged_full_snapshot_reuses_trusted_artwork(self):
        self.cached.return_value = ("saved-entry",)
        response = self.client.post("/christmas-tree/api/entry", json=self.intent)
        self.assertEqual(response.status_code, 200)
        self.state.assert_called_once_with(8, 3, 2)
        self.render.assert_not_called()

    def test_old_page_must_refresh_before_submitting(self):
        response = self.client.post("/christmas-tree/api/entry", json={"image": "old-page"})
        self.assertEqual(response.status_code, 400)
        self.render.assert_not_called()
        self.assertEqual(self.artwork.image, b"previous")

    def test_team_switch_requires_new_intent(self):
        response = self.client.post("/christmas-tree/api/entry", json={**self.intent, "teamId": 2})
        self.assertEqual(response.status_code, 409)
        self.render.assert_not_called()
        self.assertEqual(self.artwork.image, b"previous")

    def test_newer_tree_is_not_overwritten_by_an_older_render(self):
        self.state.side_effect = [(self.snapshot, 4), (self.snapshot, 5)]
        response = self.client.post("/christmas-tree/api/entry", json=self.intent)
        self.assertEqual(response.status_code, 409)
        self.assertFalse(response.json.get("closed", False))
        self.assertEqual(self.artwork.image, b"previous")

    def test_close_during_render_keeps_previous_submission(self):
        self.phase.side_effect = [SimpleNamespace(stage="submitting"), SimpleNamespace(stage="voting_v2")]
        response = self.client.post("/christmas-tree/api/entry", json=self.intent)
        self.assertEqual(response.status_code, 409)
        self.assertTrue(response.json["closed"])
        self.assertEqual(self.artwork.image, b"previous")

    def test_vote_rechecks_team_membership_before_counting(self):
        self.phase.return_value = SimpleNamespace(stage="voting_v2")
        with patch.object(self.contest, "_receipt_token", return_value="receipt"), \
                patch.object(self.contest, "_lock_team_member", return_value=False) as member:
            response = self.client.post("/christmas-tree/vote", data={"entry": "saved-entry"})
        self.assertEqual(response.status_code, 403)
        member.assert_called_once_with(8, 3)
        self.database.add.assert_not_called()
        self.database.commit.assert_not_called()
