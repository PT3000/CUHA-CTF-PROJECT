from secrets import randbelow
from uuid import UUID


DRAW_COST = 150


def _ornament(ornament_id, name, weight, asset=None):
    return {"ornamentId": ornament_id, "name": name, "weight": weight, "asset": asset}


def _effect(effect, name, weight, asset=None):
    return {"effect": effect, "name": name, "weight": weight, "asset": asset}


DOLL_NAMES = (
    "미쿠", "테토", "네루", "린", "렌", "루카", "구미", "하쿠", "플라워",
    "카이토", "메이코", "카구야", "이로하", "야치요 (우산)", "IA", "탄지로",
    "네즈코", "젠이츠", "이노스케", "아리 (산타)", "아리 (K/DA)", "아리 (영혼의 꽃)",
    "레제 (산타)", "레제 (우산)", "레제 (겨울 코트)", "마키마",
)

# Integer basis points for a team that owns none of the items.
DRAW_ITEMS = (
    _ornament("14", "솔방울", 749, "images/season-pinecone.png"),
    _ornament("5", "지팡이 사탕", 749, "images/season-candy.png"),
    _effect("stars", "배경에 별 추가", 749),
    _ornament("3", "은빛 종", 749, "images/season-bell.png"),
    _ornament("15", "호랑가시나무 열매", 749, "images/season-holly.png"),
    _ornament("8", "전구 줄", 450, "images/season-cord.png"),
    _ornament("2", "빨간 방울", 375, "images/season-bauble.png"),
    _ornament("17", "은색 방울", 375, "images/season-silver-bauble.png"),
    _ornament("4", "눈꽃", 375, "images/season-snowflake.png"),
    _ornament("10", "선물 상자 장식", 375, "images/season-present.png"),
    _ornament("13", "진저브레드 맨", 321, "images/season-gingerbread.png"),
    _ornament("16", "금색 방울", 281, "images/season-gold-bauble.png"),
    _effect("moon", "달 띄우기", 225),
    _ornament("11", "눈사람", 225, "images/season-snowman.png"),
    _effect("night", "밤 배경", 225),
    _effect("indoor", "집 안 배경", 225, "images/winter-cottage.jpg"),
    _effect("window", "창문", 225, "images/cottage-window.png"),
    _effect("snowcover", "눈 쌓인 배경", 225),
    _effect("snowfall", "눈 내리는 배경", 225),
    _ornament("7", "왕리본", 225, "images/season-ribbon.png"),
    _ornament("9", "LED 전구 줄", 150),
    _ornament("6", "산타 썰매", 150, "images/season-santa.png"),
    _ornament("1", "황금 별", 141, "images/season-star.png"),
    _effect("fireplace", "벽난로", 112, "images/cottage-fireplace.png"),
    *(
        _ornament(f"doll-{number:02}", f"인형 {name}", 50, f"images/draw/doll-{number:02}.webp")
        for number, name in enumerate(DOLL_NAMES, start=1)
    ),
    _effect("santa-miku", "산타걸 미쿠 배경", 50, "images/draw/santa-miku.webp"),
)


class DrawError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def apply_draw(snapshot, payload, reserved=()):
    request_id = payload.get("requestId")
    if not isinstance(request_id, str) or len(request_id) != 36:
        raise DrawError("뽑기 요청 번호가 올바르지 않아요.")
    try:
        parsed = UUID(request_id)
    except ValueError:
        raise DrawError("뽑기 요청 번호가 올바르지 않아요.") from None
    request_id = request_id.lower()
    if parsed.version != 4 or str(parsed) != request_id:
        raise DrawError("뽑기 요청 번호가 올바르지 않아요.")

    previous = snapshot.get("drawReceipts", {}).get(request_id)
    if previous is not None:
        return previous

    inventory = snapshot["inventory"]
    effects = snapshot["purchasedEffects"]
    available = []
    for item in DRAW_ITEMS:
        if "ornamentId" in item:
            owned = inventory.get(item["ornamentId"], 0) > 0 or item["ornamentId"] in reserved
        else:
            owned = item["effect"] in effects
        if not owned:
            available.append(item)
    if not available:
        if any(not inventory.get(ornament, 0) for ornament in reserved):
            raise DrawError("남은 장식은 선물에 들어 있어요. 선물을 열어 주세요.", 409)
        raise DrawError("뽑을 수 있는 상품을 모두 모았어요.", 409)
    if snapshot["points"] < DRAW_COST:
        raise DrawError("뽑기 포인트가 부족해요.", 409)

    ticket = randbelow(sum(item["weight"] for item in available))
    for item in available:
        if ticket < item["weight"]:
            break
        ticket -= item["weight"]

    if "ornamentId" in item:
        inventory[item["ornamentId"]] = 1
        reward = {"ornamentId": item["ornamentId"], "name": item["name"]}
    else:
        effects.append(item["effect"])
        reward = {"effect": item["effect"], "name": item["name"]}
    snapshot["points"] -= DRAW_COST
    # Each successful draw permanently removes one item from the team's pool.
    snapshot.setdefault("drawReceipts", {})[request_id] = reward
    return reward
