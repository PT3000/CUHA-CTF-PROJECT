"""Final tree submissions and the team contest ballot."""

import hashlib
import hmac
import json
from copy import deepcopy
from io import BytesIO
from uuid import uuid4

from flask import Blueprint, abort, current_app, redirect, render_template, request, send_file, url_for
from sqlalchemy.dialects.mysql import MEDIUMBLOB
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import deferred

from CTFd.models import Teams, db
from CTFd.plugins import register_admin_plugin_menu_bar
from CTFd.utils.decorators import admins_only
from CTFd.utils.user import get_current_user

from . import TreeError, TreeState, _json, _lock_team_member, _settings, _team_identity, sync_team_rewards
from .artwork import render_tree_webp


contest = Blueprint("tree_contest", __name__, url_prefix="/christmas-tree")
BALLOT_TEMPLATE = "plugins/christmas_tree/templates/site/tree-vote.html"
MAX_SUBMISSION_BYTES = 512
NO_STORE = {"Cache-Control": "private, no-store"}
RENDERED_VOTING = "voting_v2"
RENDERED_CLOSED = "closed_v2"


class ContestPhase(db.Model):
    __tablename__ = "christmas_tree_contest_phase"

    id = db.Column(db.Integer, primary_key=True)
    stage = db.Column(db.String(12), nullable=False)


class TreeEntry(db.Model):
    __tablename__ = "christmas_tree_contest_entry"

    id = db.Column(db.String(32), primary_key=True)
    team_id = db.Column(db.Integer, db.ForeignKey("teams.id", ondelete="CASCADE"), unique=True, nullable=False)
    image = deferred(db.Column(
        db.LargeBinary().with_variant(MEDIUMBLOB(), "mysql").with_variant(MEDIUMBLOB(), "mariadb"),
        nullable=False,
    ))
    votes = db.Column(db.Integer, nullable=False, default=0)


class TreeEntryArtwork(db.Model):
    __tablename__ = "christmas_tree_entry_artwork"

    entry_id = db.Column(db.String(32), db.ForeignKey("christmas_tree_contest_entry.id", ondelete="CASCADE"), primary_key=True)
    state_revision = db.Column(db.Integer, nullable=False)
    image = deferred(db.Column(
        db.LargeBinary().with_variant(MEDIUMBLOB(), "mysql").with_variant(MEDIUMBLOB(), "mariadb"),
        nullable=False,
    ))


class BallotReceipt(db.Model):
    __tablename__ = "christmas_tree_ballot_receipt"

    # A receipt records participation only. It has no candidate or team column.
    token = db.Column(db.String(64), primary_key=True)


def _phase(lock=False):
    query = ContestPhase.query.filter_by(id=1)
    return (query.populate_existing().with_for_update() if lock else query).one()


def _eligible_entries():
    return db.session.query(TreeEntry.id, TreeEntry.team_id).join(Teams).filter(
        Teams.banned.is_(False), Teams.hidden.is_(False)
    )


def _rendered_entries():
    return _eligible_entries().join(TreeEntryArtwork, TreeEntryArtwork.entry_id == TreeEntry.id)


def _has_legacy_entries():
    return _eligible_entries().outerjoin(TreeEntryArtwork, TreeEntryArtwork.entry_id == TreeEntry.id).filter(
        TreeEntryArtwork.entry_id.is_(None)
    ).first() is not None


def submission_status(team_id):
    row = db.session.query(TreeEntry.id, TreeEntryArtwork.entry_id).outerjoin(
        TreeEntryArtwork, TreeEntryArtwork.entry_id == TreeEntry.id
    ).filter(TreeEntry.team_id == team_id).one_or_none()
    status = "missing" if row is None else ("submitted" if row.entry_id else "legacy")
    return _phase().stage == "submitting", status


def _receipt_token():
    key = current_app.secret_key
    if isinstance(key, str):
        key = key.encode()
    message = f"christmas-tree-ballot:{get_current_user().id}".encode()
    return hmac.new(key, message, hashlib.sha256).hexdigest()


