"""CTFd plugin for the team Christmas tree event."""

import json
import os
import re
from collections import Counter
from copy import deepcopy
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path

from flask import (
    Blueprint,
    abort,
    current_app,
    jsonify,
    redirect,
    render_template,
    request,
    send_from_directory,
    session,
    url_for,
)
from sqlalchemy.exc import IntegrityError

from CTFd.models import Challenges, Solves, Teams, Users, db
from CTFd.utils.config import is_teams_mode
from CTFd.utils.user import get_current_user, is_verified

from .draw import DRAW_COST, DRAW_ITEMS, DrawError, apply_draw
from .rewards import (
    GIFT_ORNAMENT_IDS, GiftError, open_gift, pending_gifts, reserved_ornaments,
    rewards_need_sync, sync_rewards,
)
from .site import register_site


ASSETS = Path(__file__).resolve().with_name("assets")
TREE_TEMPLATE = "plugins/christmas_tree/templates/site/tree.html"
CORD_IDS = {"8", "9"}
TREE_STYLE_COUNT = 5
MAX_PLACEMENTS = 256
MAX_ACTION_BYTES = 96 * 1024
ASSET_REFERENCE = re.compile(
    r"\./([a-z][a-z0-9-]*\.(?:css|js|webp)|images/[a-z][a-z0-9-]*\.(?:png|jpg))"
    r"(?:\?v=[0-9a-f]{12})?"
)
blueprint = Blueprint("christmas_tree", __name__, url_prefix="/christmas-tree")


class TreeState(db.Model):
    __tablename__ = "christmas_tree_state"

    team_id = db.Column(db.Integer, db.ForeignKey("teams.id", ondelete="CASCADE"), primary_key=True)
    revision = db.Column(db.Integer, nullable=False, default=0)
    snapshot = db.Column(db.JSON, nullable=False)


class TreeCatalogue(HTMLParser):
    def __init__(self, markup):
        super().__init__()
        self.ornaments = {item["ornamentId"] for item in DRAW_ITEMS if "ornamentId" in item}
        self.effects = {item["effect"] for item in DRAW_ITEMS if "effect" in item}
        self.assets = {item["asset"] for item in DRAW_ITEMS if item["asset"]}
        self.feed(markup)
        self.close()
        if not set(GIFT_ORNAMENT_IDS + ("10",)).union(CORD_IDS) <= self.ornaments:
            raise ValueError("The Christmas tree catalogue is missing ornaments used by the game.")

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if value and (key in ("src", "href") or key.startswith("data-growth-")):
                match = ASSET_REFERENCE.fullmatch(value)
                if match:
                    self.assets.add(match[1])


@dataclass(frozen=True)
class TreeSettings:
    catalogue: TreeCatalogue
    challenge_ids: frozenset[int]
    starting_points: int
    points_per_solve: int


class TreeError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


class TeamRequired(TreeError):
    def __init__(self):
        super().__init__("팀에 먼저 가입해 주세요.", 403)


def _settings():
    return current_app.extensions["christmas_tree"]


def _integer_setting(name, default):
    value = int(os.environ.get(name, default))
    if value < 0:
        raise ValueError(f"{name} must be a non-negative integer.")
    return value


def _team_identity():
    user = get_current_user()
    if user is None:
        raise TreeError("로그인해 주세요.", 401)
    if not is_teams_mode():
        raise TreeError("트리 꾸미기는 팀 모드에서 이용할 수 있어요.", 403)
    if user.banned or not is_verified():
        raise TreeError("이 계정으로 트리 꾸미기를 이용할 수 없어요.", 403)
    team = None
    if user.team_id is not None:
        team = (
            db.session.query(Teams.id, Teams.name, Teams.banned)
            .filter_by(id=user.team_id)
            .one_or_none()
        )
    if team is None:
        raise TeamRequired()
    if team.banned:
        raise TreeError("이 팀은 트리 꾸미기를 이용할 수 없어요.", 403)
    return team.id, team.name


