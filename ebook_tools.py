"""
eBook 제작 도구(apps/ebook-builder.html)가 부르는 서버 기능 — 로컬 server.py 전용
------------------------------------------------------------------
  GET /api/search?q=...&type=web|youtube|wiki   자료 검색 (키 없이 동작)
  GET /api/fetch?url=...[&referer=...]          웹 페이지 · 파일 · 그림 가져오기
  GET /api/youtube?url=...&lang=ko              영상 정보 + 자막

보안
  - 같은 사이트(빌더 화면)에서 온 요청만 받습니다(Sec-Fetch-Site 검사).
  - 내부망 · 이 컴퓨터 주소(127.x, 10.x, 192.168.x …)는 가져오지 않습니다.
  - 응답 크기 25MB 제한, 분당 요청 수 제한.
"""
from __future__ import annotations

import html
import ipaddress
import json
import re
import socket
import urllib.error
import urllib.parse
import urllib.request

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/130.0 Safari/537.36")
BOT_UA = "cjh-course-platform-ebook/1.0 (local classroom tool; python-urllib)"
MAX_BYTES = 25 * 1024 * 1024
TIMEOUT = 20


class ToolError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code = status, code


# ---------------------------------------------------------------- 공통
def _check_public(url: str) -> str:
    p = urllib.parse.urlsplit(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        raise ToolError(400, "bad_url", "http(s) 주소만 가져올 수 있습니다.")
    try:
        infos = socket.getaddrinfo(p.hostname, p.port or (443 if p.scheme == "https" else 80))
    except socket.gaierror:
        raise ToolError(502, "dns", "주소를 찾지 못했습니다.")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            raise ToolError(400, "private", "내부망 주소는 가져올 수 없습니다.")
    return url


class _SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _check_public(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_OPENER = urllib.request.build_opener(_SafeRedirect)


def _get(url: str, *, headers: dict | None = None, data: bytes | None = None, check=True):
    """(최종 주소, 상태, 헤더, 본문 bytes)"""
    url = urllib.parse.quote(url, safe=":/?#[]@!$&'()*+,;=%~")  # 한글 주소 → 퍼센트 인코딩
    if check:
        _check_public(url)
    ua = BOT_UA if re.search(r"(^|\.)(wikipedia|wikimedia|wiktionary)\.org$", urllib.parse.urlsplit(url).hostname or "") else UA
    h = {"User-Agent": ua, "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.6", **(headers or {})}
    req = urllib.request.Request(url, data=data, headers=h)
    try:
        with _OPENER.open(req, timeout=TIMEOUT) as r:
            body = r.read(MAX_BYTES + 1)
            if len(body) > MAX_BYTES:
                raise ToolError(413, "too_big", "파일이 너무 큽니다(25MB 초과).")
            return r.geturl(), r.status, r.headers, body
    except urllib.error.HTTPError as e:
        raise ToolError(502, "upstream", f"상대 사이트가 요청을 거절했습니다 ({e.code}).")
    except urllib.error.URLError as e:
        raise ToolError(502, "network", f"사이트에 연결하지 못했습니다: {e.reason}")
    except (socket.timeout, TimeoutError):
        raise ToolError(504, "timeout", "사이트 응답이 너무 늦습니다.")


def _text(body: bytes, headers) -> str:
    m = re.search(r"charset=([\w-]+)", headers.get("Content-Type", ""), re.I)
    enc = m.group(1) if m else None
    if not enc:
        m = re.search(rb'<meta[^>]+charset=["\']?([\w-]+)', body[:4096], re.I)
        enc = m.group(1).decode() if m else "utf-8"
    try:
        return body.decode(enc, errors="replace")
    except LookupError:
        return body.decode("utf-8", errors="replace")


def _strip(s: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", s or "")).strip()


def _site(url: str) -> str:
    return (urllib.parse.urlsplit(url).hostname or "").removeprefix("www.")


# ---------------------------------------------------------------- 검색
def _bing_target(u: str) -> str:
    """bing.com/ck/a?...&u=a1<base64url> → 실제 주소"""
    if "bing.com/ck/a" not in u:
        return u
    v = urllib.parse.parse_qs(urllib.parse.urlsplit(u).query).get("u", [""])[0]
    if v.startswith("a1"):
        import base64
        try:
            raw = v[2:] + "=" * (-len(v[2:]) % 4)
            return base64.urlsafe_b64decode(raw).decode("utf-8")
        except Exception:  # noqa: BLE001
            pass
    return u


def _search_web(q: str) -> list[dict]:
    hits = []
    try:
        _, _, h, body = _get("https://html.duckduckgo.com/html/",
                             data=urllib.parse.urlencode({"q": q, "kl": "kr-kr"}).encode(),
                             headers={"Content-Type": "application/x-www-form-urlencoded"})
        page = _text(body, h)
        for blk in re.split(r'<div class="result results_links', page)[1:]:
            a = re.search(r'class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)</a>', blk, re.S)
            if not a:
                continue
            href = html.unescape(a.group(1))
            u = urllib.parse.parse_qs(urllib.parse.urlsplit(href).query).get("uddg", [href])[0]
            if u.startswith("//"):
                u = "https:" + u
            if "duckduckgo.com/y.js" in u:  # 광고
                continue
            sn = re.search(r'class="result__snippet"[^>]*>(.*?)</a>', blk, re.S)
            hits.append({"url": u, "title": _strip(a.group(2)), "snippet": _strip(sn.group(1)) if sn else "",
                         "site": _site(u)})
    except ToolError:
        pass
    if hits:
        return hits[:15]
    # 예비: Bing
    _, _, h, body = _get("https://www.bing.com/search?" + urllib.parse.urlencode({"q": q, "setlang": "ko", "cc": "KR"}))
    page = _text(body, h)
    for blk in re.findall(r'<li class="b_algo"(.*?)</li>', page, re.S):
        a = re.search(r'<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>(.*?)</a>', blk, re.S)
        if not a:
            continue
        u = _bing_target(html.unescape(a.group(1)))
        sn = re.search(r"<p[^>]*>(.*?)</p>", blk, re.S)
        hits.append({"url": u, "title": _strip(a.group(2)), "snippet": _strip(sn.group(1)) if sn else "",
                     "site": _site(u)})
    return hits[:15]


def _search_wiki(q: str) -> list[dict]:
    api = "https://ko.wikipedia.org/w/api.php?" + urllib.parse.urlencode({
        "action": "query", "list": "search", "srsearch": q, "srlimit": 15, "format": "json", "utf8": 1})
    _, _, _, body = _get(api)
    data = json.loads(body)
    out = []
    for r in data.get("query", {}).get("search", []):
        t = r.get("title", "")
        out.append({"url": "https://ko.wikipedia.org/wiki/" + urllib.parse.quote(t.replace(" ", "_")),
                    "title": t, "snippet": _strip(r.get("snippet", "")), "site": "ko.wikipedia.org",
                    "published": (r.get("timestamp") or "")[:10]})
    return out


def _yt_initial(page: str, name: str) -> dict:
    m = re.search(name + r"\s*=\s*(\{.+?\})\s*;\s*(?:var |</script>)", page, re.S)
    if not m:
        return {}
    try:
        return json.loads(m.group(1))
    except json.JSONDecodeError:
        return {}


def _runs(v) -> str:
    if not v:
        return ""
    if "simpleText" in v:
        return v["simpleText"]
    return "".join(r.get("text", "") for r in v.get("runs", []))


def _search_youtube(q: str) -> list[dict]:
    _, _, h, body = _get("https://www.youtube.com/results?" + urllib.parse.urlencode({"search_query": q, "hl": "ko", "gl": "KR"}))
    data = _yt_initial(_text(body, h), r"var ytInitialData")
    out = []

    def walk(o):
        if isinstance(o, dict):
            if "videoRenderer" in o:
                v = o["videoRenderer"]
                vid = v.get("videoId")
                if vid:
                    out.append({
                        "url": f"https://www.youtube.com/watch?v={vid}", "videoId": vid,
                        "title": _runs(v.get("title")),
                        "channel": _runs(v.get("ownerText")),
                        "duration": _runs(v.get("lengthText")),
                        "views": _runs(v.get("shortViewCountText")),
                        "published": _runs(v.get("publishedTimeText")),
                        "snippet": "".join(_runs(s.get("snippetText")) for s in v.get("detailedMetadataSnippets", [])),
                        "thumbnail": f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg",
                    })
                return
            for x in o.values():
                walk(x)
        elif isinstance(o, list):
            for x in o:
                walk(x)

    walk(data)
    return out[:15]


def search(q: str, kind: str) -> dict:
    q = (q or "").strip()[:200]
    if not q:
        raise ToolError(400, "empty", "검색어를 입력해 주세요.")
    fn = {"web": _search_web, "wiki": _search_wiki, "youtube": _search_youtube}.get(kind)
    if not fn:
        raise ToolError(400, "type", "지원하지 않는 검색 종류입니다.")
    return {"hits": fn(q)}


# ---------------------------------------------------------------- 가져오기
def fetch(url: str, referer: str | None):
    """(본문 bytes, 응답 헤더 dict)"""
    url = (url or "").strip()
    note = None
    m = re.match(r"https://docs\.google\.com/document/d/([\w-]+)", url)
    if m:  # 공개 구글 문서 → HTML 내보내기
        url, note = f"https://docs.google.com/document/d/{m.group(1)}/export?format=html", "google-docs"
    hdr = {"Accept": "text/html,application/xhtml+xml,application/pdf,image/*,*/*;q=0.8"}
    if referer:
        hdr["Referer"] = referer
    final, _, h, body = _get(url, headers=hdr)
    ctype = (h.get("Content-Type") or "").split(";")[0].strip().lower()
    if ctype.startswith("image/"):
        kind = "image"
    elif ctype in ("text/html", "application/xhtml+xml") or (not ctype and body[:200].lstrip().lower().startswith(b"<")):
        kind = "html"
    elif ctype.startswith("text/") or ctype in ("application/json", "application/xml"):
        kind = "text"
    else:
        kind = "file"
    if kind in ("html", "text"):
        body = _text(body, h).encode("utf-8")
    q = urllib.parse.quote
    out = {
        "Content-Type": "text/plain; charset=utf-8" if kind in ("html", "text") else (ctype or "application/octet-stream"),
        "x-quire-kind": kind,
        "x-quire-final-url": q(final, safe=""),
        "x-quire-fetched-url": q(final, safe=""),
        "x-quire-content-type": q(ctype, safe=""),
        "x-quire-disposition": q(h.get("Content-Disposition") or "", safe=""),
    }
    if note:
        out["x-quire-note"] = note
    return body, out


# ---------------------------------------------------------------- 유튜브
def _video_id(url: str) -> str:
    m = re.search(r"(?:v=|youtu\.be/|shorts/|embed/|live/)([\w-]{11})", url or "")
    if not m:
        raise ToolError(400, "bad_url", "유튜브 영상 주소가 아닙니다.")
    return m.group(1)


def _transcript(player: dict, lang: str):
    tracks = (player.get("captions", {}).get("playerCaptionsTracklistRenderer", {}).get("captionTracks") or [])
    if not tracks:
        return None, "이 영상에는 자막이 없습니다."

    def score(t):
        lc = t.get("languageCode", "")
        return (lc == lang, t.get("kind") != "asr", lc.startswith("en"))

    t = sorted(tracks, key=score, reverse=True)[0]
    segs = []
    try:
        _, _, _, body = _get(t["baseUrl"] + "&fmt=json3")
    except (ToolError, KeyError):
        body = b""
    try:
        data = json.loads(body or b"{}")
        for ev in data.get("events", []):
            txt = "".join(s.get("utf8", "") for s in ev.get("segs", []) or []).strip()
            if txt:
                segs.append({"start": ev.get("tStartMs", 0) / 1000, "dur": ev.get("dDurationMs", 0) / 1000, "text": txt})
    except (json.JSONDecodeError, UnicodeDecodeError):
        # XML 자막 (timedtext format 3: <p t="ms" d="ms">…</p>, 옛 형식: <text start="s" dur="s">…</text>)
        xml = body.decode("utf-8", errors="replace")
        for a, b, txt in re.findall(r'<p t="(\d+)"(?: d="(\d+)")?[^>]*>(.*?)</p>', xml, re.S):
            txt = _strip(txt)
            if txt:
                segs.append({"start": int(a) / 1000, "dur": int(b or 0) / 1000, "text": txt})
        if not segs:
            for a, b, txt in re.findall(r'<text start="([\d.]+)"(?: dur="([\d.]+)")?[^>]*>(.*?)</text>', xml, re.S):
                txt = _strip(html.unescape(txt))
                if txt:
                    segs.append({"start": float(a), "dur": float(b or 0), "text": txt})
    if not segs:
        return None, "자막을 가져오지 못했습니다(유튜브가 자막 내려받기를 막았을 수 있어요)."
    label = _runs(t.get("name")) or t.get("languageCode", "")
    return {"label": label, "auto": t.get("kind") == "asr", "lang": t.get("languageCode"), "segments": segs}, None


def youtube(url: str, lang: str) -> dict:
    vid = _video_id(url)
    _, _, h, body = _get(f"https://www.youtube.com/watch?v={vid}&hl=ko")
    player = _yt_initial(_text(body, h), r"var ytInitialPlayerResponse")
    det = player.get("videoDetails") or {}
    if not det:
        raise ToolError(502, "youtube", "영상 정보를 가져오지 못했습니다.")
    micro = player.get("microformat", {}).get("playerMicroformatRenderer", {})
    tr, reason = _transcript(player, (lang or "ko")[:5])
    if not tr:  # 웹 화면 자막이 막히면 모바일 앱 방식으로 한 번 더
        try:
            body = json.dumps({"context": {"client": {"clientName": "ANDROID", "clientVersion": "20.10.38",
                                                      "androidSdkVersion": 30, "hl": "ko"}}, "videoId": vid}).encode()
            _, _, _, raw = _get("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", data=body, headers={
                "Content-Type": "application/json",
                "User-Agent": "com.google.android.youtube/20.10.38 (Linux; U; Android 11) gzip"})
            tr2, reason2 = _transcript(json.loads(raw), (lang or "ko")[:5])
            if tr2:
                tr, reason = tr2, None
        except (ToolError, json.JSONDecodeError):
            pass
    thumbs = det.get("thumbnail", {}).get("thumbnails") or []
    out = {
        "videoId": vid, "url": f"https://www.youtube.com/watch?v={vid}",
        "title": det.get("title", ""), "channel": det.get("author", ""),
        "description": det.get("shortDescription", "") or "",
        "durationSec": int(det.get("lengthSeconds") or 0),
        "publishDate": micro.get("publishDate") or micro.get("uploadDate") or "",
        "thumbnail": thumbs[-1]["url"] if thumbs else f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
        "transcript": tr,
    }
    if reason:
        out["reason"] = reason
    return out


# ---------------------------------------------------------------- server.py 연결
def handle_get(handler, path: str, query: str, rate_limit, ApiError) -> bool:
    """처리했으면 True."""
    if path not in ("/api/search", "/api/fetch", "/api/youtube"):
        return False
    site = handler.headers.get("Sec-Fetch-Site")
    if site and site not in ("same-origin", "none"):
        handler._json(403, {"code": "origin", "error": "허용되지 않은 출처입니다."})
        return True
    p = {k: v[0] for k, v in urllib.parse.parse_qs(query).items()}
    try:
        rate_limit("ebook-tools", 120, 60)
        if path == "/api/search":
            handler._json(200, search(p.get("q", ""), p.get("type", "web")))
        elif path == "/api/youtube":
            handler._json(200, youtube(p.get("url", ""), p.get("lang", "ko")))
        else:
            body, hdr = fetch(p.get("url", ""), p.get("referer"))
            handler.send_response(200)
            for k, v in hdr.items():
                handler.send_header(k, v)
            handler.send_header("Content-Length", str(len(body)))
            handler.end_headers()
            handler.wfile.write(body)
    except ToolError as e:
        handler._json(e.status, {"code": e.code, "error": str(e)})
    except ApiError as e:
        handler._json(e.status, {"code": "rate", "error": str(e)})
    except Exception as e:  # noqa: BLE001
        handler._json(500, {"code": "error", "error": f"가져오지 못했습니다: {type(e).__name__}"})
    return True


# ---------------------------------------------------------------- AI 연결 (관리자 모드에 저장한 키 사용)
# 빌더는 원래 브라우저에서 api.anthropic.com · api.openai.com 을 직접 부르며 키를 브라우저에 둡니다.
# 플랫폼에서는 브릿지 스크립트가 그 요청을 아래 경로로 돌리고, 서버가 관리자 모드에서 저장한 키를 붙입니다.
# (키 원문은 브라우저로 내려가지 않습니다.)
UPSTREAM = {
    "anthropic": ("https://api.anthropic.com/", "anthropic_api_key", "ANTHROPIC_API_KEY", "Claude",
                  {"v1/messages", "v1/messages/count_tokens", "v1/models"}),
    "openai": ("https://api.openai.com/", "openai_api_key", "OPENAI_API_KEY", "OpenAI",
               {"v1/responses", "v1/models", "v1/chat/completions"}),
}
PASS_HEADERS = ("content-type", "anthropic-version", "anthropic-beta", "accept", "openai-beta")


def _err(handler, status: int, message: str, kind: str = "authentication_error"):
    handler._json(status, {"type": "error", "error": {"type": kind, "message": message, "code": kind}})


def proxy(handler, method: str, path: str, *, require_admin, get_key, ApiError, rate_limit) -> bool:
    m = re.fullmatch(r"/api/ai-proxy/(anthropic|openai)/([\w/.-]+)", path)
    if not m:
        return False
    base, secret, env, label, allowed = UPSTREAM[m.group(1)]
    sub = m.group(2)
    if sub not in allowed and not (sub.startswith("v1/models/") and method == "GET"):
        _err(handler, 404, "허용되지 않은 경로입니다.", "not_found_error")
        return True
    try:
        require_admin(handler.headers)
        rate_limit("ai-proxy", 240, 600)
    except ApiError as e:
        _err(handler, 403 if e.status == 401 else e.status,
             "eBook 제작의 AI 연결이 끊겼습니다(관리자 서버 인증 만료). 관리자 화면 ‘eBook 제작’ 위쪽의 ‘AI 연결’에서 관리자 비밀번호를 한 번 더 입력해 주세요."
             if e.status == 401 else str(e), "permission_error" if e.status == 401 else "rate_limit_error")
        return True
    k = get_key(secret, env)
    if not k:
        _err(handler, 403, f"{label} API 키가 없습니다. 관리자 모드 › {'Claude 분석' if label == 'Claude' else '이미지 생성'} 탭에서 {label} API 키를 먼저 저장해 주세요.", "permission_error")
        return True
    n = int(handler.headers.get("Content-Length") or 0)
    if n > 60 * 1024 * 1024:
        _err(handler, 413, "요청이 너무 큽니다.", "request_too_large")
        return True
    data = handler.rfile.read(n) if n else None
    hdr = {h: handler.headers[h] for h in PASS_HEADERS if handler.headers.get(h)}
    if m.group(1) == "anthropic":
        hdr["x-api-key"] = k[0]
        hdr.setdefault("anthropic-version", "2023-06-01")
    else:
        hdr["Authorization"] = f"Bearer {k[0]}"
    req = urllib.request.Request(base + sub, data=data, method=method, headers=hdr)
    try:
        r = urllib.request.urlopen(req, timeout=600)
    except urllib.error.HTTPError as e:
        r = e
    except urllib.error.URLError as e:
        _err(handler, 502, f"{label} 서버에 연결하지 못했습니다: {e.reason}", "api_connection_error")
        return True
    try:
        handler.send_response(r.status if hasattr(r, "status") else r.code)
        for h in ("Content-Type", "retry-after", "request-id", "x-request-id"):
            if r.headers.get(h):
                handler.send_header(h, r.headers[h])
        handler.send_header("x-quire-proxy", "cjh")
        handler.end_headers()
        while True:
            chunk = r.read1(16384) if hasattr(r, "read1") else r.read(16384)
            if not chunk:
                break
            handler.wfile.write(chunk)
            handler.wfile.flush()
    except (BrokenPipeError, ConnectionResetError):
        pass
    finally:
        r.close()
        handler.close_connection = True
    return True


IMAGE_SIZES = {"1024x1024", "1536x1024", "1024x1536", "auto"}


def image(handler, body: dict, *, require_admin, get_key, ApiError, rate_limit) -> None:
    """빌더의 그림 생성 (/api/image) — 관리자 모드의 OpenAI 키 사용. 응답: {ok, b64, format}"""
    def fail(status, msg, kind="unknown", retry=False):
        handler._json(status, {"ok": False, "kind": kind, "error": msg, "retryable": retry})
    try:
        require_admin(handler.headers)
        rate_limit("ebook-img", 40, 600)
    except ApiError as e:
        return fail(e.status, "AI 연결이 끊겼습니다(관리자 서버 인증 만료). ‘eBook 제작’ 위쪽 ‘AI 연결’에서 관리자 비밀번호를 다시 입력해 주세요." if e.status == 401 else str(e),
                    "auth" if e.status == 401 else "rate", e.status == 429)
    k = get_key("openai_api_key", "OPENAI_API_KEY")
    if not k:
        return fail(401, "OpenAI API 키가 없습니다. 관리자 모드 › 이미지 생성 탭에서 OpenAI API 키를 먼저 저장해 주세요.", "auth")
    model = str(body.get("model") or "gpt-image-1")
    model = model if re.fullmatch(r"[\w.\-]{3,40}", model) else "gpt-image-1"
    req = {"model": model, "prompt": str(body.get("prompt") or "")[:4000], "n": 1,
           "size": body.get("size") if body.get("size") in IMAGE_SIZES else "1024x1024"}
    if body.get("quality") in ("low", "medium", "high", "auto"):
        req["quality"] = body["quality"]
    fmt = body.get("output_format") if body.get("output_format") in ("png", "webp", "jpeg") else "png"
    req["output_format"] = fmt
    if fmt != "png" and isinstance(body.get("output_compression"), int):
        req["output_compression"] = max(0, min(100, body["output_compression"]))
    r = urllib.request.Request("https://api.openai.com/v1/images/generations", data=json.dumps(req).encode(),
                               headers={"Authorization": f"Bearer {k[0]}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=300) as resp:
            out = json.loads(resp.read())
    except urllib.error.HTTPError as e:
        try:
            msg = (json.loads(e.read()).get("error") or {}).get("message") or ""
        except Exception:  # noqa: BLE001
            msg = ""
        retry = e.code in (429, 500, 502, 503)
        return fail(502 if e.code >= 500 else e.code, f"그림 생성 실패 ({e.code}): {msg}".strip(),
                    "rate" if e.code == 429 else ("auth" if e.code == 401 else "unknown"), retry)
    except urllib.error.URLError as e:
        return fail(502, f"OpenAI 서버에 연결하지 못했습니다: {e.reason}", "network", True)
    item = (out.get("data") or [{}])[0]
    if not item.get("b64_json"):
        return fail(502, "OpenAI 응답에 그림이 없습니다.")
    handler._json(200, {"ok": True, "b64": item["b64_json"], "format": fmt})


# ---------------------------------------------------------------- 주차별 eBook 일괄 제작 (Claude, 관리자 키)
# 관리자 화면 'eBook 제작 › 전체 주차 한번에 만들기'가 주차마다 한 번씩 부릅니다(POST /api/ebook-week).
# 교과목 정보 · 해당 주차 계획(제목 · 내용 · 과제)을 바탕으로 Claude 가 원고(JSON)를 쓰고,
# 서버가 그 원고를 한 파일짜리 eBook HTML 로 조립합니다. (원고의 글은 모두 이스케이프 — 스크립트 없음)
BOOK_MODELS = {"claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"}
BOOK_LENGTH = {"short": (3, "핵심만 간결하게, 섹션당 2~3문단"),
               "normal": (5, "충분한 설명과 예시, 섹션당 3~4문단"),
               "long": (7, "깊이 있는 설명 · 사례 · 비교, 섹션당 4~6문단")}

BOOK_SYSTEM = """당신은 대학 강의용 전자책(eBook)을 집필하는 교육 전문 저자입니다.
- 주어진 교과목 정보와 주차 계획에 맞춰, 수강생이 수업 전후에 읽는 한 주차 분량의 읽기 자료를 씁니다.
- 한국어, 대학 교양서처럼 차분하고 친절한 경어체(~합니다)로 씁니다.
- 학계에서 널리 받아들여진 내용만 쓰고, 확실하지 않은 통계 · 연도 · 인용 · 출처 URL 은 지어내지 않습니다.
- 글자 강조가 필요하면 **굵게** 표시만 쓰고, HTML · 마크다운 제목 기호(#) · 표는 쓰지 않습니다.
- 응답은 요청한 JSON 객체 하나만 출력합니다(코드 블록 · 설명 문장 없이)."""


def _book_prompt(body: dict, sections: int, depth: str) -> str:
    c, w = body.get("course") or {}, body.get("week") or {}
    lines = [
        "<course>",
        f"교과목: {c.get('title', '')}",
        f"부제: {c.get('subtitle', '')}",
        f"학기 · 과정: {c.get('semester', '')} {c.get('program', '')}",
        "교과목 목표:\n" + "\n".join(f"- {x}" for x in (c.get("objectives") or [])[:10]),
        "주차 흐름:\n" + "\n".join(f"- {x.get('week')}주차: {x.get('title', '')}" for x in (body.get("outline") or [])[:30]),
        "</course>",
        "<week>",
        f"주차: {w.get('week')}주차",
        f"주제: {w.get('title', '')}",
        f"수업 내용:\n{w.get('content', '')}",
    ]
    a = w.get("assignment") or {}
    if a.get("title"):
        lines.append(f"이번 주 과제: {a.get('title')} — {a.get('desc', '')}")
    lines.append("</week>")
    extra = str(body.get("note") or "").strip()[:1500]
    if extra:
        lines.append(f"<instructor_note>\n{extra}\n</instructor_note>")
    lines.append(f"""
위 {w.get('week')}주차 수업을 위한 eBook 원고를 쓰세요. 본문 섹션은 {sections}개, 분량은 {depth}.
앞뒤 주차와의 연결(지난 주 복습 · 다음 주 예고)을 자연스럽게 넣고, 수업 활동 · 과제가 있으면 준비 방법을 안내하세요.
다음 JSON 형식으로만 답하세요:
{{
  "title": "책 제목 (주차 주제를 살린 30자 이내)",
  "subtitle": "부제 (40자 이내)",
  "intro": "들어가며 — 이번 주에 배울 내용과 왜 중요한지 (2~3문단, 문단은 \\n\\n 으로 구분)",
  "objectives": ["이번 주 학습 목표 3~4개 (~할 수 있다)"],
  "sections": [{{"heading": "섹션 제목", "paragraphs": ["문단", "..."], "points": ["핵심 정리 2~4개 (선택)"], "example": "사례 · 적용 예 한 문단 (선택, 없으면 빈 문자열)"}}],
  "activity": {{"title": "스스로 해 보기 활동 제목", "steps": ["단계 3~5개"]}},
  "terms": [{{"term": "핵심 용어", "desc": "한두 문장 풀이"}}],
  "summary": ["정리 3~5개"],
  "review": ["생각해 볼 질문 3~4개"]
}}""")
    return "\n".join(lines)


def _rich(t) -> str:
    t = html.escape(str(t or "").strip())
    return re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", t)


def _paras(t) -> str:
    parts = [p for p in re.split(r"\n\s*\n|\n", str(t or "")) if p.strip()]
    return "".join(f"<p>{_rich(p)}</p>" for p in parts)


BOOK_CSS = """
:root{--ink:#1d1d1f;--soft:#5b5f6a;--line:#e7e2dc;--paper:#fffdf9;--accent:#ff6a3d;--tint:#fff1ea;--green:#1e9e75;--blue:#2f8fd8}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--paper);color:var(--ink);font:17px/1.85 Pretendard,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;word-break:keep-all;overflow-wrap:anywhere}
.cover{min-height:88vh;display:flex;flex-direction:column;justify-content:flex-end;padding:8vh 7vw 9vh;background:linear-gradient(150deg,var(--accent),#ffb03a 55%,#ffd76b);color:#1a1205;position:relative;overflow:hidden}
.cover:before{content:attr(data-week);position:absolute;right:-2vw;top:-6vh;font:800 38vh/1 system-ui,sans-serif;color:rgba(255,255,255,.28);letter-spacing:-.04em}
.cover .k{font-weight:700;letter-spacing:.14em;text-transform:uppercase;font-size:.82rem;opacity:.8}
.cover h1{font-size:clamp(2rem,5.4vw,3.7rem);line-height:1.2;margin:.3em 0 .25em;letter-spacing:-.02em}
.cover p{font-size:clamp(1.02rem,2vw,1.3rem);margin:0;max-width:40em}
.cover .meta{margin-top:2.2em;display:flex;flex-wrap:wrap;gap:8px}.cover .meta span{background:rgba(255,255,255,.55);padding:6px 14px;border-radius:999px;font-size:.88rem;font-weight:600}
main{max-width:760px;margin:0 auto;padding:56px 22px 90px}
nav.toc{background:#fff;border-radius:18px;padding:22px 26px;box-shadow:0 0 0 1px var(--line);margin-bottom:48px}
nav.toc b{display:block;margin-bottom:8px}nav.toc ol{margin:0;padding-left:1.3em}nav.toc a{color:inherit;text-decoration:none;border-bottom:1px dashed #c9c2b9}
h2{font-size:1.6rem;line-height:1.35;margin:64px 0 18px;letter-spacing:-.01em;scroll-margin-top:20px}
h2 .no{display:inline-grid;place-items:center;width:1.7em;height:1.7em;border-radius:50%;background:var(--ink);color:#fff;font-size:.72em;margin-right:.45em;vertical-align:.15em}
h3{font-size:1.15rem;margin:30px 0 10px}
.box{border-radius:18px;padding:20px 24px;margin:24px 0}.box>b{display:block;margin-bottom:6px}
.goal{background:var(--tint)}.point{background:#eef8f3}.example{background:#eef5fc}.act{background:#fff;box-shadow:0 0 0 2px var(--accent)}
.box ul,.box ol{margin:0;padding-left:1.25em}
dl.terms{display:grid;grid-template-columns:minmax(120px,30%) 1fr;gap:0;border-radius:16px;overflow:hidden;box-shadow:0 0 0 1px var(--line);background:#fff}
dl.terms dt,dl.terms dd{margin:0;padding:12px 16px;border-top:1px solid var(--line)}dl.terms dt{font-weight:700;background:#faf7f3}
dl.terms dt:first-of-type,dl.terms dt:first-of-type+dd{border-top:0}
details{background:#fff;border-radius:14px;box-shadow:0 0 0 1px var(--line);padding:12px 18px;margin:10px 0}
details summary{cursor:pointer;font-weight:600}details textarea{width:100%;min-height:90px;margin-top:10px;border:1px solid var(--line);border-radius:10px;padding:10px;font:inherit}
footer{max-width:760px;margin:0 auto;padding:0 22px 60px;color:var(--soft);font-size:.85rem}
@media (max-width:560px){body{font-size:16px}dl.terms{grid-template-columns:1fr}dl.terms dd{border-top:0;padding-top:0}}
@media print{.cover{min-height:auto;page-break-after:always}details textarea{display:none}}
"""


def _render_book(d: dict, course: dict, week: dict) -> str:
    e = html.escape
    secs = [s for s in (d.get("sections") or []) if isinstance(s, dict)][:10]
    wk = int(week.get("week") or 0)
    toc = "".join(f'<li><a href="#s{i + 1}">{e(str(s.get("heading", "")))}</a></li>' for i, s in enumerate(secs))
    body = []
    body.append(f'<h2 id="intro">들어가며</h2>{_paras(d.get("intro"))}')
    obj = [o for o in (d.get("objectives") or []) if o][:6]
    if obj:
        body.append('<div class="box goal"><b>🎯 이번 주 학습 목표</b><ul>' + "".join(f"<li>{_rich(o)}</li>" for o in obj) + "</ul></div>")
    for i, s in enumerate(secs):
        h = [f'<h2 id="s{i + 1}"><span class="no">{i + 1}</span>{e(str(s.get("heading", "")))}</h2>']
        h += [f"<p>{_rich(p)}</p>" for p in (s.get("paragraphs") or []) if str(p).strip()]
        pts = [p for p in (s.get("points") or []) if str(p).strip()]
        if pts:
            h.append('<div class="box point"><b>✅ 핵심 정리</b><ul>' + "".join(f"<li>{_rich(p)}</li>" for p in pts) + "</ul></div>")
        if str(s.get("example") or "").strip():
            h.append(f'<div class="box example"><b>💡 사례 · 적용</b>{_paras(s.get("example"))}</div>')
        body.append("".join(h))
    act = d.get("activity") or {}
    if isinstance(act, dict) and act.get("steps"):
        body.append(f'<h2 id="act">스스로 해 보기</h2><div class="box act"><b>✍️ {e(str(act.get("title", "")))}</b><ol>'
                    + "".join(f"<li>{_rich(x)}</li>" for x in act["steps"] if str(x).strip()) + "</ol></div>")
    terms = [t for t in (d.get("terms") or []) if isinstance(t, dict) and t.get("term")]
    if terms:
        body.append('<h2 id="terms">핵심 용어</h2><dl class="terms">'
                    + "".join(f"<dt>{e(str(t['term']))}</dt><dd>{_rich(t.get('desc', ''))}</dd>" for t in terms[:16]) + "</dl>")
    summ = [x for x in (d.get("summary") or []) if str(x).strip()]
    if summ:
        body.append('<h2 id="sum">정리</h2><div class="box point"><ul>' + "".join(f"<li>{_rich(x)}</li>" for x in summ) + "</ul></div>")
    rev = [x for x in (d.get("review") or []) if str(x).strip()]
    if rev:
        body.append('<h2 id="rev">생각해 볼 질문</h2>' + "".join(
            f"<details><summary>Q{i + 1}. {_rich(q)}</summary><textarea aria-label=\"내 생각 메모\" placeholder=\"내 생각을 적어 보세요 (이 화면에만 남습니다)\"></textarea></details>"
            for i, q in enumerate(rev)))
    title = str(d.get("title") or week.get("title") or f"{wk}주차")
    extra_toc = "".join(x for x, ok in [('<li><a href="#act">스스로 해 보기</a></li>', bool(act.get("steps")) if isinstance(act, dict) else False),
                                         ('<li><a href="#terms">핵심 용어</a></li>', bool(terms)),
                                         ('<li><a href="#sum">정리</a></li>', bool(summ)),
                                         ('<li><a href="#rev">생각해 볼 질문</a></li>', bool(rev))] if ok)
    return f"""<!DOCTYPE html>
<html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)} · {e(str(course.get('title', '')))} {wk}주차</title>
<style>{BOOK_CSS}</style></head>
<body>
<header class="cover" data-week="{wk:02d}">
  <span class="k">{e(str(course.get('title', '')))} · Week {wk}</span>
  <h1>{e(title)}</h1>
  <p>{e(str(d.get('subtitle') or week.get('title') or ''))}</p>
  <div class="meta"><span>{wk}주차</span><span>{e(str(week.get('title', '')))}</span></div>
</header>
<main>
<nav class="toc" aria-label="차례"><b>📑 차례</b><ol><li><a href="#intro">들어가며</a></li>{toc}{extra_toc}</ol></nav>
{''.join(body)}
</main>
<footer>{e(str(course.get('title', '')))} {wk}주차 읽기 자료 · AI(Claude)로 초안을 만들고 교수자가 검토해 배포합니다.</footer>
</body></html>"""


def make_week_book(body: dict, *, get_key, ApiError, rate_limit) -> dict:
    try:
        import anthropic
    except ImportError:
        raise ApiError(503, "Claude 연동 패키지가 없습니다. 터미널에서 `pip install anthropic` 을 실행한 뒤 server.py 를 다시 시작해 주세요.")
    rate_limit("ebook-week", 40, 600)
    k = get_key("anthropic_api_key", "ANTHROPIC_API_KEY")
    if not k:
        raise ApiError(503, "Claude API 키가 없습니다. 관리자 모드 › Claude 분석 탭에서 키를 먼저 저장해 주세요.")
    week = body.get("week") or {}
    if not str(week.get("title") or "").strip():
        raise ApiError(400, "주차 주제가 비어 있습니다.")
    model = body.get("model") if body.get("model") in BOOK_MODELS else "claude-opus-5-5"
    sections, depth = BOOK_LENGTH.get(body.get("length"), BOOK_LENGTH["normal"])
    client = anthropic.Anthropic(api_key=k[0], max_retries=2, timeout=900)
    try:
        with client.messages.stream(
            model=model,
            max_tokens=32000,
            thinking={"type": "adaptive"},
            system=BOOK_SYSTEM,
            messages=[{"role": "user", "content": _book_prompt(body, sections, depth)}],
        ) as stream:
            msg = stream.get_final_message()
    except anthropic.AuthenticationError:
        raise ApiError(400, "Claude API 키가 거부되었습니다. 관리자 모드에서 키를 다시 저장해 주세요.")
    except anthropic.RateLimitError:
        raise ApiError(429, "AI 사용량 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.")
    except anthropic.APIConnectionError:
        raise ApiError(502, "Anthropic 서버에 연결하지 못했습니다.")
    except anthropic.APIStatusError as e:
        raise ApiError(502, f"AI 처리 오류 ({e.status_code}) {str(e.message)[:160]}")
    if msg.stop_reason == "refusal":
        raise ApiError(422, "AI가 이 주차 원고를 쓰지 않았습니다. 주차 내용을 확인해 주세요.")
    if msg.stop_reason == "max_tokens":
        raise ApiError(502, "원고가 너무 길어 중간에 끊겼습니다. 분량을 ‘보통’이나 ‘짧게’로 바꿔 다시 시도해 주세요.")
    text = "".join(b.text for b in msg.content if b.type == "text")
    s, e2 = text.find("{"), text.rfind("}")
    try:
        data = json.loads(text[s:e2 + 1]) if 0 <= s < e2 else None
    except json.JSONDecodeError:
        data = None
    if not isinstance(data, dict) or not data.get("sections"):
        raise ApiError(502, "AI 원고를 해석하지 못했습니다. 다시 시도해 주세요.")
    doc = _render_book(data, body.get("course") or {}, week)
    return {"title": str(data.get("title") or week.get("title"))[:120], "html": doc, "data": data, "model": msg.model,
            "usage": {"input": msg.usage.input_tokens, "output": msg.usage.output_tokens}}


def ai_status(*, get_key) -> dict:
    """eBook 제작 화면의 'AI 연결' 표시용 — 키 저장 여부만 알려 줌(원문 · 일부도 보내지 않음)."""
    return {"claude": bool(get_key("anthropic_api_key", "ANTHROPIC_API_KEY")),
            "openai": bool(get_key("openai_api_key", "OPENAI_API_KEY"))}


# ---------------------------------------------------------------- 교과목 통합 eBook (전체 주차 → 한 권)
# 관리자 화면 '전체 주차 통합 eBook 만들기': 주차마다 /api/ebook-week 로 장(章) 원고(JSON)를 받고,
# 마지막에 /api/ebook-assemble 로 한 권(표지 · 전체 차례 · 교과목 안내 · 주차별 장)으로 묶습니다.
# 게시할 때는 0주차(= 통합본) 자리에 저장되어 교과목 페이지 eBook 뷰어 맨 앞에 나옵니다.
COURSE_BOOK_CSS = BOOK_CSS + """
.ch-open{margin:90px 0 26px;padding:34px 30px;border-radius:24px;background:linear-gradient(140deg,#141414,#2b2b2b);color:#fff;position:relative;overflow:hidden;scroll-margin-top:10px}
.ch-open:after{content:attr(data-week);position:absolute;right:18px;bottom:-30px;font:800 9rem/1 system-ui,sans-serif;color:rgba(255,255,255,.08)}
.ch-open small{color:#ffb38f;font-weight:700;letter-spacing:.12em;text-transform:uppercase}
.ch-open h2{color:#fff;margin:8px 0 6px;font-size:1.9rem}.ch-open p{margin:0;color:#d5d5d5}
nav.toc ol ol{margin:4px 0 8px;font-size:.9rem;color:var(--soft)}
nav.toc>ol>li{margin:6px 0}
.overview{background:#fff;border-radius:18px;box-shadow:0 0 0 1px var(--line);padding:22px 26px;margin-bottom:40px}
.to-top{position:fixed;right:16px;bottom:16px;width:44px;height:44px;border-radius:50%;display:grid;place-items:center;background:var(--ink);color:#fff;text-decoration:none;font-size:1.1rem;box-shadow:0 8px 20px -8px rgba(0,0,0,.5)}
"""


def _chapter_html(d: dict, wk: int, week_title: str) -> str:
    e = html.escape
    p = f"w{wk}-"
    out = [f'<header class="ch-open" id="week-{wk}" data-week="{wk:02d}"><small>Week {wk}</small>'
           f'<h2>{e(str(d.get("title") or week_title))}</h2><p>{e(str(d.get("subtitle") or week_title))}</p></header>']
    out.append(f'<h3 id="{p}intro">들어가며</h3>{_paras(d.get("intro"))}')
    obj = [o for o in (d.get("objectives") or []) if o][:6]
    if obj:
        out.append('<div class="box goal"><b>🎯 학습 목표</b><ul>' + "".join(f"<li>{_rich(o)}</li>" for o in obj) + "</ul></div>")
    for i, s in enumerate([s for s in (d.get("sections") or []) if isinstance(s, dict)][:10]):
        out.append(f'<h3 id="{p}s{i + 1}"><span class="no">{i + 1}</span>{e(str(s.get("heading", "")))}</h3>')
        out += [f"<p>{_rich(x)}</p>" for x in (s.get("paragraphs") or []) if str(x).strip()]
        pts = [x for x in (s.get("points") or []) if str(x).strip()]
        if pts:
            out.append('<div class="box point"><b>✅ 핵심 정리</b><ul>' + "".join(f"<li>{_rich(x)}</li>" for x in pts) + "</ul></div>")
        if str(s.get("example") or "").strip():
            out.append(f'<div class="box example"><b>💡 사례 · 적용</b>{_paras(s.get("example"))}</div>')
    act = d.get("activity") or {}
    if isinstance(act, dict) and act.get("steps"):
        out.append(f'<div class="box act"><b>✍️ 스스로 해 보기 — {e(str(act.get("title", "")))}</b><ol>'
                   + "".join(f"<li>{_rich(x)}</li>" for x in act["steps"] if str(x).strip()) + "</ol></div>")
    terms = [t for t in (d.get("terms") or []) if isinstance(t, dict) and t.get("term")]
    if terms:
        out.append('<h3>핵심 용어</h3><dl class="terms">'
                   + "".join(f"<dt>{e(str(t['term']))}</dt><dd>{_rich(t.get('desc', ''))}</dd>" for t in terms[:16]) + "</dl>")
    summ = [x for x in (d.get("summary") or []) if str(x).strip()]
    if summ:
        out.append('<div class="box point"><b>📌 정리</b><ul>' + "".join(f"<li>{_rich(x)}</li>" for x in summ) + "</ul></div>")
    rev = [x for x in (d.get("review") or []) if str(x).strip()]
    if rev:
        out.append("<h3>생각해 볼 질문</h3>" + "".join(
            f"<details><summary>Q{i + 1}. {_rich(q)}</summary><textarea aria-label=\"내 생각 메모\" placeholder=\"내 생각을 적어 보세요 (이 화면에만 남습니다)\"></textarea></details>"
            for i, q in enumerate(rev)))
    return "".join(out)


def assemble_course_book(body: dict) -> dict:
    e = html.escape
    course = body.get("course") or {}
    chs = []
    for ch in (body.get("chapters") or [])[:30]:
        if not isinstance(ch, dict) or not isinstance(ch.get("data"), dict):
            continue
        try:
            wk = int(ch.get("week"))
        except (TypeError, ValueError):
            continue
        if 1 <= wk <= 30:
            chs.append((wk, str(ch.get("weekTitle") or ""), ch["data"]))
    if not chs:
        raise ToolError(400, "empty", "묶을 장(주차 원고)이 없습니다.")
    chs.sort(key=lambda x: x[0])
    title = str(body.get("title") or f"{course.get('title', '')} 통합 eBook").strip()[:120]
    toc = "".join(
        f'<li><a href="#week-{wk}"><b>{wk}주차</b> · {e(str(d.get("title") or wt))}</a></li>' for wk, wt, d in chs)
    objs = [o for o in (course.get("objectives") or []) if o][:10]
    overview = ('<section class="overview" id="overview"><b>📘 이 책에 대하여</b>'
                f'<p>{e(str(course.get("title", "")))}의 {chs[0][0]}~{chs[-1][0]}주차 수업 내용을 한 권으로 엮은 읽기 자료입니다. '
                '각 장은 해당 주차 수업 전후에 읽도록 구성되어 있으며, 학습 목표 · 핵심 정리 · 스스로 해 보기 · 생각해 볼 질문을 담고 있습니다.</p>'
                + (("<b>🎯 교과목 목표</b><ul>" + "".join(f"<li>{e(str(o))}</li>" for o in objs) + "</ul>") if objs else "")
                + "</section>")
    chapters = "".join(_chapter_html(d, wk, wt) for wk, wt, d in chs)
    # 뷰어(교과목 페이지)의 '주차로 이동' 요청을 받아 해당 장으로 스크롤 — 다른 동작은 하지 않음
    nav_js = ("<script>addEventListener('message',function(e){var m=e.data||{};if(m.type==='cjh-goto-week'){"
              "var el=document.getElementById('week-'+(parseInt(m.week,10)||0));if(el)el.scrollIntoView({behavior:'smooth'});}});</script>")
    doc = f"""<!DOCTYPE html>
<html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<style>{COURSE_BOOK_CSS}</style></head>
<body>
<header class="cover" data-week="{len(chs)}" id="top">
  <span class="k">{e(str(course.get('title', '')))} · Course eBook</span>
  <h1>{e(title)}</h1>
  <p>{e(str(course.get('subtitle') or ''))}</p>
  <div class="meta"><span>{e(str(course.get('semester') or ''))}</span><span>{chs[0][0]}~{chs[-1][0]}주차 · {len(chs)}개 장</span></div>
</header>
<main>
<nav class="toc" aria-label="차례"><b>📑 차례</b><ol><li><a href="#overview">이 책에 대하여</a></li>{toc}</ol></nav>
{overview}
{chapters}
</main>
<a class="to-top" href="#top" aria-label="맨 위로">↑</a>
<footer>{e(str(course.get('title', '')))} 통합 읽기 자료 · AI(Claude)로 초안을 만들고 교수자가 검토해 배포합니다.</footer>
{nav_js}
</body></html>"""
    return {"title": title, "html": doc, "chapters": len(chs)}