def _submission_intent(team_id):
    if not request.is_json:
        raise TreeError("JSON 요청을 보내 주세요.", 415)
    if request.content_length is not None and request.content_length > MAX_SUBMISSION_BYTES:
        raise TreeError("트리 페이지를 새로고침하고 다시 제출해 주세요.", 413)
    body = request.stream.read(MAX_SUBMISSION_BYTES + 1)
    if len(body) > MAX_SUBMISSION_BYTES:
        raise TreeError("트리 페이지를 새로고침하고 다시 제출해 주세요.", 413)
    try:
        payload = json.loads(body)
    except (ValueError, RecursionError):
        raise TreeError("제출 요청을 읽을 수 없어요.") from None
    if (not isinstance(payload, dict) or set(payload) != {"teamId", "layoutVersion"}
            or type(payload["teamId"]) is not int or type(payload["layoutVersion"]) is not int):
        raise TreeError("트리 페이지를 새로고침하고 다시 제출해 주세요.")
    if payload["teamId"] != team_id:
        raise TreeError("소속 팀이 바뀌었어요. 페이지를 새로고침해 주세요.", 409)
    return payload["layoutVersion"]


def _entry_state(team_id, user_id, layout_version):
    if not _lock_team_member(team_id, user_id, visible=True):
        raise TreeError("이 팀의 트리를 제출할 수 없어요.", 403)
    row = TreeState.query.filter_by(team_id=team_id).populate_existing().with_for_update().one_or_none()
    if row is None or row.snapshot["layoutVersion"] != layout_version:
        raise TreeError("저장된 트리가 바뀌었어요. 최신 배치를 확인해 주세요.", 409)
    snapshot = deepcopy(row.snapshot)
    sync_team_rewards(snapshot, team_id, _settings())
    if snapshot != row.snapshot:
        row.snapshot = snapshot
        row.revision += 1
    if snapshot["points"] < 0:
        db.session.commit()
        raise TreeError("풀이 보상 정정으로 포인트가 부족해요. 잔액을 회복한 뒤 제출해 주세요.", 409)
    return snapshot, row.revision


@contest.post("/api/entry")
def submit_entry():
    try:
        team_id, _ = _team_identity()
        user_id = get_current_user().id
        layout_version = _submission_intent(team_id)
        db.session.rollback()
        if _phase(lock=True).stage != "submitting":
            db.session.rollback()
            return _json({"error": "트리 제출이 마감됐어요.", "closed": True}, 409)
        snapshot, revision = _entry_state(team_id, user_id, layout_version)
        cached = db.session.query(TreeEntryArtwork.entry_id).join(TreeEntry).filter(
            TreeEntry.team_id == team_id, TreeEntryArtwork.state_revision == revision
        ).first()
        db.session.commit()
        if cached is not None:
            return _json({"submitted": True})
        # The CPU-intensive render runs without holding a database transaction.
        photo = render_tree_webp(snapshot)
        if _phase(lock=True).stage != "submitting":
            db.session.rollback()
            return _json({"error": "트리 제출이 마감됐어요.", "closed": True}, 409)
        _, latest_revision = _entry_state(team_id, user_id, layout_version)
        if revision != latest_revision:
            db.session.commit()
            raise TreeError("트리 상태가 바뀌었어요. 확인 후 다시 제출해 주세요.", 409)
        entry = TreeEntry.query.filter_by(team_id=team_id).one_or_none()
        if entry is None:
            # The legacy image column is NOT NULL in existing installations.
            entry = TreeEntry(id=uuid4().hex, team_id=team_id, image=b"")
            db.session.add(entry)
            db.session.flush()
        artwork = db.session.get(TreeEntryArtwork, entry.id)
        if artwork is None:
            db.session.add(TreeEntryArtwork(entry_id=entry.id, state_revision=revision, image=photo))
        else:
            artwork.state_revision = revision
            artwork.image = photo
        db.session.commit()
    except TreeError as error:
        db.session.rollback()
        return _json({"error": str(error)}, error.status)
    return _json({"submitted": True})


def _voter_team():
    try:
        return _team_identity()[0]
    except TreeError as error:
        if error.status == 401:
            return None
        abort(error.status, description=str(error))


