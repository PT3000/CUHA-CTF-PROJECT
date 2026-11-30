"""Serve the spot-the-difference challenge and judge clicks on the server."""

import argparse
from contextlib import closing
from http.cookies import CookieError, SimpleCookie
import json
from math import floor
import os
from pathlib import Path
import re
from secrets import token_hex
import sqlite3
import time


ROOT = Path(__file__).resolve().parent
WIDTH, HEIGHT = 640, 480
TOTAL = 5
COMPLETE = (1 << TOTAL) - 1
COOLDOWN_MS = 3000
SESSION_COOKIE = "xmas_spot_session"
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/static/style.css": ("style.css", "text/css; charset=utf-8"),
    "/static/game.js": ("game.js", "text/javascript; charset=utf-8"),
    "/static/torn.png": ("torn.png", "image/png"),
    "/static/comparison.png": ("comparison.png", "image/png"),
    "/static/original.png": ("original.png", "application/octet-stream"),
}


def respond(start_response, status, body, media_type, headers=(), *, head=False):
    start_response(status, [
        ("Content-Type", media_type),
        ("Content-Length", str(len(body))),
        ("Cache-Control", "no-store"),
        ("X-Content-Type-Options", "nosniff"),
        *headers,
    ])
    return [] if head else [body]


def json_response(start_response, status, payload, headers=()):
    return respond(start_response, status, json.dumps(payload).encode(), "application/json", headers)


def read_point(environ):
    try:
        size = int(environ.get("CONTENT_LENGTH") or 0)
        if not 0 < size <= 512:
            raise ValueError
        point = json.loads(environ["wsgi.input"].read(size))
        x, y = point["x"], point["y"]
        if type(x) not in (int, float) or type(y) not in (int, float):
            raise ValueError
        if not (0 <= x < WIDTH and 0 <= y < HEIGHT):
            raise ValueError
        return floor(y) * WIDTH + floor(x)
    except (KeyError, TypeError, ValueError):
        return None


def session_id(environ):
    cookies = SimpleCookie()
    try:
        cookies.load(environ.get("HTTP_COOKIE", ""))
    except CookieError:
        return None
    entry = cookies.get(SESSION_COOKIE)
    if entry and re.fullmatch(r"[0-9a-f]{32}", entry.value):
        return entry.value
    return None


def load_judge(path):
    data = json.loads(path.read_text(encoding="utf-8"))
    flag, targets = data["flag"], data["targets"]
    if not isinstance(flag, str) or not flag.strip() or len(targets) != TOTAL:
        raise ValueError("Invalid judge configuration")
    markers, answers = [], {}
    for index, target in enumerate(targets):
        x, y = target["x"], target["y"]
        if type(x) is not int or type(y) is not int or not (0 <= x < WIDTH and 0 <= y < HEIGHT):
            raise ValueError("Invalid judge marker")
        pixels = target["hit"]
        if y * WIDTH + x not in pixels:
            raise ValueError("Invalid judge marker")
        for pixel in pixels:
            if type(pixel) is not int or not 0 <= pixel < WIDTH * HEIGHT or pixel in answers:
                raise ValueError("Invalid judge pixels")
            answers[pixel] = index
        markers.append({"x": x, "y": y})
    return flag, markers, answers


class Puzzle:
    def __init__(self, judge_path, database):
        self.flag, self.markers, self.answers = load_judge(judge_path)
        self.database = database
        database.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute(
                "CREATE TABLE IF NOT EXISTS progress ("
                "session_id TEXT PRIMARY KEY, found INTEGER NOT NULL, retry_at INTEGER NOT NULL)"
            )

    def progress(self, cookie, pixel):
        headers = []
        with closing(sqlite3.connect(self.database)) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                "SELECT found, retry_at FROM progress WHERE session_id = ?", (cookie,)
            ).fetchone()
            if row is None:
                cookie = token_hex(16)
                found, retry_at = 0, 0
                connection.execute(
                    "INSERT INTO progress VALUES (?, ?, ?)", (cookie, found, retry_at)
                )
                headers.append((
                    "Set-Cookie",
                    f"{SESSION_COOKIE}={cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800",
                ))
            else:
                found, retry_at = row

            now = time.time_ns() // 1_000_000
            outcome = "ready"
            if pixel is not None and found != COMPLETE:
                if retry_at > now:
                    outcome = "locked"
                else:
                    index = self.answers.get(pixel)
                    if index is None:
                        retry_at, outcome = now + COOLDOWN_MS, "wrong"
                    elif found & (1 << index):
                        outcome = "repeated"
                    else:
                        found |= 1 << index
                        retry_at, outcome = 0, "correct"
                    connection.execute(
                        "UPDATE progress SET found = ?, retry_at = ? WHERE session_id = ?",
                        (found, retry_at, cookie),
                    )

        payload = {
            "outcome": "complete" if found == COMPLETE else outcome,
            "found": [marker for i, marker in enumerate(self.markers) if found & (1 << i)],
            "retryMs": max(0, retry_at - now),
        }
        if found == COMPLETE:
            payload["flag"] = self.flag
        status = "429 Too Many Requests" if outcome == "locked" else "200 OK"
        return status, payload, headers

    def __call__(self, environ, start_response):
        method, path = environ["REQUEST_METHOD"], environ["PATH_INFO"]
        if method in {"GET", "HEAD"} and path in ASSETS:
            filename, media_type = ASSETS[path]
            headers = ()
            if filename == "original.png":
                headers = (("Content-Disposition", 'attachment; filename="original.png"'),)
            body = (ROOT / "static" / filename).read_bytes()
            return respond(start_response, "200 OK", body, media_type, headers, head=method == "HEAD")

        if method == "GET" and path == "/api/game":
            return json_response(start_response, *self.progress(session_id(environ), None))
        if method == "POST" and path == "/api/guess":
            pixel = read_point(environ)
            if pixel is None:
                return json_response(start_response, "400 Bad Request", {"error": "invalid_point"})
            return json_response(start_response, *self.progress(session_id(environ), pixel))
        return json_response(start_response, "404 Not Found", {"error": "not_found"})


if __name__ == "__main__":
    from waitress import serve

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8017)
    options = parser.parse_args()
    secret = os.environ.get("SPOT_JUDGE_FILE")
    if not secret:
        parser.error("Set SPOT_JUDGE_FILE to the private judge configuration.")
    database = Path(os.environ.get("SPOT_STATE_DB", ROOT / "instance" / "progress.sqlite3"))
    try:
        app = Puzzle(Path(secret), database)
    except (KeyError, OSError, TypeError, ValueError):
        parser.error("Could not load the private judge configuration.")
    serve(app, host=options.host, port=options.port, max_request_body_size=1024)
