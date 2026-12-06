/*
 * 수업 운영 데이터 API — 로컬(데모) 구현
 * ------------------------------------------------------------------
 * 로컬 모드 저장소
 *  - 일반 데이터: localStorage (DB_KEY) / 과제 파일: IndexedDB
 *  - 실시간: BroadcastChannel (같은 브라우저의 탭 간)
 * 데이터는 브라우저에 있으므로 권한 검사는 화면 흐름을 위한 것일 뿐입니다(보안 수단 아님).
 * API 키 · 외부 API 호출만 server.py 가 담당합니다.
 */
(function () {
  const DB_KEY = "cjh-db-v1";
  const SESSION_KEY = "cjh-session-v1";
  const ADMIN_KEY = "cjh-local-admin";

  // ---------- 실시간 ----------
  const listeners = new Set();
  const bc = "BroadcastChannel" in window ? new BroadcastChannel("cjh-live") : null;
  const fire = (m) => listeners.forEach((fn) => { try { fn(m); } catch (e) { console.error(e); } });
  if (bc) bc.onmessage = (e) => fire(e.data);
  window.addEventListener("storage", (e) => { if (e.key === DB_KEY || e.key === SESSION_KEY) fire({ type: "sync" }); });
  const live = {
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit(m) { if (bc) bc.postMessage(m); fire(m); },
    watchCourse() { return () => {}; }
  };

  // ---------- 저장 ----------
  const TABLES = ["users", "enrollments", "attendance", "submissions", "votes", "reads", "posts", "writings", "ai", "ebooks"];
  function load() {
    let d = {};
    try { d = JSON.parse(localStorage.getItem(DB_KEY)) || {}; } catch (e) { d = {}; }
    TABLES.forEach((t) => (d[t] = d[t] || []));
    d.enrollments.forEach((e) => { if (!e.status) e.status = "approved"; }); // 2단계 데이터 호환
    d.users.forEach((u) => { if (!u.status) u.status = "approved"; }); // 승인제 도입 전 계정 호환
    return d;
  }
  function save(d, msg) {
    localStorage.setItem(DB_KEY, JSON.stringify(d));
    live.emit(msg || { type: "db" });
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const nowISO = () => new Date().toISOString();
  const fail = (m) => { throw new Error(m); };

  async function hash(pw, salt) {
    const text = `${salt}:${pw}`;
    if (window.crypto && crypto.subtle) {
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
    return "f" + (h >>> 0).toString(16);
  }
  const pub = (u) => (u ? { id: u.id, studentId: u.studentId, name: u.name, email: u.email, univ: u.univ || "", dept: u.dept, year: u.year, phone: u.phone, role: u.role || "student", status: u.status || "approved", courses: u.courses || [], createdAt: u.createdAt, decidedAt: u.decidedAt } : null);

  let me = null;
  const cfgCourse = (id) => Store.findCourse(Store.cached(), id);
  const requireUser = () => me || fail("로그인이 필요합니다.");
  const approved = (d, courseId, userId) => d.enrollments.some((e) => e.courseId === courseId && e.userId === userId && e.status === "approved");
  const requireEnrolled = (d, courseId) => { requireUser(); if (!approved(d, courseId, me.id)) fail("수강 승인된 교과목이 아닙니다."); };

  // ---------- 세션 ----------
  async function init() {
    try {
      const s = JSON.parse(localStorage.getItem(SESSION_KEY));
      me = s ? pub(load().users.find((u) => u.id === s.userId)) : null;
      if (me && me.status !== "approved") { localStorage.removeItem(SESSION_KEY); me = null; } // 승인 취소된 계정은 세션 종료
    } catch (e) { me = null; }
    return me;
  }
  const currentUser = () => me;
  /* 로컬 모드에는 서버 인증이 없으므로 관리자 화면은 "로컬 관리자 모드"로 열립니다. */
  // 데모 관리자 권한은 관리자 화면(admin.html)에서만 유효 — 같은 탭의 학생 화면에는 적용되지 않음
  const onAdminPage = () => /admin\.html$/.test(location.pathname);
  const isAdmin = () => onAdminPage() && sessionStorage.getItem(ADMIN_KEY) === "1";
  /* 관리자 비밀번호 확인
     · server.py 로 실행 중이면 서버가 확인합니다(환경변수 ADMIN_PASSWORD 가 있으면 그 값, 없으면 server.py 의 해시).
     · 서버 없이 정적 파일로 연 경우에만 아래 PBKDF2 해시로 브라우저에서 확인합니다(강한 보안 수단은 아님). */
  const ADMIN_SALT = "cjh-admin-v1:aaa15a61085d8e4e";
  const ADMIN_HASH = "2c180fa30a54bf8b8b52dae0b0f1e1854d1ed18ffd801d51f57a1afd43d2d6dc";
  async function pbkdf2(pw, salt) {
    if (!(window.crypto && crypto.subtle)) fail("이 브라우저에서는 관리자 로그인을 확인할 수 없습니다. (https 또는 localhost 로 접속해 주세요)");
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: 150000 }, key, 256);
    return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  async function adminLogin(password) {
    if (await localServer()) {
      // 서버가 비밀번호를 확인하고 관리자 토큰을 발급 (API 키 저장 · AI 호출에 사용). 실패하면 여기서 오류
      await serverAuth(String(password || ""));
    } else if ((await pbkdf2(String(password || ""), ADMIN_SALT)) !== ADMIN_HASH) {
      fail("관리자 비밀번호가 올바르지 않습니다.");
    }
    sessionStorage.setItem(ADMIN_KEY, "1");
    // 서버 DB 에 아직 교과목 설정이 없으면 기본 설정(js/config.js)을 한 번 올려 둠 → 모든 방문자가 같은 설정을 봄
    if (SRV && !srvConfigSaved) await saveConfigServer(Store.cached()).catch(() => {});
    return true;
  }
  async function adminLogout() { sessionStorage.removeItem(ADMIN_KEY); sessionStorage.removeItem(API_TOKEN); }

  // ---------- 로컬 서버 (server.py) ----------
  // API 키는 브라우저가 아니라 server.py 가 이 컴퓨터의 파일에 저장하고, 외부 API 호출도 서버가 대신합니다.
  // python -m http.server 처럼 단순 파일 서버로 열면 이 기능은 데모로 동작합니다.
  const API_TOKEN = "cjh-local-api-token";
  let serverOk = null;
  async function localServer() {
    if (serverOk === null) {
      try {
        const r = await fetch("/api/health", { cache: "no-store" });
        const j = r.ok ? await r.json() : {};
        serverOk = j.server === "local";
        SRV = serverOk && !!j.db;   // server.py 에 DATABASE_URL 이 설정되어 있으면 서버 DB 모드
      } catch (e) { serverOk = false; }
    }
    return serverOk;
  }
  async function serverAuth(password) {
    const r = await fetch("/api/admin-login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) fail(j.error || "서버 인증에 실패했습니다.");
    sessionStorage.setItem(API_TOKEN, j.token);
    return true;
  }
  async function api(path, body) {
    const r = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Admin-Token": sessionStorage.getItem(API_TOKEN) || "" },
      body: JSON.stringify(body)
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && j.error === "AUTH_REQUIRED") {
      const e = new Error("서버 확인을 위해 관리자 비밀번호를 한 번 더 입력해 주세요.");
      e.code = "AUTH";
      throw e;
    }
    if (!r.ok) fail(j.error || `서버 오류 (${r.status})`);
    return j;
  }
  /* 헤더 표시용: 이 탭에서 관리자 모드로 로그인했는지 (데이터 권한은 isAdmin 이 별도로 검사) */
  const adminSession = () => sessionStorage.getItem(ADMIN_KEY) === "1";

  async function register(info) {
    const d = load();
    if (d.users.some((u) => u.studentId === info.studentId)) fail("이미 가입된 학번입니다. 로그인 후 신청해 주세요.");
    if (d.users.some((u) => u.email.toLowerCase() === info.email.toLowerCase())) fail("이미 가입된 이메일입니다. 로그인 후 신청해 주세요.");
    const salt = uid();
    const u = { id: uid(), studentId: info.studentId, name: info.name, email: info.email, univ: info.univ || "", dept: info.dept, year: info.year || "", phone: info.phone, courses: (info.courses || []).filter((id) => cfgCourse(id)), role: "student", status: "pending", salt, pw: await hash(info.password, salt), createdAt: nowISO() };
    d.users.push(u);
    save(d, { type: "member" });
    return pub(u); // 승인 전이므로 로그인시키지 않음
  }
  async function login(idOrEmail, password) {
    const key = String(idOrEmail || "").trim().toLowerCase();
    const u = load().users.find((x) => x.studentId === key || x.email.toLowerCase() === key);
    if (!u || (await hash(password, u.salt)) !== u.pw) fail("학번(이메일) 또는 비밀번호가 올바르지 않습니다.");
    if (u.status === "pending") fail("관리자 승인 대기 중인 계정입니다. 승인 후 로그인할 수 있습니다.");
    if (u.status === "rejected") fail("가입이 승인되지 않은 계정입니다. 교수자에게 문의해 주세요.");
    localStorage.setItem(SESSION_KEY, JSON.stringify({ userId: u.id }));
    me = pub(u);
    live.emit({ type: "session" });
    return me;
  }
  async function logout() { localStorage.removeItem(SESSION_KEY); me = null; live.emit({ type: "session" }); }
  async function updateProfile(patch) {
    requireUser();
    const d = load();
    const u = d.users.find((x) => x.id === me.id);
    ["dept", "year", "phone"].forEach((k) => patch[k] != null && (u[k] = patch[k]));
    save(d);
    me = pub(u);
  }

  // ---------- 회원 관리 (관리자) ----------
  const requireAdmin = () => isAdmin() || fail("관리자만 할 수 있습니다.");
  async function listMembers() {
    requireAdmin();
    return load().users.filter((u) => (u.role || "student") !== "admin").map(pub).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }
  async function setMemberStatus(userId, status) {
    requireAdmin();
    if (!["pending", "approved", "rejected"].includes(status)) fail("잘못된 상태입니다.");
    const d = load();
    const u = d.users.find((x) => x.id === userId) || fail("회원을 찾을 수 없습니다.");
    u.status = status; u.decidedAt = nowISO();
    const made = status === "approved" ? enrollPicked(d, u) : [];
    save(d, { type: "member" });
    return made;
  }
  /* 계정 승인 시: 가입할 때 고른 교과목에 수강 등록 (정원이 차 있으면 '승인 대기'로 등록) */
  function enrollPicked(d, u) {
    const made = [];
    (u.courses || []).forEach((courseId) => {
      const c = cfgCourse(courseId);
      if (!c || !c.visible) return;
      if (d.enrollments.some((e) => e.courseId === courseId && e.userId === u.id && e.status !== "rejected")) return;
      const o = Store.ops(c);
      const taken = d.enrollments.filter((e) => e.courseId === courseId && e.status !== "rejected").length;
      const status = o.capacity && taken >= o.capacity ? "pending" : "approved";
      d.enrollments = d.enrollments.filter((e) => !(e.courseId === courseId && e.userId === u.id));
      d.enrollments.push({ id: uid(), courseId, userId: u.id, status, motivation: "회원가입 시 선택", createdAt: nowISO(), decidedAt: status === "approved" ? nowISO() : undefined });
      made.push({ courseId, status });
    });
    return made;
  }
  async function updateMember(userId, patch) {
    requireAdmin();
    const d = load();
    const u = d.users.find((x) => x.id === userId) || fail("회원을 찾을 수 없습니다.");
    if (patch.studentId && d.users.some((x) => x.id !== userId && x.studentId === patch.studentId)) fail("이미 사용 중인 학번입니다.");
    if (patch.email && d.users.some((x) => x.id !== userId && x.email.toLowerCase() === patch.email.toLowerCase())) fail("이미 사용 중인 이메일입니다.");
    ["name", "univ", "dept", "studentId", "phone", "email"].forEach((k) => patch[k] != null && (u[k] = String(patch[k]).trim()));
    save(d, { type: "member" });
  }
  async function deleteMember(userId) {
    requireAdmin();
    const d = load();
    if (!d.users.some((x) => x.id === userId)) fail("회원을 찾을 수 없습니다.");
    d.submissions.filter((r) => r.userId === userId).forEach((sub) => (sub.files || []).forEach((f) => idbDo("readwrite", (st) => st.delete(f.id)).catch(() => {})));
    d.users = d.users.filter((x) => x.id !== userId);
    ["enrollments", "attendance", "submissions", "votes", "reads", "posts", "writings"].forEach((t) => (d[t] = d[t].filter((r) => r.userId !== userId)));
    d.ai = d.ai.filter((r) => r.targetUserId !== userId);
    save(d, { type: "member" });
  }

  // ---------- 설정 (교수자 소개 · 교과목) ----------
  async function loadConfig() { return Store.loadLocal(); }
  async function saveConfig(cfg) { Store.saveLocal(cfg); }

  // ---------- 수강 신청 ----------
  async function enroll(courseId, form) {
    requireUser();
    const c = cfgCourse(courseId);
    if (!c || !c.visible) fail("신청할 수 없는 교과목입니다.");
    if (!c.enrollOpen) fail("수강 신청 기간이 아닙니다.");
    const o = Store.ops(c);
    const d = load();
    if (d.enrollments.some((e) => e.courseId === courseId && e.userId === me.id && e.status !== "rejected")) fail("이미 신청한 교과목입니다.");
    const taken = d.enrollments.filter((e) => e.courseId === courseId && e.status !== "rejected").length;
    if (o.capacity && taken >= o.capacity) fail("정원이 마감되었습니다.");
    d.enrollments = d.enrollments.filter((e) => !(e.courseId === courseId && e.userId === me.id));
    const e = { id: uid(), courseId, userId: me.id, status: o.autoApprove ? "approved" : "pending", motivation: form.motivation || "", createdAt: nowISO() };
    d.enrollments.push(e);
    save(d);
    return e;
  }
  async function enrollmentOf(courseId) { return me ? load().enrollments.find((e) => e.courseId === courseId && e.userId === me.id) || null : null; }
  async function myEnrollments() { return me ? load().enrollments.filter((e) => e.userId === me.id) : []; }
  async function isEnrolled(courseId) { return !!me && approved(load(), courseId, me.id); }
  async function seatCount(courseId) { return load().enrollments.filter((e) => e.courseId === courseId && e.status !== "rejected").length; }
  async function roster(courseId) {
    const d = load();
    return d.enrollments.filter((e) => e.courseId === courseId).map((e) => ({ ...e, user: pub(d.users.find((u) => u.id === e.userId)) })).filter((e) => e.user);
  }
  async function setEnrollmentStatus(courseId, userId, status) {
    const d = load();
    const e = d.enrollments.find((x) => x.courseId === courseId && x.userId === userId);
    if (e) { e.status = status; e.decidedAt = nowISO(); save(d); }
  }
  async function cancelEnrollment(courseId, userId) {
    const d = load();
    d.enrollments = d.enrollments.filter((e) => !(e.courseId === courseId && e.userId === userId));
    save(d);
  }
  async function hasCourseData(courseId) {
    const d = load();
    return ["enrollments", "attendance", "submissions", "votes", "posts", "writings"].some((k) => d[k].some((x) => x.courseId === courseId));
  }

  // ---------- 출석 (서버 시각 기준 검증을 흉내) ----------
  async function checkIn(courseId) {
    const d = load();
    requireEnrolled(d, courseId);
    const c = cfgCourse(courseId);
    const o = Store.ops(c);
    const now = new Date();
    const s = Sched.buildWeeks(c).flatMap((w) => w.sessions).find((x) => Sched.sessionState(x, o, now) === "open");
    if (!s) fail("지금은 출석 체크 시간이 아닙니다.");
    if (d.attendance.some((a) => a.courseId === courseId && a.userId === me.id && a.date === s.date)) fail("이미 출석 체크했습니다.");
    const status = now <= new Date(s.start.getTime() + o.lateAfter * 60000) ? "출석" : "지각";
    const a = { id: uid(), courseId, userId: me.id, week: s.week, date: s.date, status, at: nowISO() };
    d.attendance.push(a);
    save(d);
    return a;
  }
  async function myAttendance(courseId) { return me ? load().attendance.filter((a) => a.courseId === courseId && a.userId === me.id) : []; }
  async function attendanceAll(courseId) { return load().attendance.filter((a) => a.courseId === courseId); }
  async function setAttendance(courseId, userId, week, date, status) {
    const d = load();
    d.attendance = d.attendance.filter((a) => !(a.courseId === courseId && a.userId === userId && a.date === date));
    if (status) d.attendance.push({ id: uid(), courseId, userId, week, date, status, at: nowISO(), manual: true });
    save(d);
  }

  // ---------- 공지 읽음 ----------
  async function readNotices(courseId) { return me ? load().reads.filter((r) => r.courseId === courseId && r.userId === me.id).map((r) => r.noticeId) : []; }
  async function markRead(courseId, noticeId) {
    if (!me) return;
    const d = load();
    if (d.reads.some((r) => r.courseId === courseId && r.userId === me.id && r.noticeId === noticeId)) return;
    d.reads.push({ courseId, userId: me.id, noticeId });
    save(d);
  }

  // ---------- 파일 (IndexedDB) ----------
  let dbp;
  function idb() {
    if (!dbp)
      dbp = new Promise((res, rej) => {
        const r = indexedDB.open("cjh-files", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("files");
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    return dbp;
  }
  async function idbDo(mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => {
      const tx = db.transaction("files", mode);
      const req = fn(tx.objectStore("files"));
      tx.oncomplete = () => res(req && req.result);
      tx.onerror = () => rej(tx.error);
    });
  }
  async function fileUrl(meta) {
    const blob = await idbDo("readonly", (s) => s.get(meta.id));
    return blob ? URL.createObjectURL(blob) : null;
  }
  /* 관리자 분석용: 제출 파일 원본 (이 브라우저에 저장된 경우만) */
  async function fileBlob(meta) {
    if (!isAdmin()) fail("관리자만 사용할 수 있습니다.");
    return (await idbDo("readonly", (s) => s.get(meta.id))) || null;
  }

  // ---------- eBook (주차별 전자책) ----------
  /* 관리자 'eBook 제작'에서 만든 HTML 전자책. 파일은 IndexedDB, 목록은 DB 에 둡니다.
     한 교과목 · 한 주차에 1권 (다시 만들면 바뀜). 관리자와 수강 승인된 학생만 볼 수 있습니다.
     만든 브라우저 안에서만 열립니다. */
  const EBOOK_MAX = 60 * 1024 * 1024;
  const canReadCourse = (d, courseId) => isAdmin() || (!!me && approved(d, courseId, me.id));
  // eBook 읽기는 관리자 모드로 로그인한 탭이면 교과목 페이지에서도 허용 (읽기만 — 게시 · 삭제는 isAdmin)
  const canReadEbook = (d, courseId) => adminSession() || canReadCourse(d, courseId);
  async function listEbooks(courseId) {
    const d = load();
    if (!canReadEbook(d, courseId)) return [];
    return d.ebooks.filter((e) => e.courseId === courseId).sort((a, b) => a.week - b.week);
  }
  async function saveEbook(courseId, week, blob, { title } = {}) {
    if (!isAdmin()) fail("관리자만 사용할 수 있습니다.");
    const c = cfgCourse(courseId);
    if (!c) fail("교과목을 찾을 수 없습니다.");
    week = Number(week);
    // 0주차 = 교과목 통합 eBook(전체 주차를 한 권으로), 1~N주차 = 주차별 eBook
    if (!(Number.isInteger(week) && week >= 0 && week <= Store.ops(c).weeks)) fail("주차를 확인해 주세요.");
    if (!blob || !blob.size) fail("eBook 파일이 비어 있습니다.");
    if (blob.size > EBOOK_MAX) fail("eBook 파일이 너무 큽니다. (최대 60MB)");
    const id = uid();
    await idbDo("readwrite", (s) => s.put(blob, "ebook-" + id));
    const d = load();
    const prev = d.ebooks.filter((e) => e.courseId === courseId && e.week === week);
    d.ebooks = d.ebooks.filter((e) => !(e.courseId === courseId && e.week === week));
    const row = { id, courseId, week, title: String(title || "").trim().slice(0, 120) || (week ? `${week}주차 eBook` : "통합 eBook"), size: blob.size, createdAt: nowISO() };
    d.ebooks.push(row);
    save(d, { type: "ebook", courseId });
    prev.forEach((e) => idbDo("readwrite", (s) => s.delete("ebook-" + e.id)).catch(() => {}));
    return { ...row, replaced: prev.length > 0 };
  }
  async function ebookBlob(courseId, id) {
    const d = load();
    if (!canReadEbook(d, courseId)) fail("수강 승인된 교과목의 eBook만 볼 수 있습니다.");
    const e = d.ebooks.find((x) => x.id === id && x.courseId === courseId);
    if (!e) fail("eBook을 찾을 수 없습니다.");
    const b = await idbDo("readonly", (s) => s.get("ebook-" + id));
    if (!b) fail("이 브라우저에는 eBook 파일이 없습니다. (로컬 모드는 만든 브라우저에서만 열립니다)");
    return b;
  }
  async function deleteEbook(courseId, id) {
    if (!isAdmin()) fail("관리자만 사용할 수 있습니다.");
    const d = load();
    d.ebooks = d.ebooks.filter((e) => !(e.id === id && e.courseId === courseId));
    save(d, { type: "ebook", courseId });
    await idbDo("readwrite", (s) => s.delete("ebook-" + id)).catch(() => {});
  }

  // ---------- 과제 제출 ----------
  async function submit(courseId, week, { files = [], checks, note, answer = "" }) {
    const d0 = load();
    requireEnrolled(d0, courseId);
    const c = cfgCourse(courseId);
    const w = Sched.buildWeeks(c).find((x) => x.week === week);
    if (!w || !w.assignment) fail("과제가 없는 주차입니다.");
    const missing = w.assignment.checklist.some((x, i) => x.required && !checks.includes(i));
    if (missing) fail("필수 자가 점검 기준을 모두 충족해야 제출할 수 있습니다.");
    const isText = w.assignment.type === "text";
    answer = String(answer || "").trim();
    if (isText) {
      const max = Number(w.assignment.maxChars) || 500;
      if (!answer) fail("답을 작성해 주세요.");
      if (answer.length > max) fail(`${max}자 이내로 작성해 주세요.`);
      if (files.length > 5) fail("파일은 최대 5개까지입니다.");
    } else {
      if (!files.length) fail("파일을 1개 이상 첨부해 주세요.");
      answer = "";
    }
    const late = !!(w.assignment.dueAt && new Date() > w.assignment.dueAt);
    if (late && !Store.ops(c).allowLate) fail("마감된 과제입니다.");
    const prev = d0.submissions.find((s) => s.courseId === courseId && s.userId === me.id && s.week === week);
    const metas = [];
    for (const f of files) {
      const id = uid();
      await idbDo("readwrite", (s) => s.put(f, id));
      metas.push({ id, name: f.name, size: f.size, type: f.type });
    }
    const d = load();
    d.submissions = d.submissions.filter((s) => !(s.courseId === courseId && s.userId === me.id && s.week === week));
    const sub = { id: uid(), courseId, userId: me.id, week, files: metas, answer, checks, note: note || "", late, submittedAt: nowISO(), version: prev ? (prev.version || 1) + 1 : 1 };
    d.submissions.push(sub);
    save(d);
    if (prev) prev.files.forEach((f) => idbDo("readwrite", (s) => s.delete(f.id)).catch(() => {}));
    return sub;
  }
  async function mySubmissions(courseId) { return me ? load().submissions.filter((s) => s.courseId === courseId && s.userId === me.id) : []; }
  async function submissionsAll(courseId) { return load().submissions.filter((s) => s.courseId === courseId); }

  // ---------- 투표 ----------
  async function vote(courseId, pollId, option) {
    const d = load();
    requireEnrolled(d, courseId);
    const p = (cfgCourse(courseId).polls || []).find((x) => x.id === pollId);
    if (!p || p.open === false) fail("종료된 투표입니다.");
    if (Number.isInteger(p.answer) && p.reveal) fail("정답이 공개된 퀴즈는 답을 바꿀 수 없습니다.");
    d.votes = d.votes.filter((v) => !(v.courseId === courseId && v.pollId === pollId && v.userId === me.id));
    d.votes.push({ courseId, pollId, userId: me.id, option, at: nowISO() });
    save(d, { type: "vote", courseId, pollId });
  }
  async function results(courseId, pollId, n) {
    const vs = load().votes.filter((v) => v.courseId === courseId && v.pollId === pollId);
    const counts = Array.from({ length: n }, (_, i) => vs.filter((v) => v.option === i).length);
    const mine = me ? vs.find((v) => v.userId === me.id) : null;
    const p = (cfgCourse(courseId).polls || []).find((x) => x.id === pollId);
    const hide = !isAdmin() && p && Number.isInteger(p.answer) && !p.reveal; // 정답 공개 전 퀴즈: 분포 숨김
    return { counts: hide ? counts.map(() => 0) : counts, total: vs.length, mine: mine ? mine.option : null };
  }
  /* 관리자 분석용: 과목의 모든 투표 기록 */
  async function votesAll(courseId) {
    if (!isAdmin()) fail("관리자만 사용할 수 있습니다.");
    return load().votes.filter((v) => v.courseId === courseId).map((v) => ({ pollId: v.pollId, userId: v.userId, option: v.option }));
  }
  async function resetPoll(courseId, pollId) {
    const d = load();
    d.votes = d.votes.filter((v) => !(v.courseId === courseId && v.pollId === pollId));
    save(d, { type: "vote", courseId, pollId });
  }

  // ---------- 토론 게시판 ----------
  // kind: "discussion"(토론) | "qna"(질의응답) — 생략하면 모두
  async function listPosts(courseId, kind) {
    const d = load();
    if (!isAdmin()) requireEnrolled(d, courseId);
    return d.posts.filter((p) => p.courseId === courseId && (!kind || (p.kind || "discussion") === kind)).map((p) => ({ ...p, author: (pub(d.users.find((u) => u.id === p.userId)) || {}).name || "(알 수 없음)" }));
  }
  async function createPost(courseId, { title, body, parentId, kind }) {
    const d = load();
    requireEnrolled(d, courseId);
    if (!String(body || "").trim()) fail("내용을 입력해 주세요.");
    const parent = parentId ? d.posts.find((x) => x.id === parentId && x.courseId === courseId) : null;
    if (parentId && !parent) fail("원글을 찾을 수 없습니다.");
    const k = parent ? parent.kind || "discussion" : kind === "qna" ? "qna" : "discussion";
    const p = { id: uid(), courseId, userId: me.id, parentId: parentId || null, kind: k, title: (title || "").trim(), body: body.trim(), createdAt: nowISO() };
    d.posts.push(p);
    save(d, { type: "post", courseId });
    return p;
  }
  async function deletePost(courseId, id) {
    const d = load();
    const p = d.posts.find((x) => x.id === id);
    if (!p) return;
    if (!isAdmin() && (!me || p.userId !== me.id)) fail("본인 글만 삭제할 수 있습니다.");
    d.posts = d.posts.filter((x) => x.id !== id && x.parentId !== id);
    save(d, { type: "post", courseId });
  }

  // ---------- 글쓰기 ----------
  async function submitWriting(courseId, { promptId, title, body }) {
    const d = load();
    requireEnrolled(d, courseId);
    const w = { id: uid(), courseId, userId: me.id, promptId, title: (title || "").trim(), body: String(body || "").trim(), submittedAt: nowISO() };
    if (w.body.length < 50) fail("본문을 50자 이상 작성해 주세요.");
    d.writings = d.writings.filter((x) => !(x.courseId === courseId && x.userId === me.id && x.promptId === promptId));
    d.writings.push(w);
    save(d, { type: "writing", courseId });
    return w;
  }
  async function myWritings(courseId) { return me ? load().writings.filter((w) => w.courseId === courseId && w.userId === me.id) : []; }
  async function writingsAll(courseId) {
    const d = load();
    return d.writings.filter((w) => w.courseId === courseId).map((w) => ({ ...w, author: (pub(d.users.find((u) => u.id === w.userId)) || {}).name }));
  }

  // ---------- AI 결과 (초안 → 교수자 검토 → 공개) ----------
  const PRIVATE_AI = ["assignment_review", "quiz_analysis", "qna_analysis"]; // 학생 이름이 들어가는 교수자 전용 분석
  async function saveAIDraft(rec) {
    const d = load();
    const r = { id: uid(), status: "draft", final: null, createdAt: nowISO(), ...rec };
    d.ai = d.ai.filter((x) => !(x.courseId === r.courseId && x.kind === r.kind && x.targetId === r.targetId && x.targetUserId === r.targetUserId && (x.scope || {}).week === (r.scope || {}).week && x.status === "draft"));
    d.ai.push(r);
    save(d, { type: "ai", courseId: r.courseId });
    return r;
  }
  /* 학생: 공개된 결과 중 과목 전체용 + 본인 대상만 / 관리자: 전체 */
  async function listAI(courseId, kind) {
    const all = load().ai.filter((x) => x.courseId === courseId && (!kind || x.kind === kind));
    if (isAdmin()) return all;
    if (!me) return [];
    return all.filter((x) => x.status === "published" && (!x.targetUserId || x.targetUserId === me.id));
  }
  async function reviewAI(id, { final, status }) {
    const d = load();
    const r = d.ai.find((x) => x.id === id);
    if (!r) fail("결과를 찾을 수 없습니다.");
    if (status === "published" && PRIVATE_AI.includes(r.kind)) fail("교수자 전용 분석은 학생에게 공개할 수 없습니다.");
    if (final !== undefined) r.final = final;
    if (status) r.status = status;
    r.reviewedAt = nowISO();
    save(d, { type: "ai", courseId: r.courseId });
    return r;
  }
  async function deleteAI(id) { const d = load(); d.ai = d.ai.filter((x) => x.id !== id); save(d); }

  // ---------- 이미지 생성 ----------
  // server.py 로 실행하면: 키는 서버 파일에 저장, OpenAI 호출도 서버가 함.
  // 단순 파일 서버면: 키를 받지 않고(브라우저에 키를 두지 않기 위함) 데모 이미지를 만듦.
  async function imageKeyStatus() {
    if (await localServer()) return api("/api/images", { action: "status" });
    return { configured: false, local: true, masked: "", source: null };
  }
  async function setImageKey(key) {
    if (await localServer()) return api("/api/images", { action: "setKey", key });
    fail("지금은 단순 파일 서버로 열려 있어 키를 저장할 곳이 없습니다. 터미널에서 `python server.py` 로 실행한 뒤 다시 저장해 주세요.");
  }
  async function deleteImageKey() {
    if (await localServer()) return api("/api/images", { action: "deleteKey" });
    return imageKeyStatus();
  }
  // ---------- Claude 분석 ----------
  // server.py 로 실행하면: 키는 서버 파일에 저장, Claude 호출도 서버가 함 (브라우저는 키를 보지 않음).
  async function claudeKeyStatus() {
    if (await localServer()) return api("/api/ai", { action: "keyStatus" });
    return { configured: false, local: true, masked: "", source: null };
  }
  async function setClaudeKey(key) {
    if (await localServer()) return api("/api/ai", { action: "setKey", key });
    fail("지금은 단순 파일 서버로 열려 있어 키를 저장할 곳이 없습니다. 터미널에서 `python server.py` 로 실행한 뒤 다시 저장해 주세요.");
  }
  async function deleteClaudeKey() {
    if (await localServer()) return api("/api/ai", { action: "deleteKey" });
    return claudeKeyStatus();
  }
  async function claudeAnalyze(req) {
    if (!(await localServer())) fail("로컬 서버(server.py)가 필요합니다.");
    return api("/api/ai", { action: "analyze", ...req });
  }
  async function removeImage(path) { if (path && (await localServer())) await api("/api/images", { action: "remove", path }); }
  async function generateImage(opts) {
    if (await localServer()) return api("/api/images", { action: "generate", ...opts });
    return demoImage(opts);
  }
  async function demoImage({ prompt, styleName, size }) {
    await new Promise((r) => setTimeout(r, 700));
    const [w, h] = (size && size !== "auto" ? size : "1536x1024").split("x").map(Number);
    const hue = [...String(prompt)].reduce((s, ch) => s + ch.charCodeAt(0), 0) % 360;
    const lines = String(prompt).match(/.{1,26}/g) || [];
    const t = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">
      <rect width="100%" height="100%" fill="hsl(${hue} 18% 92%)"/>
      <g fill="none" stroke="hsl(${hue} 25% 70%)" stroke-width="2">
        ${[0.18, 0.3, 0.42].map((r) => `<circle cx="${w * 0.78}" cy="${h * 0.38}" r="${Math.min(w, h) * r}"/>`).join("")}
      </g>
      <text x="${w * 0.06}" y="${h * 0.14}" font-family="sans-serif" font-size="${w / 40}" fill="#8c2a2a">데모 이미지 · ${t(styleName || "기본")}</text>
      ${lines.slice(0, 4).map((l, i) => `<text x="${w * 0.06}" y="${h * 0.26 + i * w / 26}" font-family="serif" font-size="${w / 30}" fill="#1d1d1b">${t(l)}</text>`).join("")}
      <text x="${w * 0.06}" y="${h * 0.92}" font-family="sans-serif" font-size="${w / 55}" fill="#5f5d57">python server.py 로 실행하고 OpenAI 키를 등록하면 실제 이미지를 생성합니다</text>
    </svg>`;
    return { url: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), path: "", demo: true, size: `${w}x${h}` };
  }

  // =================================================================
  // 서버 DB 모드 — server.py 에 DATABASE_URL(PostgreSQL) 이 설정된 경우
  // 회원 · 수강 · 출석 · 제출 · 투표 · 게시판 · AI 결과 · eBook · 교과목 설정을 서버 DB 에 저장하고,
  // 권한 검사도 서버가 합니다. 학생 로그인 토큰은 이 브라우저(localStorage)에만 둡니다.
  // =================================================================
  let SRV = false;
  let srvConfigSaved = false;
  const USER_TOKEN = "cjh-user-token";
  async function dbCall(action, payload = {}) {
    const r = await fetch("/api/db", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-User-Token": localStorage.getItem(USER_TOKEN) || "", "X-Admin-Token": sessionStorage.getItem(API_TOKEN) || "" },
      body: JSON.stringify({ ...payload, action })
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && j.error === "AUTH_REQUIRED") {
      // 관리자 토큰이 만료됨 → 관리자 모드를 닫고 다시 로그인하게 함
      if (adminSession()) {
        sessionStorage.removeItem(ADMIN_KEY); sessionStorage.removeItem(API_TOKEN);
        if (onAdminPage()) setTimeout(() => location.reload(), 800);
        fail("관리자 로그인이 만료되었습니다. 관리자 비밀번호로 다시 로그인해 주세요.");
      }
      fail("관리자만 할 수 있습니다.");
    }
    if (!r.ok) fail(j.error || `서버 오류 (${r.status})`);
    return j;
  }
  async function toB64(blob) {
    const a = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function fromB64(j) {
    const t = atob(j.data || "");
    const a = new Uint8Array(t.length);
    for (let i = 0; i < t.length; i++) a[i] = t.charCodeAt(i);
    return new File([a], j.name || "file", { type: j.type || "" });
  }
  async function saveConfigServer(cfg) {
    await dbCall("config.save", { config: cfg });
    srvConfigSaved = cfg != null;
  }

  const R = {
    async init() {
      if (!localStorage.getItem(USER_TOKEN)) { me = null; return me; }
      try { me = (await dbCall("me")).user || null; } catch (e) { me = null; }
      if (!me) localStorage.removeItem(USER_TOKEN);   // 만료 · 승인 취소된 계정
      return me;
    },
    async register(info) {
      const u = (await dbCall("register", { info })).user;
      live.emit({ type: "member" });
      return u;
    },
    async login(idOrEmail, password) {
      const j = await dbCall("login", { id: String(idOrEmail || "").trim(), password });
      localStorage.setItem(USER_TOKEN, j.token);
      me = j.user;
      live.emit({ type: "session" });
      return me;
    },
    async logout() {
      await dbCall("logout").catch(() => {});
      localStorage.removeItem(USER_TOKEN);
      me = null;
      live.emit({ type: "session" });
    },
    async updateProfile(patch) { requireUser(); me = (await dbCall("updateProfile", { patch })).user; },
    async listMembers() { return (await dbCall("listMembers")).members; },
    async setMemberStatus(userId, status) { const j = await dbCall("setMemberStatus", { userId, status }); live.emit({ type: "member" }); return j.made; },
    async updateMember(userId, patch) { await dbCall("updateMember", { userId, patch }); live.emit({ type: "member" }); },
    async deleteMember(userId) { await dbCall("deleteMember", { userId }); live.emit({ type: "member" }); },
    async loadConfig() {
      const j = await dbCall("config.get");
      srvConfigSaved = !!j.config;
      return Store.merge(j.config);
    },
    saveConfig: saveConfigServer,
    async enroll(courseId, form) { requireUser(); return (await dbCall("enroll", { courseId, form: { motivation: (form || {}).motivation || "" } })).enrollment; },
    async myEnrollments() { return me ? (await dbCall("myEnrollments")).list : []; },
    async enrollmentOf(courseId) { return (await R.myEnrollments()).find((e) => e.courseId === courseId) || null; },
    async isEnrolled(courseId) { const e = await R.enrollmentOf(courseId); return !!e && e.status === "approved"; },
    async seatCount(courseId) { return (await dbCall("seatCount", { courseId })).count; },
    async roster(courseId) { return (await dbCall("roster", { courseId })).list; },
    async setEnrollmentStatus(courseId, userId, status) { await dbCall("setEnrollmentStatus", { courseId, userId, status }); },
    async cancelEnrollment(courseId, userId) { await dbCall("cancelEnrollment", { courseId, userId }); },
    async hasCourseData(courseId) { return (await dbCall("hasCourseData", { courseId })).has; },
    async checkIn(courseId) {
      requireUser();
      const c = cfgCourse(courseId);
      const o = Store.ops(c);
      const now = new Date();
      const s = Sched.buildWeeks(c).flatMap((w) => w.sessions).find((x) => Sched.sessionState(x, o, now) === "open");
      if (!s) fail("지금은 출석 체크 시간이 아닙니다.");
      const status = now <= new Date(s.start.getTime() + o.lateAfter * 60000) ? "출석" : "지각";
      const a = (await dbCall("checkIn", { courseId, week: s.week, date: s.date, status })).attendance;
      live.emit({ type: "db" });
      return a;
    },
    async myAttendance(courseId) { return me ? (await dbCall("myAttendance", { courseId })).list : []; },
    async attendanceAll(courseId) { return (await dbCall("attendanceAll", { courseId })).list; },
    async setAttendance(courseId, userId, week, date, status) { await dbCall("setAttendance", { courseId, userId, week, date, status }); },
    async readNotices(courseId) { return me ? (await dbCall("readNotices", { courseId })).list : []; },
    async markRead(courseId, noticeId) { if (me) await dbCall("markRead", { courseId, noticeId }); },
    async submit(courseId, week, { files = [], checks, note, answer = "" }) {
      requireUser();
      const c = cfgCourse(courseId);
      const w = Sched.buildWeeks(c).find((x) => x.week === week);
      if (!w || !w.assignment) fail("과제가 없는 주차입니다.");
      if (w.assignment.checklist.some((x, i) => x.required && !checks.includes(i))) fail("필수 자가 점검 기준을 모두 충족해야 제출할 수 있습니다.");
      const isText = w.assignment.type === "text";
      answer = String(answer || "").trim();
      if (isText) {
        const max = Number(w.assignment.maxChars) || 500;
        if (!answer) fail("답을 작성해 주세요.");
        if (answer.length > max) fail(`${max}자 이내로 작성해 주세요.`);
        if (files.length > 5) fail("파일은 최대 5개까지입니다.");
      } else {
        if (!files.length) fail("파일을 1개 이상 첨부해 주세요.");
        answer = "";
      }
      const late = !!(w.assignment.dueAt && new Date() > w.assignment.dueAt);
      if (late && !Store.ops(c).allowLate) fail("마감된 과제입니다.");
      const payload = [];
      for (const f of files) payload.push({ name: f.name, type: f.type, data: await toB64(f) });
      const sub = (await dbCall("submit", { courseId, week, files: payload, checks, note: note || "", answer, late })).submission;
      live.emit({ type: "db" });
      return sub;
    },
    async mySubmissions(courseId) { return me ? (await dbCall("mySubmissions", { courseId })).list : []; },
    async submissionsAll(courseId) { return (await dbCall("submissionsAll", { courseId })).list; },
    async fileUrl(meta) {
      try { return URL.createObjectURL(fromB64(await dbCall("file", { id: meta.id }))); } catch (e) { return null; }
    },
    async fileBlob(meta) {
      if (!isAdmin()) fail("관리자만 사용할 수 있습니다.");
      try { return fromB64(await dbCall("file", { id: meta.id })); } catch (e) { return null; }
    },
    async listEbooks(courseId) { return (await dbCall("listEbooks", { courseId })).list; },
    async saveEbook(courseId, week, blob, { title } = {}) {
      if (!isAdmin()) fail("관리자만 사용할 수 있습니다.");
      if (!blob || !blob.size) fail("eBook 파일이 비어 있습니다.");
      if (blob.size > EBOOK_MAX) fail("eBook 파일이 너무 큽니다. (최대 60MB)");
      const file = { name: (blob.name || `ebook-${week}.html`), type: blob.type || "text/html", data: await toB64(blob) };
      const row = (await dbCall("saveEbook", { courseId, week: Number(week), title, file })).ebook;
      live.emit({ type: "ebook", courseId });
      return row;
    },
    async ebookBlob(courseId, id) { return fromB64(await dbCall("ebookFile", { courseId, id })); },
    async deleteEbook(courseId, id) { await dbCall("deleteEbook", { courseId, id }); live.emit({ type: "ebook", courseId }); },
    async vote(courseId, pollId, option) { requireUser(); await dbCall("vote", { courseId, pollId, option }); live.emit({ type: "vote", courseId, pollId }); },
    async results(courseId, pollId, n) { return dbCall("results", { courseId, pollId, n }); },
    async votesAll(courseId) { return (await dbCall("votesAll", { courseId })).list; },
    async resetPoll(courseId, pollId) { await dbCall("resetPoll", { courseId, pollId }); live.emit({ type: "vote", courseId, pollId }); },
    async listPosts(courseId, kind) { return (await dbCall("listPosts", { courseId, kind })).list; },
    async createPost(courseId, { title, body, parentId, kind }) {
      requireUser();
      const p = (await dbCall("createPost", { courseId, title, body, parentId, kind })).post;
      live.emit({ type: "post", courseId });
      return p;
    },
    async deletePost(courseId, id) { await dbCall("deletePost", { courseId, id }); live.emit({ type: "post", courseId }); },
    async submitWriting(courseId, { promptId, title, body }) {
      requireUser();
      const w = (await dbCall("submitWriting", { courseId, promptId, title, body })).writing;
      live.emit({ type: "writing", courseId });
      return w;
    },
    async myWritings(courseId) { return me ? (await dbCall("myWritings", { courseId })).list : []; },
    async writingsAll(courseId) { return (await dbCall("writingsAll", { courseId })).list; },
    async saveAIDraft(rec) { const r = (await dbCall("saveAIDraft", { rec })).rec; live.emit({ type: "ai", courseId: r.courseId }); return r; },
    async listAI(courseId, kind) { return (await dbCall("listAI", { courseId, kind })).list; },
    async reviewAI(id, { final, status }) { const r = (await dbCall("reviewAI", { id, final, status })).rec; live.emit({ type: "ai", courseId: r.courseId }); return r; },
    async deleteAI(id) { await dbCall("deleteAI", { id }); live.emit({ type: "ai" }); }
  };

  // 로컬(브라우저 저장) 구현
  const L = {
    init, register, login, logout, updateProfile, loadConfig, saveConfig,
    listMembers, setMemberStatus, updateMember, deleteMember,
    enroll, enrollmentOf, myEnrollments, isEnrolled, seatCount, roster, setEnrollmentStatus, cancelEnrollment, hasCourseData,
    checkIn, myAttendance, attendanceAll, setAttendance, readNotices, markRead,
    submit, mySubmissions, submissionsAll, fileUrl, fileBlob,
    listEbooks, saveEbook, ebookBlob, deleteEbook,
    vote, results, resetPoll, votesAll,
    listPosts, createPost, deletePost,
    submitWriting, myWritings, writingsAll,
    saveAIDraft, listAI, reviewAI, deleteAI
  };
  // 같은 이름으로 내보내되, 서버 DB 모드면 서버 구현을 씀 (init 에서 모드를 먼저 확인)
  const pick = (k) => async (...a) => { if (k === "init") await localServer(); return (SRV ? R : L)[k](...a); };
  const exported = Object.fromEntries(Object.keys(L).map((k) => [k, pick(k)]));

  window.DB = {
    get mode() { return SRV ? "server" : "local"; },
    live, currentUser, isAdmin, adminSession, adminLogin, adminLogout,
    ...exported,
    imageKeyStatus, setImageKey, deleteImageKey, generateImage, removeImage,
    claudeKeyStatus, setClaudeKey, deleteClaudeKey, claudeAnalyze,
    localServer, serverAuth, api
  };
})();