@contest.route("/vote", methods=["GET", "POST"])
def vote():
    team_id = _voter_team()
    if team_id is None:
        return redirect(url_for("auth.login", next=request.path))

    token = _receipt_token()
    if request.method == "POST":
        user_id = get_current_user().id
        db.session.rollback()
        stage = _phase(lock=True).stage
        if stage not in (RENDERED_VOTING, "voting"):
            abort(409, description="지금은 투표할 수 없어요.")
        if not _lock_team_member(team_id, user_id):
            abort(403, description="팀 자격이 바뀌었어요. 페이지를 새로고침해 주세요.")
        if stage == "voting" and _has_legacy_entries():
            abort(409, description="이전 방식의 출품작이 있어 투표가 일시 중단됐어요.")
        candidate = _rendered_entries().filter(TreeEntry.id == request.form.get("entry"))
        entry = candidate.one_or_none()
        if entry is None:
            abort(404, description="제출된 트리를 찾을 수 없어요.")
        if entry.team_id == team_id:
            abort(403, description="자기 팀 트리에는 투표할 수 없어요.")
        if db.session.get(BallotReceipt, token) is None:
            db.session.add(BallotReceipt(token=token))
            TreeEntry.query.filter_by(id=entry.id).update({TreeEntry.votes: TreeEntry.votes + 1})
            try:
                db.session.commit()
            except IntegrityError:
                db.session.rollback()
                if db.session.get(BallotReceipt, token) is None:
                    raise
        return redirect(url_for(".vote"), code=303)

    stage = _phase().stage
    candidates = []
    paused = stage == "voting" and _has_legacy_entries()
    if stage in (RENDERED_VOTING, "voting") and not paused:
        candidates = [
            {"id": row.id, "name": row.name, "own": row.team_id == team_id}
            for row in _rendered_entries().add_columns(Teams.name).order_by(TreeEntry.id).all()
        ]
    voted = db.session.get(BallotReceipt, token) is not None
    return render_template(BALLOT_TEMPLATE, stage=stage.removesuffix("_v2"), paused=paused, candidates=candidates, voted=voted), NO_STORE


@contest.get("/entries/<entry_id>.webp")
def entry_image(entry_id):
    if _voter_team() is None:
        abort(404)
    stage = _phase().stage
    if stage not in (RENDERED_VOTING, "voting") or (stage == "voting" and _has_legacy_entries()):
        abort(404)
    entry = _rendered_entries().add_columns(TreeEntryArtwork.image).filter(TreeEntry.id == entry_id).one_or_none()
    if entry is None:
        abort(404)
    response = send_file(BytesIO(entry.image), mimetype="image/webp", max_age=0)
    response.headers.update(NO_STORE)
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@contest.route("/vote/manage", methods=["GET", "POST"])
@admins_only
def manage():
    if request.method == "POST":
        phase = _phase(lock=True)
        step = request.form.get("step")
        if step == "open" and phase.stage == "submitting":
            if _rendered_entries().count() < 2:
                abort(409, description="투표를 열려면 두 팀 이상 제출해야 해요.")
            phase.stage = RENDERED_VOTING
        elif step == "close" and phase.stage in (RENDERED_VOTING, "voting"):
            phase.stage = RENDERED_CLOSED if phase.stage == RENDERED_VOTING else "closed"
        else:
            abort(409, description="이미 진행 상태가 바뀌었어요.")
        db.session.commit()
        return redirect(url_for(".manage"), code=303)

    stage = _phase().stage
    legacy = stage in ("submitting", "voting", "closed") and _has_legacy_entries()
    entries = _eligible_entries() if stage == "closed" else _rendered_entries()
    results = []
    if stage in (RENDERED_CLOSED, "closed"):
        results = entries.add_columns(Teams.name, TreeEntry.votes).order_by(TreeEntry.votes.desc(), Teams.name).all()
    return render_template(BALLOT_TEMPLATE, stage=stage.removesuffix("_v2"), manage=True, legacy=legacy,
                           entry_count=entries.count(), results=results), NO_STORE


def register_contest(app):
    for model in (ContestPhase, TreeEntry, TreeEntryArtwork, BallotReceipt):
        model.__table__.create(bind=db.engine, checkfirst=True)
    if db.session.get(ContestPhase, 1) is None:
        db.session.add(ContestPhase(id=1, stage="submitting"))
        try:
            db.session.commit()
        except IntegrityError:
            db.session.rollback()
            if db.session.get(ContestPhase, 1) is None:
                raise
    app.register_blueprint(contest)
    register_admin_plugin_menu_bar("트리 투표", "/christmas-tree/vote/manage")
