/* 실시간 퀴즈 — 서버 연결 (교수자 진행 · 학생 응답 공용)
   ------------------------------------------------------------------
   server.py 의 /api/live/host (관리자 토큰) · /api/live/play (공개, PIN + 비밀 토큰)  — live_quiz.py */
window.LiveAPI = (() => {
  const OLD_SERVER = "서버(server.py)가 예전 버전으로 실행 중입니다. 터미널에서 server.py 를 끄고(Ctrl+C) 다시 실행해 주세요.";
  async function post(path, body) {
    let r;
    try {
      r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
    } catch (e) {
      throw new Error("서버에 연결하지 못했습니다. 같은 Wi-Fi 인지 확인해 주세요.");
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(/없는 경로/.test(j.error || "") ? OLD_SERVER : j.error || `서버 오류 (${r.status})`); e.status = r.status; throw e; }
    return j;
  }

  /* ---------- 교수자 ---------- */
  async function host(action, body = {}) {
    try { return await DB.api("/api/live/host", { action, ...body }); }
    catch (e) { if (/없는 경로/.test(e.message)) throw new Error(OLD_SERVER); throw e; }
  }

  /* ---------- 학생 ---------- */
  async function play(action, body = {}) {
    return post("/api/live/play", { action, ...body });
  }

  /* 교과목 페이지 · 내 강의실: 이 과목에서 진행 중인 퀴즈 → [{pin, title, week, status}] */
  // 로컬 서버는 LAN 모드일 때 같은 Wi-Fi 에서 보이는 주소(lanIp)도 알려 줌 → QR 주소에 사용
  let lastInfo = { lan: true, lanIp: "" };
  async function active(courseId) {
    try {
      const r = await post("/api/live/play", { action: "active", courseId });
      lastInfo = { lan: !!r.lan, lanIp: r.lanIp || "" };
      return r.quizzes || [];
    } catch (e) { return []; }   // python -m http.server 등 실시간 퀴즈 서버가 없으면 표시하지 않음
  }
  /* QR 에 넣을 입장 주소 + 휴대폰에서 열리지 않을 주소인지 */
  function joinInfo(pin) {
    const url = joinUrl(pin, lastInfo.lanIp);
    const localOnly = /^https?:\/\/(localhost|127\.)/.test(url);
    return { url, localOnly };
  }

  /* 학생 입장 주소 (QR) — 로컬 서버는 같은 Wi-Fi 에서 보이는 이 컴퓨터 주소로 */
  function joinUrl(pin, lanIp) {
    const u = new URL("quiz.html", location.href);
    if (lanIp && /^(localhost|127\.)/.test(u.hostname)) u.hostname = lanIp;
    u.search = `?pin=${encodeURIComponent(pin)}`;
    u.hash = "";
    return u.toString();
  }

  const SHAPES = ["▲", "◆", "●", "■"];
  const COLORS = ["#e21b3c", "#1368ce", "#d89e00", "#26890c"];
  return { host, play, active, joinInfo, joinUrl, SHAPES, COLORS };
})();