def _lock_team_member(team_id, user_id, *, visible=False):
    team = db.session.query(Teams.id).filter_by(id=team_id, banned=False)
    if visible:
        team = team.filter_by(hidden=False)
    if team.with_for_update().one_or_none() is None:
        return False
    member = db.session.query(Users.id).filter_by(id=user_id, team_id=team_id, banned=False)
    return member.with_for_update().one_or_none() is not None


def _initial_snapshot(points):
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


def _team_solve_progress(team_id, challenge_ids):
    eligible = db.session.query(Challenges.id).filter(Challenges.state == "visible")
    if challenge_ids:
        eligible = eligible.filter(Challenges.id.in_(challenge_ids))
    eligible_ids = {key for (key,) in eligible}
    # Visibility controls new awards. An existing grant is revoked only when
    # the team no longer has the solve, not when organizers hide a challenge.
    solved = {key for (key,) in db.session.query(Solves.challenge_id).filter_by(team_id=team_id)}
    return eligible_ids & solved, len(eligible_ids), solved


def sync_team_rewards(snapshot, team_id, settings):
    confirmed, total, solved = _team_solve_progress(team_id, settings.challenge_ids)
    try:
        sync_rewards(snapshot, confirmed, solved, settings.points_per_solve)
    except GiftError as error:
        raise TreeError(str(error), error.status) from error
    return confirmed, total


def _toggle_effect(snapshot, payload, catalogue):
    effect = payload.get("effect")
    active = payload.get("active")
    if not isinstance(effect, str) or effect not in catalogue.effects or type(active) is not bool:
        raise TreeError("배경 선택이 올바르지 않아요.")
    if effect not in snapshot["purchasedEffects"]:
        raise TreeError("먼저 배경을 획득해 주세요.", 409)
    active_effects = set(snapshot["activeEffects"])
    if active:
        if effect == "indoor":
            active_effects.discard("santa-miku")
        elif effect == "santa-miku":
            active_effects.discard("indoor")
        active_effects.add(effect)
    else:
        active_effects.discard(effect)
    snapshot["activeEffects"] = sorted(active_effects)


def _coordinate(placement, key):
    value = placement.get(key)
    if type(value) not in (int, float) or not 0 <= value <= 1:
        raise TreeError("장식 좌표는 트리 화면 안에 있어야 해요.")
    return value


def _save_layout(snapshot, payload, catalogue):
    version = payload.get("layoutVersion")
    if type(version) is not int or version != snapshot["layoutVersion"]:
        raise TreeError("다른 팀원이 트리를 먼저 저장했어요. 최신 배치를 확인해 주세요.", 409)

    growth = payload.get("growth")
    placements = payload.get("placements")
    if type(growth) is not int or not 1 <= growth <= TREE_STYLE_COUNT:
        raise TreeError("선택할 수 없는 트리 종류예요.")
    if not isinstance(placements, list) or len(placements) > MAX_PLACEMENTS:
        raise TreeError(f"장식은 최대 {MAX_PLACEMENTS}개까지 놓을 수 있어요.")

    validated = []
    counts = Counter()
    for placement in placements:
        if not isinstance(placement, dict):
            raise TreeError("장식 배치 데이터가 올바르지 않아요.")
        ornament = placement.get("ornamentId")
        size = placement.get("size")
        if not isinstance(ornament, str) or ornament not in catalogue.ornaments:
            raise TreeError("알 수 없는 장식이에요.")
        if type(size) is not int or size not in range(30, 161, 10):
            raise TreeError("장식 크기는 30%에서 160%까지 10% 단위로 설정할 수 있어요.")

        counts[ornament] += 1
        if counts[ornament] > snapshot["inventory"].get(ornament, 0):
            raise TreeError("보유 수량보다 많이 배치할 수 없어요.")
        entry = {
            "ornamentId": ornament,
            "x": _coordinate(placement, "x"),
            "y": _coordinate(placement, "y"),
            "size": size,
        }
        if ornament in CORD_IDS:
            entry["startX"] = _coordinate(placement, "startX")
            entry["startY"] = _coordinate(placement, "startY")
        if ornament == "10":
            color = placement.get("presentColor", 0)
            if type(color) is not int or color not in range(5):
                raise TreeError("선물 상자 색상이 올바르지 않아요.")
            entry["presentColor"] = color
        validated.append(entry)

    if validated != snapshot["placements"] or growth != snapshot["growth"]:
        snapshot["placements"] = validated
        snapshot["growth"] = growth
        snapshot["layoutVersion"] += 1


