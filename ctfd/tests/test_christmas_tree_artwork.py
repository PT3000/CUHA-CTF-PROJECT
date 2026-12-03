import importlib
import sys
import unittest
from copy import deepcopy
from io import BytesIO
from pathlib import Path
from types import ModuleType

from PIL import Image


# The renderer depends on catalogue data and Pillow only. Exercise it without a running CTFd.
package = ModuleType("tree_artwork_test_plugin")
package.__path__ = [str(Path(__file__).resolve().parents[1] / "plugins" / "christmas_tree")]
sys.modules[package.__name__] = package
artwork = importlib.import_module(package.__name__ + ".artwork")


def snapshot():
    return dict(growth=3, placements=[], inventory={}, purchasedEffects=[], activeEffects=[], pendingGifts=0)


def placement(item, x=.55, y=.5, **extra):
    return dict(ornamentId=item, x=x, y=y, size=100, **extra)


class TreeArtworkTests(unittest.TestCase):
    def test_renders_stable_webp_for_each_growth(self):
        state = snapshot()
        images = set()
        for growth in range(1, 6):
            state["growth"] = growth
            data = artwork.render_tree_webp(state)
            with Image.open(BytesIO(data)) as image:
                self.assertEqual((image.format, image.size, image.n_frames), ("WEBP", (1000, 600), 1))
            images.add(data)
        self.assertEqual(len(images), 5)
        self.assertIn(artwork.render_tree_webp(state), images)

    def test_only_owned_effects_and_available_quantity_reach_entry(self):
        state = snapshot()
        state.update(inventory={"doll-01": 1}, placements=[placement("doll-01")])
        original = artwork.render_tree_webp(state)
        state["placements"].extend([placement("doll-01", .8, .8), placement("9", startX=.1, startY=.1)])
        state["activeEffects"] = ["santa-miku", "snowfall"]
        self.assertEqual(original, artwork.render_tree_webp(state))
        state["purchasedEffects"].append("santa-miku")
        self.assertNotEqual(original, artwork.render_tree_webp(state))

    def test_bundled_assets_render_all_items_together(self):
        state = snapshot()
        for index, item in enumerate(artwork.ORNAMENT_ASSETS):
            state["inventory"][item] = 1
            state["placements"].append(placement(item, (index % 8 + .5)/8, (index // 8 + .5)/6,
                                                **({"startX": .05, "startY": .15} if item in ("8", "9") else {})))
        state["purchasedEffects"] = state["activeEffects"] = ["indoor", "window", "fireplace", "night", "snowfall", "stars", "snowcover"]
        state["pendingGifts"] = 6
        before = deepcopy(state)
        self.assertNotEqual(artwork.render_tree_webp(state), artwork.render_tree_webp(snapshot()))
        self.assertEqual(state, before)

    def test_coordinates_cords_and_present_colors_affect_the_frame(self):
        state = snapshot()
        state.update(inventory={"9": 1, "10": 1},
                     placements=[placement("9", startX=.1, startY=.3), placement("10", presentColor=0)])
        frames = {artwork.render_tree_webp(state)}
        state["placements"][0]["startX"] = .9
        frames.add(artwork.render_tree_webp(state))
        state["placements"][1]["presentColor"] = 4
        frames.add(artwork.render_tree_webp(state))
        state["placements"][1]["x"] = 0  # Sprites may extend beyond the edge of the scene.
        frames.add(artwork.render_tree_webp(state))
        self.assertEqual(len(frames), 4)

    def test_indoor_fixtures_require_the_indoor_background(self):
        state = snapshot()
        original = artwork.render_tree_webp(state)
        state["purchasedEffects"] = ["window", "fireplace", "indoor", "moon"]
        state["activeEffects"] = ["window", "fireplace"]
        self.assertEqual(original, artwork.render_tree_webp(state))
        state["activeEffects"] = ["indoor"]
        indoor = artwork.render_tree_webp(state)
        state["activeEffects"].append("moon")
        self.assertEqual(indoor, artwork.render_tree_webp(state))
        state["activeEffects"].extend(["window", "fireplace"])
        self.assertNotEqual(indoor, artwork.render_tree_webp(state))
