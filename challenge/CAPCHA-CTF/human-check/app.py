"""Five-stage CAPTCHA demonstration with server-side SQLite progress."""
from __future__ import annotations

import argparse
import json
import mimetypes
import os
import secrets
import sqlite3
import time
import unicodedata
from contextlib import closing, contextmanager
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit
from behavior import BehaviorChecks

ROOT = Path(__file__).resolve().parent
COOKIE_NAME = "human_check_session"
DEMO_FLAG = "FLAG{LOCAL_DEMO_ONLY}"


def env_bool(name, default):
    return os.environ.get(name, str(default)).lower() in {"1", "true", "yes"}


def safe_asset(value):
    return isinstance(value, str) and value == Path(value).name and not any(char in value for char in "\\/:%") and Path(value).suffix.lower() in {".png", ".gif", ".jpg", ".jpeg", ".webp"}


def normalized_answer(value, mode="normalized"):
    """Validate text and produce exact Unicode-normalized comparison bytes."""
    if not isinstance(value, str) or not value.strip() or len(value) > 80:
        raise ValueError("Answer must be nonblank text of at most 80 characters")
    try:
        value.encode("utf-8")
        normalized = value.strip() if mode == "exact_trim" else "".join(unicodedata.normalize("NFKC", value).casefold().split())
        return normalized.encode("utf-8")
    except UnicodeError as error:
        raise ValueError("Answer contains invalid Unicode") from error


class CampaignServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, root=ROOT, photo_dir=None, db_path=None, flag=None, demo_mode=None, submit_interval=None):
        self.root = Path(root).resolve()
        selected_photo = photo_dir or os.environ.get("PHOTO_DATA_DIR") or self.root.parent / "dynamic-jigsaw/photo-data"
        self.photo_root = Path(selected_photo)
        if not self.photo_root.is_absolute():
            self.photo_root = self.root / self.photo_root
        self.bank = json.loads((self.root / "private/challenges.json").read_text(encoding="utf-8"))
        self.photo = json.loads((self.photo_root / "private/puzzle.json").read_text(encoding="utf-8"))
        self.demo_mode = env_bool("DEMO_MODE", True) if demo_mode is None else demo_mode
        configured_flag = flag if flag is not None else os.environ.get("CTF_FLAG")
        if not self.demo_mode and (not configured_flag or self.bank.get("stage4_placeholder", False)):
            raise ValueError("Production requires CTF_FLAG and a non-placeholder stage 4 bank")
        self.flag = configured_flag or DEMO_FLAG
        self.submit_interval = float(os.environ.get("SUBMIT_INTERVAL", ".75")) if submit_interval is None else float(submit_interval)
        if self.submit_interval < 0:
            raise ValueError("SUBMIT_INTERVAL must not be negative")
        self.ttl = int(os.environ.get("SESSION_TTL_SECONDS", "1800"))
        self.cookie_secure = env_bool("COOKIE_SECURE", False)
        self.allowed_hosts = {part.strip().lower() for part in os.environ.get("ALLOWED_HOSTS", "").split(",") if part.strip()}
        render_hostname = os.environ.get("RENDER_EXTERNAL_HOSTNAME", "").strip().lower()
        if render_hostname:
            self.allowed_hosts.add(render_hostname)
        self.behavior = BehaviorChecks()
        self._validate_data()
        selected_db = db_path or os.environ.get("STATE_DB_PATH") or self.root / "runtime/state.sqlite3"
        self.db_path = Path(selected_db)
        if not self.db_path.is_absolute():
            self.db_path = self.root / self.db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with closing(self.connect()) as connection:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute("CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, expires REAL NOT NULL, data TEXT NOT NULL)")
        super().__init__(address, CampaignHandler)

    def _validate_data(self):
        ids = set()
        for stage in range(1, 5):
            challenges = self.bank.get("stages", {}).get(str(stage))
            if not isinstance(challenges, list) or not challenges:
                raise ValueError(f"Stage {stage} needs a challenge bank")
            for challenge in challenges:
                if not isinstance(challenge.get("id"), str) or challenge["id"] in ids:
                    raise ValueError("Invalid text challenge")
                kind = challenge.get("kind", "text")
                expected_kind = {1: "text", 2: "checkbox", 3: "selection", 4: "text"}[stage]
                if kind != expected_kind:
                    raise ValueError(f"Stage {stage} requires {expected_kind}")
                if kind == "text":
                    if not safe_asset(challenge.get("image")) or not (self.root / "public/challenges" / challenge["image"]).is_file():
                        raise ValueError("Missing text challenge asset")
                    mode = challenge.get("answer_mode", "normalized")
                    if mode not in {"normalized", "exact_trim"}:
                        raise ValueError("Invalid answer_mode")
                    normalized_answer(challenge.get("answer"), mode)
                    aliases = challenge.get("accepted_answers", [])
                    if not isinstance(aliases, list):
                        raise ValueError("accepted_answers must be a list")
                    for alias in aliases:
                        normalized_answer(alias, mode)
                elif kind == "selection":
                    choices, answer_ids = challenge.get("choices"), challenge.get("answer_ids")
                    if not isinstance(choices, list) or len(choices) != 9 or any(not isinstance(choice, dict) or not isinstance(choice.get("id"), str) or not safe_asset(choice.get("image")) for choice in choices):
                        raise ValueError("Selection challenge needs nine choices")
                    choice_ids = [choice["id"] for choice in choices]
                    if len(set(choice_ids)) != 9 or not isinstance(answer_ids, list) or not answer_ids or any(not isinstance(value, str) for value in answer_ids) or len(set(answer_ids)) != len(answer_ids) or not set(answer_ids) <= set(choice_ids):
                        raise ValueError("Invalid selection answers")
                    if any(not (self.root / "public/challenges" / choice["image"]).is_file() for choice in choices):
                        raise ValueError("Missing selection asset")
                for key in ("prompt", "input_hint"):
                    if key in challenge:
                        if not isinstance(challenge[key], str):
                            raise ValueError(f"{key} must be text")
                        try:
                            challenge[key].encode("utf-8")
                        except UnicodeError as error:
                            raise ValueError(f"{key} contains invalid Unicode") from error
                ids.add(challenge["id"])
        pieces = self.photo.get("pieces", [])
        piece_ids = [piece.get("id") for piece in pieces]
        answer = self.photo.get("answer", [])
        if len(piece_ids) != 9 or any(not isinstance(value, str) for value in piece_ids) or len(set(piece_ids)) != 9 or len(answer) != 9 or set(answer) != set(piece_ids):
            raise ValueError("Invalid photo pieces")
        self.fixed_placements = {}
        fixed = self.photo.get("fixed_slots", [])
        if not isinstance(fixed, list) or len(set(fixed)) != len(fixed) or any(type(value) is not int or value not in range(1, 10) for value in fixed):
            raise ValueError("Invalid fixed photo slots")
        self.fixed_placements = {slot - 1: answer[slot - 1] for slot in fixed}
        self.fixed_ids = set(self.fixed_placements.values())
        if not safe_asset(self.photo.get("reference", {}).get("atlas")):
            raise ValueError("Invalid photo reference")
        number = self.photo.get("number_answer")
        if not isinstance(number, str) or not number.isascii() or not number.isdigit() or len(number) > 8:
            raise ValueError("Invalid photo number")
        for piece in pieces:
            if not isinstance(piece.get("variants"), list) or not piece["variants"]:
                raise ValueError("Missing photo variants")
            for variant in piece["variants"]:
                if not safe_asset(variant.get("atlas")) or type(variant.get("target_flip")) is not int or variant["target_flip"] not in (1, 2, 3):
                    raise ValueError("Invalid photo variant")
                if not (self.photo_root / "public" / variant["atlas"]).is_file():
                    raise ValueError("Missing photo asset")
        if not (self.photo_root / "public" / self.photo["reference"]["atlas"]).is_file():
            raise ValueError("Missing photo reference")

    def connect(self):
        connection = sqlite3.connect(self.db_path, timeout=10, isolation_level=None)
        connection.execute("PRAGMA busy_timeout=10000")
        return connection

    @contextmanager
    def transaction(self):
        connection = self.connect()
        try:
            connection.execute("BEGIN IMMEDIATE")
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    def load(self, connection, sid):
        if not sid:
            return None
        row = connection.execute("SELECT expires, data FROM sessions WHERE sid=?", (sid,)).fetchone()
        if row is None:
            return None
        if row[0] < time.time():
            connection.execute("DELETE FROM sessions WHERE sid=?", (sid,))
            return None
        session = json.loads(row[1])
        if session["stage"] in (2, 3):
            expected = "checkbox" if session["stage"] == 2 else "selection"
            current_ids = {item["id"] for item in self.bank["stages"][str(session["stage"])]}
            if session.get("kind") != expected or session.get("bank_id") not in current_ids:
                self.choose_challenge(session)
                self.save(connection, sid, session)
        elif session["stage"] == 5 and not session["completed"]:
            if session["photo"].get("fixed_slots") != sorted(self.fixed_placements):
                self.choose_challenge(session)
                self.save(connection, sid, session)
        return session

    def save(self, connection, sid, session):
        connection.execute("INSERT INTO sessions(sid,expires,data) VALUES (?,?,?) ON CONFLICT(sid) DO UPDATE SET expires=excluded.expires,data=excluded.data", (sid, session["expires"], json.dumps(session, separators=(",", ":"))))

    def new_session(self):
        session = {"csrf_token": secrets.token_urlsafe(32), "stage": 1, "completed": False,
                   "created": time.time(), "expires": time.time() + self.ttl,
                   "attempts": 0, "failures": 0, "last_attempt": 0, "retry_at": 0}
        self.choose_challenge(session)
        return session

    def choose_challenge(self, session):
        session["challenge_id"] = secrets.token_urlsafe(24)
        session["attempts"] = 0
        session["stage_entered_at"] = time.time()
        session["visible_at"] = None
        session.pop("choice_order", None)
        if session["stage"] < 5:
            challenge = secrets.choice(self.bank["stages"][str(session["stage"])])
            session["bank_id"] = challenge["id"]
            session["kind"] = challenge.get("kind", "text")
            if session["kind"] == "selection":
                session["choice_order"] = secrets.SystemRandom().sample([choice["id"] for choice in challenge["choices"]], 9)
            session.pop("photo", None)
        else:
            session["kind"] = "photo"
            photo = {"order": secrets.SystemRandom().sample([piece["id"] for piece in self.photo["pieces"]], 9), "assets": {}, "flips": {}, "target_flips": {}, "fixed_slots": sorted(self.fixed_placements)}
            for piece in self.photo["pieces"]:
                variant = secrets.choice(piece["variants"])
                photo["assets"][piece["id"]] = variant["atlas"]
                photo["target_flips"][piece["id"]] = variant["target_flip"]
                photo["flips"][piece["id"]] = variant["target_flip"] if piece["id"] in self.fixed_ids else 0
            session["photo"] = photo
            session.pop("bank_id", None)

    def text_challenge(self, session):
        return next(challenge for challenge in self.bank["stages"][str(session["stage"])] if challenge["id"] == session["bank_id"])

    def state(self, session):
        result = {"stage": session["stage"], "total": 5, "completed": session["completed"], "csrf_token": session["csrf_token"], "challenge_id": session["challenge_id"], "type": session.get("kind", "photo" if session["stage"] == 5 else "text"), "attempts": session["attempts"], "stage4_placeholder": session["stage"] == 4 and self.bank.get("stage4_placeholder", False), "demo_mode": self.demo_mode}
        if session["stage"] < 5:
            challenge = self.text_challenge(session)
            if result["type"] == "text":
                result["image_url"] = "/challenge-assets/" + challenge["image"]
            elif result["type"] == "selection":
                choices = {choice["id"]: choice for choice in challenge["choices"]}
                result["choices"] = [{"id": choice_id, "image_url": "/challenge-assets/" + choices[choice_id]["image"]} for choice_id in session["choice_order"]]
            for key in ("prompt", "input_hint"):
                if key in challenge:
                    result[key] = challenge[key]
        return result

    def puzzle(self, session):
        photo = session["photo"]
        payload = {key: self.photo[key] for key in ("size", "tile_size", "frame_count", "frame_ms", "atlas_columns")}
        payload.update({"challenge_id": session["challenge_id"], "csrf_token": session["csrf_token"], "mode": "photo", "number_required": True, "pieces": [{"id": piece_id, "atlas_url": "/media/" + photo["assets"][piece_id], "rotation": 0, "flip": photo["flips"][piece_id]} for piece_id in photo["order"]], "initial_board": [self.fixed_placements.get(index) for index in range(9)], "locked_slots": sorted(self.fixed_placements)})
        return payload

    def reset_to_first(self, session):
        session["stage"] = 1
        session["completed"] = False
        self.choose_challenge(session)
        return {"status": "reset", "next_stage": 1, "message": "검사를 통과하지 못해 1단계부터 다시 시작합니다."}


