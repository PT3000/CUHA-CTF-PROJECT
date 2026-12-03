import unittest
from types import SimpleNamespace
from unittest.mock import patch

try:
    from CTFd.plugins import christmas_tree as tree
except ModuleNotFoundError as error:
    if error.name != "CTFd":
        raise
    tree = None


@unittest.skipIf(tree is None, "Requires the CTFd plugin runtime")
class TreeActionTests(unittest.TestCase):
    def test_team_change_before_draw_keeps_former_team_state_untouched(self):
        from flask import Flask

        app = Flask(__name__)
        with (
            app.test_request_context(),
            patch.object(tree, "_team_identity", return_value=(2, "팀")),
            patch.object(tree, "_settings"),
            patch.object(tree, "get_current_user", return_value=SimpleNamespace(id=3)),
            patch.object(tree, "db"),
            patch.object(tree, "_lock_team_member", return_value=False) as check,
            patch.object(tree, "sync_team_rewards") as sync,
        ):
            _, status = tree._team_request({"action": "draw", "expectedTeamId": 2})
            self.assertEqual(status, 403)
            check.assert_called_once_with(2, 3)
            sync.assert_not_called()

    def test_catalogue_uses_draw_items_and_template_assets(self):
        markup = '<img src="./images/test.png"><div data-shop-id="old" data-ornament-id="extra"></div>'
        catalogue = tree.TreeCatalogue(markup)
        ornaments = {item["ornamentId"] for item in tree.DRAW_ITEMS if "ornamentId" in item}
        effects = {item["effect"] for item in tree.DRAW_ITEMS if "effect" in item}
        self.assertEqual(catalogue.ornaments, ornaments)
        self.assertEqual(catalogue.effects, effects)
        self.assertIn("images/test.png", catalogue.assets)
        self.assertIn("images/draw/santa-miku.webp", catalogue.assets)

    def test_authenticated_legacy_purchase_is_rejected_before_state_work(self):
        from flask import Flask

        app = Flask(__name__)
        app.register_blueprint(tree.blueprint)
        with patch.object(tree, "_team_identity", return_value=(2, "테스트 팀")), app.test_client() as client:
            with patch.object(tree, "_settings") as settings:
                for item in ("red-bauble", "stars"):
                    with self.subTest(item=item):
                        response = client.post("/christmas-tree/api/action", json={"action": "purchase", "item": item})
                        self.assertEqual(response.status_code, 400)
                        self.assertIn("새로고침", response.get_json()["error"])
                        settings.assert_not_called()