TREE_ACTIONS = {
    "draw": lambda snapshot, payload, catalogue: apply_draw(snapshot, payload, reserved_ornaments(snapshot)),
    "toggle-effect": _toggle_effect,
    "open-gift": lambda snapshot, payload, catalogue: open_gift(snapshot, payload.get("giftId")),
    "save-layout": _save_layout,
}


def _json(payload, status=200):
    response = jsonify(payload)
    response.headers["Cache-Control"] = "no-store"
    return response, status


def _serialize(snapshot, confirmed, total, team_id, team_name):
    state = {key: snapshot[key] for key in (
        "points", "inventory", "purchasedEffects", "activeEffects", "placements", "growth", "layoutVersion",
    )}
    gift_ids = [gift["id"] for gift in pending_gifts(snapshot)]
    state.update(
        pendingGifts=len(gift_ids),
        pendingGiftIds=gift_ids,
        reservedOrnamentIds=sorted(reserved_ornaments(snapshot)),
        drawCost=DRAW_COST,
        drawItems=DRAW_ITEMS,
        solved=len(confirmed),
        total=total,
        # Already-open tree pages still read this field until they reload.
        growthThresholds=[0] * TREE_STYLE_COUNT,
        maxPlacements=MAX_PLACEMENTS,
        csrfToken=session.get("nonce"),
        challengeUrl=url_for("challenges.listing"),
        teamId=team_id,
        teamName=team_name,
    )
    return state


def _team_request(payload=None):
    try:
        team_id, team_name = _team_identity()
    except TreeError as error:
        return _json({"error": str(error)}, error.status)

    handler = None
    if payload is not None:
        action = payload.get("action")
        if action == "purchase":
            return _json({"error": "장식 상점이 뽑기로 바뀌었어요. 페이지를 새로고침해 주세요."}, 400)
        if not isinstance(action, str) or action not in TREE_ACTIONS:
            return _json({"error": "알 수 없는 트리 작업이에요."}, 400)
        handler = TREE_ACTIONS[action]
        if "expectedTeamId" in payload and (
            type(payload["expectedTeamId"]) is not int or payload["expectedTeamId"] != team_id
        ):
            return _json({"error": "소속 팀이 변경됐어요. 트리를 새로고침해 주세요."}, 409)

    settings = _settings()
    if payload is None:
        row = TreeState.query.filter_by(team_id=team_id).one_or_none()
        if row is not None:
            confirmed, total, solved = _team_solve_progress(team_id, settings.challenge_ids)
            if not rewards_need_sync(row.snapshot, confirmed, solved):
                return _json({"state": _serialize(row.snapshot, confirmed, total, team_id, team_name)})

    user_id = get_current_user().id
    # The identity checks (and any preliminary state read) can start a
    # repeatable-read snapshot. Reconcile solves after taking the team lock.
    db.session.rollback()

    for _ in range(3):
        # Lock the existing parent row first. Concurrent initializers never compete for a missing state row.
        if not _lock_team_member(team_id, user_id):
            db.session.rollback()
            return _json({"error": "이 팀은 트리 꾸미기를 이용할 수 없어요."}, 403)
        row = TreeState.query.filter_by(team_id=team_id).with_for_update().one_or_none()
        snapshot = deepcopy(row.snapshot) if row else _initial_snapshot(settings.starting_points)
        try:
            confirmed, total = sync_team_rewards(snapshot, team_id, settings)
        except TreeError as error:
            db.session.rollback()
            return _json({"error": str(error)}, error.status)

        error = reward = None
        if handler is not None:
            try:
                reward = handler(snapshot, payload, settings.catalogue)
            except (TreeError, DrawError, GiftError) as caught:
                error = caught

        try:
            if row is None:
                db.session.add(TreeState(team_id=team_id, snapshot=snapshot))
            elif snapshot != row.snapshot:
                updated = TreeState.query.filter_by(team_id=team_id, revision=row.revision).update(
                    {TreeState.snapshot: snapshot, TreeState.revision: row.revision + 1},
                    synchronize_session=False,
                )
                if updated != 1:
                    db.session.rollback()
                    continue
            db.session.commit()
        except IntegrityError:
            db.session.rollback()
            if row is None:
                # Two requests can race to initialize the same team before its row exists.
                continue
            raise

        result = {"state": _serialize(snapshot, confirmed, total, team_id, team_name)}
        if error:
            result["error"] = str(error)
            return _json(result, error.status)
        if reward is not None:
            result["reward"] = reward
        return _json(result)

    return _json({"error": "팀 트리가 갱신 중이에요. 잠시 후 다시 시도해 주세요."}, 409)


