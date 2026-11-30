"""Final tree submissions and the team contest ballot."""

import base64
import hashlib
import hmac
import json
from io import BytesIO
from uuid import uuid4

from flask import Blueprint, abort, current_app, redirect, render_template, request, send_file, url_for
from PIL import Image
from sqlalchemy.dialects.mysql import MEDIUMBLOB
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import deferred

from CTFd.models import Teams, db
from CTFd.plugins import register_admin_plugin_menu_bar
from CTFd.utils.decorators import admins_only
from CTFd.utils.user import get_current_user

from . import TreeError, _json, _team_identity


contest = Blueprint("tree_contest", __name__, url_prefix="/christmas-tree")
BALLOT_TEMPLATE = "plugins/christmas_tree/templates/site/tree-vote.html"
MAX_IMAGE_BYTES = 4 * 1024 * 1024
MAX_REQUEST_BYTES = ((MAX_IMAGE_BYTES + 2) // 3) * 4 + 128
MAX_EDGE = 1600
NO_STORE = {"Cache-Control": "private, no-store"}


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


class BallotReceipt(db.Model):
    __tablename__ = "christmas_tree_ballot_receipt"

    # A receipt records participation only. It has no candidate or team column.
    token = db.Column(db.String(64), primary_key=True)


def _phase(lock=False):
    query = ContestPhase.query.filter_by(id=1)
    return (query.with_for_update() if lock else query).one()


def _eligible_entries():
    return db.session.query(TreeEntry.id, TreeEntry.team_id).join(Teams).filter(
        Teams.banned.is_(False), Teams.hidden.is_(False)
    )


def submission_status(team_id):
    submitted = db.session.query(TreeEntry.id).filter_by(team_id=team_id).first() is not None
    return _phase().stage == "submitting", submitted


def _receipt_token():
    key = current_app.secret_key
    if isinstance(key, str):
        key = key.encode()
    message = f"christmas-tree-ballot:{get_current_user().id}".encode()
    return hmac.new(key, message, hashlib.sha256).hexdigest()


def _read_photo():
    if not request.is_json:
        raise TreeError("사진을 읽을 수 없어요.", 415)
    if request.content_length is not None and request.content_length > MAX_REQUEST_BYTES:
        raise TreeError("사진 크기가 너무 커요.", 413)
    body = request.stream.read(MAX_REQUEST_BYTES + 1)
    if len(body) > MAX_REQUEST_BYTES:
        raise TreeError("사진 크기가 너무 커요.", 413)

    try:
        payload = json.loads(body)
        if not isinstance(payload, dict) or not isinstance(payload.get("image"), str):
            raise ValueError
        raw = base64.b64decode(payload["image"], validate=True)
        if len(raw) > MAX_IMAGE_BYTES:
            raise TreeError("사진 크기가 너무 커요.", 413)
        with Image.open(BytesIO(raw), formats=["PNG"]) as source:
            if getattr(source, "is_animated", False) or max(source.size) > MAX_EDGE:
                raise ValueError
            # Re-encode only pixels so submitted metadata never reaches the gallery.
            output = BytesIO()
            source.convert("RGB").save(output, "WEBP", quality=90)
            return output.getvalue()
    except TreeError:
        raise
    except (ValueError, OSError, RecursionError, Image.DecompressionBombError):
        raise TreeError("트리 사진을 읽을 수 없어요. 다시 제출해 주세요.") from None


@contest.post("/api/entry")
def submit_entry():
    try:
        team_id, _ = _team_identity()
        if _phase().stage != "submitting":
            raise TreeError("트리 제출이 마감됐어요.", 409)
        db.session.rollback()
        photo = _read_photo()
        if _phase(lock=True).stage != "submitting":
            raise TreeError("트리 제출이 마감됐어요.", 409)
        team = db.session.query(Teams.id).filter_by(id=team_id, hidden=False, banned=False).with_for_update().one_or_none()
        if team is None:
            raise TreeError("이 팀은 트리를 제출할 수 없어요.", 403)
        entry = TreeEntry.query.filter_by(team_id=team_id).one_or_none()
        if entry is None:
            entry = TreeEntry(id=uuid4().hex, team_id=team_id)
            db.session.add(entry)
        entry.image = photo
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
        db.session.rollback()
        if _phase(lock=True).stage != "voting":
            abort(409, description="지금은 투표할 수 없어요.")
        candidate = _eligible_entries().filter(TreeEntry.id == request.form.get("entry"))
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
    if stage == "voting":
        candidates = [
            {"id": row.id, "name": row.name, "own": row.team_id == team_id}
            for row in _eligible_entries().add_columns(Teams.name).order_by(TreeEntry.id).all()
        ]
    voted = db.session.get(BallotReceipt, token) is not None
    return render_template(BALLOT_TEMPLATE, stage=stage, candidates=candidates, voted=voted), NO_STORE


@contest.get("/entries/<entry_id>.webp")
def entry_image(entry_id):
    if _voter_team() is None or _phase().stage != "voting":
        abort(404)
    entry = _eligible_entries().add_columns(TreeEntry.image).filter(TreeEntry.id == entry_id).one_or_none()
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
            if _eligible_entries().count() < 2:
                abort(409, description="투표를 열려면 두 팀 이상 제출해야 해요.")
            phase.stage = "voting"
        elif step == "close" and phase.stage == "voting":
            phase.stage = "closed"
        else:
            abort(409, description="이미 진행 상태가 바뀌었어요.")
        db.session.commit()
        return redirect(url_for(".manage"), code=303)

    stage = _phase().stage
    entries = _eligible_entries()
    results = []
    if stage == "closed":
        results = entries.add_columns(Teams.name, TreeEntry.votes).order_by(TreeEntry.votes.desc(), Teams.name).all()
    return render_template(BALLOT_TEMPLATE, stage=stage, manage=True, entry_count=entries.count(), results=results), NO_STORE


def register_contest(app):
    for model in (ContestPhase, TreeEntry, BallotReceipt):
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
