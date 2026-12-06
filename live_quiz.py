"""
server.py 에 붙는 실시간 퀴즈 경로 (카훗 형식)
------------------------------------------------------------------
  /api/live/host  (관리자 토큰 필요)  퀴즈 만들기 · 시작 · 다음 문항 · 정답 공개 · 종료 · 진행 상태
  /api/live/play  (토큰 없이 공개)    학생 입장(성명 · 학번) · 진행 상태 · 답 보내기

  - 진행 상태는 이 서버 메모리에만 있습니다(서버를 끄면 사라짐). 끝난 뒤 결과는 관리자 화면이 교과목에 저장합니다.
  - 학생 화면에는 정답을 공개 전까지 보내지 않습니다. 점수는 서버 시각으로 계산합니다(빨리 맞힐수록 높음).
  - 학생 휴대폰에서 접속하려면 같은 Wi-Fi 에서  python server.py --lan  으로 실행합니다.
    (그때도 다른 기기에는 퀴즈 화면과 /api/live/play 만 열립니다 — server.py 참고)
"""
from __future__ import annotations

import hashlib
import re
import secrets
import socket
import threading
import time

LOCK = threading.Lock()
QUIZZES: dict[str, dict] = {}          # id → 퀴즈
PINS: dict[str, str] = {}              # pin → id
MAX_PLAYERS = 300
MAX_QUESTIONS = 30
KEEP = 6 * 3600                        # 6시간 지난 퀴즈는 정리


def _now() -> float:
    return time.time()


def _h(tok: str) -> str:
    return hashlib.sha256(tok.encode("utf-8")).hexdigest()


def lan_ips() -> list[str]:
    """이 컴퓨터의 사설망 주소 (패킷을 보내지 않고 경로만 확인)"""
    ips: list[str] = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ips.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip not in ips:
                ips.append(ip)
    except OSError:
        pass
    return [ip for ip in ips if not ip.startswith("127.") and re.match(r"^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)", ip)]


def _clean_questions(qs, ApiError) -> list[dict]:
    out = []
    for q in (qs or [])[:MAX_QUESTIONS]:
        text = str(q.get("q") or "").strip()[:300]
        opts = [str(o or "").strip()[:120] for o in (q.get("options") or [])][:4]
        opts = [o for o in opts if o]
        try:
            ans = int(q.get("answer"))
        except (TypeError, ValueError):
            ans = -1
        if not text or len(opts) < 2 or not 0 <= ans < len(opts):
            continue
        out.append({"q": text, "options": opts, "answer": ans, "explain": str(q.get("explain") or "")[:400]})
    if not out:
        raise ApiError(400, "문항이 없습니다. 문항 · 보기 · 정답을 확인해 주세요.")
    return out


def _tick(z: dict) -> None:
    """시간이 끝났거나 모두 답하면 정답 공개로 넘어감 (요청이 올 때 확인)"""
    if z["status"] != "question":
        return
    cur = z["current"]
    answered = sum(1 for p in z["players"].values() if cur in p["answers"])
    if _now() > z["qStartedAt"] + z["timeLimit"] + 0.8 or (z["players"] and answered >= len(z["players"])):
        z["status"] = "reveal"


def _ranked(z: dict) -> list[dict]:
    ps = sorted(z["players"].values(), key=lambda p: (-p["score"], p["joinedAt"]))
    return ps


def _time_left(z: dict) -> int:
    if z["status"] != "question":
        return 0
    return max(0, int((z["qStartedAt"] + z["timeLimit"] - _now()) * 1000))


def _host_view(z: dict) -> dict:
    _tick(z)
    cur = z["current"]
    q = z["questions"][cur] if 0 <= cur < len(z["questions"]) else None
    counts = [0] * (len(q["options"]) if q else 0)
    answered = 0
    for p in z["players"].values():
        a = p["answers"].get(cur)
        if a is not None:
            answered += 1
            if 0 <= a["option"] < len(counts):
                counts[a["option"]] += 1
    return {
        "id": z["id"], "pin": z["pin"], "title": z["title"], "week": z["week"], "courseId": z["courseId"],
        "status": z["status"], "current": cur, "total": len(z["questions"]), "timeLimit": z["timeLimit"],
        "timeLeft": _time_left(z), "question": q, "counts": counts, "answered": answered,
        "playerCount": len(z["players"]),
        "players": [{"name": p["name"], "studentId": p["sid"], "score": p["score"],
                     "correct": sum(1 for a in p["answers"].values() if a["correct"]),
                     "answers": {str(k): v for k, v in p["answers"].items()}} for p in _ranked(z)],
    }


