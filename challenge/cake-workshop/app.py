import json
import math
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


STATIC_DIR = Path(__file__).resolve().parent / "static"
STATIC_FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    **{
        f"/{name}": (name, "text/javascript; charset=utf-8")
        for name in ("game.mjs", "scene.mjs", "stir.mjs", "decoration.mjs")
    },
    **{
        f"/assets/{name}": (f"assets/{name}", "image/png")
        for name in ("christmas-cabin-painted.png", "cupcake-toppings.png", "hulled-strawberry.png")
    },
}

BAKING_INGREDIENTS = {"cake-flour", "egg", "sugar", "butter", "milk"}
INGREDIENTS = BAKING_INGREDIENTS | {"bread-flour"}
FLAVORS = {"vanilla", "strawberry", "cocoa", "berry"}
POWDERS = {"none", "strawberry", "cocoa", "matcha"}
PIPING_SLOTS = {"top": 18, "bottom": 24}
TOPPINGS = {
    "berry", "berry-half", "blueberry", "cherry", "raspberry", "golden-raspberry",
    "blackberry", "sugar-star", "sugar-heart", "chocolate", "flower",
}
REQUIRED_TURNS = 1000
MAX_STIR_POINTS = 240_000
MAX_BODY_BYTES = 4 * 1024 * 1024


def is_id(value, choices):
    return isinstance(value, str) and value in choices


def is_coordinate(value, minimum, maximum):
    return type(value) in (int, float) and minimum <= value <= maximum and value == int(value)


def valid_stir_point(point):
    return (
        isinstance(point, list)
        and len(point) == 2
        and all(is_coordinate(value, -1000, 1000) for value in point)
    )


def count_stir_turns(points, min_radius):
    # Match the browser's turn counter in static/stir.mjs.
    turns = 0
    previous_angle = None
    progress = 0.0
    for x, y in points:
        if not min_radius <= math.hypot(x, y) <= 1020:
            previous_angle, progress = None, 0.0
            continue

        angle = math.atan2(y, x)
        previous, previous_angle = previous_angle, angle
        if previous is None:
            continue
        step = angle - previous
        if step > math.pi:
            step -= math.tau
        elif step < -math.pi:
            step += math.tau
        if abs(step) > math.tau / 3:
            progress = 0.0
            continue

        progress += step
        travel = abs(progress)
        if travel >= math.tau - 1e-8:
            turns += 1
            if turns == REQUIRED_TURNS:
                break
            progress = math.copysign(max(0.0, travel - math.tau), progress)
    return turns


def valid_topping(topping):
    if not isinstance(topping, dict) or not is_id(topping.get("id"), TOPPINGS):
        return False
    x, y = topping.get("x"), topping.get("y")
    return (
        is_coordinate(x, 0, 100)
        and is_coordinate(y, 0, 100)
        and (x - 50) ** 2 + (y - 50) ** 2 <= 48 ** 2
    )


def valid_decoration(decoration):
    if not isinstance(decoration, dict):
        return False
    if not is_id(decoration.get("coating"), FLAVORS) or not is_id(decoration.get("powder"), POWDERS):
        return False
    piping, toppings = decoration.get("piping"), decoration.get("toppings")
    if not isinstance(piping, list) or not 1 <= len(piping) <= sum(PIPING_SLOTS.values()):
        return False
    if not isinstance(toppings, list) or not 1 <= len(toppings) <= 24:
        return False

    filled_slots = set()
    for piece in piping:
        if not isinstance(piece, dict) or not is_id(piece.get("flavor"), FLAVORS):
            return False
        row, slot = piece.get("row"), piece.get("slot")
        if not is_id(row, PIPING_SLOTS) or not is_coordinate(slot, 0, PIPING_SLOTS[row] - 1):
            return False
        if (row, slot) in filled_slots:
            return False
        filled_slots.add((row, slot))
    return all(valid_topping(topping) for topping in toppings)


