"""
서버 DB 저장소 — 회원 · 수강 · 출석 · 과제 · 투표 · 게시판 · AI 결과 · eBook · 교과목 설정
------------------------------------------------------------------
환경변수 DATABASE_URL 이 있으면 켜집니다.
  postgresql://...   → PostgreSQL (Railway Postgres 등)
  sqlite:///경로.db   → SQLite (로컬 시험용)
없으면 꺼져 있고, 브라우저(js/db.js)는 예전처럼 localStorage 에 저장합니다.

저장 방식
  app_tables(name, data JSONB)   표 하나(users, enrollments …)를 JSON 배열 하나로 보관
  app_files(id, name, type, size, data BYTEA)   과제 파일 · eBook 파일
서버는 시작할 때 표를 메모리에 읽어 두고, 바뀐 표만 DB에 다시 씁니다(한 번에 하나의 요청만 고침).

권한
  - 학생: 로그인하면 받은 토큰(X-User-Token)으로 본인 데이터만 읽고 씁니다.
  - 관리자: server.py 의 관리자 토큰(X-Admin-Token)이 있어야 회원 · 명단 · 설정을 다룹니다.
  - 출석 시각 · 과제 마감 · 자가 점검 같은 일정 규칙은 브라우저가 계산해 보냅니다(서버는 수강 여부 · 중복 · 크기를 확인).
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import threading
import time
from datetime import datetime, timedelta, timezone

TABLES = ["users", "enrollments", "attendance", "submissions", "votes", "reads", "posts", "writings", "ai", "ebooks"]
USER_TTL = 30 * 24 * 3600          # 학생 로그인 유지 기간
FILE_MAX = 25 * 1024 * 1024        # 과제 파일 1개
EBOOK_MAX = 60 * 1024 * 1024       # eBook 1권
PRIVATE_AI = {"assignment_review", "quiz_analysis", "qna_analysis"}


class DbError(Exception):
    def __init__(self, status: int, msg: str):
        super().__init__(msg)
        self.status = status


def fail(msg: str, status: int = 400):
    raise DbError(status, msg)


def uid() -> str:
    return format(int(time.time() * 1000), "x") + secrets.token_hex(3)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _tok_hash(tok: str) -> str:
    return hashlib.sha256(tok.encode("utf-8")).hexdigest()


def _pw_hash(pw: str, salt: str) -> str:
    return "pbkdf2$" + hashlib.pbkdf2_hmac("sha256", pw.encode("utf-8"), salt.encode("utf-8"), 120000).hex()


# ---------------------------------------------------------------- 저장 장치
class _Postgres:
    def __init__(self, url: str):
        import psycopg  # requirements.txt: psycopg[binary]
        self.pg = psycopg
        self.url = url
        self.conn = None
        self._run("""CREATE TABLE IF NOT EXISTS app_tables (
                       name TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())""")
        self._run("""CREATE TABLE IF NOT EXISTS app_files (
                       id TEXT PRIMARY KEY, name TEXT, type TEXT, size INTEGER, data BYTEA NOT NULL,
                       created_at TIMESTAMPTZ NOT NULL DEFAULT now())""")

    def _run(self, sql, params=(), fetch=False):
        for attempt in (0, 1):
            try:
                if self.conn is None or self.conn.closed:
                    self.conn = self.pg.connect(self.url, autocommit=True)
                with self.conn.cursor() as cur:
                    cur.execute(sql, params)
                    return cur.fetchall() if fetch else None
            except self.pg.OperationalError:
                self.conn = None   # 연결이 끊겼으면 한 번 다시 연결
                if attempt:
                    raise

    def load(self) -> dict:
        return {name: (data if not isinstance(data, str) else json.loads(data))
                for name, data in self._run("SELECT name, data FROM app_tables", fetch=True)}

    def save(self, name, data):
        self._run("""INSERT INTO app_tables(name, data, updated_at) VALUES (%s, %s::jsonb, now())
                     ON CONFLICT (name) DO UPDATE SET data = EXCLUDED.data, updated_at = now()""",
                  (name, json.dumps(data, ensure_ascii=False)))

    def put_file(self, fid, name, typ, raw: bytes):
        self._run("""INSERT INTO app_files(id, name, type, size, data) VALUES (%s, %s, %s, %s, %s)
                     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, type = EXCLUDED.type,
                     size = EXCLUDED.size, data = EXCLUDED.data""", (fid, name, typ, len(raw), raw))

    def get_file(self, fid):
        rows = self._run("SELECT name, type, data FROM app_files WHERE id = %s", (fid,), fetch=True)
        return (rows[0][0], rows[0][1], bytes(rows[0][2])) if rows else None

    def del_file(self, fid):
        self._run("DELETE FROM app_files WHERE id = %s", (fid,))


class _Sqlite:
    def __init__(self, path: str):
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.execute("CREATE TABLE IF NOT EXISTS app_tables (name TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT)")
        self.conn.execute("CREATE TABLE IF NOT EXISTS app_files (id TEXT PRIMARY KEY, name TEXT, type TEXT, size INTEGER, data BLOB NOT NULL, created_at TEXT)")
        self.conn.commit()

    def load(self):
        return {n: json.loads(d) for n, d in self.conn.execute("SELECT name, data FROM app_tables")}

    def save(self, name, data):
        self.conn.execute("INSERT OR REPLACE INTO app_tables(name, data, updated_at) VALUES (?, ?, ?)",
                          (name, json.dumps(data, ensure_ascii=False), now_iso()))
        self.conn.commit()

    def put_file(self, fid, name, typ, raw):
        self.conn.execute("INSERT OR REPLACE INTO app_files(id, name, type, size, data, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                          (fid, name, typ, len(raw), raw, now_iso()))
        self.conn.commit()

    def get_file(self, fid):
        r = self.conn.execute("SELECT name, type, data FROM app_files WHERE id = ?", (fid,)).fetchone()
        return (r[0], r[1], bytes(r[2])) if r else None

    def del_file(self, fid):
        self.conn.execute("DELETE FROM app_files WHERE id = ?", (fid,))
        self.conn.commit()


# ---------------------------------------------------------------- 저장소
class Store:
    def __init__(self, url: str):
        if url.startswith(("postgres://", "postgresql://")):
            self.be = _Postgres(url)
            self.kind = "postgres"
        elif url.startswith("sqlite:///"):
            self.be = _Sqlite(url[len("sqlite:///"):])
            self.kind = "sqlite"
        else:
            raise ValueError("DATABASE_URL 은 postgresql:// 또는 sqlite:/// 로 시작해야 합니다.")
        self.lock = threading.RLock()
        self.d = self.be.load()
        for t in TABLES:
            self.d.setdefault(t, [])
        self.d.setdefault("sessions", {})        # 학생 토큰 해시 → {userId, exp}
        self.d.setdefault("admin_sessions", {})  # 관리자 토큰 해시 → 만료 시각 (server.py 가 사용)
        self.d.setdefault("config", None)        # 교수자 소개 · 교과목 설정 (관리자가 저장)
        self._dirty: set[str] = set()

    def touch(self, *names):
        self._dirty.update(names)

    def flush(self):
        for n in sorted(self._dirty):
            self.be.save(n, self.d[n])
        self._dirty.clear()


# ---------------------------------------------------------------- 도우미
def pub(u):
    if not u:
        return None
    return {k: u.get(k) for k in ("id", "studentId", "name", "email", "univ", "dept", "year", "phone", "createdAt", "decidedAt")} | {
        "univ": u.get("univ") or "", "role": u.get("role") or "student", "status": u.get("status") or "approved",
        "courses": u.get("courses") or []}


def _num(v, d):
    try:
        return d if v in ("", None) else float(v)
    except (TypeError, ValueError):
        return d


class Ctx:
    def __init__(self, st: Store, user, admin: bool):
        self.st, self.d, self.user, self.admin = st, st.d, user, admin

    # 교과목 설정 (관리자가 아직 저장하지 않았으면 기본 교과목으로 보고 너그럽게 허용)
    def course(self, cid):
        cfg = self.d.get("config")
        if not cfg:
            return {"id": cid, "visible": True, "enrollOpen": True} if cid else None
        return next((c for c in cfg.get("courses") or [] if c.get("id") == cid), None)

    @staticmethod
    def ops(c):
        o = (c or {}).get("ops") or {}
        return {"capacity": _num(o.get("capacity"), 0), "autoApprove": o.get("autoApprove") is not False,
                "weeks": min(30, max(1, int(_num(o.get("weeks"), 15))))}

    def me(self):
        return self.user or fail("로그인이 필요합니다.", 401)

    def need_admin(self):
        if not self.admin:
            fail("AUTH_REQUIRED", 401)

    def approved(self, cid, user_id):
        return any(e["courseId"] == cid and e["userId"] == user_id and e.get("status") == "approved" for e in self.d["enrollments"])

    def need_enrolled(self, cid):
        u = self.me()
        if not self.approved(cid, u["id"]):
            fail("수강 승인된 교과목이 아닙니다.", 403)
        return u

    def can_read_course(self, cid):
        return self.admin or (self.user is not None and self.approved(cid, self.user["id"]))

    def name_of(self, user_id):
        u = next((x for x in self.d["users"] if x["id"] == user_id), None)
        return u.get("name") if u else None


def _file_in(st: Store, f: dict, limit: int) -> dict:
    try:
        raw = base64.b64decode(str(f.get("data") or ""), validate=True)
    except Exception:  # noqa: BLE001
        fail("파일을 읽지 못했습니다.")
    if not raw:
        fail("빈 파일은 올릴 수 없습니다.")
    if len(raw) > limit:
        fail(f"파일이 너무 큽니다. (최대 {limit // (1024 * 1024)}MB)")
    fid = uid()
    name, typ = str(f.get("name") or "file")[:200], str(f.get("type") or "")[:100]
    st.be.put_file(fid, name, typ, raw)
    return {"id": fid, "name": name, "size": len(raw), "type": typ}


def _del_files(st: Store, ids):
    for fid in ids:
        try:
            st.be.del_file(fid)
        except Exception:  # noqa: BLE001  파일 정리는 실패해도 진행
            pass


# ---------------------------------------------------------------- 동작
A = {}


def action(name):
    def deco(fn):
        A[name] = fn
        return fn
    return deco


@action("me")
def _me(c: Ctx, b):
    return {"user": pub(c.user)}


@action("config.get")
def _config_get(c: Ctx, b):
    return {"config": c.d.get("config")}


@action("config.save")
def _config_save(c: Ctx, b):
    c.need_admin()
    cfg = b.get("config")
    if cfg is not None and not isinstance(cfg, dict):
        fail("설정 형식이 올바르지 않습니다.")
    c.d["config"] = cfg
    c.st.touch("config")
    return {"ok": True}


@action("register")
def _register(c: Ctx, b):
    info = b.get("info") or {}
    sid, email, pw = str(info.get("studentId") or "").strip(), str(info.get("email") or "").strip(), str(info.get("password") or "")
    name = str(info.get("name") or "").strip()
    if not (sid and email and name):
        fail("성명 · 학번 · 이메일을 입력해 주세요.")
    if len(pw) < 6:
        fail("비밀번호는 6자 이상이어야 합니다.")
    users = c.d["users"]
    if any(u.get("studentId") == sid for u in users):
        fail("이미 가입된 학번입니다. 로그인 후 신청해 주세요.")
    if any(str(u.get("email", "")).lower() == email.lower() for u in users):
        fail("이미 가입된 이메일입니다. 로그인 후 신청해 주세요.")
    courses = [x for x in (info.get("courses") or []) if isinstance(x, str) and c.course(x)][:20]
    salt = secrets.token_hex(8)
    u = {"id": uid(), "studentId": sid[:40], "name": name[:60], "email": email[:120], "univ": str(info.get("univ") or "")[:80],
         "dept": str(info.get("dept") or "")[:80], "year": str(info.get("year") or "")[:10], "phone": str(info.get("phone") or "")[:40],
         "courses": courses, "role": "student", "status": "pending", "salt": salt, "pw": _pw_hash(pw, salt), "createdAt": now_iso()}
    users.append(u)
    c.st.touch("users")
    return {"user": pub(u)}


@action("login")
def _login(c: Ctx, b):
    key = str(b.get("id") or "").strip().lower()
    pw = str(b.get("password") or "")
    u = next((x for x in c.d["users"] if x.get("studentId") == key or str(x.get("email", "")).lower() == key), None)
    if not u or not hmac.compare_digest(_pw_hash(pw, u.get("salt", "")), u.get("pw", "")):
        fail("학번(이메일) 또는 비밀번호가 올바르지 않습니다.", 401)
    if u.get("status") == "pending":
        fail("관리자 승인 대기 중인 계정입니다. 승인 후 로그인할 수 있습니다.", 403)
    if u.get("status") == "rejected":
        fail("가입이 승인되지 않은 계정입니다. 교수자에게 문의해 주세요.", 403)
    tok = secrets.token_urlsafe(32)
    now = time.time()
    c.d["sessions"] = {k: v for k, v in c.d["sessions"].items() if v.get("exp", 0) > now}
    c.d["sessions"][_tok_hash(tok)] = {"userId": u["id"], "exp": now + USER_TTL}
    c.st.touch("sessions")
    return {"token": tok, "user": pub(u)}


@action("logout")
def _logout(c: Ctx, b):
    h = b.get("_tokenHash")
    if h and c.d["sessions"].pop(h, None):
        c.st.touch("sessions")
    return {"ok": True}


@action("updateProfile")
def _update_profile(c: Ctx, b):
    me = c.me()
    u = next(x for x in c.d["users"] if x["id"] == me["id"])
    patch = b.get("patch") or {}
    for k in ("dept", "year", "phone"):
        if patch.get(k) is not None:
            u[k] = str(patch[k])[:80]
    c.st.touch("users")
    return {"user": pub(u)}


# ----- 회원 관리 (관리자)
@action("listMembers")
def _list_members(c: Ctx, b):
    c.need_admin()
    ms = [pub(u) for u in c.d["users"] if (u.get("role") or "student") != "admin"]
    return {"members": sorted(ms, key=lambda m: str(m.get("createdAt") or ""), reverse=True)}


def _enroll_picked(c: Ctx, u):
    made = []
    for cid in u.get("courses") or []:
        crs = c.course(cid)
        if not crs or not crs.get("visible"):
            continue
        if any(e["courseId"] == cid and e["userId"] == u["id"] and e.get("status") != "rejected" for e in c.d["enrollments"]):
            continue
        o = c.ops(crs)
        taken = sum(1 for e in c.d["enrollments"] if e["courseId"] == cid and e.get("status") != "rejected")
        status = "pending" if o["capacity"] and taken >= o["capacity"] else "approved"
        c.d["enrollments"] = [e for e in c.d["enrollments"] if not (e["courseId"] == cid and e["userId"] == u["id"])]
        row = {"id": uid(), "courseId": cid, "userId": u["id"], "status": status, "motivation": "회원가입 시 선택", "createdAt": now_iso()}
        if status == "approved":
            row["decidedAt"] = now_iso()
        c.d["enrollments"].append(row)
        made.append({"courseId": cid, "status": status})
    return made


@action("setMemberStatus")
def _set_member_status(c: Ctx, b):
    c.need_admin()
    status = b.get("status")
    if status not in ("pending", "approved", "rejected"):
        fail("잘못된 상태입니다.")
    u = next((x for x in c.d["users"] if x["id"] == b.get("userId")), None) or fail("회원을 찾을 수 없습니다.", 404)
    u["status"], u["decidedAt"] = status, now_iso()
    made = _enroll_picked(c, u) if status == "approved" else []
    if status != "approved":   # 승인 취소 · 거절된 계정은 로그인 세션 종료
        c.d["sessions"] = {k: v for k, v in c.d["sessions"].items() if v.get("userId") != u["id"]}
    c.st.touch("users", "enrollments", "sessions")
    return {"made": made}


@action("updateMember")
def _update_member(c: Ctx, b):
    c.need_admin()
    uid_ = b.get("userId")
    patch = b.get("patch") or {}
    u = next((x for x in c.d["users"] if x["id"] == uid_), None) or fail("회원을 찾을 수 없습니다.", 404)
    if patch.get("studentId") and any(x["id"] != uid_ and x.get("studentId") == patch["studentId"] for x in c.d["users"]):
        fail("이미 사용 중인 학번입니다.")
    if patch.get("email") and any(x["id"] != uid_ and str(x.get("email", "")).lower() == str(patch["email"]).lower() for x in c.d["users"]):
        fail("이미 사용 중인 이메일입니다.")
    for k in ("name", "univ", "dept", "studentId", "phone", "email"):
        if patch.get(k) is not None:
            u[k] = str(patch[k]).strip()[:120]
    c.st.touch("users")
    return {"ok": True}


@action("deleteMember")
def _delete_member(c: Ctx, b):
    c.need_admin()
    uid_ = b.get("userId")
    if not any(x["id"] == uid_ for x in c.d["users"]):
        fail("회원을 찾을 수 없습니다.", 404)
    _del_files(c.st, [f["id"] for s in c.d["submissions"] if s.get("userId") == uid_ for f in s.get("files") or []])
    c.d["users"] = [x for x in c.d["users"] if x["id"] != uid_]
    for t in ("enrollments", "attendance", "submissions", "votes", "reads", "posts", "writings"):
        c.d[t] = [r for r in c.d[t] if r.get("userId") != uid_]
    c.d["ai"] = [r for r in c.d["ai"] if r.get("targetUserId") != uid_]
    c.d["sessions"] = {k: v for k, v in c.d["sessions"].items() if v.get("userId") != uid_}
    c.st.touch("users", "enrollments", "attendance", "submissions", "votes", "reads", "posts", "writings", "ai", "sessions")
    return {"ok": True}


# ----- 수강 신청
@action("enroll")
def _enroll(c: Ctx, b):
    me = c.me()
    cid = b.get("courseId")
    crs = c.course(cid)
    if not crs or not crs.get("visible"):
        fail("신청할 수 없는 교과목입니다.")
    if not crs.get("enrollOpen"):
        fail("수강 신청 기간이 아닙니다.")
    o = c.ops(crs)
    en = c.d["enrollments"]
    if any(e["courseId"] == cid and e["userId"] == me["id"] and e.get("status") != "rejected" for e in en):
        fail("이미 신청한 교과목입니다.")
    taken = sum(1 for e in en if e["courseId"] == cid and e.get("status") != "rejected")
    if o["capacity"] and taken >= o["capacity"]:
        fail("정원이 마감되었습니다.")
    c.d["enrollments"] = [e for e in en if not (e["courseId"] == cid and e["userId"] == me["id"])]
    e = {"id": uid(), "courseId": cid, "userId": me["id"], "status": "approved" if o["autoApprove"] else "pending",
         "motivation": str((b.get("form") or {}).get("motivation") or "")[:2000], "createdAt": now_iso()}
    c.d["enrollments"].append(e)
    c.st.touch("enrollments")
    return {"enrollment": e}


@action("myEnrollments")
def _my_enrollments(c: Ctx, b):
    if not c.user:
        return {"list": []}
    return {"list": [e for e in c.d["enrollments"] if e["userId"] == c.user["id"]]}


@action("seatCount")
def _seat_count(c: Ctx, b):
    return {"count": sum(1 for e in c.d["enrollments"] if e["courseId"] == b.get("courseId") and e.get("status") != "rejected")}


@action("roster")
def _roster(c: Ctx, b):
    c.need_admin()
    users = {u["id"]: u for u in c.d["users"]}
    return {"list": [{**e, "user": pub(users[e["userId"]])} for e in c.d["enrollments"]
                     if e["courseId"] == b.get("courseId") and e["userId"] in users]}


@action("setEnrollmentStatus")
def _set_enrollment_status(c: Ctx, b):
    c.need_admin()
    if b.get("status") not in ("pending", "approved", "rejected"):
        fail("잘못된 상태입니다.")
    for e in c.d["enrollments"]:
        if e["courseId"] == b.get("courseId") and e["userId"] == b.get("userId"):
            e["status"], e["decidedAt"] = b["status"], now_iso()
            c.st.touch("enrollments")
            break
    return {"ok": True}


@action("cancelEnrollment")
def _cancel_enrollment(c: Ctx, b):
    c.need_admin()
    c.d["enrollments"] = [e for e in c.d["enrollments"] if not (e["courseId"] == b.get("courseId") and e["userId"] == b.get("userId"))]
    c.st.touch("enrollments")
    return {"ok": True}


@action("hasCourseData")
def _has_course_data(c: Ctx, b):
    c.need_admin()
    cid = b.get("courseId")
    return {"has": any(x.get("courseId") == cid for k in ("enrollments", "attendance", "submissions", "votes", "posts", "writings") for x in c.d[k])}


# ----- 출석
@action("checkIn")
def _check_in(c: Ctx, b):
    me = c.need_enrolled(b.get("courseId"))
    cid, date, status = b.get("courseId"), str(b.get("date") or ""), b.get("status")
    if status not in ("출석", "지각"):
        fail("잘못된 출석 상태입니다.")
    try:
        day = datetime.strptime(date, "%Y-%m-%d").date()
    except ValueError:
        fail("날짜 형식이 올바르지 않습니다.")
    if abs((day - datetime.now(timezone.utc).date()).days) > 1:   # 오늘 수업만 (시간대 차이 감안)
        fail("지금은 출석 체크 시간이 아닙니다.")
    if any(a["courseId"] == cid and a["userId"] == me["id"] and a.get("date") == date for a in c.d["attendance"]):
        fail("이미 출석 체크했습니다.")
    a = {"id": uid(), "courseId": cid, "userId": me["id"], "week": b.get("week"), "date": date, "status": status, "at": now_iso()}
    c.d["attendance"].append(a)
    c.st.touch("attendance")
    return {"attendance": a}


@action("myAttendance")
def _my_attendance(c: Ctx, b):
    if not c.user:
        return {"list": []}
    return {"list": [a for a in c.d["attendance"] if a["courseId"] == b.get("courseId") and a["userId"] == c.user["id"]]}


@action("attendanceAll")
def _attendance_all(c: Ctx, b):
    c.need_admin()
    return {"list": [a for a in c.d["attendance"] if a["courseId"] == b.get("courseId")]}


@action("setAttendance")
def _set_attendance(c: Ctx, b):
    c.need_admin()
    cid, user_id, date = b.get("courseId"), b.get("userId"), b.get("date")
    c.d["attendance"] = [a for a in c.d["attendance"] if not (a["courseId"] == cid and a["userId"] == user_id and a.get("date") == date)]
    if b.get("status"):
        c.d["attendance"].append({"id": uid(), "courseId": cid, "userId": user_id, "week": b.get("week"), "date": date,
                                  "status": str(b["status"])[:10], "at": now_iso(), "manual": True})
    c.st.touch("attendance")
    return {"ok": True}


# ----- 공지 읽음
@action("readNotices")
def _read_notices(c: Ctx, b):
    if not c.user:
        return {"list": []}
    return {"list": [r["noticeId"] for r in c.d["reads"] if r["courseId"] == b.get("courseId") and r["userId"] == c.user["id"]]}


@action("markRead")
def _mark_read(c: Ctx, b):
    if not c.user:
        return {"ok": True}
    cid, nid = b.get("courseId"), b.get("noticeId")
    if not any(r["courseId"] == cid and r["userId"] == c.user["id"] and r["noticeId"] == nid for r in c.d["reads"]):
        c.d["reads"].append({"courseId": cid, "userId": c.user["id"], "noticeId": nid})
        c.st.touch("reads")
    return {"ok": True}


# ----- 과제 제출
@action("submit")
def _submit(c: Ctx, b):
    cid = b.get("courseId")
    me = c.need_enrolled(cid)
    week = b.get("week")
    files = b.get("files") or []
    answer = str(b.get("answer") or "").strip()
    if not isinstance(files, list) or len(files) > 5:
        fail("파일은 최대 5개까지입니다.")
    if len(answer) > 5000:
        fail("답이 너무 깁니다.")
    if not answer and not files:
        fail("답을 작성하거나 파일을 첨부해 주세요.")
    prev = next((s for s in c.d["submissions"] if s["courseId"] == cid and s["userId"] == me["id"] and s.get("week") == week), None)
    metas = [_file_in(c.st, f, FILE_MAX) for f in files]
    c.d["submissions"] = [s for s in c.d["submissions"] if not (s["courseId"] == cid and s["userId"] == me["id"] and s.get("week") == week)]
    sub = {"id": uid(), "courseId": cid, "userId": me["id"], "week": week, "files": metas, "answer": answer,
           "checks": b.get("checks") or [], "note": str(b.get("note") or "")[:2000], "late": bool(b.get("late")),
           "submittedAt": now_iso(), "version": (prev.get("version") or 1) + 1 if prev else 1}
    c.d["submissions"].append(sub)
    c.st.touch("submissions")
    if prev:
        _del_files(c.st, [f["id"] for f in prev.get("files") or []])
    return {"submission": sub}


@action("mySubmissions")
def _my_submissions(c: Ctx, b):
    if not c.user:
        return {"list": []}
    return {"list": [s for s in c.d["submissions"] if s["courseId"] == b.get("courseId") and s["userId"] == c.user["id"]]}


@action("submissionsAll")
def _submissions_all(c: Ctx, b):
    c.need_admin()
    return {"list": [s for s in c.d["submissions"] if s["courseId"] == b.get("courseId")]}


@action("file")
def _file(c: Ctx, b):
    fid = str(b.get("id") or "")
    owner = next((s for s in c.d["submissions"] if any(f["id"] == fid for f in s.get("files") or [])), None)
    if not owner:
        fail("파일을 찾을 수 없습니다.", 404)
    if not (c.admin or (c.user and owner["userId"] == c.user["id"])):
        fail("이 파일을 볼 수 없습니다.", 403)
    got = c.st.be.get_file(fid) or fail("파일을 찾을 수 없습니다.", 404)
    return {"name": got[0], "type": got[1], "data": base64.b64encode(got[2]).decode("ascii")}


# ----- eBook
@action("listEbooks")
def _list_ebooks(c: Ctx, b):
    cid = b.get("courseId")
    if not c.can_read_course(cid):
        return {"list": []}
    return {"list": sorted([e for e in c.d["ebooks"] if e["courseId"] == cid], key=lambda e: e.get("week") or 0)}


@action("saveEbook")
def _save_ebook(c: Ctx, b):
    c.need_admin()
    cid = b.get("courseId")
    if not c.course(cid):
        fail("교과목을 찾을 수 없습니다.")
    try:
        week = int(b.get("week"))
    except (TypeError, ValueError):
        fail("주차를 확인해 주세요.")
    if not 0 <= week <= c.ops(c.course(cid))["weeks"]:
        fail("주차를 확인해 주세요.")
    meta = _file_in(c.st, b.get("file") or {}, EBOOK_MAX)
    prev = [e for e in c.d["ebooks"] if e["courseId"] == cid and e.get("week") == week]
    c.d["ebooks"] = [e for e in c.d["ebooks"] if not (e["courseId"] == cid and e.get("week") == week)]
    row = {"id": meta["id"], "courseId": cid, "week": week,
           "title": str(b.get("title") or "").strip()[:120] or (f"{week}주차 eBook" if week else "통합 eBook"),
           "size": meta["size"], "createdAt": now_iso()}
    c.d["ebooks"].append(row)
    c.st.touch("ebooks")
    _del_files(c.st, [e["id"] for e in prev])
    return {"ebook": {**row, "replaced": bool(prev)}}


@action("ebookFile")
def _ebook_file(c: Ctx, b):
    cid, eid = b.get("courseId"), b.get("id")
    if not c.can_read_course(cid):
        fail("수강 승인된 교과목의 eBook만 볼 수 있습니다.", 403)
    if not any(e["id"] == eid and e["courseId"] == cid for e in c.d["ebooks"]):
        fail("eBook을 찾을 수 없습니다.", 404)
    got = c.st.be.get_file(eid) or fail("eBook 파일을 찾을 수 없습니다.", 404)
    return {"name": got[0], "type": got[1], "data": base64.b64encode(got[2]).decode("ascii")}


@action("deleteEbook")
def _delete_ebook(c: Ctx, b):
    c.need_admin()
    cid, eid = b.get("courseId"), b.get("id")
    c.d["ebooks"] = [e for e in c.d["ebooks"] if not (e["id"] == eid and e["courseId"] == cid)]
    c.st.touch("ebooks")
    _del_files(c.st, [eid])
    return {"ok": True}


# ----- 투표
def _poll(c: Ctx, cid, pid):
    cfg = c.d.get("config")
    if not cfg:
        return None
    return next((p for p in (c.course(cid) or {}).get("polls") or [] if p.get("id") == pid), None)


@action("vote")
def _vote(c: Ctx, b):
    cid, pid = b.get("courseId"), b.get("pollId")
    me = c.need_enrolled(cid)
    p = _poll(c, cid, pid)
    if c.d.get("config") and (not p or p.get("open") is False):
        fail("종료된 투표입니다.")
    if p and isinstance(p.get("answer"), int) and p.get("reveal"):
        fail("정답이 공개된 퀴즈는 답을 바꿀 수 없습니다.")
    if not isinstance(b.get("option"), int):
        fail("보기를 골라 주세요.")
    c.d["votes"] = [v for v in c.d["votes"] if not (v["courseId"] == cid and v["pollId"] == pid and v["userId"] == me["id"])]
    c.d["votes"].append({"courseId": cid, "pollId": pid, "userId": me["id"], "option": b["option"], "at": now_iso()})
    c.st.touch("votes")
    return {"ok": True}


@action("results")
def _results(c: Ctx, b):
    cid, pid = b.get("courseId"), b.get("pollId")
    n = max(0, min(50, int(_num(b.get("n"), 0))))
    vs = [v for v in c.d["votes"] if v["courseId"] == cid and v["pollId"] == pid]
    counts = [sum(1 for v in vs if v["option"] == i) for i in range(n)]
    mine = next((v for v in vs if c.user and v["userId"] == c.user["id"]), None)
    p = _poll(c, cid, pid)
    hide = not c.admin and p and isinstance(p.get("answer"), int) and not p.get("reveal")
    return {"counts": [0] * n if hide else counts, "total": len(vs), "mine": mine["option"] if mine else None}


@action("votesAll")
def _votes_all(c: Ctx, b):
    c.need_admin()
    return {"list": [{"pollId": v["pollId"], "userId": v["userId"], "option": v["option"]} for v in c.d["votes"] if v["courseId"] == b.get("courseId")]}


@action("resetPoll")
def _reset_poll(c: Ctx, b):
    c.need_admin()
    c.d["votes"] = [v for v in c.d["votes"] if not (v["courseId"] == b.get("courseId") and v["pollId"] == b.get("pollId"))]
    c.st.touch("votes")
    return {"ok": True}


# ----- 게시판
@action("listPosts")
def _list_posts(c: Ctx, b):
    cid, kind = b.get("courseId"), b.get("kind")
    if not c.admin:
        c.need_enrolled(cid)
    return {"list": [{**p, "author": c.name_of(p["userId"]) or "(알 수 없음)"} for p in c.d["posts"]
                     if p["courseId"] == cid and (not kind or (p.get("kind") or "discussion") == kind)]}


@action("createPost")
def _create_post(c: Ctx, b):
    cid = b.get("courseId")
    me = c.need_enrolled(cid)
    body = str(b.get("body") or "").strip()
    if not body:
        fail("내용을 입력해 주세요.")
    parent_id = b.get("parentId") or None
    parent = next((x for x in c.d["posts"] if x["id"] == parent_id and x["courseId"] == cid), None) if parent_id else None
    if parent_id and not parent:
        fail("원글을 찾을 수 없습니다.")
    kind = (parent.get("kind") or "discussion") if parent else ("qna" if b.get("kind") == "qna" else "discussion")
    p = {"id": uid(), "courseId": cid, "userId": me["id"], "parentId": parent_id, "kind": kind,
         "title": str(b.get("title") or "").strip()[:200], "body": body[:10000], "createdAt": now_iso()}
    c.d["posts"].append(p)
    c.st.touch("posts")
    return {"post": p}


@action("deletePost")
def _delete_post(c: Ctx, b):
    pid = b.get("id")
    p = next((x for x in c.d["posts"] if x["id"] == pid), None)
    if not p:
        return {"ok": True}
    if not c.admin and (not c.user or p["userId"] != c.user["id"]):
        fail("본인 글만 삭제할 수 있습니다.", 403)
    c.d["posts"] = [x for x in c.d["posts"] if x["id"] != pid and x.get("parentId") != pid]
    c.st.touch("posts")
    return {"ok": True}


# ----- 글쓰기
@action("submitWriting")
def _submit_writing(c: Ctx, b):
    cid = b.get("courseId")
    me = c.need_enrolled(cid)
    body = str(b.get("body") or "").strip()
    if len(body) < 50:
        fail("본문을 50자 이상 작성해 주세요.")
    w = {"id": uid(), "courseId": cid, "userId": me["id"], "promptId": b.get("promptId"),
         "title": str(b.get("title") or "").strip()[:200], "body": body[:20000], "submittedAt": now_iso()}
    c.d["writings"] = [x for x in c.d["writings"] if not (x["courseId"] == cid and x["userId"] == me["id"] and x.get("promptId") == w["promptId"])]
    c.d["writings"].append(w)
    c.st.touch("writings")
    return {"writing": w}


@action("myWritings")
def _my_writings(c: Ctx, b):
    if not c.user:
        return {"list": []}
    return {"list": [w for w in c.d["writings"] if w["courseId"] == b.get("courseId") and w["userId"] == c.user["id"]]}


@action("writingsAll")
def _writings_all(c: Ctx, b):
    c.need_admin()
    return {"list": [{**w, "author": c.name_of(w["userId"])} for w in c.d["writings"] if w["courseId"] == b.get("courseId")]}


# ----- AI 결과
@action("saveAIDraft")
def _save_ai_draft(c: Ctx, b):
    c.need_admin()
    rec = b.get("rec") or {}
    if not isinstance(rec, dict):
        fail("잘못된 요청입니다.")
    r = {"id": uid(), "status": "draft", "final": None, "createdAt": now_iso(), **rec}
    sc = lambda x: (x.get("scope") or {}).get("week")  # noqa: E731
    c.d["ai"] = [x for x in c.d["ai"] if not (x.get("courseId") == r.get("courseId") and x.get("kind") == r.get("kind")
                                              and x.get("targetId") == r.get("targetId") and x.get("targetUserId") == r.get("targetUserId")
                                              and sc(x) == sc(r) and x.get("status") == "draft")]
    c.d["ai"].append(r)
    c.st.touch("ai")
    return {"rec": r}


@action("listAI")
def _list_ai(c: Ctx, b):
    cid, kind = b.get("courseId"), b.get("kind")
    rows = [x for x in c.d["ai"] if x.get("courseId") == cid and (not kind or x.get("kind") == kind)]
    if c.admin:
        return {"list": rows}
    if not c.user:
        return {"list": []}
    return {"list": [x for x in rows if x.get("status") == "published" and (not x.get("targetUserId") or x.get("targetUserId") == c.user["id"])]}


@action("reviewAI")
def _review_ai(c: Ctx, b):
    c.need_admin()
    r = next((x for x in c.d["ai"] if x["id"] == b.get("id")), None) or fail("결과를 찾을 수 없습니다.", 404)
    if b.get("status") == "published" and r.get("kind") in PRIVATE_AI:
        fail("교수자 전용 분석은 학생에게 공개할 수 없습니다.")
    if "final" in b:
        r["final"] = b["final"]
    if b.get("status"):
        r["status"] = b["status"]
    r["reviewedAt"] = now_iso()
    c.st.touch("ai")
    return {"rec": r}


@action("deleteAI")
def _delete_ai(c: Ctx, b):
    c.need_admin()
    c.d["ai"] = [x for x in c.d["ai"] if x["id"] != b.get("id")]
    c.st.touch("ai")
    return {"ok": True}


# ---------------------------------------------------------------- 진입점
STORE: Store | None = None


def init() -> Store | None:
    """DATABASE_URL 이 있으면 저장소를 엽니다. 실패하면 예외 (배포 로그에 남도록)."""
    global STORE
    url = os.environ.get("DATABASE_URL", "").strip()
    if url and STORE is None:
        STORE = Store(url)
    return STORE


def handle(body: dict, headers, is_admin) -> dict:
    """POST /api/db — body = {action, ...}"""
    st = STORE
    if st is None:
        fail("서버 DB가 설정되지 않았습니다.", 404)
    name = str(body.get("action") or "")
    fn = A.get(name) or fail("알 수 없는 작업입니다.", 404)
    with st.lock:
        tok = headers.get("X-User-Token", "")
        h = _tok_hash(tok) if tok else ""
        s = st.d["sessions"].get(h) if h else None
        user = None
        if s and s.get("exp", 0) > time.time():
            u = next((x for x in st.d["users"] if x["id"] == s.get("userId")), None)
            if u and u.get("status") == "approved":
                user = pub(u)
        body["_tokenHash"] = h
        try:
            return fn(Ctx(st, user, is_admin()), body)
        finally:
            st.flush()


# server.py 의 관리자 토큰을 DB에도 보관 (Railway 처럼 파일이 재배포 때 사라지는 곳에서 로그인 유지)
def load_admin_tokens() -> dict:
    return dict(STORE.d.get("admin_sessions") or {}) if STORE else {}


def save_admin_tokens(tokens: dict) -> None:
    if STORE:
        with STORE.lock:
            STORE.d["admin_sessions"] = dict(tokens)
            STORE.touch("admin_sessions")
            STORE.flush()