def _play_view(z: dict, p: dict) -> dict:
    _tick(z)
    cur = z["current"]
    q = z["questions"][cur] if 0 <= cur < len(z["questions"]) else None
    show = z["status"] in ("question", "reveal") and q is not None
    reveal = z["status"] == "reveal"
    ranked = _ranked(z)
    mine = p["answers"].get(cur) if show else None
    # 정답 공개 전에는 맞았는지 · 점수를 알려 주지 않음 (친구에게 정답이 새지 않게)
    hide = z["status"] == "question" and mine is not None
    pending = mine["points"] if hide else 0
    if hide:
        mine = {"option": mine["option"]}
    return {
        "status": z["status"], "title": z["title"], "current": cur, "total": len(z["questions"]),
        "timeLimit": z["timeLimit"], "timeLeft": _time_left(z),
        "question": {"q": q["q"], "options": q["options"]} if show else None,
        "answer": q["answer"] if reveal else None,
        "explain": q["explain"] if reveal else "",
        "mine": mine, "score": p["score"] - pending,
        "rank": None if z["status"] == "question" else ranked.index(p) + 1, "playerCount": len(ranked),
        "name": p["name"],
        "correctCount": sum(1 for k, a in p["answers"].items() if a["correct"] and not (hide and k == cur)),
    }