@blueprint.get("/")
def page():
    try:
        team_id, _ = _team_identity()
    except TeamRequired:
        return redirect(url_for("teams.private", next=request.path))
    except TreeError as error:
        if error.status == 401:
            return redirect(url_for("auth.login", next=request.full_path))
        abort(error.status, description=str(error))
    from .contest import submission_status

    submissions_open, entry_status = submission_status(team_id)
    return render_template(
        TREE_TEMPLATE, submissions_open=submissions_open, entry_status=entry_status
    ), {"Cache-Control": "private, no-store"}


@blueprint.get("/<path:name>")
def asset(name):
    if name not in _settings().catalogue.assets:
        abort(404)
    return send_from_directory(ASSETS, name, max_age=300)


@blueprint.get("/api/state")
def state():
    return _team_request()


@blueprint.post("/api/action")
def action():
    if not request.is_json:
        return _json({"error": "JSON 요청을 보내 주세요."}, 415)
    if request.content_length is not None and request.content_length > MAX_ACTION_BYTES:
        return _json({"error": "저장할 장식 데이터가 너무 커요."}, 413)
    body = request.stream.read(MAX_ACTION_BYTES + 1)
    if len(body) > MAX_ACTION_BYTES:
        return _json({"error": "저장할 장식 데이터가 너무 커요."}, 413)
    try:
        payload = json.loads(body)
    except (ValueError, RecursionError):
        return _json({"error": "트리 작업을 읽을 수 없어요."}, 400)
    if not isinstance(payload, dict):
        return _json({"error": "트리 작업을 읽을 수 없어요."}, 400)
    return _team_request(payload)


def load(app):
    from .contest import register_contest

    markup, _, _ = app.jinja_loader.get_source(app.jinja_env, TREE_TEMPLATE)
    catalogue = TreeCatalogue(markup)
    missing = {name for name in catalogue.assets if not (ASSETS / name).is_file()}
    if missing:
        raise ValueError(f"Missing Christmas tree assets: {', '.join(sorted(missing))}")

    raw_ids = os.environ.get("CHRISTMAS_TREE_CHALLENGE_IDS", "")
    challenge_ids = frozenset(int(value.strip()) for value in raw_ids.split(",") if value.strip())
    if any(challenge_id <= 0 for challenge_id in challenge_ids):
        raise ValueError("CHRISTMAS_TREE_CHALLENGE_IDS requires positive challenge IDs.")

    app.extensions["christmas_tree"] = TreeSettings(
        catalogue,
        challenge_ids,
        _integer_setting("CHRISTMAS_TREE_STARTING_POINTS", 1000),
        _integer_setting("CHRISTMAS_TREE_POINTS_PER_SOLVE", 500),
    )
    TreeState.__table__.create(bind=db.engine, checkfirst=True)
    app.register_blueprint(blueprint)
    register_contest(app)
    register_site(app, ASSETS)