def submission_error(submission):
    if not isinstance(submission, dict):
        submission = {}
    ingredients = submission.get("ingredients")
    if (
        not isinstance(ingredients, list)
        or not all(is_id(ingredient, INGREDIENTS) for ingredient in ingredients)
        or len(set(ingredients)) != len(ingredients)
        or not BAKING_INGREDIENTS.issubset(ingredients)
    ):
        return "케이크를 구울 수 있는 재료 조합을 먼저 만들어 주세요."

    points = submission.get("points")
    min_radius = 580 if "bread-flour" in ingredients else 150
    if (
        not isinstance(points, list)
        or len(points) > MAX_STIR_POINTS
        or not all(valid_stir_point(point) for point in points)
        or count_stir_turns(points, min_radius) != REQUIRED_TURNS
    ):
        return "반죽을 1,000바퀴 휘저어 주세요."
    if not valid_decoration(submission.get("decoration")):
        return "크림을 바르고 짤주머니와 토핑으로 케이크를 장식해 주세요."
    return None


class CakeHandler(BaseHTTPRequestHandler):
    timeout = 30

    def send_body(self, status, content=b"", content_type=None, *, cache_control=None, allow=None):
        self.send_response(status)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("X-Content-Type-Options", "nosniff")
        if content_type:
            self.send_header("Content-Type", content_type)
        if cache_control:
            self.send_header("Cache-Control", cache_control)
        if allow:
            self.send_header("Allow", allow)
        self.end_headers()
        if self.command != "HEAD" and content:
            self.wfile.write(content)

    def send_json(self, status, data, *, allow=None):
        content = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_body(status, content, "application/json; charset=utf-8", cache_control="no-store", allow=allow)

    def submit_cake(self):
        if self.headers.get_content_type() != "application/json":
            self.send_json(415, {"error": "제출 데이터를 읽을 수 없습니다."})
            return
        lengths = self.headers.get_all("Content-Length", [])
        if self.headers.get("Transfer-Encoding") or len(lengths) != 1:
            self.send_json(400, {"error": "제출 기록의 길이를 확인할 수 없습니다."})
            return
        try:
            size = int(lengths[0])
        except ValueError:
            size = -1
        if size > MAX_BODY_BYTES:
            self.send_json(413, {"error": "제출 기록이 너무 큽니다. 반죽을 다시 만들어 주세요."})
            return
        if size <= 0:
            self.send_json(400, {"error": "제출 기록의 형식이 잘못되었습니다."})
            return

        try:
            data = self.rfile.read(size)
            if len(data) != size:
                raise ValueError("Incomplete submission")
            submission = json.loads(data.decode("utf-8"))
        except (ValueError, RecursionError):
            self.send_json(400, {"error": "제출 기록의 형식이 잘못되었습니다."})
            return
        except TimeoutError:
            self.send_json(408, {"error": "제출 기록을 읽는 데 시간이 너무 오래 걸렸어요."})
            return
        error = submission_error(submission)
        if error:
            self.send_json(422, {"error": error})
            return
        flag = os.getenv("CAKE_FLAG") or "CTF{cake_workshop_local_demo}"
        self.send_json(200, {"flag": flag})

    def handle_request(self):
        path = self.path.partition("?")[0]
        if path == "/api/submit":
            if self.command == "POST":
                self.submit_cake()
            else:
                self.send_json(405, {"error": "제출하기 버튼으로 케이크를 제출해 주세요."}, allow="POST")
            return

        file = STATIC_FILES.get(path)
        if file is None:
            self.send_body(404)
            return
        if self.command not in {"GET", "HEAD"}:
            self.send_body(405, allow="GET, HEAD")
            return
        name, content_type = file
        try:
            content = (STATIC_DIR / name).read_bytes()
        except FileNotFoundError:
            self.send_body(404)
            return
        self.send_body(200, content, content_type, cache_control="no-cache")

    do_GET = do_HEAD = do_POST = do_PUT = do_PATCH = do_DELETE = do_OPTIONS = handle_request


def main():
    host = os.getenv("HOST") or "127.0.0.1"
    port = int(os.getenv("PORT") or "8011")
    with ThreadingHTTPServer((host, port), CakeHandler) as server:
        print(f"Cake Workshop http://{host}:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