def routes(*, ApiError, rate_limit):  # noqa: N803
    def gc() -> None:
        for qid in [k for k, z in QUIZZES.items() if _now() - z["createdAt"] > KEEP]:
            PINS.pop(QUIZZES[qid]["pin"], None)
            QUIZZES.pop(qid, None)

    def get(qid: str) -> dict:
        z = QUIZZES.get(str(qid or ""))
        if not z:
            raise ApiError(404, "퀴즈를 찾을 수 없습니다. (서버를 다시 켜면 진행 중인 퀴즈는 사라집니다)")
        return z

    def api_host(body: dict) -> dict:
        action = body.get("action")
        with LOCK:
            gc()
            if action == "lanInfo":
                return {"ips": lan_ips(), "lan": bool(body.get("_lan"))}
            if action == "create":
                rate_limit("live-create", 30, 600)
                qs = _clean_questions(body.get("questions"), ApiError)
                limit = max(5, min(120, int(body.get("timeLimit") or 20)))
                for _ in range(50):
                    pin = f"{secrets.randbelow(900000) + 100000}"
                    if pin not in PINS:
                        break
                qid = secrets.token_hex(8)
                QUIZZES[qid] = {
                    "id": qid, "pin": pin, "title": str(body.get("title") or "실시간 퀴즈")[:80],
                    "week": int(body.get("week") or 0), "courseId": str(body.get("courseId") or "")[:80],
                    "questions": qs, "timeLimit": limit, "status": "lobby", "current": -1, "qStartedAt": 0.0,
                    "players": {}, "createdAt": _now(),
                }
                PINS[pin] = qid
                return _host_view(QUIZZES[qid])
            z = get(body.get("id"))
            if action == "state":
                return _host_view(z)
            if action == "next":       # 대기실 → 1번 / 정답 공개 → 다음 문항 / 마지막이면 종료
                _tick(z)
                if z["status"] == "question":
                    z["status"] = "reveal"
                elif z["current"] + 1 < len(z["questions"]):
                    z["current"] += 1
                    z["status"] = "question"
                    z["qStartedAt"] = _now()
                else:
                    z["status"] = "ended"
                return _host_view(z)
            if action == "reveal":
                if z["status"] == "question":
                    z["status"] = "reveal"
                return _host_view(z)
            if action == "end":
                z["status"] = "ended"
                return _host_view(z)
            if action == "close":      # 결과 저장 후 정리
                PINS.pop(z["pin"], None)
                QUIZZES.pop(z["id"], None)
                return {"ok": True}
        raise ApiError(400, "알 수 없는 작업입니다.")

    def api_play(body: dict, ip: str = "") -> dict:
        action = body.get("action")
        rate_limit(f"live-play:{ip}", 600, 60)          # 1초에 한 번 상태 확인 + 여유
        if action == "active":   # 교과목 페이지 · 내 강의실: 이 과목에서 진행 중인 퀴즈 (끝난 퀴즈 제외)
            cid = str(body.get("courseId") or "")[:80]
            with LOCK:
                gc()
                qs = [{"pin": z["pin"], "title": z["title"], "week": z["week"], "status": z["status"]}
                      for z in QUIZZES.values() if z["courseId"] == cid and z["status"] != "ended"]
            ips = lan_ips() if qs and body.get("_lan") else []
            return {"quizzes": qs, "lan": bool(body.get("_lan")), "lanIp": ips[0] if ips else ""}
        pin = re.sub(r"\D", "", str(body.get("pin") or ""))[:6]
        with LOCK:
            qid = PINS.get(pin)
            z = QUIZZES.get(qid) if qid else None
            if not z:
                raise ApiError(404, "PIN 번호를 확인해 주세요. (진행 중인 퀴즈가 없습니다)")
            if action == "join":
                rate_limit(f"live-join:{ip}", 40, 600)
                name = re.sub(r"\s+", " ", str(body.get("name") or "")).strip()[:20]
                sid = re.sub(r"[^0-9A-Za-z\-]", "", str(body.get("studentId") or ""))[:20]
                if not name or not sid:
                    raise ApiError(400, "성명과 학번을 입력해 주세요.")
                if z["status"] == "ended":
                    raise ApiError(409, "이미 끝난 퀴즈입니다.")
                tok = secrets.token_urlsafe(24)
                old = next((p for p in z["players"].values() if p["sid"] == sid), None)
                if old:                       # 같은 학번으로 다시 입장 → 이어서 (휴대폰 새로고침 · 끊김 대비)
                    z["players"].pop(old["tokenHash"], None)
                    old["tokenHash"] = _h(tok)
                    old["name"] = name
                    z["players"][old["tokenHash"]] = old
                else:
                    if len(z["players"]) >= MAX_PLAYERS:
                        raise ApiError(409, "입장 인원이 가득 찼습니다.")
                    z["players"][_h(tok)] = {"tokenHash": _h(tok), "name": name, "sid": sid, "score": 0,
                                             "answers": {}, "joinedAt": _now()}
                return {"token": tok, "title": z["title"], "name": name}
            p = z["players"].get(_h(str(body.get("token") or "")))
            if not p:
                raise ApiError(401, "다시 입장해 주세요.")
            if action == "state":
                return _play_view(z, p)
            if action == "answer":
                _tick(z)
                try:
                    q_i, opt = int(body.get("q")), int(body.get("option"))
                except (TypeError, ValueError):
                    raise ApiError(400, "잘못된 답입니다.")
                if z["status"] != "question" or q_i != z["current"]:
                    raise ApiError(409, "지금은 답을 보낼 수 없습니다.")
                if q_i in p["answers"]:
                    raise ApiError(409, "이미 답을 보냈습니다.")
                q = z["questions"][q_i]
                if not 0 <= opt < len(q["options"]):
                    raise ApiError(400, "잘못된 보기입니다.")
                ms = int((_now() - z["qStartedAt"]) * 1000)
                correct = opt == q["answer"]
                lim = z["timeLimit"] * 1000
                points = round(1000 * (1 - min(ms, lim) / lim / 2)) if correct else 0
                p["answers"][q_i] = {"option": opt, "correct": correct, "points": points, "ms": ms}
                p["score"] += points
                _tick(z)
                return {"ok": True, "option": opt}
        raise ApiError(400, "알 수 없는 작업입니다.")

    return api_host, api_play
