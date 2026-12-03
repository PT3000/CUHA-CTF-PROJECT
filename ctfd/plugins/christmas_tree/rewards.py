"""Per-team bookkeeping for confirmed solves and individually redeemable gifts."""

from secrets import SystemRandom
from uuid import uuid4


GIFT_ORNAMENT_IDS = ("1", "2", "3", "4", "5")
GIFT_POINTS = 300


class GiftError(ValueError):
    def __init__(self, message, status=409):
        super().__init__(message)
        self.status = status


def _gift(reward):
    return {"id": uuid4().hex, "reward": reward, "opened": False}


def _initialize(snapshot):
    # Older snapshots have no per-solve amounts or gift receipts. Preserve those
    # historical credits and deduplicate their challenge IDs across corrections.
    old_ids = snapshot["rewardedChallengeIds"]
    pending = snapshot["pendingGifts"]
    inventory = snapshot["inventory"]
    order = SystemRandom().sample(GIFT_ORNAMENT_IDS, len(GIFT_ORNAMENT_IDS))
    missing = [key for key in order if not inventory.get(key, 0)]
    legacy_gifts = []
    for _ in range(pending):
        reward = {"ornamentId": missing.pop()} if missing else {"points": GIFT_POINTS}
        legacy_gifts.append(_gift(reward))
    snapshot["legacyGifts"] = legacy_gifts
    snapshot["legacyRewardedIds"] = list(old_ids)
    available_slots = max(0, len(GIFT_ORNAMENT_IDS) - max(len(old_ids), pending))
    # Future solve gifts follow a team-specific draw made once. Paid draws and
    # the order in which the team opens its gifts cannot change their value.
    claimed = {g["reward"].get("ornamentId") for g in legacy_gifts}
    preferred = [key for key in missing if key not in claimed]
    rest = [key for key in order if key not in preferred and key not in claimed]
    snapshot["giftOrder"] = (preferred + rest)[:available_slots]
    snapshot["solveRewards"] = {}


def _current_gifts(snapshot):
    yield from snapshot["legacyGifts"]
    for entry in sorted(snapshot["solveRewards"].values(), key=lambda entry: entry["position"]):
        if entry["active"]:
            yield entry["gift"]


def pending_gifts(snapshot):
    return [gift for gift in _current_gifts(snapshot) if not gift["opened"]]


def reserved_ornaments(snapshot):
    return {gift["reward"]["ornamentId"] for gift in pending_gifts(snapshot)
            if "ornamentId" in gift["reward"]}


def _credited_ids(snapshot):
    return set(snapshot["legacyRewardedIds"]) | {int(key) for key in snapshot["solveRewards"]}


def _mirrors_changed(snapshot):
    return (set(snapshot["rewardedChallengeIds"]) != _credited_ids(snapshot)
            or snapshot["pendingGifts"] != len(pending_gifts(snapshot)))


def _grant_gift(snapshot, gift):
    reward = gift["reward"]
    if "points" in reward:
        snapshot["points"] += reward["points"]
    else:
        ornament = reward["ornamentId"]
        if snapshot["inventory"].get(ornament, 0):
            reward["alreadyOwned"] = True
        else:
            snapshot["inventory"][ornament] = 1
            reward.pop("alreadyOwned", None)


def open_gift(snapshot, gift_id):
    if not isinstance(gift_id, str) or len(gift_id) != 32:
        raise GiftError("선물을 다시 선택해 주세요. 이전 화면이라면 새로고침해 주세요.", 400)
    for gift in _current_gifts(snapshot):
        if gift["id"] == gift_id:
            if not gift["opened"]:
                _grant_gift(snapshot, gift)
                gift["opened"] = True
                snapshot["pendingGifts"] -= 1
            return gift["reward"]
    raise GiftError("더 이상 열 수 없는 선물이에요. 선물 목록을 확인해 주세요.")