class CampaignHandler(BaseHTTPRequestHandler):
    server: CampaignServer

    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def _host_allowed(self):
        host = self.headers.get("Host", "").lower()
        if host in {f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}"}:
            return True
        try:
            parsed = urlsplit("//" + host)
            # Validate the port and reject userinfo/path tricks before allowlisting.
            _ = parsed.port
            if parsed.username is not None or parsed.password is not None or parsed.path or parsed.query or parsed.fragment:
                return False
            hostname = parsed.hostname
        except ValueError:
            return False
        return bool(hostname) and (host in self.server.allowed_hosts or hostname in self.server.allowed_hosts)

    def _sid(self):
        try:
            cookie = SimpleCookie(self.headers.get("Cookie", ""))
            return cookie[COOKIE_NAME].value if COOKIE_NAME in cookie else None
        except CookieError:
            return None

    def _send(self, code, content, content_type="application/json; charset=utf-8", cookie=None):
        if isinstance(content, dict):
            content = json.dumps(content, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'")
        if cookie:
            secure = "; Secure" if self.server.cookie_secure else ""
            self.send_header("Set-Cookie", f"{COOKIE_NAME}={cookie}; Path=/; HttpOnly; SameSite=Strict; Max-Age={self.server.ttl}{secure}")
        self.end_headers()
        self.wfile.write(content)

    def _error(self, code, message, status="invalid"):
        return self._send(code, {"status": status, "message": message})

    def _file(self, path):
        if not path.is_file():
            return self._error(404, "파일을 찾을 수 없습니다.")
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        if mime.startswith("text/") or path.suffix == ".js":
            mime += "; charset=utf-8"
        return self._send(200, path.read_bytes(), mime)

    def do_GET(self):
        if not self._host_allowed():
            return self._error(403, "허용된 주소로 접속해 주세요.")
        parsed = urlsplit(self.path)
        try:
            route = unquote(parsed.path, errors="strict")
        except UnicodeError:
            return self._error(404, "페이지를 찾을 수 없습니다.")
        hint_values = parse_qs(parsed.query, keep_blank_values=True).get("hint") if route == "/" else None
        if route == "/" and hint_values is None:
            return self._file(self.server.root / "templates/index.html")
        if route in {"/static/campaign.js", "/static/campaign.css", "/static/puzzle.js", "/static/puzzle.css"}:
            return self._file(self.server.root / route.lstrip("/"))
        if route == "/robots.txt":
            return self._file(self.server.root / "robots.txt")
        if route == "/health":
            return self._send(200, {"status": "ok"})
        sid = self._sid()
        cookie = None
        with self.server.transaction() as connection:
            session = self.server.load(connection, sid)
            if route == "/" and hint_values is not None:
                if hint_values != ["4"]:
                    return self._error(404, "기록을 찾을 수 없습니다.")
                if not session or session["stage"] != 4 or session["completed"]:
                    return self._error(403, "현재 검사의 보조 기록이 아닙니다.")
                return self._file(self.server.root / "templates/hint-4.html")
            elif route in {"/archive", "/archive/", "/archive/메모.txt.bak"}:
                if not session or session["stage"] != 5 or session["completed"]:
                    return self._error(403, "현재 검사의 보관 문서가 아닙니다.")
                if route in {"/archive", "/archive/"}:
                    return self._file(self.server.root / "templates/archive.html")
                return self._file(self.server.root / "private/archive/메모.txt.bak")
            elif route == "/api/state":
                if session is None:
                    connection.execute("DELETE FROM sessions WHERE expires < ?", (time.time(),))
                    sid = secrets.token_urlsafe(32)
                    session = self.server.new_session()
                    self.server.save(connection, sid, session)
                    cookie = sid
                result = self.server.state(session)
            elif route == "/api/flag":
                if not session or not session["completed"]:
                    return self._error(403, "모든 검사를 완료해 주세요.")
                result = {"flag": self.server.flag}
            elif route == "/api/puzzle":
                if not session or session["stage"] != 5 or session["completed"]:
                    return self._error(403, "앞선 검사를 먼저 완료해 주세요.")
                result = self.server.puzzle(session)
            elif route == "/puzzle":
                if not session or session["stage"] != 5 or session["completed"]:
                    return self._error(403, "앞선 검사를 먼저 완료해 주세요.")
                return self._file(self.server.root / "templates/puzzle.html")
            elif route.startswith("/challenge-assets/"):
                name = route[len("/challenge-assets/"):]
                if not session or session["stage"] >= 5 or not safe_asset(name):
                    return self._error(404, "파일을 찾을 수 없습니다.")
                challenge = self.server.text_challenge(session)
                allowed = {challenge["image"]} if challenge.get("kind", "text") == "text" else {choice["image"] for choice in challenge.get("choices", [])}
                if name not in allowed:
                    return self._error(404, "파일을 찾을 수 없습니다.")
                return self._file(self.server.root / "public/challenges" / name)
            elif route.startswith("/media/"):
                name = route[len("/media/"):]
                if not session or session["stage"] != 5 or not safe_asset(name):
                    return self._error(404, "파일을 찾을 수 없습니다.")
                allowed = set(session["photo"]["assets"].values())
                if session["completed"]:
                    allowed.add(self.server.photo["reference"]["atlas"])
                if name not in allowed:
                    return self._error(404, "파일을 찾을 수 없습니다.")
                return self._file(self.server.photo_root / "public" / name)
            else:
                return self._error(404, "페이지를 찾을 수 없습니다.")
        return self._send(200, result, cookie=cookie)

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self._error(400, "올바르지 않은 요청입니다.")
        if not 0 < length <= 8192:
            # Drain reasonably sized rejected bodies before closing the socket.
            # Windows may reset a response if pending inbound bytes are left unread.
            if 0 < length <= 65536:
                self.rfile.read(length)
            return self._error(413, "요청 크기가 올바르지 않습니다.")
        raw = self.rfile.read(length)
        if not self._host_allowed():
            return self._error(403, "허용된 주소로 접속해 주세요.")
        origin = self.headers.get("Origin")
        if origin and origin not in {"http://" + self.headers["Host"], "https://" + self.headers["Host"]}:
            return self._error(403, "같은 화면에서 제출해 주세요.")
        if self.headers.get("Content-Type", "").split(";", 1)[0].strip() != "application/json":
            return self._error(415, "JSON 요청이 필요합니다.")
        route = urlsplit(self.path).path
        if route not in {"/api/answer", "/api/ready", "/api/flip", "/api/reset", "/api/submit", "/api/restart"}:
            return self._error(404, "페이지를 찾을 수 없습니다.")
        try:
            body = json.loads(raw)
        except (ValueError, UnicodeDecodeError):
            return self._error(400, "JSON을 읽을 수 없습니다.")
        if not isinstance(body, dict):
            return self._error(400, "올바르지 않은 요청입니다.")
        sid = self._sid()
        with self.server.transaction() as connection:
            session = self.server.load(connection, sid)
            if not session or body.get("challenge_id") != session["challenge_id"]:
                return self._error(409, "문제가 만료됐습니다. 화면을 새로고침해 주세요.", "expired")
            token = body.get("csrf_token")
            if not isinstance(token, str) or not token.isascii() or not secrets.compare_digest(token, session["csrf_token"]):
                return self._error(403, "제출 정보를 확인할 수 없습니다.")
            if route == "/api/restart":
                fresh = self.server.new_session()
                for key in ("failures", "last_attempt", "retry_at"):
                    fresh[key] = session[key]
                session = fresh
                result = {"status": "restarted", "message": "첫 검사부터 다시 시작합니다.", "next_stage": 1}
            else:
                if session["completed"]:
                    return self._error(409, "이미 완료한 검사입니다.", "expired")
                if route == "/api/ready":
                    if session["stage"] not in (2, 3):
                        return self._error(403, "현재 단계에서는 준비 요청을 사용할 수 없습니다.")
                    if session.get("visible_at") is None:
                        session["visible_at"] = time.time()
                    result = {"status": "ready", "ready": True}
                elif route == "/api/answer":
                    if session["stage"] == 5:
                        return self._error(403, "현재 퍼즐을 완성해 주세요.")
                    challenge = self.server.text_challenge(session)
                    reason = None
                    if session["stage"] in (2, 3):
                        if session.get("visible_at") is None:
                            return self._error(409, "화면을 준비한 뒤 다시 제출해 주세요.", "not_ready")
                        try:
                            reason = self.server.behavior.inspect(body.get("interaction"))
                        except ValueError:
                            return self._error(400, "입력 기록이 올바르지 않습니다.")
                        if session["stage"] == 2:
                            if body.get("checked") is not True:
                                return self._error(400, "체크 상자를 선택해 주세요.")
                            correct = reason is None
                        else:
                            selected = body.get("selected_ids")
                            choice_ids = {choice["id"] for choice in challenge["choices"]}
                            if not isinstance(selected, list) or len(selected) > 9 or any(not isinstance(value, str) for value in selected) or len(set(selected)) != len(selected) or not set(selected) <= choice_ids:
                                return self._error(400, "현재 그림에서 항목을 선택해 주세요.")
                            if time.time() - session["visible_at"] <= self.server.behavior.minimum_time:
                                reason = "minimum_time"
                            correct = reason is None and set(selected) == set(challenge["answer_ids"])
                    else:
                        try:
                            mode = challenge.get("answer_mode", "normalized")
                            normalized = normalized_answer(body.get("answer"), mode)
                        except ValueError:
                            return self._error(400, "정답을 입력해 주세요.")
                        expected = [challenge["answer"], *challenge.get("accepted_answers", [])]
                        correct = any(secrets.compare_digest(normalized, normalized_answer(candidate, mode)) for candidate in expected)
                    outcome = self._attempt(session, correct)
                    if outcome:
                        code, result = outcome
                        if code == 200 and (session["stage"] in (3, 4) or reason):
                            result = self.server.reset_to_first(session)
                            if reason:
                                result["reason"] = reason
                        self.server.save(connection, sid, session)
                        return self._send(code, result)
                    session["stage"] += 1
                    # The next stage gets a fresh first attempt. Wrong-answer
                    # resets still keep last_attempt and retry_at unchanged.
                    session["last_attempt"] = 0
                    self.server.choose_challenge(session)
                    result = {"status": "correct", "message": "검사를 통과했습니다.", "next_stage": session["stage"]}
                else:
                    if session["stage"] != 5:
                        return self._error(403, "앞선 검사를 먼저 완료해 주세요.")
                    photo = session["photo"]
                    if route == "/api/flip":
                        piece_id, axis = body.get("piece_id"), body.get("axis")
                        if not isinstance(piece_id, str) or piece_id not in photo["flips"]:
                            return self._error(400, "현재 문제의 조각을 선택해 주세요.")
                        if piece_id in self.server.fixed_ids:
                            return self._error(400, "미리 채워진 조각의 방향은 고정되어 있습니다.")
                        if axis not in ("horizontal", "vertical"):
                            return self._error(400, "좌우 또는 상하 반전을 선택해 주세요.")
                        photo["flips"][piece_id] ^= 1 if axis == "horizontal" else 2
                        result = {"status": "flipped", "piece_id": piece_id, "flip": photo["flips"][piece_id], "message": "조각을 반전했습니다."}
                    elif route == "/api/reset":
                        photo["flips"] = {piece_id: photo["target_flips"][piece_id] if piece_id in self.server.fixed_ids else 0 for piece_id in photo["flips"]}
                        result = {"status": "reset", "flips": photo["flips"], "rotations": {piece_id: 0 for piece_id in photo["flips"]}, "message": "퍼즐을 처음 배치와 방향으로 되돌렸습니다."}
                    else:
                        placements, number = body.get("placements"), body.get("number")
                        if not isinstance(placements, list) or len(placements) != 9 or any(not isinstance(piece_id, str) for piece_id in placements) or len(set(placements)) != 9 or set(placements) != set(self.server.photo["answer"]):
                            return self._error(400, "9조각을 빈칸 없이 한 번씩 배치해 주세요.", "incomplete")
                        if any(placements[index] != piece_id for index, piece_id in self.server.fixed_placements.items()):
                            return self._error(400, "미리 채워진 칸은 그대로 두세요.")
                        if not isinstance(number, str) or not number.strip().isascii() or not number.strip().isdigit() or len(number.strip()) > 8:
                            return self._error(400, "그림 속 숫자를 입력해 주세요.")
                        correct = placements == self.server.photo["answer"] and photo["flips"] == photo["target_flips"] and secrets.compare_digest(number.strip(), self.server.photo["number_answer"])
                        outcome = self._attempt(session, correct)
                        if outcome:
                            code, result = outcome
                            if code == 200:
                                result = self.server.reset_to_first(session)
                            self.server.save(connection, sid, session)
                            return self._send(code, result)
                        session["completed"] = True
                        result = {"status": "correct", "message": "모든 검사를 통과했습니다.", "next_stage": 5, "completed": True, "reference": {"atlas_url": "/media/" + self.server.photo["reference"]["atlas"]}}
            self.server.save(connection, sid, session)
        return self._send(200, result)

    def _attempt(self, session, correct):
        now = time.time()
        wait = max(session["retry_at"], session["last_attempt"] + self.server.submit_interval) - now
        if wait > 0:
            seconds = max(1, int(wait + .999))
            return 429, {"status": "cooldown", "message": f"{seconds}초 뒤 다시 제출해 주세요.", "retry_after": seconds}
        session["last_attempt"] = now
        session["attempts"] += 1
        if correct:
            session["failures"] = 0
            return None
        session["failures"] += 1
        if session["failures"] >= 3:
            session["retry_at"] = now + min(10, 2 ** min(4, session["failures"] - 2))
        return 200, {"status": "incorrect", "message": "정답이 아닙니다. 그림을 다시 확인해 주세요."}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8765")))
    args = parser.parse_args()
    with CampaignServer((args.host, args.port)) as server:
        print(f"Human Check: http://{args.host}:{server.server_port}", flush=True)
        print(f"Mode: {'demo' if server.demo_mode else 'production'}; Ctrl+C to stop.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
