"""
로컬 실행용 서버 (python -m http.server 대신 사용)
------------------------------------------------------------------
  python server.py            → http://localhost:5510
  python server.py --lan      → 실시간 퀴즈용: 같은 Wi-Fi 의 학생 휴대폰이 퀴즈 화면(quiz.html)에 들어올 수 있게 엽니다.
                                 다른 기기에는 퀴즈 화면 · 퀴즈 응답 API 만 열리고, 관리자 화면 · 다른 API 는 막힙니다.

하는 일
  1) 사이트 정적 파일 제공 (항상 최신 파일을 내려주도록 캐시 끔)
  2) 관리자가 화면에서 입력한 API 키를 **브라우저가 아니라 이 컴퓨터의 파일**에 저장
       위치: 사용자 폴더/.cjh-course-platform/secrets.json  (사이트 폴더 밖 → 웹으로 절대 내려가지 않음)
  3) 그 키로 OpenAI 이미지 생성 · Claude 분석을 대신 호출 (브라우저는 키를 보지 못함)

보안
  - 기본은 127.0.0.1 에만 열립니다(같은 컴퓨터에서만 접속). --lan 으로 켜면 같은 Wi-Fi 기기에는 실시간 퀴즈 화면만 열립니다.
  - /api/* 는 관리자 비밀번호로 받은 토큰이 있어야 합니다(실시간 퀴즈 학생용 /api/live/play 제외).
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import datastore

ROOT = Path(__file__).resolve().parent
PORT = int(os.environ.get("PORT", "5510"))
LAN = "--lan" in sys.argv[1:]
# 클라우드 배포(Railway 등): 플랫폼 프록시가 외부 요청을 넘겨주므로 0.0.0.0 에 열고,
# 모든 요청이 "다른 기기"에서 오는 것으로 보이므로 퀴즈 전용 제한(_remote)은 끕니다.
# 관리자 · 키 API 는 여전히 관리자 비밀번호 토큰이 있어야 합니다.
CLOUD = "--cloud" in sys.argv[1:] or bool(os.environ.get("RAILWAY_ENVIRONMENT") or os.environ.get("CLOUD"))
HOST = "0.0.0.0" if (LAN or CLOUD) else os.environ.get("HOST", "127.0.0.1")
SECRET_DIR = Path.home() / ".cjh-course-platform"
SECRET_FILE = SECRET_DIR / "secrets.json"
GEN_DIR = ROOT / "assets" / "generated"

# 관리자 비밀번호: 환경변수 ADMIN_PASSWORD 가 있으면 그 값을 쓰고(Railway Variables 등),
# 없으면 아래 해시(브라우저 js/db.js 와 같은 값, PBKDF2-SHA256 150000회)로 확인합니다.
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
ADMIN_SALT = "cjh-admin-v1:aaa15a61085d8e4e"
ADMIN_HASH = "2c180fa30a54bf8b8b52dae0b0f1e1854d1ed18ffd801d51f57a1afd43d2d6dc"
TOKENS: dict[str, float] = {}          # 토큰 해시 → 만료 시각 (sessions.json 에도 보관 → 서버를 다시 켜도 유지)
SESSION_FILE = SECRET_DIR / "sessions.json"


def _tok_hash(tok: str) -> str:
    return hashlib.sha256(tok.encode("utf-8")).hexdigest()


def _load_sessions() -> None:
    now = time.time()
    TOKENS.update({k: float(v) for k, v in datastore.load_admin_tokens().items() if float(v) > now})
    try:
        data = json.loads(SESSION_FILE.read_text(encoding="utf-8"))
        now = time.time()
        TOKENS.update({k: float(v) for k, v in data.items() if float(v) > now})
    except Exception:  # noqa: BLE001  파일이 없거나 깨졌으면 새로 시작
        pass


def _save_sessions() -> None:
    try:
        SECRET_DIR.mkdir(parents=True, exist_ok=True)
        now = time.time()
        live = {k: v for k, v in TOKENS.items() if v > now}
        datastore.save_admin_tokens(live)
        tmp = SESSION_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(live), encoding="utf-8")
        os.replace(tmp, SESSION_FILE)
    except OSError:
        pass
TOKEN_TTL = 12 * 3600
HITS: dict[str, list[float]] = {}

# 웹으로 내려주지 않을 파일 · 폴더
BLOCKED = re.compile(r"^/(server\.py|\.|.*\.(py|pyc|env|toml|mjs|db|sqlite3?)$)", re.I)


# ---------------------------------------------------------------- 비밀값 저장
def load_secrets() -> dict:
    try:
        return json.loads(SECRET_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def save_secrets(data: dict) -> None:
    SECRET_DIR.mkdir(parents=True, exist_ok=True)
    tmp = SECRET_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, SECRET_FILE)
    try:
        os.chmod(SECRET_FILE, 0o600)
    except OSError:
        pass


def get_key(name: str, env: str) -> tuple[str, str] | None:
    """관리자 화면에서 저장한 키가 우선, 없으면 환경변수.
    (예전에 넣어 둔 환경변수 키가 만료돼 새로 저장한 키를 가리는 일이 없도록)"""
    v = load_secrets().get(name)
    if v:
        return v, "file"
    if os.environ.get(env):
        return os.environ[env], "env"
    return None


def mask(k: str) -> str:
    return f"{k[:3]}…{k[-4:]}"


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def rate_limit(key: str, limit: int, window: int) -> None:
    now = time.time()
    arr = [t for t in HITS.get(key, []) if now - t < window]
    if len(arr) >= limit:
        raise ApiError(429, "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.")
    arr.append(now)
    HITS[key] = arr


def http_json(url: str, *, headers: dict, body: dict | None = None, timeout: int = 180) -> tuple[int, dict]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, headers={**headers, **({"Content-Type": "application/json"} if data else {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"{}")
        except Exception:
            return e.code, {}
    except urllib.error.URLError as e:
        raise ApiError(502, f"외부 서버에 연결하지 못했습니다: {e.reason}")


# ---------------------------------------------------------------- 이미지 (OpenAI)
OPENAI = "openai_api_key"
SIZES = {"1024x1024", "1536x1024", "1024x1536", "auto"}
QUALITIES = {"low", "medium", "high", "auto"}


def key_status(name: str, env: str) -> dict:
    k = get_key(name, env)
    return {"configured": bool(k), "source": k[1] if k else None, "masked": mask(k[0]) if k else "", "local": False, "server": "local"}


def api_images(body: dict) -> dict:
    action = body.get("action")
    if action == "status":
        return key_status(OPENAI, "OPENAI_API_KEY")

    if action == "setKey":
        key = str(body.get("key") or "").strip()
        if not re.fullmatch(r"sk-[A-Za-z0-9_\-]{20,}", key):
            raise ApiError(400, "OpenAI API 키 형식이 아닙니다. (sk- 로 시작)")
        status, _ = http_json("https://api.openai.com/v1/models", headers={"Authorization": f"Bearer {key}"}, timeout=30)
        if status == 401:
            raise ApiError(400, "OpenAI 가 키를 거부했습니다. 키를 다시 확인해 주세요.")
        if status >= 400:
            raise ApiError(502, f"키 확인 중 OpenAI 오류 ({status})")
        s = load_secrets()
        s[OPENAI] = key
        save_secrets(s)
        return key_status(OPENAI, "OPENAI_API_KEY")

    if action == "deleteKey":
        s = load_secrets()
        s.pop(OPENAI, None)
        save_secrets(s)
        return key_status(OPENAI, "OPENAI_API_KEY")

    if action == "remove":
        path = str(body.get("path") or "")
        if re.fullmatch(r"assets/generated/[\w-]+\.png", path):
            (ROOT / path).unlink(missing_ok=True)
        return {"ok": True}

    if action == "generate":
        rate_limit("img", 15, 600)
        k = get_key(OPENAI, "OPENAI_API_KEY")
        if not k:
            raise ApiError(503, "OpenAI API 키가 등록되지 않았습니다. 위에서 먼저 저장해 주세요.")
        prompt = str(body.get("prompt") or "").strip()[:1500]
        style = str(body.get("style") or "").strip()[:600]
        if len(prompt) < 3:
            raise ApiError(400, "무엇을 그릴지 3자 이상 입력해 주세요.")
        size = body.get("size") if body.get("size") in SIZES else "1536x1024"
        quality = body.get("quality") if body.get("quality") in QUALITIES else "medium"
        model = str(body.get("model") or "")
        model = model if re.fullmatch(r"[\w.\-]{3,40}", model) else "gpt-image-1"
        status, out = http_json(
            "https://api.openai.com/v1/images/generations",
            headers={"Authorization": f"Bearer {k[0]}"},
            body={"model": model, "size": size, "quality": quality, "n": 1,
                  "prompt": f"{prompt}\n\nStyle: {style}" if style else prompt},
        )
        if status >= 400:
            msg = (out.get("error") or {}).get("message") or f"OpenAI 오류 ({status})"
            raise ApiError(400 if status == 400 else 502, f"이미지 생성 실패: {msg}")
        item = (out.get("data") or [{}])[0]
        if item.get("b64_json"):
            raw = base64.b64decode(item["b64_json"])
        elif item.get("url"):
            with urllib.request.urlopen(item["url"], timeout=60) as r:
                raw = r.read()
        else:
            raise ApiError(502, "OpenAI 응답에 이미지가 없습니다.")
        GEN_DIR.mkdir(parents=True, exist_ok=True)
        name = f"{uuid.uuid4().hex}.png"
        (GEN_DIR / name).write_bytes(raw)
        rel = f"assets/generated/{name}"
        return {"url": rel, "path": rel, "model": model, "size": size, "quality": quality,
                "revisedPrompt": item.get("revised_prompt", "")}

    raise ApiError(400, "알 수 없는 작업입니다.")


# ---------------------------------------------------------------- 관리자 인증
def admin_login(body: dict) -> dict:
    rate_limit("login", 10, 300)
    pw = str(body.get("password") or "")
    if ADMIN_PASSWORD:
        ok = hmac.compare_digest(pw.encode("utf-8"), ADMIN_PASSWORD.encode("utf-8"))
    else:
        h = hashlib.pbkdf2_hmac("sha256", pw.encode("utf-8"), ADMIN_SALT.encode("utf-8"), 150000).hex()
        ok = hmac.compare_digest(h, ADMIN_HASH)
    if not ok:
        raise ApiError(401, "관리자 비밀번호가 올바르지 않습니다.")
    token = secrets.token_urlsafe(32)
    TOKENS[_tok_hash(token)] = time.time() + TOKEN_TTL
    _save_sessions()
    return {"token": token}


def require_admin(headers) -> None:
    tok = headers.get("X-Admin-Token", "")
    h = _tok_hash(tok) if tok else ""
    exp = TOKENS.get(h)
    if not exp or exp < time.time():
        TOKENS.pop(h, None)
        raise ApiError(401, "AUTH_REQUIRED")


ROUTES = {"/api/images": api_images}
# 다른 모듈이 경로를 추가할 수 있도록 (예: Claude 분석)
try:
    import local_ai  # noqa: E402

    ROUTES.update(local_ai.routes(get_key=get_key, load_secrets=load_secrets, save_secrets=save_secrets,
                                  key_status=key_status, ApiError=ApiError, rate_limit=rate_limit, ROOT=ROOT))
except ImportError:
    pass

import ebook_tools  # noqa: E402  eBook 제작 도구용 검색 · 가져오기 · AI 연결
import live_quiz  # noqa: E402  실시간 퀴즈 (카훗 형식)

_live_host, _live_play = live_quiz.routes(ApiError=ApiError, rate_limit=rate_limit)
ROUTES["/api/live/host"] = lambda body: _live_host({**body, "_lan": LAN})

# --lan 으로 열었을 때 다른 기기(학생 휴대폰)에 허용하는 것: 퀴즈 화면과 그 화면에 필요한 파일 · 퀴즈 응답 API 뿐
REMOTE_GET = re.compile(r"^/(quiz\.html|css/[\w.\-]+\.css|js/(qr|live|quiz-play)\.js|assets/[\w./\-]+\.(png|jpe?g|svg|webp|ico)|favicon\.ico|api/health)$")


def _assemble(body: dict) -> dict:
    try:
        return ebook_tools.assemble_course_book(body)
    except ebook_tools.ToolError as e:
        raise ApiError(e.status, str(e))


ROUTES["/api/ebook-ai-status"] = lambda body: ebook_tools.ai_status(get_key=get_key)
ROUTES["/api/ebook-assemble"] = lambda body: _assemble(body)
ROUTES["/api/ebook-week"] = lambda body: ebook_tools.make_week_book(body, get_key=get_key, ApiError=ApiError, rate_limit=rate_limit)


# ---------------------------------------------------------------- 주소 옮기기 (127.0.0.1 → localhost)
# 브라우저 저장소는 주소마다 따로라, js/origin.js 가 127.0.0.1 쪽 데이터를 잠시 여기 맡겼다가
# localhost 쪽에서 한 번만 찾아 갑니다. 메모리에만 두고 10분 뒤 · 찾아가면 바로 지웁니다.
_HANDOFF: dict[str, tuple[float, object]] = {}
_HANDOFF_LOCK = threading.Lock()


def _handoff(body: dict) -> dict:
    now = time.time()
    with _HANDOFF_LOCK:
        for k in [k for k, (t, _) in _HANDOFF.items() if now - t > 600]:
            _HANDOFF.pop(k, None)
        if body.get("action") == "put":
            if len(_HANDOFF) >= 5:
                raise ApiError(429, "잠시 후 다시 시도해 주세요.")
            code = secrets.token_hex(16)
            _HANDOFF[code] = (now, body.get("data") or {})
            return {"code": code}
        if body.get("action") == "take":
            item = _HANDOFF.pop(str(body.get("code") or ""), None)
            if not item:
                raise ApiError(404, "옮길 데이터가 없거나 만료되었습니다.")
            return {"data": item[1]}
    raise ApiError(400, "잘못된 요청입니다.")


# ---------------------------------------------------------------- HTTP
class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    def _remote(self) -> bool:
        """이 컴퓨터가 아닌 기기에서 온 요청인지 (--lan 일 때만 생길 수 있음, 클라우드 배포에서는 쓰지 않음)"""
        if CLOUD:
            return False
        ip = self.client_address[0]
        return not (ip.startswith("127.") or ip in ("::1", "::ffff:127.0.0.1"))

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def log_message(self, fmt, *args):  # /api 만 간단히 기록
        if self.path.startswith("/api/"):
            sys.stderr.write(f"[api] {self.command} {self.path} {args[1] if len(args) > 1 else ''}\n")

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/":
            path = "/index.html"
        if self._remote() and not REMOTE_GET.match(path):
            return self.send_error(403, "Quiz only")
        if path == "/api/health":
            return self._json(200, {"ok": True, "server": "local", "features": ["live", "quiz_generate", "assignment_grade"],
                                    "db": datastore.STORE.kind if datastore.STORE else None})
        query = self.path.split("?", 1)[1] if "?" in self.path else ""
        if ebook_tools.handle_get(self, path, query, rate_limit, ApiError):
            return None
        if ebook_tools.proxy(self, "GET", path, require_admin=require_admin, get_key=get_key,
                             ApiError=ApiError, rate_limit=rate_limit):
            return None
        if BLOCKED.match(path):
            return self.send_error(404)
        return super().do_GET()

    def do_HEAD(self):
        if self._remote() and not REMOTE_GET.match(self.path.split("?", 1)[0]):
            return self.send_error(403)
        if BLOCKED.match(self.path.split("?", 1)[0]):
            return self.send_error(404)
        return super().do_HEAD()

    def _same_origin(self, origin: str) -> bool:
        """요청을 보낸 페이지가 이 서버에서 내려간 페이지인지"""
        local = (f"http://localhost:{PORT}", f"http://127.0.0.1:{PORT}")
        if CLOUD:   # 배포 주소(https://<서비스>.up.railway.app 등)는 Host 헤더로 확인
            host = self.headers.get("X-Forwarded-Host") or self.headers.get("Host", "")
            return origin in local or origin in (f"https://{host}", f"http://{host}")
        return origin in local

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        # 다른 사이트에서 몰래 호출하지 못하게 같은 출처만 허용
        origin = self.headers.get("Origin")
        if path == "/api/live/play":   # 학생 휴대폰(같은 Wi-Fi)에서 오는 퀴즈 응답 — 토큰 없이 공개
            if origin and not (origin == f"http://{self.headers.get('Host', '')}" or self._same_origin(origin)):
                return self._json(403, {"error": "허용되지 않은 출처입니다."})
            return self._live_play()
        if self._remote():
            return self._json(403, {"error": "이 기기에서는 퀴즈 응답만 할 수 있습니다."})
        if origin and not self._same_origin(origin):
            return self._json(403, {"error": "허용되지 않은 출처입니다."})
        if ebook_tools.proxy(self, "POST", path, require_admin=require_admin, get_key=get_key,
                             ApiError=ApiError, rate_limit=rate_limit):
            return None
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > (300 if path == "/api/handoff" else 100 if path == "/api/db" else 40) * 1024 * 1024:
                raise ApiError(413, "요청이 너무 큽니다.")
            body = json.loads(self.rfile.read(n) or b"{}") if n else {}
            if path == "/api/handoff":
                return self._json(200, _handoff(body))
            if path == "/api/db":
                if body.get("action") in ("login", "register"):   # 비밀번호 대입 · 가입 남용 방지 (접속 주소별)
                    ip = (self.headers.get("X-Forwarded-For") or self.client_address[0]).split(",")[0].strip()
                    rate_limit(f"db-{body['action']}:{ip}", 30 if body["action"] == "login" else 10, 300)
                return self._json(200, datastore.handle(body, self.headers, self._is_admin))
            if path == "/api/admin-login":
                return self._json(200, admin_login(body))
            if path == "/api/image":
                return ebook_tools.image(self, body, require_admin=require_admin, get_key=get_key,
                                         ApiError=ApiError, rate_limit=rate_limit)
            fn = ROUTES.get(path)
            if not fn:
                raise ApiError(404, "없는 경로입니다.")
            require_admin(self.headers)
            return self._json(200, fn(body))
        except (ApiError, datastore.DbError) as e:
            return self._json(e.status, {"error": str(e)})
        except json.JSONDecodeError:
            return self._json(400, {"error": "잘못된 요청입니다."})
        except Exception as e:  # noqa: BLE001
            sys.stderr.write(f"[api] 오류: {e!r}\n")
            return self._json(500, {"error": "서버 오류가 발생했습니다."})

    def _is_admin(self) -> bool:
        try:
            require_admin(self.headers)
            return True
        except ApiError:
            return False

    def _live_play(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > 20_000:
                raise ApiError(413, "요청이 너무 큽니다.")
            body = json.loads(self.rfile.read(n) or b"{}") if n else {}
            if not isinstance(body, dict):
                raise AttributeError
            body["_lan"] = LAN   # 학생이 보낸 값은 덮어씀 (QR 주소를 LAN IP 로 만들지 여부)
            return self._json(200, _live_play(body, self.client_address[0]))
        except ApiError as e:
            return self._json(e.status, {"error": str(e)})
        except (json.JSONDecodeError, AttributeError):
            return self._json(400, {"error": "잘못된 요청입니다."})

    def _json(self, status: int, data: dict):
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


if __name__ == "__main__":
    try:
        if datastore.init():
            print(f"서버 DB 사용: {datastore.STORE.kind} (회원 · 수강 · 제출 데이터를 DB에 저장)", flush=True)
    except Exception as e:  # noqa: BLE001  DB 연결 실패는 배포 로그에 남기고 종료
        print(f"서버 DB 연결 실패: {e!r}", flush=True)
        sys.exit(1)
    _load_sessions()
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    if CLOUD:
        print(f"클라우드 모드: {HOST}:{PORT} 에서 대기합니다. (키 저장 위치: {SECRET_FILE})", flush=True)
    else:
        print(f"로컬 서버: http://localhost:{PORT}  (키 저장 위치: {SECRET_FILE})", flush=True)
    if LAN:
        ips = live_quiz.lan_ips()
        print(f"실시간 퀴즈 LAN 모드: 학생은 같은 Wi-Fi 에서 http://{ips[0] if ips else '이-컴퓨터-IP'}:{PORT}/quiz.html 로 입장합니다.")
        print("  (다른 기기에는 퀴즈 화면만 열립니다. Windows 방화벽 허용 창이 뜨면 '개인 네트워크'만 허용하세요.)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