def _withdraw_gift(snapshot, gift):
    reward = gift["reward"]
    if "points" in reward:
        snapshot["points"] -= reward["points"]
    elif not reward.get("alreadyOwned"):
        ornament = reward["ornamentId"]
        inventory = snapshot["inventory"]
        remaining = max(0, inventory.get(ornament, 0) - 1)
        if remaining:
            inventory[ornament] = remaining
        else:
            inventory.pop(ornament, None)
        return ornament


def _trim_returned_placements(snapshot, returned):
    if not returned:
        return
    remaining = {key: snapshot["inventory"].get(key, 0) for key in returned}
    placements = []
    for item in snapshot["placements"]:
        key = item["ornamentId"]
        if key in remaining:
            if not remaining[key]:
                continue
            remaining[key] -= 1
        placements.append(item)
    if len(placements) != len(snapshot["placements"]):
        snapshot["placements"] = placements
        snapshot["layoutVersion"] += 1


def rewards_need_sync(snapshot, confirmed, solved):
    ledger = snapshot.get("solveRewards")
    if ledger is None:
        return True
    if _mirrors_changed(snapshot) or confirmed - _credited_ids(snapshot):
        return True
    return any(entry["active"] != (int(key) in solved) for key, entry in ledger.items())


def _basic_awards(ledger, solved, order):
    active = sorted((key for key in ledger if int(key) in solved), key=lambda key: ledger[key]["position"])
    first = active[:len(order)]
    assigned = {key: order[ledger[key]["position"]] for key in first if ledger[key]["position"] < len(order)}
    occupied = set(assigned.values())
    available = (ornament for ornament in order if ornament not in occupied)
    # Keep original basic gifts in their slots. Corrected solves can leave a
    # vacant slot: the next valid solve receives it instead of a surplus bonus.
    return {key: assigned[key] if key in assigned else next(available) for key in first}


def sync_rewards(snapshot, confirmed, solved, points_per_solve):
    if "solveRewards" not in snapshot:
        _initialize(snapshot)
    elif _mirrors_changed(snapshot):
        # A downgraded writer cannot record which gift it opened. Never replay
        # old unsourced changes as new awards or overwrite the team's assets.
        raise GiftError("이전 버전에서 변경된 보상 기록의 운영자 확인이 필요해요.")
    ledger = snapshot["solveRewards"]
    for challenge_id in sorted(confirmed - _credited_ids(snapshot)):
        ledger[str(challenge_id)] = {
            "position": len(ledger), "points": points_per_solve, "active": False, "gift": _gift({}),
        }
    basics = _basic_awards(ledger, solved, snapshot["giftOrder"])
    to_grant = []
    returned = set()
    for key, entry in ledger.items():
        active = int(key) in solved
        gift = entry["gift"]
        changed_reward = active and (not gift["reward"] or gift["reward"].get("ornamentId") != basics.get(key))
        changed_solve = active != entry["active"]
        if not changed_solve and not changed_reward:
            continue
        if changed_solve:
            # Carry spent credit as debt until other income repays it.
            snapshot["points"] += entry["points"] if active else -entry["points"]
        if gift["opened"] and entry["active"]:
            ornament = _withdraw_gift(snapshot, gift)
            if ornament:
                returned.add(ornament)
        if changed_reward:
            gift["reward"] = {"ornamentId": basics[key]} if key in basics else {"points": GIFT_POINTS}
        if gift["opened"] and active:
            to_grant.append(gift)
        entry["active"] = active
    for gift in to_grant:
        _grant_gift(snapshot, gift)
    _trim_returned_placements(snapshot, returned)
    # Older binaries consult these fields. Keeping all prior IDs prevents an
    # older writer from repaying a solve after a rollback.
    snapshot["rewardedChallengeIds"] = sorted(_credited_ids(snapshot))
    snapshot["pendingGifts"] = len(pending_gifts(snapshot))
