/* 관리자 화면: 교수자 정보 · 교과목 3개 순차 등록 · 과목별 운영(명단 · 신청 · 공지 · 출석 · 과제) · AI 설정/검토 · 내보내기
 * 관리자 비밀번호는 PBKDF2 해시로만 비교합니다(평문은 코드에 없음). API 키는 server.py 가 사용자 폴더 파일에 보관합니다.
 */
(async function () {
  const { esc } = UI;
  await DB.init();
  let cfg = await Store.load();
  const MAX_COURSES = 3;
  let view = { tab: "profile", courseId: null };
  const panel = document.getElementById("panel");

  UI.renderHeader(cfg, "admin");
  UI.renderFooter(cfg);
  UI.initTopButton();

  // ---------- 줄 단위 텍스트 <-> 구조 변환 ----------
  const lines = (t) => String(t || "").split("\n").map((s) => s.trim()).filter(Boolean);
  const cols = (line, n) => {
    const parts = line.split("|").map((s) => s.trim());
    while (parts.length < n) parts.push("");
    if (parts.length > n) parts[n - 1] = parts.slice(n - 1).join(" | ");
    return parts.slice(0, n);
  };
  const toText = {
    list: (a) => (a || []).join("\n"),
    features: (a) => (a || []).map((f) => [f.icon, f.title, f.desc].join(" | ")).join("\n"),
    stats: (a) => (a || []).map((s) => [s.value, s.label].join(" | ")).join("\n"),
    curriculum: (a) => (a || []).map((w) => [w.week, w.title, w.desc].join(" | ")).join("\n"),
    pairs: (a) => (a || []).map((x) => [x.title, x.desc].join(" | ")).join("\n"),
    faq: (a) => (a || []).map((f) => `Q: ${f.q}\nA: ${f.a}`).join("\n\n")
  };
  const fromText = {
    list: lines,
    features: (t) => lines(t).map((l) => { const [icon, title, desc] = cols(l, 3); return { icon, title, desc }; }),
    stats: (t) => lines(t).map((l) => { const [value, label] = cols(l, 2); return { value, label }; }),
    pairs: (t) => lines(t).map((l) => { const [title, desc] = cols(l, 2); return { title, desc }; }),
    curriculum: (t) => lines(t).map((l) => { const [week, title, desc] = cols(l, 3); return { week, title, desc }; }),
    faq: (t) =>
      String(t || "")
        .split(/\n\s*\n/)
        .map((b) => {
          const q = (b.match(/Q:\s*([\s\S]*?)(?=\nA:|$)/) || [])[1];
          const a = (b.match(/A:\s*([\s\S]*)$/) || [])[1];
          return q ? { q: q.trim(), a: (a || "").trim() } : null;
        })
        .filter(Boolean)
  };

  const field = (name, label, value, opt = {}) => {
    const hint = opt.hint ? `<span class="hint">${esc(opt.hint)}</span>` : "";
    const cls = opt.full ? "field full" : "field";
    const ph = opt.ph ? ` placeholder="${esc(opt.ph)}"` : "";
    if (opt.area)
      return `<div class="${cls}"><label for="f-${name}">${label}${hint}</label><textarea id="f-${name}" name="${name}" rows="${opt.rows || 4}"${ph}>${esc(value)}</textarea></div>`;
    return `<div class="${cls}"><label for="f-${name}">${label}${hint}</label><input id="f-${name}" name="${name}" type="${opt.type || "text"}" value="${esc(value)}"${ph}></div>`;
  };

  async function persist(msg) {
    try {
      await Store.save(cfg);
    } catch (e) {
      UI.toast(/quota/i.test(e.message) ? "저장 공간이 부족합니다. 사진은 파일 경로로 지정해 주세요." : `저장 실패: ${e.message}`);
      return false;
    }
    UI.renderHeader(cfg, "admin");
    renderCourseList();
    renderSaveState();
    if (msg) UI.toast(msg);
    return true;
  }

  function renderSaveState() {
    const el = document.getElementById("save-state");
    if (DB.mode === "server") { el.textContent = "서버 DB 모드 · 설정 · 회원 · 수강 데이터가 서버(PostgreSQL)에 저장되어 모든 방문자에게 반영됩니다."; return; }
    el.innerHTML = (Store.hasLocalChanges()
      ? "로컬 데모 모드 · 수정 내용이 이 브라우저에 저장되어 있습니다. 모든 방문자에게 반영하려면 [설정 내보내기]로 js/config.js 를 교체하세요."
      : "로컬 데모 모드 · 현재 기본 설정(js/config.js)을 사용 중입니다.");
  }

  // ---------- 좌측 목록 ----------
  /* 교과목 3개 순차 등록: 앞 과목이 '공개'되어야 다음 슬롯이 열립니다. */
  const progress = (c) => ({
    basic: !!(c.title && (c.objectives || []).length),
    ops: !!Store.ops(c).startDate,
    content: !!((c.notices || []).length || (c.polls || []).length || c.popup && c.popup.enabled),
    ai: !!c.ai,
    publish: !!c.visible
  });
  function renderCourseList() {
    const el = document.getElementById("course-list");
    const list = Store.sortCourses(cfg.courses || []);
    const slots = Math.max(MAX_COURSES, list.length);
    let html = "";
    for (let i = 0; i < slots; i++) {
      const c = list[i];
      if (c) {
        const p = progress(c);
        const done = Object.values(p).filter(Boolean).length;
        html += `<button type="button" class="item ${view.tab === "course" && view.courseId === c.id ? "is-active" : ""}" data-id="${esc(c.id)}">
          <span><small class="slot-no">${i + 1}</small> ${esc(c.title || "(제목 없음)")}</span>
          <small>${c.visible ? "공개" : "비공개"} · ${done}/5단계</small></button>`;
      } else {
        const prevReady = i === 0 || (list[i - 1] && list[i - 1].visible);
        html += `<button type="button" class="item slot-empty" data-new="${i + 1}" ${prevReady ? "" : "disabled"}>
          <span><small class="slot-no">${i + 1}</small> 교과목 ${i + 1} 등록</span>
          <small>${prevReady ? "＋ 눌러서 시작" : `교과목 ${i} 공개 후 등록`}</small></button>`;
      }
    }
    el.innerHTML = html;
    el.querySelectorAll(".item[data-id]").forEach((b) => b.addEventListener("click", () => open("course", b.dataset.id)));
    el.querySelectorAll(".item[data-new]").forEach((b) => b.addEventListener("click", () => addCourse(Number(b.dataset.new))));
    document.getElementById("add-course").hidden = list.length < MAX_COURSES;
    document.querySelectorAll(".admin-tabs button").forEach((b) => b.classList.toggle("is-active", view.tab === b.dataset.tab));
  }
  async function addCourse(order) {
    const n = (cfg.courses || []).length + 1;
    let id = `course-${n}`;
    while (Store.findCourse(cfg, id)) id += "x";
    cfg.courses.push(blankCourse(id, order || n));
    sub = "basic";
    await persist(`교과목 ${order || n}을(를) 시작합니다. 기본 정보부터 입력하세요.`);
    open("course", id);
  }

  function open(tab, courseId) {
    view = { tab, courseId: courseId || null };
    renderCourseList();
    if (tab === "profile") renderProfile();
    else if (tab === "deploy") renderDeploy();
    else if (tab === "members") renderMembers();
    else if (tab === "images") renderImages();
    else if (tab === "claude") renderClaude();
    else if (tab === "ebook") renderEbook();
    else renderCourse();
    if (window.innerWidth < 860) panel.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  document.querySelectorAll(".admin-tabs button").forEach((b) => b.addEventListener("click", () => open(b.dataset.tab)));
  document.getElementById("add-course").addEventListener("click", () => addCourse());

  // ---------- eBook 제작 (AI eBook Builder 웹앱 내장) ----------
  /* apps/ebook-builder.html 을 같은 사이트 안의 틀(iframe)로 엽니다.
     웹앱에서 'HTML 내려받기'를 누르면 파일이 내려받아지는 대신 eBook 히스토리(js/ebook-history.js)에 보관되고,
     히스토리에서 '배포'를 누르면 고른 교과목 · 주차에 게시되어 학생 강의실(해당 주차 · eBook 탭)에 나타납니다. */
  let ebCourse = "", ebWeek = -1;   // -1: 아직 안 고름(이번 주로), 0: 통합본
  const fmtSize = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);
  const fmtTime = (t) => new Date(t).toLocaleString("ko-KR", { dateStyle: "short", timeStyle: "short" });
  function ebookPreview(title, blobPromise) {
    const m = Engage.modal({
      title,
      wide: true,
      body: `<div class="eb-preview"><p class="muted">불러오는 중…</p></div>`,
      actions: [{ label: "닫기", primary: true }]
    });
    Promise.resolve(blobPromise).then((blob) => blob.text()).then((html) => {
      const box = m.el.querySelector(".eb-preview");
      box.innerHTML = `<iframe title="eBook 미리보기" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals"></iframe>`;
      UI.mountEbook(box.querySelector("iframe"), html);
    }).catch((e) => (m.el.querySelector(".eb-preview").innerHTML = `<p class="err">${esc(e.message)}</p>`));
  }
  const ask = (...a) => Engage.ask(...a);          // 사이트 안 확인 창 (js/engage.js)
  const askText = (...a) => Engage.askText(...a);
  function renderEbook() {
    const courses = Store.sortCourses(cfg.courses || []);
    if (!courses.length) { panel.innerHTML = `<h2>${UI.emo("📖")}eBook 제작</h2><p class="muted">먼저 교과목을 만들어 주세요.</p>`; return; }
    if (!courses.some((c) => c.id === ebCourse)) ebCourse = courses[0].id;
    const courseOpts = (sel) => courses.map((c) => `<option value="${esc(c.id)}" ${c.id === sel ? "selected" : ""}>${esc(c.title || c.id)}</option>`).join("");
    const weeksOf = (cid) => { const c = Store.findCourse(cfg, cid); return c ? Sched.buildWeeks(c) : []; };
    const wkName = (w) => (Number(w) === 0 ? "📚 통합본" : `${w}주차`);
    const weekOpts = (cid, sel, marks = [], withAll = false) => (withAll ? `<option value="0" ${sel === 0 ? "selected" : ""}>📚 전체 통합본${marks.includes(0) ? "  📖" : ""}</option>` : "") + weeksOf(cid).map((w) => `<option value="${w.week}" ${w.week === sel ? "selected" : ""}>${w.week}주차${w.title ? ` · ${esc(w.title)}` : ""}${marks.includes(w.week) ? "  📖" : ""}</option>`).join("");
    panel.innerHTML = `
      <h2>${UI.emo("📖")}eBook 제작</h2>
      <p class="muted">① 만들 eBook의 <b>교과목 · 주차</b>를 고르고 ② <b>AI eBook Builder</b>로 전자책을 만든 뒤 <b>‘HTML 내려받기’</b>를 누르면 그 교과목 · 주차로 표시되어 <b>eBook 히스토리</b>에 보관됩니다. ③ 히스토리에서 <b>‘배포’</b>를 누르면 해당 주차에 게시되어 수강생 강의실(해당 주차 · eBook 탭)에서 바로 읽을 수 있습니다.</p>

      <div class="eb-ai" id="eb-ai" role="status"><span class="spinner" aria-hidden="true"></span> AI 연결 확인 중…</div>

      <div class="eb-target">
        <div class="field"><label for="eb-course">${UI.emo("🏫")}교과목</label><select id="eb-course">${courseOpts(ebCourse)}</select></div>
        <div class="field"><label for="eb-week">${UI.emo("🗓️")}주차</label><select id="eb-week"></select></div>
        <div class="eb-state" id="eb-state" role="status"></div>
      </div>

      <details class="eb-batch" id="eb-batch">
        <summary>${UI.emo("📚")}<b>전체 주차 통합 eBook 만들기</b> <small class="muted">— 고른 교과목의 주차들을 장(章)으로 엮어 eBook 한 권으로 만들고 교과목 페이지 eBook 뷰어에 게시합니다</small></summary>
        <div class="eb-batch-body">
          <p class="muted">관리자 모드에 저장한 <b>Claude API 키</b>로 각 주차의 주제 · 수업 내용 · 과제를 바탕으로 주차마다 한 장(章)씩 쓴 뒤, <b>표지 · 전체 차례 · 교과목 안내 · 1~N주차 장</b>으로 묶은 <b>통합 eBook 한 권</b>을 만듭니다. 완성본은 이 교과목의 <b>통합본</b> 자리에 바로 게시되어 교과목 페이지 커리큘럼 아래 <b>📖 eBook 뷰어</b>(맨 앞)와 내 강의실에 나타납니다. 원본은 eBook 히스토리에도 보관됩니다. 장마다 1~3분 걸리고(동시에 3장씩), 장 수만큼 API 요금이 듭니다. (로컬 서버 <code>python server.py</code> 에서만 동작)</p>
          <div class="eb-batch-grid">
            <div class="field eb-b-title"><label for="eb-b-title">책 제목 <span class="hint">비우면 ‘교과목명 통합 eBook’</span></label><input type="text" id="eb-b-title" maxlength="120" placeholder="예: 직업진로와 경력설계 — 한 학기 읽기 자료"></div>
            <div class="field"><label for="eb-b-from">시작 주차</label><select id="eb-b-from"></select></div>
            <div class="field"><label for="eb-b-to">끝 주차</label><select id="eb-b-to"></select></div>
            <div class="field"><label for="eb-b-model">AI 모델</label><select id="eb-b-model">
              <option value="claude-opus-5-5">Claude Opus 5.5 · 가장 깊이 있는 글</option>
              <option value="claude-sonnet-5-5">Claude Sonnet 5.5 · 빠르고 경제적</option>
              <option value="claude-haiku-5-5">Claude Haiku 5.5 · 가장 빠름</option></select></div>
            <div class="field"><label for="eb-b-len">장마다 분량</label><select id="eb-b-len">
              <option value="short">짧게 (섹션 3개)</option><option value="normal" selected>보통 (섹션 5개)</option><option value="long">자세히 (섹션 7개)</option></select></div>
            <div class="field eb-b-note"><label for="eb-b-note">요청 사항 <span class="hint">선택 · 모든 장에 적용</span></label>
              <textarea id="eb-b-note" rows="2" maxlength="1500" placeholder="예: 사례는 대학생 진로 고민 중심으로, 매 장 끝에 토론 질문을 넣어 주세요."></textarea></div>
          </div>
          <div class="eb-batch-actions">
            <button type="button" class="btn btn-primary" id="eb-b-start">통합 eBook 만들기</button>
            <button type="button" class="btn btn-ghost" id="eb-b-stop" hidden>중지</button>
            <span class="muted" id="eb-b-sum" role="status"></span>
          </div>
          <ol class="eb-batch-log" id="eb-b-log"></ol>
        </div>
      </details>

      <div class="eb-app" id="eb-app">
        <div class="eb-app-bar">
          <span class="eb-dot" aria-hidden="true"></span>
          <b>AI eBook Builder</b>
          <span class="muted" id="eb-where"></span>
          <span class="eb-app-actions">
            <a class="btn btn-ghost btn-sm" href="apps/ebook-builder.html" target="_blank" rel="noopener" title="새 창에서는 히스토리 보관 없이 파일로 내려받습니다">새 창 ↗</a>
            <button type="button" class="btn btn-primary btn-sm" id="eb-full">크게 보기</button>
          </span>
        </div>
        <iframe id="eb-frame" src="apps/ebook-builder.html" title="AI eBook Builder" allow="clipboard-write; fullscreen"></iframe>
      </div>

      <h3 class="form-h" style="margin-top:26px">${UI.emo("🗂️")}eBook 히스토리</h3>
      <div id="eb-hist"><p class="muted">불러오는 중…</p></div>

      <h3 class="form-h" style="margin-top:26px">${UI.emo("📚")}게시된 eBook <small class="muted" id="eb-list-for"></small></h3>
      <div id="eb-list"><p class="muted">불러오는 중…</p></div>

      <div class="ebook-embed eb-viewer" id="eb-viewer" aria-live="polite" style="margin-top:22px"></div>`;

    const $ = (q) => panel.querySelector(q);
    const frame = $("#eb-frame");
    const course = () => Store.findCourse(cfg, ebCourse);
    let books = [];
    let hist = [];
    const posted = {};   // 교과목별 게시 목록 캐시 (히스토리 주차 표시용)

    function fillWeeks() {
      const weeks = weeksOf(ebCourse);
      if (ebWeek !== 0 && !weeks.some((w) => w.week === ebWeek)) ebWeek = Sched.currentWeek(weeks) || 1;
      $("#eb-week").innerHTML = weekOpts(ebCourse, ebWeek, books.map((b) => b.week), true);
    }
    function label(cid = ebCourse, wk = ebWeek) { const c = Store.findCourse(cfg, cid); return `${c ? c.title : "(삭제된 교과목)"} · ${wkName(wk)}`; }
    // 고른 교과목 · 주차의 주제 → 웹앱 '소스 모으기' 검색 키워드 (통합본 · 주제 없음: 교과목명)
    function keywordOf() {
      const c = course();
      if (!c) return "";
      const w = ebWeek > 0 ? Sched.buildWeeks(c).find((x) => x.week === ebWeek) : null;
      return String((w && w.title) || c.title || "").trim().slice(0, 120);
    }
    function sendTarget() {
      const text = `제작 대상: ${label()} → ‘HTML 내려받기’ 하면 히스토리에 보관`;
      try { frame.contentWindow.postMessage({ type: "cjh-ebook-target", label: text, keyword: keywordOf() }, location.origin); } catch (e) { /* 아직 로딩 중 */ }
      $("#eb-where").textContent = `→ ${label()}`;
    }
    function drawState() {
      const b = books.find((x) => x.week === ebWeek);
      $("#eb-state").innerHTML = b
        ? `<span class="badge badge-ok">게시 중</span> ${esc(label())}: ${esc(b.title)} <small class="muted">(${fmtSize(b.size)} · ${fmtTime(b.createdAt)})</small> <button type="button" class="link-btn" data-prev="${esc(b.id)}">미리보기</button> <small class="muted">— 새로 배포하면 바뀝니다.</small>`
        : `<span class="badge badge-gray">비어 있음</span> ${esc(label())}에는 아직 게시된 eBook이 없습니다.`;
      $("#eb-state [data-prev]")?.addEventListener("click", () => ebookPreview(`${b.week}주차 · ${b.title}`, DB.ebookBlob(ebCourse, b.id)));
    }

    // ---------- AI 연결 상태 (관리자 모드의 Claude · OpenAI 키 사용) ----------
    // 웹앱의 AI 요청은 로컬 서버가 관리자 토큰을 확인한 뒤 저장된 키로 대신 보냅니다.
    // 토큰이 없거나 만료되면 여기서 관리자 비밀번호를 한 번 더 받아 연결합니다.
    async function checkAI() {
      const box = $("#eb-ai");
      if (!(await DB.localServer())) {
        box.className = "eb-ai is-warn";
        box.innerHTML = `${UI.emo("⚠️")}<span><b>AI 연결 불가</b> — 로컬 서버(<code>python server.py</code>)로 연 화면에서만 eBook 제작의 AI · 검색 기능이 동작합니다.</span>`;
        return;
      }
      try {
        const st = await DB.api("/api/ebook-ai-status", {});
        const k = (ok, name, tab) => ok ? `<span class="badge badge-ok">${name} 키 ✓</span>` : `<button type="button" class="badge badge-gray link-btn" data-goto="${tab}">${name} 키 없음 → 저장하기</button>`;
        box.className = `eb-ai ${st.claude && st.openai ? "is-ok" : "is-warn"}`;
        box.innerHTML = `${UI.emo(st.claude ? "✅" : "⚠️")}<span><b>AI 연결됨</b> — 웹앱의 AI는 관리자 모드에 저장한 키를 씁니다.</span> ${k(st.claude, "Claude", "claude")} ${k(st.openai, "OpenAI(그림)", "images")}`;
        box.querySelectorAll("[data-goto]").forEach((b) => (b.onclick = () => document.querySelector(`[data-tab="${b.dataset.goto}"]`)?.click()));
      } catch (e) {
        if (e.code !== "AUTH") { box.className = "eb-ai is-warn"; box.innerHTML = `${UI.emo("⚠️")}<span>${esc(e.message)}</span>`; return; }
        box.className = "eb-ai is-warn";
        box.innerHTML = `${UI.emo("🔑")}<span><b>AI 연결이 필요합니다</b> — 서버 인증이 없거나 만료되어 웹앱에서 “API 키가 올바르지 않습니다”가 납니다. 관리자 비밀번호를 한 번 더 입력하세요.</span>
          <form class="eb-ai-form" autocomplete="off"><input type="password" id="eb-ai-pw" placeholder="관리자 비밀번호" aria-label="관리자 비밀번호" required><button type="submit" class="btn btn-primary btn-sm">AI 연결</button></form>`;
        box.querySelector("form").onsubmit = async (ev) => {
          ev.preventDefault();
          const btn = ev.target.querySelector("button");
          btn.disabled = true;
          try { await DB.serverAuth($("#eb-ai-pw").value); UI.toast("AI 연결을 마쳤습니다. 웹앱에서 다시 시도해 주세요."); checkAI(); }
          catch (err) { UI.toast(err.message, "error"); btn.disabled = false; }
        };
      }
    }
    checkAI();

    // ---------- 전체 주차 통합 eBook (여러 주차 → 한 권) ----------
    // ① 주차마다 서버(/api/ebook-week)가 Claude 로 장 원고(JSON)를 쓰고 ② /api/ebook-assemble 이 한 권으로 묶어
    // ③ 0주차(= 통합본) 자리에 게시 → 교과목 페이지 eBook 뷰어 맨 앞 · 내 강의실에 표시, 원본은 히스토리에도 보관
    let batch = null;   // { stop: bool }
    function fillBatchWeeks() {
      const weeks = weeksOf(ebCourse);
      const opts = (sel) => weeks.map((w) => `<option value="${w.week}" ${w.week === sel ? "selected" : ""}>${w.week}주차${w.title ? ` · ${esc(w.title)}` : ""}</option>`).join("");
      if (batch) return;
      $("#eb-b-from").innerHTML = opts(1);
      $("#eb-b-to").innerHTML = opts(weeks.length);
    }
    function logRow(week, cls, text) {
      let li = $(`#eb-b-log li[data-w="${week}"]`);
      if (!li) { li = document.createElement("li"); li.dataset.w = week; $("#eb-b-log").appendChild(li); }
      li.className = cls;
      li.innerHTML = text;
    }
    async function runBatch() {
      const c = course();
      const weeks = weeksOf(c.id);
      const from = Number($("#eb-b-from").value), to = Number($("#eb-b-to").value);
      if (from > to) return UI.toast("시작 주차가 끝 주차보다 뒤에 있습니다.", "error");
      if (!(await DB.localServer())) return UI.toast("통합 eBook 제작은 로컬 서버(python server.py)로 연 관리자 화면에서만 됩니다.", "error");
      const targets = weeks.filter((w) => w.week >= from && w.week <= to);
      const todo = targets.filter((w) => (w.title || "").trim());
      if (!todo.length) return UI.toast("만들 주차가 없습니다. (주차 주제가 모두 비어 있음)", "error");
      const bookTitle = $("#eb-b-title").value.trim() || `${c.title} 통합 eBook`;
      const model = $("#eb-b-model").selectedOptions[0].textContent.split(" · ")[0];
      const cur = books.find((b) => b.week === 0);
      if (!(await ask(`“${bookTitle}”을(를) ${model}로 만듭니다.\n${from}~${to}주차 중 ${todo.length}개 주차를 한 장씩(${todo.length}개 장) 써서 한 권으로 묶습니다.\n장마다 Claude API 요금이 들고, 전체 ${Math.max(2, Math.ceil(todo.length / 3) * 2)}분 안팎 걸립니다.\n\n완성본은 이 교과목의 통합본으로 바로 게시되어 교과목 페이지 eBook 뷰어와 내 강의실에 나타납니다.${cur ? `\n(지금 게시 중인 통합본 “${cur.title}”은(는) 새 책으로 바뀝니다)` : ""}`, { title: "통합 eBook 만들기", ok: "제작 시작" }))) return;

      batch = { stop: false };
      const job = batch;
      $("#eb-b-log").innerHTML = "";
      targets.forEach((w) => {
        if (!(w.title || "").trim()) logRow(w.week, "skip", `<b>${w.week}주차</b> 주제가 비어 있어 빼고 묶음`);
        else logRow(w.week, "wait", `<b>${w.week}주차</b> ${esc(w.title)} <small class="muted">대기</small>`);
      });
      const lock = (on) => ["#eb-b-start", "#eb-b-from", "#eb-b-to", "#eb-b-model", "#eb-b-len", "#eb-b-title", "#eb-course"].forEach((q) => ($(q).disabled = on));
      lock(true);
      $("#eb-b-stop").hidden = false;
      const chapters = new Map();   // week → 원고 data
      let failed = [];
      const sum = (extra = "") => ($("#eb-b-sum").textContent = `장 ${chapters.size}/${todo.length} 완성${failed.length ? ` · 실패 ${failed.length}` : ""}${job.stop ? " · 중지 요청됨" : ""}${extra}`);
      sum();
      const outline = weeks.map((w) => ({ week: w.week, title: w.title }));
      const courseInfo = { title: c.title, subtitle: c.subtitle || "", semester: c.semester || "", program: c.program || "", objectives: c.objectives || [] };
      const note = `이 원고는 교과목 통합 eBook 「${bookTitle}」의 한 장(章)입니다. 앞뒤 장과 자연스럽게 이어지게 쓰세요.${$("#eb-b-note").value.trim() ? "\n" + $("#eb-b-note").value.trim() : ""}`;
      async function writeChapters(list) {
        const queue = list.slice();
        async function worker() {
          while (queue.length && !job.stop) {
            const w = queue.shift();
            logRow(w.week, "run", `<b>${w.week}주차</b> ${esc(w.title)} <span class="spinner" aria-hidden="true"></span> <small class="muted">Claude가 장을 쓰는 중…</small>`);
            try {
              const r = await DB.api("/api/ebook-week", {
                model: $("#eb-b-model").value, length: $("#eb-b-len").value, note,
                course: courseInfo, outline,
                week: { week: w.week, title: w.title, content: (w.plan && w.plan.content) || "", assignment: w.assignment ? { title: w.assignment.title, desc: w.assignment.desc || "" } : null }
              });
              chapters.set(w.week, { week: w.week, weekTitle: w.title, data: r.data });
              failed = failed.filter((x) => x.week !== w.week);
              logRow(w.week, "ok", `<b>${w.week}주차</b> ${esc(r.title)} <small class="muted">✓ 장 완성</small>`);
            } catch (e) {
              if (!failed.includes(w)) failed.push(w);
              logRow(w.week, "err", `<b>${w.week}주차</b> ${esc(w.title)} <small>✗ ${esc(e.message)}</small>`);
              if (e.code === "AUTH") { job.stop = true; UI.toast("AI 연결이 끊겼습니다. 위쪽 ‘AI 연결’에서 관리자 비밀번호를 다시 입력해 주세요.", "error"); checkAI(); }
            }
            sum();
          }
        }
        await Promise.all([worker(), worker(), worker()]);
        queue.forEach((w) => logRow(w.week, "skip", `<b>${w.week}주차</b> 중지되어 쓰지 않음`));
      }
      const finish = () => { batch = null; lock(false); $("#eb-b-stop").hidden = true; $("#eb-b-stop").disabled = false; };

      await writeChapters(todo);
      // 실패한 장은 한 번 더 자동으로 시도
      if (failed.length && !job.stop) { sum(" · 실패한 장 다시 시도"); await writeChapters(failed.slice()); }
      if (job.stop) { finish(); sum(); return UI.toast("중지했습니다. 통합본은 만들지 않았습니다.", "error"); }
      if (!chapters.size) { finish(); sum(); return UI.toast("완성된 장이 없어 통합본을 만들지 못했습니다.", "error"); }
      if (failed.length && !(await ask(`${failed.map((w) => w.week + "주차").join(", ")} 장을 쓰지 못했습니다.\n완성된 ${chapters.size}개 장만으로 통합본을 묶어 게시할까요?`, { title: "일부 장 실패", ok: "완성된 장으로 묶기" }))) {
        finish(); sum(); return UI.toast("통합본을 만들지 않았습니다. 다시 시도해 주세요.", "error");
      }

      // 한 권으로 묶기 → 히스토리 보관 → 통합본(0주차)으로 게시
      sum(" · 한 권으로 묶는 중…");
      try {
        const r = await DB.api("/api/ebook-assemble", { course: courseInfo, title: bookTitle, chapters: [...chapters.values()] });
        const blob = new Blob([r.html], { type: "text/html" });
        const h = await EbookHistory.add({ title: r.title, name: `${r.title}.html`, blob, courseId: c.id, week: 0 });
        const d = await DB.saveEbook(c.id, 0, blob, { title: r.title });
        await EbookHistory.update(h.id, { deploys: [{ courseId: c.id, courseTitle: c.title, week: 0, at: new Date().toISOString(), ebookId: d.id }] }).catch(() => {});
        const li = document.createElement("li");
        li.className = "ok eb-b-final";
        li.innerHTML = `<b>📚 ${esc(r.title)}</b> <small class="muted">✓ ${r.chapters}개 장 · ${fmtSize(blob.size)} · 통합본으로 게시 · eBook 뷰어에 표시</small> <button type="button" class="link-btn">미리보기</button>`;
        li.querySelector("button").onclick = () => ebookPreview(r.title, blob);
        $("#eb-b-log").prepend(li);
        UI.toast(`“${r.title}”(${r.chapters}개 장)을 통합본으로 게시했습니다. 교과목 페이지 eBook 뷰어에 바로 보입니다.`);
        await loadList();
        loadHistory();
      } catch (e) {
        UI.toast(`통합본을 묶지 못했습니다: ${e.message}`, "error");
      }
      finish();
      sum();
    }
    $("#eb-b-start").onclick = () => runBatch();
    $("#eb-b-stop").onclick = () => { if (batch) { batch.stop = true; $("#eb-b-stop").disabled = true; UI.toast("쓰고 있는 장까지만 마치고 멈춥니다."); } };

    async function loadHistory() {
      try { hist = await EbookHistory.list(); }
      catch (e) { $("#eb-hist").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
      for (const h of hist) if (h.courseId && !(h.courseId in posted)) posted[h.courseId] = (await DB.listEbooks(h.courseId).catch(() => [])).map((b) => b.week);
      $("#eb-hist").innerHTML = hist.length
        ? `<div class="table-wrap"><table class="tbl eb-hist"><thead><tr><th>제목</th><th>교과목 · 주차</th><th>만든 시각 · 크기</th><th>배포 기록</th><th></th></tr></thead><tbody>${hist.map((h) => {
            const cid = courses.some((c) => c.id === h.courseId) ? h.courseId : "";
            return `
            <tr data-row="${esc(h.id)}"><td class="cell-clip"><b>${esc(h.title)}</b></td>
              <td class="eb-pick">
                <select data-hcourse aria-label="배포할 교과목"><option value="">교과목 선택</option>${courseOpts(cid)}</select>
                <select data-hweek aria-label="배포할 주차" ${cid ? "" : "disabled"}>${cid ? weekOpts(cid, h.week, posted[cid] || [], true) : `<option value="">주차</option>`}</select>
              </td>
              <td>${fmtTime(h.createdAt)}<br><small class="muted">${fmtSize(h.size)}</small></td>
              <td>${(h.deploys || []).length ? h.deploys.slice(-3).map((d) => `<span class="badge badge-ok" title="${esc(fmtTime(d.at))}">${esc(d.courseTitle)} ${wkName(d.week)}</span>`).join(" ") : `<span class="badge badge-gray">미배포</span>`}</td>
              <td class="row-actions">
                <button type="button" class="btn btn-ghost btn-sm" data-hview>미리보기</button>
                <button type="button" class="btn btn-ghost btn-sm" data-hname>제목 수정</button>
                <button type="button" class="btn btn-primary btn-sm" data-hdeploy ${cid ? "" : "disabled"}>배포</button>
                <button type="button" class="btn btn-danger btn-sm" data-hdel>삭제</button>
              </td></tr>`;
          }).join("")}</tbody></table></div>`
        : `<p class="muted">보관된 eBook이 없습니다. 위에서 교과목 · 주차를 고르고 웹앱에서 eBook을 만든 뒤 ‘HTML 내려받기’를 누르세요.</p>`;

      $("#eb-hist").querySelectorAll("tr[data-row]").forEach((tr) => {
        const h = hist.find((x) => x.id === tr.dataset.row);
        const cSel = tr.querySelector("[data-hcourse]"), wSel = tr.querySelector("[data-hweek]");
        cSel.onchange = async () => {
          const cid = cSel.value;
          if (cid && !(cid in posted)) posted[cid] = (await DB.listEbooks(cid).catch(() => [])).map((b) => b.week);
          const weeks = weeksOf(cid);
          const wk = cid ? (Sched.currentWeek(weeks) || 1) : 0;
          await EbookHistory.update(h.id, { courseId: cid, week: wk }).catch(() => {});
          loadHistory();
        };
        wSel.onchange = () => EbookHistory.update(h.id, { week: Number(wSel.value) }).then(loadHistory).catch((e) => UI.toast(e.message, "error"));
        tr.querySelector("[data-hview]").onclick = () => ebookPreview(h.title, h.blob);
        tr.querySelector("[data-hname]").onclick = async () => {
          const t = await askText("eBook 제목", h.title, { title: "제목 수정" });
          if (!t) return;
          try { await EbookHistory.update(h.id, { title: t.slice(0, 120) }); UI.toast("제목을 바꿨습니다."); loadHistory(); }
          catch (e) { UI.toast(e.message, "error"); }
        };
        tr.querySelector("[data-hdeploy]").onclick = (e) => deploy(h, e.currentTarget);
        tr.querySelector("[data-hdel]").onclick = async () => {
          if (!(await ask(`히스토리에서 “${h.title}”을(를) 삭제할까요?\n이미 배포된 eBook은 강의실에 그대로 남습니다.`, { title: "히스토리에서 삭제", ok: "삭제", danger: true }))) return;
          try { await EbookHistory.remove(h.id); UI.toast("히스토리에서 삭제했습니다."); loadHistory(); }
          catch (e) { UI.toast(e.message, "error"); }
        };
      });
    }

    async function deploy(h, btn) {
      const c = Store.findCourse(cfg, h.courseId), week = Number(h.week);
      if (!c || !Number.isInteger(week) || week < 0) return UI.toast("배포할 교과목과 주차를 먼저 고르세요.", "error");
      const cur = (await DB.listEbooks(c.id).catch(() => [])).find((b) => b.week === week);
      if (!(await ask(`“${h.title}”을(를) ${c.title} ${wkName(week)}(으)로 배포할까요?${cur ? `\n\n이 주차에 게시 중인 “${cur.title}”은(는) 새 eBook으로 바뀝니다.` : ""}`, { title: "eBook 배포", ok: "배포" }))) return;
      btn.disabled = true;
      btn.textContent = "배포 중…";
      try {
        const r = await DB.saveEbook(c.id, week, h.blob, { title: h.title });
        await EbookHistory.update(h.id, { deploys: [...(h.deploys || []), { courseId: c.id, courseTitle: c.title, week, at: new Date().toISOString(), ebookId: r.id }] }).catch(() => {});
        UI.toast(`${c.title} ${wkName(week)}에 eBook을 ${r.replaced ? "새로 바꿔 " : ""}배포했습니다. 학생 강의실에 바로 보입니다.`);
        delete posted[c.id];
        if (c.id !== ebCourse) { ebCourse = c.id; $("#eb-course").value = c.id; }
        ebWeek = week;
        await loadList();
        await loadHistory();
      } catch (err) {
        UI.toast(`배포하지 못했습니다: ${err.message}`, "error");
        btn.disabled = false;
        btn.textContent = "배포";
      }
    }

    async function loadList() {
      const c = course();
      books = await DB.listEbooks(c.id).catch(() => []);
      posted[c.id] = books.map((b) => b.week);
      fillWeeks();
      fillBatchWeeks();
      drawState();
      sendTarget();
      $("#eb-list-for").textContent = `· ${c.title}`;
      const weeks = Sched.buildWeeks(c);
      $("#eb-list").innerHTML = books.length
        ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>주차</th><th>제목</th><th>크기</th><th>배포일</th><th></th></tr></thead><tbody>${books.map((b) => {
            const w = weeks.find((x) => x.week === b.week);
            return `<tr><td>${wkName(b.week)}${w && w.title ? `<br><small class="muted">${esc(w.title)}</small>` : ""}</td><td class="cell-clip">${esc(b.title)}</td><td>${fmtSize(b.size)}</td><td>${fmtTime(b.createdAt)}</td>
              <td class="row-actions"><button type="button" class="btn btn-ghost btn-sm" data-view="${esc(b.id)}">뷰어에서 보기</button><button type="button" class="btn btn-danger btn-sm" data-del="${esc(b.id)}">게시 취소</button></td></tr>`;
          }).join("")}</tbody></table></div>`
        : `<p class="muted">${esc(c.title)}에 게시된 eBook이 아직 없습니다.</p>`;
      // 관리자용 주차별 eBook 뷰어 — 교과목 페이지(수강생 화면)와 같은 뷰어로 게시본을 바로 읽기
      const viewer = renderEbookEmbed($("#eb-viewer"), c, { enrolled: true, books, admin: true });
      $("#eb-list").querySelectorAll("[data-view]").forEach((x) => (x.onclick = () => {
        if (viewer) return viewer.open(x.dataset.view);
        const b = books.find((y) => y.id === x.dataset.view); ebookPreview(`${wkName(b.week)} · ${b.title}`, DB.ebookBlob(c.id, b.id));
      }));
      $("#eb-list").querySelectorAll("[data-del]").forEach((x) => (x.onclick = async () => {
        const b = books.find((y) => y.id === x.dataset.del);
        if (!(await ask(`${b.week}주차 eBook “${b.title}”의 게시를 취소할까요?\n학생 강의실에서 사라집니다. (히스토리에 보관된 원본은 남습니다)`, { title: "게시 취소", ok: "게시 취소", danger: true }))) return;
        try { await DB.deleteEbook(c.id, b.id); UI.toast("eBook 게시를 취소했습니다."); await loadList(); loadHistory(); }
        catch (e) { UI.toast(e.message, "error"); }
      }));
    }

    $("#eb-course").onchange = (e) => { ebCourse = e.target.value; ebWeek = -1; loadList(); };
    $("#eb-week").onchange = (e) => { ebWeek = Number(e.target.value); drawState(); sendTarget(); };
    frame.addEventListener("load", sendTarget);
    const app = $("#eb-app");
    $("#eb-full").onclick = () => {
      const on = app.classList.toggle("is-full");
      $("#eb-full").textContent = on ? "작게 보기" : "크게 보기";
      document.body.classList.toggle("modal-open", on);
    };

    // 웹앱 → 플랫폼: 'HTML 내려받기' 결과물을 고른 교과목 · 주차로 표시해 eBook 히스토리에 보관 (배포는 히스토리에서)
    if (window.__ebookMsg) window.removeEventListener("message", window.__ebookMsg);
    window.__ebookMsg = async (e) => {
      if (e.origin !== location.origin || !document.body.contains(frame) || e.source !== frame.contentWindow) return;
      const m = e.data || {};
      if (m.type === "cjh-ebook-ready") return sendTarget();
      if (m.type === "cjh-ebook-error") return UI.toast(`eBook 파일을 받지 못했습니다. ${m.message || ""}`, "error");
      if (m.type !== "cjh-ebook-export" || !(m.blob instanceof Blob)) return;
      const name = String(m.name || "").replace(/\.html?$/i, "");
      try {
        const h = await EbookHistory.add({ title: name || (ebWeek ? `${ebWeek}주차 eBook` : "통합 eBook"), name: m.name, blob: m.blob, courseId: ebCourse, week: ebWeek });
        UI.toast(`“${h.title}”을(를) ${label()} eBook으로 히스토리에 보관했습니다. 히스토리에서 ‘배포’를 누르면 강의실에 게시됩니다.`);
        if (app.classList.contains("is-full")) $("#eb-full").click();
        await loadHistory();
        $("#eb-hist").scrollIntoView({ behavior: "smooth", block: "center" });
      } catch (err) {
        UI.toast(`히스토리에 보관하지 못했습니다: ${err.message}`, "error");
      }
    };
    window.addEventListener("message", window.__ebookMsg);
    loadList();
    loadHistory();
  }

  // ---------- Claude 분석 (과제 · 보고서 PDF · 실시간 퀴즈 · 질의응답) ----------
  // API 키: server.py 가 이 컴퓨터의 사용자 폴더 파일에 저장 (브라우저에는 두지 않음)
  // 결과는 학생 이름이 들어가므로 "교수자 전용" 초안으로만 저장되고 학생에게 공개할 수 없습니다.
  let claudeCourse = "";
  async function renderClaude() {
    const courses = Store.sortCourses(cfg.courses || []);
    if (!courses.length) { panel.innerHTML = `<h2><span class="t-emo" aria-hidden="true">🤖</span>Claude 분석</h2><p class="muted">먼저 교과목을 만들어 주세요.</p>`; return; }
    if (!courses.some((c) => c.id === claudeCourse)) claudeCourse = courses[0].id;
    const c = Store.findCourse(cfg, claudeCourse);
    const server = DB.localServer && (await DB.localServer());
    panel.innerHTML = `<h2><span class="t-emo" aria-hidden="true">🤖</span>Claude 분석</h2><p class="muted">불러오는 중…</p>`;

    const [subs, qna, recsAll] = await Promise.all([
      DB.submissionsAll(c.id).catch(() => []),
      DB.listPosts(c.id, "qna").catch(() => []),
      DB.listAI(c.id).catch(() => [])
    ]);
    const recs = recsAll.filter((r) => AI.PRIVATE.includes(r.kind)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const aw = Sched.buildWeeks(c).filter((w) => w.assignment);
    const polls = (c.polls || []).filter((p) => p.question && (p.options || []).length >= 2);
    const quizN = polls.filter((p) => Number.isInteger(p.answer)).length;
    const qRoots = qna.filter((p) => !p.parentId);
    const filter = panel.dataset.cf || "all";
    const shown = recs.filter((r) => filter === "all" || r.kind === filter);

    panel.innerHTML = `
      <h2><span class="t-emo" aria-hidden="true">🤖</span>Claude 분석</h2>
      <p class="muted">학생들이 제출한 과제 · 보고서(PDF), 실시간 퀴즈 · 투표 결과, 질의응답 게시판 글을 Claude 로 분류 · 분석합니다. 결과는 <b>교수자 전용 초안</b>으로 저장되며 학생에게는 공개되지 않습니다.</p>

      <section class="img-sec">
        <h3>1. Claude API 키</h3>
        <div class="key-state" id="ck-state">상태 확인 중…</div>
        <form id="ckf" class="key-row" autocomplete="off">
          <input type="password" name="key" placeholder="sk-ant-로 시작하는 키" aria-label="Claude API 키" autocomplete="new-password" spellcheck="false" ${server ? "" : "disabled"}>
          <button class="btn btn-primary btn-sm" type="submit" ${server ? "" : "disabled"}>키 저장</button>
          <button class="btn btn-ghost btn-sm" type="button" id="ck-del" ${server ? "" : "disabled"}>키 삭제</button>
        </form>
        <p class="hint-box">${!server
          ? "지금은 단순 파일 서버로 열려 있어 키를 저장할 곳이 없습니다(브라우저에는 키를 두지 않음). 분석 버튼은 <b>규칙 기반 데모 분석</b>을 만듭니다. 실제 Claude 분석은 터미널에서 <code>python server.py</code> 로 실행한 뒤 키를 저장해 주세요."
          : "키는 로컬 서버(<code>server.py</code>)가 <b>이 컴퓨터의 사용자 폴더</b>(<code>.cjh-course-platform/secrets.json</code>)에 저장합니다. 브라우저 · 사이트 폴더에는 남지 않으며, 화면에는 끝 4자리만 보입니다."}
          키는 <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">Anthropic Console</a> 에서 발급합니다. 분석할 때마다 사용량에 따라 요금이 부과됩니다.</p>
      </section>

      <section class="img-sec">
        <h3>2. 분석 실행</h3>
        <div class="field" style="max-width:420px"><label for="ck-course">교과목</label>
          <select id="ck-course">${courses.map((x) => `<option value="${esc(x.id)}" ${x.id === c.id ? "selected" : ""}>${esc(x.title || x.id)}</option>`).join("")}</select></div>
        <div class="an-grid">
          <article class="an-card">
            <h4>과제 · 보고서 <small>PDF</small></h4>
            <p class="muted">주차별 제출물을 유형별로 분류하고, 공통 강점 · 약점과 학생별 피드백 초안을 만듭니다. PDF 는 본문까지 읽습니다(최대 8개 · 개당 4.5MB).</p>
            ${aw.length ? `<select id="an-week" aria-label="주차">${aw.map((w) => { const n = subs.filter((x) => x.week === w.week).length; return `<option value="${w.week}">${w.week}주차 · ${esc(w.assignment.title)} (제출 ${n})</option>`; }).join("")}</select>
            <button type="button" class="btn btn-primary btn-sm" data-an="assignment_review">과제 분석</button>` : `<p class="muted">등록된 과제가 없습니다.</p>`}
          </article>
          <article class="an-card">
            <h4>실시간 퀴즈 · 투표</h4>
            <p class="muted">퀴즈 ${quizN}문항 · 의견 투표 ${polls.length - quizN}개. 정답률 · 오답 분포로 오개념과 다시 가르칠 점을 찾습니다. 학생 이름은 AI 에 보내지 않습니다.</p>
            <button type="button" class="btn btn-primary btn-sm" data-an="quiz_analysis" ${polls.length ? "" : "disabled"}>퀴즈 분석</button>
            <p class="muted" style="font-size:.8rem;margin:8px 0 0">퀴즈는 교과목 › ‘투표 · 퀴즈’ 탭에서 정답 번호를 넣어 만듭니다.</p>
          </article>
          <article class="an-card">
            <h4>질의응답</h4>
            <p class="muted">질문 ${qRoots.length}건 · 답변 ${qna.length - qRoots.length}건 · 답변 대기 ${qRoots.filter((r) => !qna.some((p) => p.parentId === r.id)).length}건. 질문을 범주로 나누고 FAQ 답변 초안을 만듭니다.</p>
            <button type="button" class="btn btn-primary btn-sm" data-an="qna_analysis" ${qna.length ? "" : "disabled"}>질의응답 분석</button>
          </article>
        </div>
        <p class="muted" id="an-engine" style="font-size:.84rem;margin:10px 0 0"></p>
      </section>

      <section class="img-sec">
        <h3>3. 분석 결과 <small class="muted">${esc(c.title || c.id)} · ${recs.length}건</small></h3>
        <div class="sub-filter" role="group" aria-label="결과 필터">
          ${[["all", `전체 ${recs.length}`], ["assignment_review", "과제"], ["quiz_analysis", "퀴즈"], ["qna_analysis", "질의응답"]].map(([k, l]) => `<button type="button" data-cf="${k}" aria-pressed="${filter === k}">${l}</button>`).join("")}
        </div>
        <div id="an-list">${shown.length ? shown.map((r) => AI.card(r, { posts: qna, admin: true, actions: `<div class="ai-actions"><button type="button" class="btn btn-ghost btn-sm" data-copy="${esc(r.id)}">텍스트 복사</button><button type="button" class="btn btn-danger btn-sm" data-rm="${esc(r.id)}">삭제</button></div>` })).join("") : `<p class="muted">아직 분석 결과가 없습니다.</p>`}</div>
      </section>`;

    // --- 키 상태 ---
    const ks = panel.querySelector("#ck-state");
    const eng = panel.querySelector("#an-engine");
    const showKey = (st) => {
      ks.className = "key-state " + (st.configured ? "is-ok" : st.local ? "is-demo" : "is-no");
      ks.innerHTML = st.local ? "데모 모드 · 키 저장 안 함"
        : st.configured ? `등록됨 <span class="mono">${esc(st.masked)}</span>${st.source === "env" ? " · 서버 환경변수 사용 중" : st.source === "file" ? " · 이 컴퓨터에 저장됨" : ""}${st.model ? ` · 모델 <span class="mono">${esc(st.model)}</span>` : ""}`
        : st.sdk === false ? "서버에 Claude 패키지가 없습니다 — 터미널에서 <code>pip install anthropic</code> 후 server.py 재시작"
        : "등록된 키가 없습니다";
      eng.innerHTML = st.configured ? "분석 엔진: <b>Claude</b> · 한 번에 30초~2분 걸립니다." : "분석 엔진: <b>규칙 기반 데모</b> (키 등록 전 · 파일 본문은 읽지 않음)";
    };
    serverCall(() => DB.claudeKeyStatus()).then(showKey).catch((e) => (ks.textContent = `상태 확인 실패: ${e.message}`));
    const kf = panel.querySelector("#ckf");
    kf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const key = kf.key.value.trim();
      if (!key) return UI.toast("API 키를 입력해 주세요.");
      const b = kf.querySelector("[type=submit]");
      b.disabled = true; b.textContent = "확인 중…";
      try { showKey(await serverCall(() => DB.setClaudeKey(key))); UI.toast("Claude API 키를 저장했습니다."); }
      catch (err) { UI.toast(err.message); }
      finally { kf.key.value = ""; b.disabled = false; b.textContent = "키 저장"; }
    });
    panel.querySelector("#ck-del").addEventListener("click", async () => {
      if (!(await ask("서버에 저장된 Claude API 키를 삭제할까요?"))) return;
      try { showKey(await serverCall(() => DB.deleteClaudeKey())); UI.toast("API 키를 삭제했습니다."); } catch (err) { UI.toast(err.message); }
    });

    // --- 실행 ---
    panel.querySelector("#ck-course").onchange = (e) => { claudeCourse = e.target.value; renderClaude(); };
    panel.querySelectorAll("[data-an]").forEach((b) => (b.onclick = async () => {
      const kind = b.dataset.an;
      const week = kind === "assignment_review" ? Number(panel.querySelector("#an-week").value) : undefined;
      const label = b.textContent;
      panel.querySelectorAll("[data-an]").forEach((x) => (x.disabled = true));
      b.textContent = "분석 중…";
      try {
        await AI.analyzeAdmin(c, kind, { week, serverCall });
        UI.toast("분석이 끝났습니다. 아래 결과를 확인하세요.");
        panel.dataset.cf = kind;
        renderClaude();
      } catch (err) {
        UI.toast(err.message);
        panel.querySelectorAll("[data-an]").forEach((x) => (x.disabled = false));
        b.textContent = label;
      }
    }));

    // --- 결과 ---
    panel.querySelectorAll("[data-cf]").forEach((b) => (b.onclick = () => { panel.dataset.cf = b.dataset.cf; renderClaude(); }));
    panel.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = async () => {
      if (!(await ask("이 분석 결과를 삭제할까요?"))) return;
      await DB.deleteAI(b.dataset.rm);
      renderClaude();
    }));
    panel.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = async () => {
      const el = b.closest(".ai-card").querySelector(".ai-body");
      try { await navigator.clipboard.writeText(el.innerText); UI.toast("결과를 텍스트로 복사했습니다."); }
      catch (e) { UI.toast("복사하지 못했습니다. 브라우저 권한을 확인해 주세요."); }
    }));
  }

  // ---------- 이미지 생성 (OpenAI) ----------
  // API 키: server.py 가 사용자 폴더 파일에만 저장 (브라우저 · 설정 파일에 남지 않음)
  // 스타일 · 크기 · 품질 · 보관함: 비밀이 아니므로 설정(cfg.imageGen)에 저장
  const IMG_STYLES = [
    { id: "photo", name: "실사", prompt: "photorealistic, natural soft light, editorial photography, realistic textures, shallow depth of field" },
    { id: "mixed", name: "실사 + 일러스트", prompt: "mixed media: photorealistic subject combined with hand-drawn illustration overlays, thin ink line doodles and paper-cut shapes, editorial collage" },
    { id: "illust", name: "일러스트", prompt: "flat editorial illustration, clean geometric shapes, subtle paper grain, calm composition" },
    { id: "watercolor", name: "수채화", prompt: "soft watercolor painting, gentle washes, visible paper texture, light pencil lines" },
    { id: "line", name: "미니멀 라인", prompt: "minimal single-line drawing, lots of white space, one accent color" },
    { id: "clay", name: "3D 클레이", prompt: "soft 3D clay render, rounded forms, studio lighting, matte materials" },
    { id: "custom", name: "직접 입력", prompt: "" }
  ];
  const IMG_DEF = { model: "gpt-image-1", style: "mixed", customStyle: "", size: "1536x1024", quality: "medium", palette: true, noText: true, gallery: [] };
  // 매번 새 객체를 만들지 않고 cfg.imageGen 자체를 돌려줌 (빠진 기본값만 채움)
  const imgCfg = () => {
    const ig = (cfg.imageGen = cfg.imageGen || {});
    for (const k of Object.keys(IMG_DEF)) if (ig[k] === undefined) ig[k] = Array.isArray(IMG_DEF[k]) ? [] : IMG_DEF[k];
    return ig;
  };
  function styleText(ig, styleId) {
    const st = IMG_STYLES.find((s) => s.id === styleId) || IMG_STYLES[0];
    const parts = [st.id === "custom" ? ig.customStyle : st.prompt];
    if (ig.palette) parts.push("color palette: warm off-white paper, ink black, deep crimson accents, muted and calm");
    if (ig.noText) parts.push("no text, no letters, no watermark");
    return parts.filter(Boolean).join("; ");
  }

  // 서버(로컬 server.py) 호출이 관리자 토큰 만료로 거부되면 비밀번호를 받아 다시 시도
  function askAdminPassword() {
    return new Promise((resolve) => {
      let done = false;
      const m = Engage.modal({
        title: "관리자 확인",
        body: `<p class="muted" style="margin-top:0">서버에 API 키를 저장 · 사용하려면 관리자 비밀번호를 한 번 더 입력해 주세요.</p>
          <input type="password" id="srv-pw" autocomplete="current-password" aria-label="관리자 비밀번호" style="width:100%">`,
        actions: [
          { label: "취소" },
          { label: "확인", primary: true, onClick: () => { done = true; resolve(m.el.querySelector("#srv-pw").value); } }
        ],
        onClose: () => { if (!done) resolve(""); }
      });
      m.el.querySelector("#srv-pw").addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); m.el.querySelector(".modal-actions .btn-primary").click(); }
      });
    });
  }
  async function serverCall(fn) {
    try { return await fn(); }
    catch (e) {
      if (e.code !== "AUTH") throw e;
      const pw = await askAdminPassword();
      if (!pw) throw new Error("관리자 확인을 취소했습니다.");
      await DB.serverAuth(pw);
      return fn();
    }
  }

  async function renderImages() {
    const ig = imgCfg();
    const courses = Store.sortCourses(cfg.courses || []);
    // server.py 로 실행 중이면 키 저장 · 실제 생성 가능 (단순 파일 서버면 데모)
    const local = !(DB.localServer && (await DB.localServer()));
    const opt = (v, cur, label) => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${esc(label || v)}</option>`;
    panel.innerHTML = `
      <h2><span class="t-emo" aria-hidden="true">🎨</span>이미지 생성</h2>
      <p class="muted">OpenAI 이미지 API로 교수 사진 · 교과목 대표 이미지 등 웹페이지용 이미지를 만듭니다. 생성한 이미지는 보관함에 모이고, 원하는 자리에 바로 적용할 수 있습니다.</p>

      <section class="img-sec">
        <h3>1. OpenAI API 키</h3>
        <div class="key-state" id="key-state">상태 확인 중…</div>
        <form id="kf" class="key-row" autocomplete="off">
          <input type="password" name="key" placeholder="sk-로 시작하는 키" aria-label="OpenAI API 키" autocomplete="new-password" spellcheck="false" ${local ? "disabled" : ""}>
          <button class="btn btn-primary btn-sm" type="submit" ${local ? "disabled" : ""}>키 저장</button>
          <button class="btn btn-ghost btn-sm" type="button" id="key-del" ${local ? "disabled" : ""}>키 삭제</button>
        </form>
        <p class="hint-box">${local
          ? "지금은 단순 파일 서버로 열려 있어 키를 저장할 곳이 없습니다(브라우저에는 키를 두지 않음). 생성 버튼은 <b>데모 이미지</b>를 만듭니다. 키를 저장하려면 터미널에서 <code>python server.py</code> 로 실행해 주세요."
          : "키는 로컬 서버(<code>server.py</code>)가 <b>이 컴퓨터의 사용자 폴더</b>(<code>.cjh-course-platform/secrets.json</code>)에 저장합니다. 브라우저 · 설정 파일 · 사이트 폴더에는 남지 않으며, 화면에는 끝 4자리만 보입니다."}</p>
      </section>

      <form id="sf2" class="img-sec">
        <h3>2. 생성 스타일 · 기본 설정</h3>
        <div class="style-grid" role="radiogroup" aria-label="이미지 스타일">
          ${IMG_STYLES.map((s) => `<label class="style-opt"><input type="radio" name="style" value="${s.id}" ${ig.style === s.id ? "checked" : ""}><span><b>${esc(s.name)}</b><small>${esc(s.prompt || "아래에 원하는 스타일을 직접 적습니다")}</small></span></label>`).join("")}
        </div>
        <div class="form-grid" style="margin-top:14px">
          ${field("customStyle", "직접 입력 스타일", ig.customStyle, { area: true, full: true, rows: 2, ph: "예: 1970년대 교과서 삽화 느낌, 리소그래프 인쇄 질감" })}
          <div class="field"><label for="f-size">이미지 비율</label><select id="f-size" name="size">
            ${opt("1536x1024", ig.size, "가로형 3:2 (배너 · 교과목 카드)")}${opt("1024x1024", ig.size, "정사각형 1:1 (프로필)")}${opt("1024x1536", ig.size, "세로형 2:3")}${opt("auto", ig.size, "자동")}
          </select></div>
          <div class="field"><label for="f-quality">품질</label><select id="f-quality" name="quality">
            ${opt("low", ig.quality, "낮음 (빠름 · 저렴)")}${opt("medium", ig.quality, "보통")}${opt("high", ig.quality, "높음 (느림 · 비쌈)")}${opt("auto", ig.quality, "자동")}
          </select></div>
          ${field("model", "모델", ig.model, { hint: "기본 gpt-image-1" })}
          <div class="field" style="align-self:end;display:grid;gap:6px">
            <label class="check"><input type="checkbox" name="palette" ${ig.palette ? "checked" : ""}> <span>사이트 색감에 맞추기 (미색 · 먹색 · 적갈색)</span></label>
            <label class="check"><input type="checkbox" name="noText" ${ig.noText ? "checked" : ""}> <span>이미지 안에 글자 넣지 않기</span></label>
          </div>
        </div>
        <p class="muted" style="font-size:.84rem;margin:10px 0 0">실제 전달되는 스타일 문구: <span id="style-preview" class="mono"></span></p>
        <div class="form-actions"><button class="btn btn-primary btn-sm" type="submit">기본 설정 저장</button></div>
      </form>

      <section class="img-sec">
        <h3>3. 이미지 만들기</h3>
        <div class="quick-prompts">
          <span class="muted">빠른 입력</span>
          <button type="button" class="chip-btn" data-q="profile">교수 프로필 배경</button>
          ${courses.map((c) => `<button type="button" class="chip-btn" data-q="${esc(c.id)}">${esc(c.title || "(제목 없음)")} 대표 이미지</button>`).join("")}
        </div>
        <form id="gf">
          <div class="field"><label for="f-prompt">무엇을 그릴까요?</label>
            <textarea id="f-prompt" name="prompt" rows="4" maxlength="1500" placeholder="예: 대학 강의실에서 학생들이 노트북으로 진로 지도를 함께 그리는 장면"></textarea></div>
          <div class="form-actions" style="justify-content:space-between">
            <span class="muted" style="font-size:.84rem">${local ? "데모 이미지가 만들어집니다." : "생성에 10~40초가 걸리며, OpenAI 사용 요금이 부과됩니다."}</span>
            <button class="btn btn-primary" type="submit" id="gen-btn">이미지 생성</button>
          </div>
        </form>
        <div id="gen-out"></div>
      </section>

      <section class="img-sec">
        <h3>4. 보관함 <small class="muted">${ig.gallery.length}개</small></h3>
        <div class="img-gallery" id="gallery"></div>
      </section>`;

    // --- 키 상태 ---
    const ks = panel.querySelector("#key-state");
    const showKey = (st) => {
      ks.className = "key-state " + (st.configured ? "is-ok" : st.local ? "is-demo" : "is-no");
      ks.innerHTML = st.local ? "데모 모드 · 키 저장 안 함"
        : st.configured ? `등록됨 <span class="mono">${esc(st.masked)}</span>${st.source === "env" ? " · 서버 환경변수 사용 중" : st.source === "file" ? " · 이 컴퓨터에 저장됨" : ""}`
        : "등록된 키가 없습니다";
    };
    serverCall(() => DB.imageKeyStatus()).then(showKey).catch((e) => (ks.textContent = `상태 확인 실패: ${e.message}`));
    const kf = panel.querySelector("#kf");
    kf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const key = kf.key.value.trim();
      if (!key) return UI.toast("API 키를 입력해 주세요.");
      const b = kf.querySelector("[type=submit]");
      b.disabled = true; b.textContent = "확인 중…";
      try { showKey(await serverCall(() => DB.setImageKey(key))); UI.toast("API 키를 저장했습니다."); }
      catch (err) { UI.toast(err.message); }
      finally { kf.key.value = ""; b.disabled = false; b.textContent = "키 저장"; }
    });
    panel.querySelector("#key-del").addEventListener("click", async () => {
      if (!(await ask("서버에 저장된 OpenAI API 키를 삭제할까요?"))) return;
      try { showKey(await serverCall(() => DB.deleteImageKey())); UI.toast("API 키를 삭제했습니다."); } catch (err) { UI.toast(err.message); }
    });

    // --- 스타일 설정 ---
    const sf = panel.querySelector("#sf2");
    const readStyle = () => ({
      ...ig, style: (sf.querySelector("[name=style]:checked") || {}).value || "mixed", customStyle: sf.customStyle.value.trim(),
      size: sf.size.value, quality: sf.quality.value, model: sf.model.value.trim() || IMG_DEF.model,
      palette: sf.palette.checked, noText: sf.noText.checked
    });
    const preview = () => (panel.querySelector("#style-preview").textContent = styleText(readStyle(), readStyle().style) || "(없음)");
    sf.addEventListener("input", preview); sf.addEventListener("change", preview); preview();
    sf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const next = readStyle();
      if (next.style === "custom" && !next.customStyle) return UI.toast("직접 입력 스타일을 적어 주세요.");
      cfg.imageGen = { ...next, gallery: imgCfg().gallery };
      await persist("이미지 기본 설정을 저장했습니다.");
    });

    // --- 빠른 입력 ---
    const gf = panel.querySelector("#gf");
    panel.querySelectorAll("[data-q]").forEach((b) => (b.onclick = () => {
      const c = courses.find((x) => x.id === b.dataset.q);
      gf.prompt.value = c
        ? `대학 강의 「${c.title}」을 상징하는 대표 이미지. ${c.subtitle || ""} 학생들이 배우고 성장하는 분위기, 사람 얼굴은 크게 드러나지 않게.`
        : `${cfg.profile.affiliation || "대학"} 교수 연구실의 차분한 분위기. 책장, 노트북, 데이터 시각화 화면, 창가의 자연광. 인물 없이.`;
      gf.prompt.focus();
    }));

    // --- 생성 ---
    const out = panel.querySelector("#gen-out");
    gf.addEventListener("submit", async (e) => {
      e.preventDefault();
      const prompt = gf.prompt.value.trim();
      if (prompt.length < 3) return UI.toast("무엇을 그릴지 3자 이상 입력해 주세요.");
      const cur = readStyle();
      const st = IMG_STYLES.find((s) => s.id === cur.style) || IMG_STYLES[0];
      const btn = panel.querySelector("#gen-btn");
      btn.disabled = true; btn.textContent = "생성 중…";
      out.innerHTML = `<div class="gen-wait"><span class="spinner" aria-hidden="true"></span> 이미지를 만들고 있습니다…</div>`;
      try {
        const r = await serverCall(() => DB.generateImage({ prompt, style: styleText(cur, cur.style), styleName: st.name, size: cur.size, quality: cur.quality, model: cur.model }));
        const item = { id: "img-" + Date.now().toString(36), url: r.url, path: r.path || "", prompt, style: st.name, size: r.size || cur.size, demo: !!r.demo, createdAt: new Date().toISOString() };
        const igNow = imgCfg();
        igNow.gallery = [item, ...igNow.gallery].slice(0, 30);
        await persist();
        out.innerHTML = `<div class="gen-result">${card(item, true)}</div>`;
        bindCards(out);
        renderGallery();
      } catch (err) {
        out.innerHTML = `<p class="err">${esc(err.message)}</p>`;
      } finally {
        btn.disabled = false; btn.textContent = "이미지 생성";
      }
    });

    // --- 보관함 ---
    function card(it, big) {
      return `<figure class="img-card ${big ? "is-big" : ""}" data-id="${esc(it.id)}">
        <a href="${esc(it.url)}" target="_blank" rel="noopener"><img src="${esc(it.url)}" alt="${esc(it.prompt)}" loading="lazy"></a>
        <figcaption>
          <p class="ic-prompt">${esc(it.prompt)}</p>
          <p class="ic-meta">${esc(it.style)} · ${esc(it.size)}${it.demo ? " · 데모" : ""} · ${new Date(it.createdAt).toLocaleDateString("ko-KR")}</p>
          <div class="ic-actions">
            <select aria-label="적용할 위치"><option value="">적용할 위치…</option><option value="profile">교수 프로필 사진</option>
              ${courses.map((c) => `<option value="${esc(c.id)}">${esc(c.title || c.id)} 대표 이미지</option>`).join("")}</select>
            <button type="button" class="btn btn-primary btn-sm" data-act="apply">적용</button>
            ${it.demo ? "" : `<button type="button" class="btn btn-ghost btn-sm" data-act="copy">주소 복사</button>`}
            <button type="button" class="btn btn-ghost btn-sm" data-act="del">삭제</button>
          </div>
        </figcaption>
      </figure>`;
    }
    function bindCards(scope) {
      scope.querySelectorAll(".img-card").forEach((fig) => {
        const it = imgCfg().gallery.find((g) => g.id === fig.dataset.id);
        if (!it) return;
        fig.querySelector('[data-act="apply"]').onclick = async () => {
          const to = fig.querySelector("select").value;
          if (!to) return UI.toast("적용할 위치를 골라 주세요.");
          if (to === "profile") cfg.profile.photo = it.url;
          else { const c = Store.findCourse(cfg, to); if (c) c.cover = it.url; }
          await persist(to === "profile" ? "교수 프로필 사진에 적용했습니다." : "교과목 대표 이미지에 적용했습니다. (홈 카드 · 교과목 상단에 표시)");
        };
        const cp = fig.querySelector('[data-act="copy"]');
        if (cp) cp.onclick = () => navigator.clipboard.writeText(it.url).then(() => UI.toast("이미지 주소를 복사했습니다."));
        fig.querySelector('[data-act="del"]').onclick = async () => {
          const used = cfg.profile.photo === it.url || (cfg.courses || []).some((c) => c.cover === it.url);
          if (!(await ask(used ? "사이트에서 사용 중인 이미지입니다. 삭제하면 해당 자리에서도 빠집니다. 삭제할까요?" : "이 이미지를 보관함에서 삭제할까요?"))) return;
          try { await serverCall(() => DB.removeImage(it.path)); } catch (err) { /* 파일이 이미 없으면 무시 */ }
          if (cfg.profile.photo === it.url) cfg.profile.photo = "";
          (cfg.courses || []).forEach((c) => { if (c.cover === it.url) delete c.cover; });
          const igNow = imgCfg();
          igNow.gallery = igNow.gallery.filter((g) => g.id !== it.id);
          await persist("삭제했습니다.");
          fig.closest(".gen-result") ? (out.innerHTML = "") : null;
          renderGallery();
        };
      });
    }
    function renderGallery() {
      const g = panel.querySelector("#gallery");
      const list = imgCfg().gallery;
      panel.querySelector(".img-sec:last-child h3 small").textContent = `${list.length}개`;
      g.innerHTML = list.length ? list.map((it) => card(it)).join("") : `<p class="muted">아직 생성한 이미지가 없습니다.</p>`;
      bindCards(g);
    }
    renderGallery();
  }

  // ---------- 교수자 정보 ----------
  function renderProfile() {
    const p = cfg.profile;
    const ct = p.contact || {};
    panel.innerHTML = `
      <h2 style="font-size:1.3rem"><span class="t-emo" aria-hidden="true">👤</span>교수자 정보</h2>
      <p class="muted">교수자 홈 상단 프로필 · 연구 분야 · 연락처에 표시됩니다.</p>
      <form id="pf" class="form-grid">
        <div class="field full">
          <label>사진</label>
          <div class="photo-row">
            <img id="ph-prev" src="${esc(p.photo || "assets/profile-placeholder.svg")}" alt="프로필 사진 미리보기">
            <div style="display:grid;gap:8px;flex:1">
              <input type="text" name="photo" value="${esc(p.photo)}" placeholder="이미지 경로 또는 URL (예: assets/profile.jpg)" aria-label="사진 경로">
              <label class="btn btn-ghost btn-sm" style="justify-self:start">파일에서 선택<input type="file" accept="image/*" id="ph-file" hidden></label>
            </div>
          </div>
        </div>
        ${field("name", "이름", p.name)}
        ${field("nameEn", "영문 이름", p.nameEn)}
        ${field("position", "직위", p.position, { ph: "교수 / 부교수 / 조교수" })}
        ${field("affiliation", "소속", p.affiliation)}
        ${field("tagline", "한 줄 소개", p.tagline, { full: true })}
        ${field("intro", "소개", p.intro, { area: true, full: true, rows: 5 })}
        ${field("fields", "주요 연구 · 교육 분야", toText.list(p.fields), { area: true, full: true, hint: "한 줄에 하나씩" })}
        ${field("education", "학력", toText.list(p.education), { area: true, full: true, hint: "한 줄에 하나씩 (예: 박사 · ○○대학교 대학원)" })}
        ${field("career", "주요 경력", toText.list(p.career), { area: true, full: true, hint: "한 줄에 하나씩" })}
        <div class="full form-section"><h3>연락처</h3></div>
        ${field("email", "이메일", ct.email, { type: "email" })}
        ${field("phone", "전화", ct.phone)}
        ${field("office", "연구실 위치", ct.office)}
        ${field("officeHours", "면담 시간", ct.officeHours)}
        ${field("website", "홈페이지", ct.website, { type: "url", full: true, ph: "https://" })}
        <div class="full form-section"><h3>사이트</h3></div>
        ${field("siteTitle", "사이트 제목", cfg.site.title)}
        ${field("shortTitle", "헤더 보조 문구", cfg.site.shortTitle)}
        ${field("footer", "푸터 문구", cfg.site.footer, { full: true })}
        <div class="form-actions full"><button class="btn btn-primary" type="submit">저장</button></div>
      </form>`;

    const f = panel.querySelector("#pf");
    const prev = panel.querySelector("#ph-prev");
    f.photo.addEventListener("input", () => (prev.src = f.photo.value || "assets/profile-placeholder.svg"));
    panel.querySelector("#ph-file").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 1.5 * 1024 * 1024) return UI.toast("1.5MB 이하 이미지를 선택해 주세요. (큰 사진은 assets 폴더에 넣고 경로를 입력)");
      const r = new FileReader();
      r.onload = () => { f.photo.value = r.result; prev.src = r.result; };
      r.readAsDataURL(file);
    });
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const v = (k) => f[k].value.trim();
      cfg.profile = {
        ...p,
        photo: v("photo"), name: v("name"), nameEn: v("nameEn"), position: v("position"),
        affiliation: v("affiliation"), tagline: v("tagline"), intro: f.intro.value.trim(),
        fields: fromText.list(f.fields.value),
        education: fromText.list(f.education.value),
        career: fromText.list(f.career.value),
        contact: { email: v("email"), phone: v("phone"), office: v("office"), officeHours: v("officeHours"), website: v("website") }
      };
      cfg.site = { ...cfg.site, title: v("siteTitle"), shortTitle: v("shortTitle"), footer: v("footer") };
      persist("교수자 정보가 저장되었습니다.");
    });
  }

  // ---------- 교과목 ----------
  function blankCourse(id, order) {
    return {
      id, order, visible: false, title: "", semester: "", program: "", subtitle: "",
      objectives: [], schedule: { period: "", time: "", place: "" }, format: "", target: "",
      tools: [], materials: [], features: [], stats: [], curriculum: [], faq: [],
      pathway: { prep: [], outcomes: [], careers: [] },
      enrollOpen: false, enrollUrl: "",
      ops: { weeks: 15, days: [2], startTime: "13:00", endTime: "15:45", autoApprove: true }, weekly: {},
      notices: [], polls: [], popup: { enabled: false }, welcome: { enabled: false }
    };
  }

  function sampleCourse(c) {
    return {
      ...c,
      title: c.title || "예시) 교육공학과 수업설계",
      semester: "2027-1학기",
      program: "학부 전공",
      subtitle: "학습자 중심 수업을 설계하고 디지털 도구로 구현하는 실습형 강의",
      objectives: ["주요 수업설계 모형을 이해하고 비교할 수 있다.", "학습자 분석에 기반한 수업 목표를 진술할 수 있다.", "디지털 도구를 활용해 수업 자료를 제작하고 평가할 수 있다."],
      schedule: { period: "2027.03.02 ~ 2027.06.15 (15주)", time: "매주 화 13:00–15:45", place: "교육관 ○○○호" },
      format: "강의 40% · 팀 프로젝트 40% · 온라인 토론 20%\n매주 사전 읽기 → 수업 중 활동 → 사후 성찰 순으로 진행합니다.",
      target: "교육학과 2학년 이상\n수업설계에 관심 있는 타 전공 학생",
      tools: ["Padlet", "Canva", "Google Classroom", "ChatGPT"],
      materials: ["노트북 또는 태블릿", "교재: 추후 공지", "팀 프로젝트용 공유 드라이브 계정"],
      features: [
        { icon: "", title: "설계 중심 실습", desc: "매 주차 설계 산출물을 만들고 피드백을 받습니다." },
        { icon: "", title: "협력 프로젝트", desc: "4인 팀으로 실제 수업 한 차시를 설계·시연합니다." },
        { icon: "", title: "디지털 도구 활용", desc: "에듀테크 도구를 직접 다뤄보며 장단점을 비교합니다." },
        { icon: "", title: "성찰 저널", desc: "주차별 성찰을 통해 설계자로서의 관점을 키웁니다." }
      ],
      stats: [{ value: "15주", label: "학기 운영" }, { value: "3학점", label: "이수 학점" }, { value: "40명", label: "수강 정원" }, { value: "4회", label: "팀 프로젝트" }],
      curriculum: [
        { week: "1주", title: "오리엔테이션", desc: "강의 소개와 팀 구성" },
        { week: "2–3주", title: "수업설계 모형", desc: "ADDIE, 딕앤캐리 모형 비교" },
        { week: "4–6주", title: "학습자 · 과제 분석", desc: "분석 도구 실습" },
        { week: "7주", title: "중간 발표", desc: "팀별 설계안 발표" },
        { week: "8–12주", title: "개발 · 실행", desc: "디지털 도구로 수업 자료 제작" },
        { week: "13–15주", title: "평가 · 최종 발표", desc: "수업 시연과 동료 평가" }
      ],
      faq: [
        { q: "선수 과목이 있나요?", a: "필수 선수 과목은 없지만 교육학개론 수강을 권장합니다." },
        { q: "출석은 어떻게 확인하나요?", a: "내 강의실 → 출석 탭에서 수업 시작 15분 전부터 출석 체크할 수 있습니다. 시작 10분 후부터는 지각으로 기록됩니다." },
        { q: "과제는 어떻게 제출하나요?", a: "내 강의실 → 과제 탭에서 자가 점검 필수 기준을 모두 확인한 뒤 파일을 첨부해 제출합니다." }
      ],
      enrollOpen: true,
      ops: sampleOps(),
      weekly: sampleWeekly(),
      notices: [
        { id: "n-welcome", title: "개강 안내", body: "첫 수업은 오리엔테이션으로 진행합니다.\n노트북을 지참해 주세요.", pinned: true, date: Sched.ymd(new Date()) },
        { id: "n-team", title: "팀 구성 안내", body: "2주차까지 4인 팀을 구성해 주세요.", pinned: false, date: Sched.ymd(new Date()) }
      ],
      polls: [{ id: "p-topic", question: "다음 주 토론 주제로 무엇이 좋을까요?", options: ["생성형 AI와 수업설계", "플립러닝의 효과", "게이미피케이션", "학습분석과 개별화"], open: true }],
      popup: { enabled: true, title: "개강 안내", body: "첫 수업은 오리엔테이션입니다.\n수업 전 공지사항을 꼭 확인해 주세요." },
      welcome: { enabled: true, message: "함께 배우게 되어 반가워요. 즐거운 한 학기 보내요!" },
      ai: {
        enabled: true, discussion: true, writing: true, papers: true,
        rubric: Store.ai({}).rubric,
        prompts: [
          { id: "w-reflect", title: "수업설계 성찰 에세이", desc: "이번 학기에 배운 수업설계 모형 하나를 골라, 실제 수업 장면에 적용할 때의 장점과 한계를 근거를 들어 서술하세요.", minChars: 600, due: "" },
          { id: "w-ai", title: "생성형 AI와 수업설계", desc: "생성형 AI를 수업설계에 활용하는 것에 대한 자신의 입장을 연구나 사례를 근거로 논증하세요.", minChars: 800, due: "" }
        ]
      }
    };
  }

  // 예시: 이번 주 월요일 시작, 화·목 수업 (데모 확인용)
  function sampleOps() {
    const d = new Date();
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return { startDate: Sched.ymd(d), weeks: 15, days: [2, 4], startTime: "13:00", endTime: "14:15", place: "교육관 ○○○호", capacity: 40, skipDates: [], attendBefore: 15, lateAfter: 10, allowLate: true, autoApprove: true };
  }
  function sampleWeekly() {
    const topics = ["오리엔테이션", "수업설계 모형 Ⅰ", "수업설계 모형 Ⅱ", "학습자 분석", "과제 분석", "학습 목표 진술", "중간 발표", "교수 전략", "에듀테크 도구 탐색", "수업 자료 개발", "평가 설계", "수업 시연 준비", "수업 시연 Ⅰ", "수업 시연 Ⅱ", "최종 성찰"];
    const w = {};
    topics.forEach((t, i) => {
      const k = i + 1;
      w[k] = { title: t, content: "", video: "", place: "" };
    });
    // 주차 주제에 맞는 학습 내용 · 과제 (8 · 15주차 파일 제출, 나머지는 주제 질문 500자 글쓰기)
    return WeekPlan.apply({ ops: { weeks: topics.length }, weekly: w }, { fileWeeks: [8, 15], overwrite: true }).weekly;
  }

  // ======================================================
  // 교과목 편집: 하위 탭
  // ======================================================
  const SUBS = [
    ["basic", "기본 정보"],
    ["ops", "운영 · 주차"],
    ["notice", "공지"],
    ["poll", "투표 · 퀴즈"],
    ["popup", "팝업 · 환영"],
    ["ai", "AI 설정"],
    ["apply", "신청 내역"],
    ["roster", "명단 · 출석 · 과제"],
    ["grade", "주차별 과제"],
    ["livequiz", "주차별 퀴즈 결과"],
    ["review", "AI 검토"]
  ];
  const STEPS = [
    ["basic", "basic", "기본 정보"],
    ["ops", "ops", "운영 · 주차"],
    ["content", "notice", "공지 · 투표 · 팝업 (선택)"],
    ["ai", "ai", "AI 설정"],
    ["publish", "basic", "공개"]
  ];
  let sub = "basic";

  function renderCourse(prefill) {
    const c = Store.findCourse(cfg, view.courseId);
    if (!c) return open("profile");
    if (!SUBS.some(([k]) => k === sub)) sub = "basic";
    panel.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between">
        <h2 style="font-size:1.3rem;margin:0">${UI.courseEmoji(c)}${esc(c.title || "(제목 없음)")} ${c.visible ? '<span class="badge badge-ok">공개</span>' : '<span class="badge badge-gray">비공개</span>'}</h2>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <a class="btn btn-ghost btn-sm" href="course.html?id=${encodeURIComponent(c.id)}&preview=1" target="_blank" rel="opener" title="같은 관리자 세션으로 열림 — 수강 신청 없이 eBook 확인 가능">상세 미리보기 ↗</a>
          <button class="btn btn-ghost btn-sm" type="button" id="sample">예시 내용 채우기</button>
        </div>
      </div>
      <ol class="steps">${(() => { const p = progress(c); return STEPS.map(([k, to, l], i) => `<li class="${p[k] ? "is-done" : ""}"><button type="button" data-go="${to}"><span class="step-no">${p[k] ? "✓" : i + 1}</span>${l}</button></li>`).join(""); })()}</ol>
      <div class="sub-tabs" role="tablist">${SUBS.map(([k, l]) => `<button type="button" role="tab" data-sub="${k}" aria-selected="${k === sub}">${l}</button>`).join("")}</div>
      <div id="sub-panel"></div>`;
    panel.querySelectorAll(".sub-tabs button").forEach((b) => (b.onclick = () => { sub = b.dataset.sub; renderCourse(); }));
    panel.querySelectorAll(".steps button").forEach((b) => (b.onclick = () => { sub = b.dataset.go; renderCourse(); }));
    panel.querySelector("#sample").onclick = async () => {
      if (!(await ask("모든 탭(기본 정보 · 운영 · 주차 · 공지 · 투표 · 팝업 · AI)을 예시 내용으로 채우고 저장할까요?\n기존에 입력한 내용은 덮어씌워집니다. (공개 상태는 바뀌지 않습니다)"))) return;
      Object.assign(c, sampleCourse(c));
      await persist("예시 내용을 채웠습니다. 탭별로 수정해 주세요.");
      renderCourse();
    };
    const sp = panel.querySelector("#sub-panel");
    const fn = ({ basic: subBasic, ops: subOps, notice: subNotice, poll: subPoll, popup: subPopup, ai: subAI, apply: subApply, roster: subRoster, grade: subGrade, livequiz: subLiveQuiz, review: subReview })[sub];
    Promise.resolve(fn(sp, c, prefill)).catch((e) => { console.error(e); sp.innerHTML = `<p class="err">${esc(e.message)}</p>`; });
  }

  // ---------- 기본 정보 ----------
  function subBasic(sp, c) {
    const d = c;
    const s = d.schedule || {};
    const pw = d.pathway || {};
    sp.innerHTML = `
      <form id="cf" class="form-grid">
        <div class="field full card card-sm" style="box-shadow:none;background:var(--pink-50)">
          <label class="switch"><input type="checkbox" name="visible" ${d.visible ? "checked" : ""}><span class="track"></span><span>홈에 공개</span></label>
          <p class="muted" style="margin:6px 0 0;font-size:.86rem">켜진 과목만 교수자 홈과 메뉴에 표시됩니다.</p>
        </div>
        ${field("title", "교과목명", d.title, { full: true })}
        ${field("id", "과목 ID (주소)", c.id, { hint: "영문·숫자·하이픈, 예: edu-tech" })}
        ${field("order", "표시 순서", d.order, { type: "number" })}
        ${field("semester", "학기 배지", d.semester, { ph: "2027-1학기" })}
        ${field("program", "프로그램 배지", d.program, { ph: "학부 전공 / 대학원 / 교직" })}
        ${field("subtitle", "부제", d.subtitle, { full: true })}
        ${field("cover", "대표 이미지", d.cover, { full: true, hint: "‘이미지 생성’ 메뉴에서 적용하거나 이미지 주소 입력 · 비우면 표시 안 함", ph: "https:// 또는 assets/파일명.jpg" })}
        ${field("objectives", "강의 목표", toText.list(d.objectives), { area: true, full: true, hint: "한 줄에 하나씩" })}

        <div class="full form-section"><h3>일정 · 시간 · 장소 (소개용 문구)</h3><p class="muted" style="margin:0;font-size:.86rem">실제 수업 날짜 계산은 ‘운영 · 주차’ 탭의 학기 시작일·요일·시간을 사용합니다.</p></div>
        ${field("period", "일정", s.period, { full: true, ph: "2027.03.02 ~ 2027.06.15 (15주)" })}
        ${field("time", "시간", s.time, { ph: "매주 화 13:00–15:45" })}
        ${field("place", "장소", s.place)}

        <div class="full form-section"><h3>수업 운영</h3></div>
        ${field("format", "수업 방식", d.format, { area: true })}
        ${field("target", "수강 대상", d.target, { area: true })}
        ${field("tools", "실습 도구", toText.list(d.tools), { area: true, hint: "한 줄에 하나씩" })}
        ${field("materials", "준비물", toText.list(d.materials), { area: true, hint: "한 줄에 하나씩" })}

        <div class="full form-section"><h3>강의 특징 · 주요 수치</h3></div>
        ${field("features", "강의 특징 슬라이드", toText.features(d.features), { area: true, full: true, hint: "아이콘 | 제목 | 설명", ph: "| 설계 중심 실습 | 매 주차 산출물을 만듭니다." })}
        ${field("stats", "주요 수치 카드", toText.stats(d.stats), { area: true, full: true, hint: "값 | 라벨", ph: "15주 | 학기 운영" })}

        <div class="full form-section"><h3>FAQ</h3><p class="muted" style="margin:0;font-size:.86rem">주차별 커리큘럼은 ‘운영 · 주차’ 탭에서 입력합니다.</p></div>
        ${field("faq", "FAQ", toText.faq(d.faq), { area: true, full: true, rows: 7, hint: "Q:/A: 형식, 항목 사이 빈 줄", ph: "Q: 질문\nA: 답변" })}

        <div class="full form-section"><h3>학습 로드맵 (홈 화면)</h3><p class="muted" style="margin:0;font-size:.86rem">홈의 ‘수강 전부터 수강 후까지’ 섹션에 표시됩니다. 가운데 ‘강의 정보’ 칸은 위의 일정 · 수업 방식 · 실습 도구 · 준비물에서 자동으로 채워집니다.</p></div>
        ${field("pwPrep", "수강 전 · 사전 학습", toText.pairs(pw.prep), { area: true, full: true, rows: 4, hint: "제목 | 설명 (한 줄에 하나씩)", ph: "진로검사 미리 하기 | 4주차 전까지 커리어넷 검사를 실시합니다." })}
        ${field("pwOutcomes", "수강 후 · 경쟁력", toText.pairs(pw.outcomes), { area: true, full: true, rows: 5, hint: "제목 | 설명 (한 줄에 하나씩, 4개 권장)", ph: "생애 경력설계서 | 1년·5년·10년 실행 계획을 완성합니다." })}
        ${field("pwCareers", "이어지는 진로", toText.list(pw.careers), { area: true, full: true, rows: 3, hint: "한 줄에 하나씩", ph: "대학원 진학" })}

        <div class="full form-section"><h3>수강 신청</h3></div>
        <div class="field"><label class="switch"><input type="checkbox" name="enrollOpen" ${d.enrollOpen ? "checked" : ""}><span class="track"></span><span>수강 신청 받기</span></label></div>
        ${field("enrollUrl", "외부 신청 링크", d.enrollUrl, { hint: "비우면 플랫폼 신청서 사용", ph: "https:// (선택)" })}

        <div class="form-actions full">
          <button class="btn btn-danger btn-sm" type="button" id="del">교과목 삭제</button>
          <button class="btn btn-primary" type="submit">저장</button>
        </div>
      </form>`;

    const f = sp.querySelector("#cf");
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = (k) => f[k].value.trim();
      const newId = v("id").toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
      if (!newId) return UI.toast("과목 ID를 입력해 주세요.");
      if (newId !== c.id && Store.findCourse(cfg, newId)) return UI.toast("이미 사용 중인 과목 ID입니다.");
      if (newId !== c.id && (await DB.hasCourseData(c.id))) return UI.toast("수강·출석·제출 기록이 있어 과목 ID를 바꿀 수 없습니다.");
      if (f.visible.checked && !v("title")) return UI.toast("공개하려면 교과목명을 입력해 주세요.");
      Object.assign(c, {
        id: newId, order: Number(v("order")) || 1, visible: f.visible.checked,
        title: v("title"), semester: v("semester"), program: v("program"), subtitle: v("subtitle"), cover: v("cover"),
        objectives: fromText.list(f.objectives.value),
        schedule: { period: v("period"), time: v("time"), place: v("place") },
        format: f.format.value.trim(), target: f.target.value.trim(),
        tools: fromText.list(f.tools.value), materials: fromText.list(f.materials.value),
        features: fromText.features(f.features.value), stats: fromText.stats(f.stats.value),
        faq: fromText.faq(f.faq.value),
        pathway: { ...(c.pathway || {}), prep: fromText.pairs(f.pwPrep.value), outcomes: fromText.pairs(f.pwOutcomes.value), careers: fromText.list(f.pwCareers.value) },
        enrollOpen: f.enrollOpen.checked, enrollUrl: v("enrollUrl")
      });
      view.courseId = newId;
      const next = !progress(c).ops ? " 다음 단계: 운영 · 주차" : "";
      await persist((c.visible ? "저장되었습니다. 홈에 공개됩니다." : "저장되었습니다. (비공개 상태)") + next);
      renderCourse();
    });
    sp.querySelector("#del").addEventListener("click", async () => {
      const has = await DB.hasCourseData(c.id);
      const extra = has
        ? "\n※ 이 과목에는 수강·출석·제출 기록이 있습니다. 기록은 남지만 화면에서 볼 수 없게 됩니다."
        : "";
      if (!(await ask(`‘${c.title || c.id}’ 교과목을 삭제할까요? 이 작업은 되돌릴 수 없습니다.${extra}`))) return;
      cfg.courses = cfg.courses.filter((x) => x !== c);
      await persist("교과목이 삭제되었습니다.");
      open("profile");
    });
  }

  // ---------- 운영 · 주차 ----------
  const ckToText = (list) => (list || []).map((x) => (x.required ? "* " : "") + x.text).join("\n");
  const ckFromText = (t) => lines(t).map((l) => (l.startsWith("*") ? { text: l.replace(/^\*\s*/, ""), required: true } : { text: l, required: false }));

  function subOps(sp, c) {
    const o = Store.ops(c);
    const weeks = Sched.buildWeeks(c);
    const weekly = c.weekly || {};
    const aw = Sched.weeklyDefaults(c);
    const dayBox = [1, 2, 3, 4, 5, 6, 0].map((d) => `<label class="day-pick"><input type="checkbox" name="days" value="${d}" ${o.days.includes(d) ? "checked" : ""}><span>${Sched.DAYS[d]}</span></label>`).join("");
    sp.innerHTML = `
      <form id="of" class="form-grid">
        <div class="full"><h3 class="form-h">학기 운영</h3></div>
        ${field("startDate", "학기 시작일", o.startDate, { type: "date", hint: "1주차가 시작하는 날" })}
        ${field("weeks", "주차 수", o.weeks, { type: "number", hint: "기본 15주 (1~30)" })}
        <div class="field full"><label>수업 요일 <span class="hint">여러 개 선택 가능</span></label><div class="day-row">${dayBox}</div></div>
        ${field("startTime", "시작 시간", o.startTime, { type: "time" })}
        ${field("endTime", "종료 시간", o.endTime, { type: "time" })}
        ${field("place", "기본 강의실", o.place)}
        ${field("capacity", "수강 정원", o.capacity || "", { type: "number", hint: "0 또는 비우면 제한 없음" })}
        ${field("skipDates", "휴강일", (o.skipDates || []).join("\n"), { area: true, rows: 3, hint: "YYYY-MM-DD, 한 줄에 하나" })}
        <div class="field">
          ${field("attendBefore", "출석 체크 시작", o.attendBefore, { type: "number", hint: "수업 시작 N분 전부터" })}
          ${field("lateAfter", "지각 기준", o.lateAfter, { type: "number", hint: "수업 시작 N분 후부터 지각" })}
        </div>
        <div class="field full"><label class="switch"><input type="checkbox" name="allowLate" ${o.allowLate ? "checked" : ""}><span class="track"></span><span>마감 후 지각 제출 허용</span></label></div>
        <div class="field full"><label class="switch"><input type="checkbox" name="autoApprove" ${o.autoApprove ? "checked" : ""}><span class="track"></span><span>수강 신청 자동 승인</span></label><p class="muted" style="margin:4px 0 0;font-size:.86rem">끄면 ‘신청 내역’ 탭에서 교수자가 승인해야 강의실이 열립니다.</p></div>

        <div class="full form-section">
          <h3>📝 매주 과제 (공통)</h3>
          <p class="muted" style="margin:0;font-size:.86rem">학생은 <b>매주 과제를 1회씩 제출</b>합니다. 아래 주차에서 과제명을 비워 둔 주는 이 공통 과제로 채워집니다. 주차별로 다른 과제를 내려면 그 주의 과제명을 쓰고, 시험 주처럼 과제가 없는 주는 <b>이 주는 과제 없음</b>을 켜세요. (모든 수업이 휴강인 주에는 공통 과제를 만들지 않습니다)</p>
        </div>
        <div class="field full"><label class="switch"><input type="checkbox" name="aw_enabled" ${aw.enabled ? "checked" : ""}><span class="track"></span><span>매주 과제 사용 (과제명을 비운 주차에도 과제 생성)</span></label></div>
        ${field("aw_title", "과제명 서식", aw.title, { full: true, ph: "비우면 ‘N주차 과제 — 주제’", hint: "{주차} {주제} 를 쓰면 바뀜. 예: {주차}주차 성찰 노트 · {주제}" })}
        ${field("aw_desc", "과제 설명", aw.desc, { area: true, full: true, rows: 2, ph: "이번 주 수업 내용을 정리하고, 배운 점과 궁금한 점을 적어 제출합니다." })}
        ${field("aw_accept", "허용 파일 형식", aw.accept, { ph: ".pdf,.docx,.hwp,.pptx (비우면 제한 없음)" })}
        ${field("aw_check", "자가 점검 기준", ckToText(aw.checklist), { area: true, rows: 2, ph: "* 이번 주 핵심 개념 3가지 정리\n배운 점 · 궁금한 점" })}

        <div class="full form-section">
          <h3>주차별 내용 · 과제</h3>
          <div class="wp-tool">
            <p style="margin:0"><b>강의 내용으로 과제 구체화</b> — 주차 주제 · 학습 내용에 맞춰 과제를 채웁니다. 아래 주차는 <b>파일 제출 과제</b>, 나머지 주차는 강의 주제 질문에 <b>500자 이내 글</b>로 답하는 과제가 됩니다. (‘이 주는 과제 없음’ 주차는 건너뜀)</p>
            <div class="wp-row"><label for="wp-files">파일 제출 주차</label><input id="wp-files" value="${esc(Sched.fileWeeks(c).join(", "))}" placeholder="예: 8, 15"><label class="check"><input type="checkbox" id="wp-over"><span>직접 쓴 과제도 덮어쓰기</span></label><button type="button" class="btn btn-ghost btn-sm" id="wp-apply">적용 미리보기</button></div>
          </div>
          <p class="muted" style="margin:0;font-size:.86rem">자가 점검 기준은 한 줄에 하나씩, <b>필수</b> 기준은 앞에 <code>*</code>를 붙입니다. 마감을 비우면 해당 주 마지막 수업 6일 뒤 23:59로 정해집니다.</p>
        </div>
        <div class="full weeks-edit">
          ${weeks.map((w) => {
            const p = weekly[w.week] || {};
            const a = p.assignment || {};
            const k = w.week;
            const isFileWk = Sched.fileWeeks(c).includes(k);
            const dates = w.sessions.map((s) => `${s.start.getMonth() + 1}/${s.start.getDate()}(${Sched.DAYS[s.start.getDay()]})${s.cancelled ? " 휴강" : ""}`).join(", ");
            return `<details class="wk-edit" ${k === 1 ? "open" : ""}>
              <summary><b>${k}주차</b> <span>${esc(p.title || "")}</span> <small class="muted">${dates}</small> ${a.none ? '<span class="badge badge-gray">과제 없음</span>' : a.title ? '<span class="badge badge-pink">주차 과제</span>' : w.assignment ? '<span class="badge badge-violet">매주 과제</span>' : ""}</summary>
              <div class="form-grid">
                ${field(`w${k}_title`, "주제", p.title, { full: true })}
                ${field(`w${k}_content`, "학습 내용", p.content, { area: true, full: true, rows: 3 })}
                ${field(`w${k}_video`, "참고 영상 URL", p.video, { ph: "https://youtu.be/..." })}
                ${field(`w${k}_place`, "장소 변경", p.place, { hint: "비우면 기본 강의실" })}
                <div class="field full"><label class="switch"><input type="checkbox" name="w${k}_none" ${a.none ? "checked" : ""}><span class="track"></span><span>이 주는 과제 없음</span></label></div>
                <div class="field"><label for="w${k}_atype">제출 방식 <span class="hint">파일 제출 주차 설정으로 정해짐</span></label><select id="w${k}_atype" name="w${k}_atype" class="js-atype" data-k="${k}" disabled><option value="file" ${isFileWk ? "selected" : ""}>파일 제출 과제</option><option value="text" ${isFileWk ? "" : "selected"}>글쓰기 (주제 질문에 500자 이내)</option></select></div>
                ${field(`w${k}_atitle`, "과제명", a.title, { hint: "비우면 공통 매주 과제", ph: w.assignment && w.assignment.auto ? w.assignment.title : "" })}
                ${field(`w${k}_adue`, "마감", a.due, { type: "datetime-local" })}
                ${field(`w${k}_aq`, "주제 질문", a.question, { area: true, full: true, rows: 3, hint: "학생에게 보여 줄 질문 · 비우면 주제에 맞춰 자동 작성", ph: !isFileWk && w.assignment ? w.assignment.question : "예: 이번 주에 배운 ○○ 개념을 실제 수업 장면에 적용한다면?" })}
                ${field(`w${k}_adesc`, "과제 설명", a.desc, { area: true, full: true, rows: 3 })}
                ${field(`w${k}_accept`, "허용 파일 형식", a.accept, { ph: ".pdf,.docx,.hwp,.pptx (비우면 제한 없음)" })}
                ${field(`w${k}_check`, "자가 점검 기준", ckToText(a.checklist), { area: true, full: true, rows: 3, ph: "* 분량 A4 2쪽 이상\n* 참고문헌 APA 양식\n동료 피드백 반영" })}
              </div>
            </details>`;
          }).join("")}
        </div>
        <div class="form-actions full"><button class="btn btn-primary" type="submit">저장</button></div>
      </form>`;

    const f = sp.querySelector("#of");
    // 제출 방식에 따라 '주제 질문 · 글자 수' 또는 '허용 파일 형식' 칸만 보이기
    const syncType = (sel) => {
      const k = sel.dataset.k, text = sel.value === "text";
      [`w${k}_aq`].forEach((n) => { const el = f.elements[n]; if (el) el.closest(".field").hidden = !text; });
      const acc = f.elements[`w${k}_accept`]; if (acc) acc.closest(".field").hidden = text;
    };
    f.querySelectorAll(".js-atype").forEach((sel) => { syncType(sel); sel.addEventListener("change", () => syncType(sel)); });
    sp.querySelector("#wp-apply").onclick = async () => {
      const fileWeeks = String(sp.querySelector("#wp-files").value).split(/[,\s]+/).map(Number).filter((n) => n >= 1 && n <= 30);
      const overwrite = sp.querySelector("#wp-over").checked;
      const { weekly: next, changed } = WeekPlan.apply(c, { fileWeeks, overwrite });
      if (!changed.length) return UI.toast("바꿀 주차가 없습니다. 직접 쓴 과제까지 바꾸려면 ‘덮어쓰기’를 켜세요.");
      const list = changed.map((x) => `${x.week}주차 ${x.title || ""} → ${x.type === "file" ? "파일 제출 과제" : "주제 질문 글쓰기(500자)"}`).join("\n");
      if (!(await ask(`다음 ${changed.length}개 주차의 과제를 강의 내용에 맞춰 바꾸고 저장할까요?\n(예시 문구로 된 학습 내용도 구체적인 내용으로 바뀝니다)\n\n${list}`))) return;
      c.weekly = next;
      c.assignFileWeeks = fileWeeks;
      await persist(`${changed.length}개 주차 과제를 구체화했습니다. 주차를 펼쳐 확인 · 수정하세요.`);
      renderCourse();
    };
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = (k) => (f.elements[k] ? String(f.elements[k].value).trim() : "");
      const days = [...f.querySelectorAll('input[name="days"]:checked')].map((x) => Number(x.value));
      if (!days.length) return UI.toast("수업 요일을 하나 이상 선택해 주세요.");
      const nw = Number(v("weeks"));
      if (!(nw >= 1 && nw <= 30)) return UI.toast("주차 수는 1~30 사이로 입력해 주세요.");
      if (v("startTime") >= v("endTime")) return UI.toast("종료 시간이 시작 시간보다 늦어야 합니다.");
      const skip = lines(f.skipDates.value);
      const badSkip = skip.find((s) => !/^\d{4}-\d{2}-\d{2}$/.test(s));
      if (badSkip) return UI.toast(`휴강일 형식 오류: ${badSkip}`);
      c.ops = {
        startDate: v("startDate"), weeks: nw, days, startTime: v("startTime"), endTime: v("endTime"),
        place: v("place"), capacity: Number(v("capacity")) || 0, skipDates: skip,
        attendBefore: Number(v("attendBefore")) || 0, lateAfter: Number(v("lateAfter")) || 0, allowLate: f.allowLate.checked,
        autoApprove: f.autoApprove.checked
      };
      const weekly2 = { ...(c.weekly || {}) };
      weeks.forEach((w) => {
        const k = w.week;
        if (!f.elements[`w${k}_title`]) return;
        weekly2[k] = {
          title: v(`w${k}_title`), content: f.elements[`w${k}_content`].value.trim(), video: v(`w${k}_video`), place: v(`w${k}_place`),
          assignment: (() => {
            const type = Sched.fileWeeks(c).includes(k) ? "file" : "text";
            return {
              none: !!(f.elements[`w${k}_none`] && f.elements[`w${k}_none`].checked), type,
              title: v(`w${k}_atitle`), due: v(`w${k}_adue`), desc: f.elements[`w${k}_adesc`].value.trim(),
              question: type === "text" ? f.elements[`w${k}_aq`].value.trim() : "",
              maxChars: type === "text" ? 500 : 0,
              accept: type === "file" ? v(`w${k}_accept`) : "", checklist: ckFromText(f.elements[`w${k}_check`].value)
            };
          })()
        };
      });
      c.weekly = weekly2;
      c.assignWeekly = { enabled: f.aw_enabled.checked, title: v("aw_title"), desc: f.aw_desc.value.trim(), accept: v("aw_accept"), checklist: ckFromText(f.aw_check.value) };
      await persist(`저장되었습니다. ${nw}주 · ${days.map((d) => Sched.DAYS[d]).join("·")}요일`);
      renderCourse();
    });
  }

  // ---------- 공지 ----------
  function subNotice(sp, c) {
    const list = [...(c.notices || [])].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    sp.innerHTML = `
      <form id="nf" class="form-grid">
        <div class="full"><h3 class="form-h">새 공지</h3></div>
        ${field("ntitle", "제목", "", { full: true })}
        ${field("nbody", "내용", "", { area: true, full: true, rows: 4 })}
        <div class="field"><label class="check"><input type="checkbox" name="pinned"> <span>중요 공지(상단 고정)</span></label></div>
        <div class="form-actions" style="margin:0"><button class="btn btn-primary" type="submit">공지 등록</button></div>
      </form>
      <h3 class="form-h" style="margin-top:24px">등록된 공지 (${list.length})</h3>
      ${list.length ? `<ul class="admin-list">${list.map((n) => `<li><div>${n.pinned ? '<span class="badge badge-pink">중요</span> ' : ""}<b>${esc(n.title)}</b> <small class="muted">${esc(n.date)}</small><p class="muted pre" style="margin:4px 0 0">${esc(n.body)}</p></div>
        <div class="row-actions"><button type="button" class="btn btn-ghost btn-sm" data-pin="${esc(n.id)}">${n.pinned ? "고정 해제" : "고정"}</button><button type="button" class="btn btn-danger btn-sm" data-del="${esc(n.id)}">삭제</button></div></li>`).join("")}</ul>` : `<p class="muted">등록된 공지가 없습니다.</p>`}`;
    sp.querySelector("#nf").addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.target;
      if (!f.ntitle.value.trim()) return UI.toast("공지 제목을 입력해 주세요.");
      c.notices = c.notices || [];
      c.notices.push({ id: "n" + Date.now().toString(36), title: f.ntitle.value.trim(), body: f.nbody.value.trim(), pinned: f.pinned.checked, date: Sched.ymd(new Date()) });
      await persist("공지가 등록되었습니다.");
      renderCourse();
    });
    sp.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => { if (!(await ask("이 공지를 삭제할까요?"))) return; c.notices = c.notices.filter((n) => n.id !== b.dataset.del); await persist("삭제되었습니다."); renderCourse(); }));
    sp.querySelectorAll("[data-pin]").forEach((b) => (b.onclick = async () => { const n = c.notices.find((x) => x.id === b.dataset.pin); n.pinned = !n.pinned; await persist(); renderCourse(); }));
  }

  // ---------- 투표 ----------
  function subPoll(sp, c) {
    const polls = c.polls || [];
    const quiz = (p) => Number.isInteger(p.answer) && p.answer >= 0 && p.answer < p.options.length;
    sp.innerHTML = `
      <section class="lq-admin" id="lq-admin"></section>
      <form id="pf2" class="form-grid" style="margin-top:28px">
        <div class="full"><h3 class="form-h">새 투표 · 퀴즈 문항</h3><p class="muted" style="margin:0">교과목 페이지에 걸어 두는 투표입니다. 수업 중 한꺼번에 푸는 게임형 퀴즈는 위의 ⚡ 실시간 퀴즈를 쓰세요.</p></div>
        ${field("q", "질문", "", { full: true, ph: "예: 다음 주 토론 주제로 무엇이 좋을까요? / Holland 이론의 6가지 유형이 아닌 것은?" })}
        ${field("opts", "선택지", "", { area: true, full: true, rows: 4, hint: "한 줄에 하나, 2~8개" })}
        ${field("answer", "정답 번호 (퀴즈일 때만)", "", { ph: "예: 3", hint: "비우면 의견 투표. 번호를 넣으면 퀴즈가 되어, 정답 공개 전에는 학생에게 응답 분포가 보이지 않습니다." })}
        <div class="form-actions full" style="margin:0"><button class="btn btn-primary" type="submit">만들기</button></div>
      </form>
      <h3 class="form-h" style="margin-top:24px">투표 목록 · 실시간 결과</h3>
      <div id="poll-admin"></div>`;
    sp.querySelector("#pf2").addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.target;
      const options = lines(f.opts.value);
      if (!f.q.value.trim()) return UI.toast("질문을 입력해 주세요.");
      if (options.length < 2 || options.length > 8) return UI.toast("선택지는 2~8개로 입력해 주세요.");
      const ansRaw = f.answer.value.trim();
      const ans = ansRaw ? Number(ansRaw) - 1 : null;
      if (ansRaw && !(Number.isInteger(ans) && ans >= 0 && ans < options.length)) return UI.toast(`정답 번호는 1~${options.length} 사이로 입력해 주세요.`);
      const poll = { id: "p" + Date.now().toString(36), question: f.q.value.trim(), options, open: true };
      if (ans != null) { poll.answer = ans; poll.reveal = false; }
      c.polls = polls.concat(poll);
      await persist(ans != null ? "퀴즈가 열렸습니다." : "투표가 열렸습니다.");
      renderCourse();
    });
    liveQuizAdmin(sp.querySelector("#lq-admin"), c);
    const box = sp.querySelector("#poll-admin");
    const draw = async () => {
      const res = {};
      for (const p of polls) res[p.id] = await DB.results(c.id, p.id, p.options.length);
      box.innerHTML = polls.length
        ? polls.map((p) => {
            const r = res[p.id];
            return `<div class="card card-sm poll-admin">
              <div class="poll-head"><b>${quiz(p) ? '<span class="badge badge-violet">퀴즈</span> ' : ""}${esc(p.question)}</b>${p.open !== false ? '<span class="live-dot">LIVE</span>' : '<span class="badge badge-gray">종료</span>'}</div>
              <div class="bars">${p.options.map((o, i) => { const pct = r.total ? Math.round((r.counts[i] / r.total) * 100) : 0; return `<div class="bar-row ${quiz(p) && p.answer === i ? "is-answer" : ""}"><span>${quiz(p) && p.answer === i ? "✓ " : ""}${esc(o)}</span><div class="bar"><i style="width:${pct}%"></i></div><b>${r.counts[i]}</b></div>`; }).join("")}</div>
              <p class="muted" style="margin:6px 0 10px;font-size:.86rem">총 ${r.total}명 참여${quiz(p) ? ` · 정답률 ${r.total ? Math.round((r.counts[p.answer] / r.total) * 100) : 0}% · ${p.reveal ? "정답 공개됨 (답 변경 불가)" : "정답 비공개 (학생에게 분포 숨김)"}` : ""}</p>
              <div class="row-actions">
                ${quiz(p) ? `<button type="button" class="btn btn-ghost btn-sm" data-reveal="${esc(p.id)}">${p.reveal ? "정답 숨기기" : "정답 공개"}</button>` : ""}
                <button type="button" class="btn btn-ghost btn-sm" data-toggle="${esc(p.id)}">${p.open !== false ? "투표 종료" : "다시 열기"}</button>
                <button type="button" class="btn btn-ghost btn-sm" data-reset="${esc(p.id)}">결과 초기화</button>
                <button type="button" class="btn btn-danger btn-sm" data-pdel="${esc(p.id)}">삭제</button>
              </div></div>`;
          }).join("")
        : `<p class="muted">만든 투표가 없습니다.</p>`;
      box.querySelectorAll("[data-toggle]").forEach((b) => (b.onclick = async () => { const p = polls.find((x) => x.id === b.dataset.toggle); p.open = p.open === false; await persist(); renderCourse(); }));
      box.querySelectorAll("[data-reveal]").forEach((b) => (b.onclick = async () => { const p = polls.find((x) => x.id === b.dataset.reveal); p.reveal = !p.reveal; await persist(p.reveal ? "정답을 공개했습니다." : "정답을 숨겼습니다."); renderCourse(); }));
      box.querySelectorAll("[data-reset]").forEach((b) => (b.onclick = async () => { if ((await ask("투표 결과를 모두 지울까요?"))) { await DB.resetPoll(c.id, b.dataset.reset); draw(); } }));
      box.querySelectorAll("[data-pdel]").forEach((b) => (b.onclick = async () => { if (!(await ask("이 투표를 삭제할까요?"))) return; c.polls = polls.filter((x) => x.id !== b.dataset.pdel); await DB.resetPoll(c.id, b.dataset.pdel); await persist("삭제되었습니다."); renderCourse(); }));
    };
    draw();
    if (DB.live.watchCourse) DB.live.watchCourse(c.id);
    const off = DB.live.on((m) => { if (!document.body.contains(box)) return off(); if ((m.type === "vote" && m.courseId === c.id) || m.type === "sync") draw(); });
  }

  // ---------- 실시간 퀴즈 (Kahoot 형식) ----------
  // 주차 · 문항 수 선택 → AI 문항 초안 → 고치기 · 저장 → [퀴즈 시작] 진행 화면(QR) → 결과 저장
  function liveQuizAdmin(box, c) {
    const weeks = Sched.buildWeeks(c);
    const curW = Sched.currentWeek(weeks);
    let draft = null;          // { id, title, week, timeLimit, questions: [{q, options[4], answer, explain}] }
    const sel = { week: curW, n: 5, t: 20 };  // 위쪽 선택 상자 값 (다시 그려도 유지)
    let busy = false;
    const blankQ = () => ({ q: "", options: ["", "", "", ""], answer: 0, explain: "" });

    function collect() {
      if (!draft) return;
      const ed = box.querySelector("#lq-edit");
      if (!ed) return;
      draft.title = ed.querySelector("#lq-title").value.trim() || draft.title;
      draft.timeLimit = Number(ed.querySelector("#lq-time2").value) || 20;
      draft.questions = [...ed.querySelectorAll(".lq-qed")].map((el, i) => ({
        q: el.querySelector("[data-q]").value.trim(),
        options: [...el.querySelectorAll("[data-o]")].map((x) => x.value.trim()),
        answer: Number((el.querySelector(`input[name="lq-a${i}"]:checked`) || {}).value || 0),
        explain: el.querySelector("[data-x]").value.trim()
      }));
    }
    function valid() {
      collect();
      const bad = draft.questions.findIndex((q) => !q.q || q.options.filter(Boolean).length < 2 || !q.options[q.answer]);
      if (!draft.questions.length) { UI.toast("문항이 없습니다."); return null; }
      if (bad >= 0) { UI.toast(`${bad + 1}번 문항: 문항 · 보기(2개 이상) · 정답 보기를 채워 주세요.`); return null; }
      // 빈 보기는 빼고 정답 번호를 맞춤
      return draft.questions.map((q) => {
        const keep = q.options.map((o, i) => ({ o, i })).filter((x) => x.o);
        return { q: q.q, options: keep.map((x) => x.o), answer: keep.findIndex((x) => x.i === q.answer), explain: q.explain };
      });
    }

    function editor() {
      if (!draft) return "";
      return `<div id="lq-edit" class="card card-sm lq-edit">
        <div class="lq-edit-head">
          <label>퀴즈 제목<input id="lq-title" value="${esc(draft.title)}" maxlength="80"></label>
          <label>문항당 시간<select id="lq-time2">${[10, 20, 30, 60].map((t) => `<option value="${t}" ${t === draft.timeLimit ? "selected" : ""}>${t}초</option>`).join("")}</select></label>
        </div>
        ${draft.questions.map((q, i) => `
          <div class="lq-qed">
            <div class="lq-qed-top"><b>${i + 1}</b><textarea data-q rows="2" maxlength="300" placeholder="문항">${esc(q.q)}</textarea><button type="button" class="btn btn-ghost btn-sm" data-qdel="${i}" aria-label="${i + 1}번 문항 삭제">삭제</button></div>
            <div class="lq-qed-opts">${[0, 1, 2, 3].map((k) => `
              <label class="lq-oed" style="--c:${LiveAPI.COLORS[k]}"><input type="radio" name="lq-a${i}" value="${k}" ${q.answer === k ? "checked" : ""} aria-label="${k + 1}번 보기를 정답으로"><span aria-hidden="true">${LiveAPI.SHAPES[k]}</span><input data-o maxlength="120" value="${esc(q.options[k] || "")}" placeholder="보기 ${k + 1}${k > 1 ? " (선택)" : ""}"></label>`).join("")}</div>
            <input data-x class="lq-xed" maxlength="400" value="${esc(q.explain || "")}" placeholder="해설 (정답 공개 때 보임, 선택)">
          </div>`).join("")}
        <p class="muted" style="font-size:.84rem;margin:4px 0 10px">● 을 누른 보기가 정답입니다. 문항을 고친 뒤 저장하거나 바로 시작하세요.</p>
        <div class="row-actions">
          <button type="button" class="btn btn-ghost btn-sm" id="lq-addq">+ 문항 추가</button>
          <button type="button" class="btn btn-ghost btn-sm" id="lq-save">저장</button>
          <button type="button" class="btn btn-ghost btn-sm" id="lq-cancel">닫기</button>
          <button type="button" class="btn btn-primary btn-sm" id="lq-start">▶ 퀴즈 시작 (QR 열기)</button>
        </div>
      </div>`;
    }

    function results() {
      const rs = (c.liveQuizResults || []).slice().reverse();
      if (!rs.length) return `<p class="muted">아직 저장한 결과가 없습니다.</p>`;
      return rs.map((r) => `<div class="lq-res">
        <div><b>${esc(r.title)}</b> <span class="muted">· ${r.week}주차 · ${esc(Sched.fmtDateTime ? Sched.fmtDateTime(new Date(r.date)) : r.date)} · ${r.players.length}명 참여 · ${r.total}문항</span>
        <div class="muted" style="font-size:.86rem">${r.players.slice(0, 3).map((p) => `${["🥇", "🥈", "🥉"][p.rank - 1] || ""} ${esc(p.name)} ${p.score.toLocaleString()}점`).join(" · ") || "참여자 없음"}</div></div>
        <div class="row-actions"><button type="button" class="btn btn-ghost btn-sm" data-rx="${esc(r.id)}">엑셀</button><button type="button" class="btn btn-danger btn-sm" data-rdel="${esc(r.id)}">삭제</button></div>
      </div>`).join("");
    }

    function draw() {
      const saved = c.liveQuizzes || [];
      box.innerHTML = `
        <h3 class="form-h">⚡ 실시간 퀴즈 <span class="badge badge-violet">Kahoot 형식</span></h3>
        <p class="muted" style="margin-top:0">주차와 문항 수를 고르면 AI가 그 주 강의 내용으로 4지선다 문항을 만듭니다. 문항을 고친 뒤 <b>퀴즈 시작</b>을 누르면 QR 코드가 뜨고, 학생은 휴대폰으로 <b>성명 · 학번</b>을 입력해 입장합니다. 정답은 문항당 1점이고, 점수가 같으면 빨리 맞힌 학생이 앞섭니다.</p>
        <div class="lq-form">
          <label>주차<select id="lq-week">${weeks.map((w) => `<option value="${w.week}" ${w.week === sel.week ? "selected" : ""}>${w.week}주차${w.title ? ` · ${esc(w.title)}` : ""}</option>`).join("")}</select></label>
          <label>문항 수<select id="lq-n">${[3, 5, 10, 15].map((n) => `<option value="${n}" ${n === sel.n ? "selected" : ""}>${n}문항</option>`).join("")}</select></label>
          <label>문항당 시간<select id="lq-time">${[10, 20, 30, 60].map((t) => `<option value="${t}" ${t === sel.t ? "selected" : ""}>${t}초</option>`).join("")}</select></label>
          <button type="button" class="btn btn-primary" id="lq-gen">✨ AI 문항 만들기</button>
          <button type="button" class="btn btn-ghost" id="lq-blank">직접 만들기</button>
        </div>
        <div id="lq-gen-msg" class="muted" role="status" style="font-size:.88rem"></div>
        ${editor()}
        ${saved.length ? `<h4 class="lq-h4">저장한 퀴즈</h4>${saved.map((z) => `<div class="lq-res">
          <div><b>${esc(z.title)}</b> <span class="muted">· ${z.week}주차 · ${z.questions.length}문항 · ${z.timeLimit}초${z.engine ? ` · ${z.engine === "demo" ? "데모 출제" : "AI 출제"}` : ""}</span></div>
          <div class="row-actions"><button type="button" class="btn btn-ghost btn-sm" data-zedit="${esc(z.id)}">고치기</button><button type="button" class="btn btn-primary btn-sm" data-zrun="${esc(z.id)}">▶ 시작</button><button type="button" class="btn btn-danger btn-sm" data-zdel="${esc(z.id)}">삭제</button></div>
        </div>`).join("")}` : ""}
        <h4 class="lq-h4">지난 퀴즈 결과</h4>
        ${results()}`;
      bind();
    }

    async function saveDraft(silent) {
      const qs = valid();
      if (!qs) return null;
      const z = { ...draft, questions: qs, savedAt: new Date().toISOString() };
      const list = (c.liveQuizzes || []).filter((x) => x.id !== z.id);
      c.liveQuizzes = list.concat(z).slice(-20);
      if (!(await persist(silent ? "" : "퀴즈를 저장했습니다."))) return null;
      draft = { ...z, questions: qs.map((q) => ({ ...q, options: [0, 1, 2, 3].map((k) => q.options[k] || "") })) };
      return z;
    }

    async function run(z) {
      try {
        await LiveHost.open({
          course: c, quiz: z, call: serverCall,
          onSave: async (summary) => {
            c.liveQuizResults = (c.liveQuizResults || []).concat(summary).slice(-50);
            const ok = await persist("퀴즈 결과를 저장했습니다.");
            if (ok && document.body.contains(box)) draw();
            return ok;
          }
        });
      } catch (e) { UI.toast(`퀴즈를 열지 못했습니다: ${e.message}`); }
    }

    function exportResult(r) {
      const rows = [["순위", "성명", "학번", "점수", `정답 수(/${r.total})`]].concat(r.players.map((p) => [p.rank, p.name, p.studentId, p.score, p.correct]));
      XLSX.download(`${c.id}_실시간퀴즈_${r.week}주차_${String(r.date).slice(0, 10)}.xlsx`, [{ name: "결과", rows }, { name: "문항", rows: [["번호", "문항"]].concat((r.questions || []).map((q, i) => [i + 1, q])) }]);
    }

    function bind() {
      const $ = (q) => box.querySelector(q);
      ["#lq-week", "#lq-n", "#lq-time"].forEach((id, i) => ($(id).onchange = (e) => (sel[["week", "n", "t"][i]] = Number(e.target.value))));
      $("#lq-gen").onclick = async () => {
        if (busy) return;
        const week = Number($("#lq-week").value), n = Number($("#lq-n").value), t = Number($("#lq-time").value);
        if (draft && draft.questions.some((q) => q.q) && !(await ask("편집 중인 문항을 새 AI 문항으로 바꿀까요?", { title: "AI 문항 만들기", ok: "새로 만들기" }))) return;
        busy = true;
        const btn = $("#lq-gen");
        btn.disabled = true; btn.textContent = "만드는 중…";
        $("#lq-gen-msg").textContent = `${week}주차 강의 내용으로 ${n}문항을 만들고 있습니다. Claude 사용 시 30초~1분 걸릴 수 있습니다.`;
        try {
          const out = await AI.generateQuiz(c, week, n, { serverCall });
          const w = weeks.find((x) => x.week === week);
          draft = {
            id: "lq" + Date.now().toString(36), title: `${week}주차 퀴즈${w && w.title ? ` · ${w.title}` : ""}`.slice(0, 80), week, timeLimit: t, engine: out.engine,
            questions: out.questions.map((q) => ({ ...q, options: [0, 1, 2, 3].map((k) => q.options[k] || "") }))
          };
          busy = false;
          draw();
          box.querySelector("#lq-gen-msg").textContent = out.engine === "demo"
            ? `데모 출제기로 ${out.questions.length}문항을 만들었습니다. (Claude 키를 등록하면 AI가 강의 내용을 읽고 출제합니다)`
            : `AI(${out.model || "Claude"})가 ${out.questions.length}문항을 만들었습니다. 정답과 보기를 꼭 확인하세요.`;
          if (out.questions.length < n) box.querySelector("#lq-gen-msg").textContent += ` 요청한 ${n}문항 중 ${out.questions.length}문항만 만들어졌습니다.`;
        } catch (e) {
          busy = false;
          btn.disabled = false; btn.textContent = "✨ AI 문항 만들기";
          $("#lq-gen-msg").innerHTML = `<span class="lq-err">⚠ 문항을 만들지 못했습니다: ${esc(e.message)}</span>`;
          UI.toast(e.message);
        }
      };
      $("#lq-blank").onclick = () => {
        const week = Number($("#lq-week").value);
        draft = { id: "lq" + Date.now().toString(36), title: `${week}주차 퀴즈`, week, timeLimit: Number($("#lq-time").value), questions: [blankQ()] };
        draw();
      };
      const ed = box.querySelector("#lq-edit");
      if (ed) {
        ed.querySelectorAll("[data-qdel]").forEach((b) => (b.onclick = () => { collect(); draft.questions.splice(Number(b.dataset.qdel), 1); draw(); }));
        $("#lq-addq").onclick = () => { collect(); if (draft.questions.length >= 30) return UI.toast("문항은 30개까지입니다."); draft.questions.push(blankQ()); draw(); };
        $("#lq-cancel").onclick = async () => { if (await ask("편집 화면을 닫을까요? 저장하지 않은 수정은 사라집니다.", { title: "닫기", ok: "닫기" })) { draft = null; draw(); } };
        $("#lq-save").onclick = async () => { if (await saveDraft()) draw(); };
        $("#lq-start").onclick = async () => { const z = await saveDraft(true); if (z) { draw(); run(z); } };
      }
      box.querySelectorAll("[data-zedit]").forEach((b) => (b.onclick = () => {
        const z = (c.liveQuizzes || []).find((x) => x.id === b.dataset.zedit);
        draft = { ...z, questions: z.questions.map((q) => ({ ...q, options: [0, 1, 2, 3].map((k) => q.options[k] || "") })) };
        draw();
        box.querySelector("#lq-edit").scrollIntoView({ behavior: "smooth", block: "start" });
      }));
      box.querySelectorAll("[data-zrun]").forEach((b) => (b.onclick = () => run((c.liveQuizzes || []).find((x) => x.id === b.dataset.zrun))));
      box.querySelectorAll("[data-zdel]").forEach((b) => (b.onclick = async () => {
        if (!(await ask("저장한 퀴즈를 삭제할까요?", { title: "퀴즈 삭제", ok: "삭제" }))) return;
        c.liveQuizzes = (c.liveQuizzes || []).filter((x) => x.id !== b.dataset.zdel);
        if (draft && draft.id === b.dataset.zdel) draft = null;
        await persist("삭제되었습니다."); draw();
      }));
      box.querySelectorAll("[data-rx]").forEach((b) => (b.onclick = () => exportResult((c.liveQuizResults || []).find((x) => x.id === b.dataset.rx))));
      box.querySelectorAll("[data-rdel]").forEach((b) => (b.onclick = async () => {
        if (!(await ask("이 퀴즈 결과(성명 · 학번 · 점수)를 삭제할까요?", { title: "결과 삭제", ok: "삭제" }))) return;
        c.liveQuizResults = (c.liveQuizResults || []).filter((x) => x.id !== b.dataset.rdel);
        await persist("삭제되었습니다."); draw();
      }));
    }
    draw();
    // 실행 중인 server.py 가 실시간 퀴즈를 모르는 예전 버전이면 미리 안내
    fetch("/api/health", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((h) => {
      const m = box.querySelector("#lq-gen-msg");
      if (!m || !h || h.server !== "local") {
        if (m && !h) m.innerHTML = `<span class="lq-err">⚠ 실시간 퀴즈는 <code>python server.py</code> 로 연 화면에서만 진행할 수 있습니다. (AI 문항은 데모로 만들어집니다)</span>`;
        return;
      }
      if (!(h.features || []).includes("live")) m.innerHTML = `<span class="lq-err">⚠ 서버(server.py)가 예전 버전으로 실행 중입니다. 터미널에서 server.py 를 끄고(Ctrl+C) 다시 실행해 주세요.</span>`;
    }).catch(() => {});
  }

  // ---------- 팝업 · 환영 효과 ----------
  function subPopup(sp, c) {
    const p = c.popup || {};
    const w = c.welcome || {};
    sp.innerHTML = `
      <form id="uf" class="form-grid">
        <div class="field full card card-sm" style="box-shadow:none;background:var(--pink-50)">
          <label class="switch"><input type="checkbox" name="pEnabled" ${p.enabled ? "checked" : ""}><span class="track"></span><span>개강 안내 팝업 사용</span></label>
          <p class="muted" style="margin:6px 0 0;font-size:.86rem">교과목 상세와 내 강의실에 들어올 때 표시됩니다. 방문자는 ‘오늘 하루 보지 않기’를 선택할 수 있습니다.</p>
        </div>
        ${field("pTitle", "팝업 제목", p.title, { full: true, ph: "개강 안내" })}
        ${field("pBody", "팝업 내용", p.body, { area: true, full: true, rows: 5 })}
        <div class="field full card card-sm" style="box-shadow:none;background:var(--violet-100);margin-top:10px">
          <label class="switch"><input type="checkbox" name="wEnabled" ${w.enabled ? "checked" : ""}><span class="track"></span><span>첫 방문 환영 효과 사용</span></label>
          <p class="muted" style="margin:6px 0 0;font-size:.86rem">처음 방문한 사람에게 꽃잎 효과와 환영 메시지를 한 번 보여 줍니다. (동작 줄이기 설정 시 메시지만 표시)</p>
        </div>
        ${field("wMsg", "환영 메시지", w.message, { full: true, ph: `${c.title || "이 강의"}에 오신 것을 환영합니다!` })}
        <div class="form-actions full">
          <button class="btn btn-ghost" type="button" id="pv">팝업 미리보기</button>
          <button class="btn btn-ghost" type="button" id="wv">환영 효과 미리보기</button>
          <button class="btn btn-primary" type="submit">저장</button>
        </div>
      </form>`;
    const f = sp.querySelector("#uf");
    const read = () => ({
      popup: { enabled: f.pEnabled.checked, title: f.pTitle.value.trim(), body: f.pBody.value.trim() },
      welcome: { enabled: f.wEnabled.checked, message: f.wMsg.value.trim() }
    });
    f.addEventListener("submit", async (e) => { e.preventDefault(); Object.assign(c, read()); await persist("저장되었습니다."); });
    sp.querySelector("#pv").onclick = () => {
      const r = read();
      if (!r.popup.title && !r.popup.body) return UI.toast("팝업 제목 또는 내용을 입력해 주세요.");
      Engage.popup({ id: "__preview" + Date.now(), popup: { ...r.popup, enabled: true } });
    };
    sp.querySelector("#wv").onclick = () => {
      const tmp = { id: "__preview" + Date.now(), title: c.title, welcome: { ...read().welcome, enabled: true } };
      Engage.welcome(tmp);
      localStorage.removeItem(`cjh-visited-${tmp.id}`);
    };
  }

  // ---------- 신청 내역 (승인 · 반려) ----------
  async function subApply(sp, c) {
    const all = await DB.roster(c.id);
    const o = Store.ops(c);
    const order = { pending: 0, approved: 1, rejected: 2 };
    const list = [...all].sort((a, b) => order[a.status] - order[b.status] || String(b.createdAt).localeCompare(String(a.createdAt)));
    const cnt = (s) => all.filter((x) => x.status === s).length;
    const label = { pending: '<span class="st st-wait">대기</span>', approved: '<span class="st st-ok">승인</span>', rejected: '<span class="st st-absent">반려</span>' };
    sp.innerHTML = `
      <div class="stat-grid" style="margin-bottom:18px">
        <div class="card card-sm stat-card"><div class="stat-value">${cnt("pending")}</div><div class="stat-label">승인 대기</div></div>
        <div class="card card-sm stat-card"><div class="stat-value">${cnt("approved")}${o.capacity ? `<small style="font-size:.5em">/${o.capacity}</small>` : ""}</div><div class="stat-label">승인</div></div>
        <div class="card card-sm stat-card"><div class="stat-value">${cnt("rejected")}</div><div class="stat-label">반려</div></div>
      </div>
      <p class="muted" style="font-size:.88rem">${o.autoApprove ? "현재 <b>자동 승인</b>으로 설정되어 있어 신청 즉시 강의실이 열립니다. (운영 · 주차 탭에서 변경)" : "현재 <b>교수자 승인</b> 방식입니다. 승인해야 학생의 강의실이 열립니다."}</p>
      ${list.length ? `<div class="table-wrap"><table class="tbl">
        <thead><tr><th>상태</th><th>이름</th><th>학번</th><th>학과 · 학년</th><th>신청일</th><th>신청 동기</th><th></th></tr></thead>
        <tbody>${list.map((r) => `<tr><td>${label[r.status]}</td><td>${esc(r.user.name)}</td><td>${esc(r.user.studentId || "")}</td><td>${esc(r.user.dept)} · ${esc(r.user.year)}</td><td>${esc(String(r.createdAt).slice(0, 10))}</td>
          <td class="cell-clip" title="${esc(r.motivation)}">${esc(r.motivation)}</td>
          <td class="row-actions">${r.status !== "approved" ? `<button type="button" class="btn btn-primary btn-sm" data-st="approved" data-u="${esc(r.userId)}">승인</button>` : ""}${r.status !== "rejected" ? `<button type="button" class="btn btn-ghost btn-sm" data-st="rejected" data-u="${esc(r.userId)}">반려</button>` : ""}</td></tr>`).join("")}</tbody>
      </table></div>` : `<p class="muted">신청 내역이 없습니다.</p>`}`;
    sp.querySelectorAll("[data-st]").forEach((b) => (b.onclick = async () => {
      const r = all.find((x) => x.userId === b.dataset.u);
      if (b.dataset.st === "rejected" && !(await ask(`${r.user.name} 학생의 신청을 반려할까요? 반려되면 강의실 접근이 막힙니다.`))) return;
      try { await DB.setEnrollmentStatus(c.id, r.userId, b.dataset.st); UI.toast(b.dataset.st === "approved" ? "승인했습니다." : "반려했습니다."); }
      catch (e) { UI.toast(e.message); }
      renderCourse();
    }));
  }

  // ---------- 명단 · 출석 · 과제 (승인된 수강생) ----------
  async function subRoster(sp, c) {
    const [all, att, subs] = await Promise.all([DB.roster(c.id), DB.attendanceAll(c.id), DB.submissionsAll(c.id)]);
    const roster = all.filter((r) => r.status === "approved");
    const weeks = Sched.buildWeeks(c);
    const sessions = weeks.flatMap((w) => w.sessions).filter((s) => !s.cancelled);
    const aw = weeks.filter((w) => w.assignment);
    const o = Store.ops(c);
    const now = new Date();
    const mark = { 출석: "○", 지각: "△", 결석: "✕" };

    sp.innerHTML = `
      <div class="stat-grid" style="margin-bottom:18px">
        <div class="card card-sm stat-card"><div class="stat-value">${roster.length}${o.capacity ? `<small style="font-size:.5em">/${o.capacity}</small>` : ""}</div><div class="stat-label">수강생</div></div>
        <div class="card card-sm stat-card"><div class="stat-value">${att.length}</div><div class="stat-label">출석 기록</div></div>
        <div class="card card-sm stat-card"><div class="stat-value">${subs.length}</div><div class="stat-label">과제 제출</div></div>
      </div>

      <div class="admin-banner"><h3 class="form-h" style="margin:0">수강생 명단</h3><button class="btn btn-primary btn-sm" type="button" id="xlsx">과목 전체 엑셀 내보내기</button></div>
      ${roster.length ? `<div class="table-wrap"><table class="tbl">
        <thead><tr><th>이름</th><th>학번</th><th>학과</th><th>학년</th><th>이메일</th><th>연락처</th><th>신청일</th><th></th></tr></thead>
        <tbody>${roster.map((r) => `<tr><td>${esc(r.user.name)}</td><td>${esc(r.user.studentId || "")}</td><td>${esc(r.user.dept)}</td><td>${esc(r.user.year)}</td><td>${esc(r.user.email)}</td><td>${esc(r.user.phone)}</td><td>${esc(String(r.createdAt).slice(0, 10))}</td>
          <td class="row-actions"><button type="button" class="btn btn-ghost btn-sm" data-mot="${esc(r.userId)}">신청 동기</button> <button type="button" class="btn btn-danger btn-sm" data-cancel="${esc(r.userId)}">수강 취소</button></td></tr>`).join("")}</tbody>
      </table></div>` : `<p class="muted">승인된 수강생이 없습니다. (‘신청 내역’ 탭 확인)</p>`}

      <h3 class="form-h" style="margin-top:26px">출석부 <small class="muted" style="font-weight:400">○ 출석 · △ 지각 · ✕ 결석 — 칸을 눌러 수정</small></h3>
      ${roster.length && sessions.length ? `<div class="table-wrap"><table class="tbl tbl-att">
        <thead><tr><th>이름</th>${sessions.map((s) => `<th title="${s.date}">${s.week}주<br><small>${s.start.getMonth() + 1}/${s.start.getDate()}</small></th>`).join("")}</tr></thead>
        <tbody>${roster.map((r) => `<tr><td>${esc(r.user.name)}</td>${sessions.map((s) => {
          const a = att.find((x) => x.userId === r.userId && x.date === s.date);
          const st = a ? a.status : s.end < now && s.end >= new Date(r.createdAt) ? "결석" : "";
          return `<td><button type="button" class="att-cell st-${({ 출석: "ok", 지각: "late", 결석: "absent" })[st] || "wait"}" data-u="${esc(r.userId)}" data-d="${s.date}" data-w="${s.week}" data-st="${a ? a.status : ""}" aria-label="${esc(r.user.name)} ${s.week}주차 ${st || "미기록"}">${mark[st] || "·"}</button></td>`;
        }).join("")}</tr>`).join("")}</tbody>
      </table></div>` : `<p class="muted">${sessions.length ? "수강생이 없습니다." : "‘운영 · 주차’ 탭에서 학기 시작일을 설정하세요."}</p>`}

      <h3 class="form-h" style="margin-top:26px">매주 과제 제출표 <small class="muted" style="font-weight:400">● 제출 · ◐ 지각 제출 · ✕ 마감 지남(미제출) · 빈칸 마감 전 — 주차를 누르면 아래 상세로 이동</small></h3>
      ${aw.length && roster.length ? `<div class="table-wrap"><table class="tbl tbl-att tbl-subs">
        <thead><tr><th>이름</th>${aw.map((w) => `<th><button type="button" class="link-btn" data-goweek="${w.week}" title="${esc(w.assignment.title)}">${w.week}주</button><br><small>${subs.filter((x) => x.week === w.week).length}/${roster.length}</small></th>`).join("")}<th>제출률</th></tr></thead>
        <tbody>${roster.map((r) => {
          let done = 0, due = 0;
          const cells = aw.map((w) => {
            const s = subs.find((x) => x.userId === r.userId && x.week === w.week);
            const over = w.assignment.dueAt && w.assignment.dueAt < now;
            if (over || s) due++;
            if (s) { done++; return `<td class="sub-cell ${s.late ? "st-late" : "st-ok"}" title="${esc(w.assignment.title)} · ${Sched.fmtDateTime(new Date(s.submittedAt))}${s.late ? " (지각)" : ""}">${s.late ? "◐" : "●"}</td>`; }
            return over ? `<td class="sub-cell st-absent" title="${esc(w.assignment.title)} · 미제출">✕</td>` : `<td class="sub-cell" title="${esc(w.assignment.title)} · 마감 전"></td>`;
          }).join("");
          return `<tr><td>${esc(r.user.name)}</td>${cells}<td><b>${due ? Math.round((done / due) * 100) : 0}%</b> <small class="muted">${done}/${due}</small></td></tr>`;
        }).join("")}</tbody>
      </table></div>` : ""}

      <h3 class="form-h" style="margin-top:26px">주차별 제출 상세</h3>
      ${aw.length && roster.length ? aw.map((w) => {
        const ws = subs.filter((s) => s.week === w.week);
        return `<details class="wk-edit" data-subweek="${w.week}"><summary><b>${w.week}주차</b> ${esc(w.assignment.title)} <span class="badge badge-violet">${ws.length}/${roster.length} 제출</span>${w.assignment.dueAt ? ` <small class="muted">마감 ${Sched.fmtDateTime(w.assignment.dueAt)}</small>` : ""}</summary>
          <div class="table-wrap"><table class="tbl"><thead><tr><th>이름</th><th>제출 시각</th><th>자가 점검</th><th>파일 · 답</th><th>남긴 말</th></tr></thead><tbody>
          ${roster.map((r) => {
            const s = ws.find((x) => x.userId === r.userId);
            if (!s) return `<tr><td>${esc(r.user.name)}</td><td colspan="4" class="muted">미제출</td></tr>`;
            return `<tr><td>${esc(r.user.name)}</td><td>${Sched.fmtDateTime(new Date(s.submittedAt))}${s.late ? ' <span class="badge badge-pink">지각</span>' : ""}</td>
              <td>${s.checks.length}/${w.assignment.checklist.length}</td>
              <td>${s.answer ? `<p class="pre sub-answer">${esc(s.answer)}</p>` : ""}${s.files.map((fl, i) => `<button type="button" class="link-btn" data-sub="${esc(s.id)}" data-i="${i}">${esc(fl.name)}</button>`).join("<br>")}</td>
              <td>${esc(s.note)}</td></tr>`;
          }).join("")}
          </tbody></table></div></details>`;
      }).join("") : `<p class="muted">${aw.length ? "수강생이 없습니다." : "등록된 과제가 없습니다."}</p>`}`;

    sp.querySelector("#xlsx").onclick = () => exportCourse(c);
    sp.querySelectorAll("[data-goweek]").forEach((b) => (b.onclick = () => {
      const d = sp.querySelector(`[data-subweek="${b.dataset.goweek}"]`);
      if (d) { d.open = true; d.scrollIntoView({ behavior: "smooth", block: "start" }); }
    }));
    sp.querySelectorAll("[data-mot]").forEach((b) => (b.onclick = () => {
      const r = roster.find((x) => x.userId === b.dataset.mot);
      Engage.modal({ title: `${esc(r.user.name)} · 신청 동기`, body: `<p class="pre">${esc(r.motivation)}</p>`, actions: [{ label: "닫기", primary: true }] });
    }));
    sp.querySelectorAll("[data-cancel]").forEach((b) => (b.onclick = async () => {
      const r = roster.find((x) => x.userId === b.dataset.cancel);
      if (!(await ask(`${r.user.name} 학생의 수강을 취소할까요? (출석 · 제출 기록은 남습니다)`))) return;
      await DB.cancelEnrollment(c.id, r.userId);
      renderCourse();
    }));
    const cycle = { "": "출석", 출석: "지각", 지각: "결석", 결석: "" };
    sp.querySelectorAll(".att-cell").forEach((b) => (b.onclick = async () => {
      b.disabled = true;
      await DB.setAttendance(c.id, b.dataset.u, Number(b.dataset.w), b.dataset.d, cycle[b.dataset.st]);
      renderCourse();
    }));
    sp.querySelectorAll("[data-sub]").forEach((b) => (b.onclick = async () => {
      const s = subs.find((x) => x.id === b.dataset.sub);
      const f = s.files[Number(b.dataset.i)];
      const url = await DB.fileUrl(f);
      if (!url) return UI.toast("파일을 찾을 수 없습니다. (로컬 모드에서는 제출한 브라우저에만 저장됨)");
      const a = document.createElement("a");
      a.href = url; a.download = f.name; a.target = "_blank"; a.rel = "noopener";
      document.body.appendChild(a); a.click(); a.remove();
    }));
  }

  // ---------- 주차별 실시간 퀴즈 결과 (성적 반영용) ----------
  let lqMode = "best";
  async function subLiveQuiz(sp, c) {
    const all = await DB.roster(c.id);
    const roster = all.filter((r) => r.status === "approved");
    const results = (c.liveQuizResults || []).slice().sort((a, b) => (a.week - b.week) || String(a.date).localeCompare(String(b.date)));
    if (!results.length) {
      sp.innerHTML = `<p class="muted">저장된 실시간 퀴즈 결과가 없습니다. ‘투표 · 퀴즈’ 탭에서 퀴즈를 진행한 뒤 마지막 화면의 <b>결과 저장</b>을 누르면 여기에 주차별로 모입니다.</p>`;
      return;
    }
    const norm = (s) => String(s || "").replace(/\s+/g, "").toLowerCase();
    const used = results.filter((r) => !r.excluded);
    const weeks = [...new Set(used.map((r) => r.week))].sort((a, b) => a - b);

    // 학생 목록: 승인된 수강생 + 명단에 없는 참여자(학번 기준)
    const people = roster.map((r) => ({ key: norm(r.user.studentId) || "u:" + r.userId, name: r.user.name, studentId: r.user.studentId || "", inRoster: true }));
    const known = new Set(people.map((p) => p.key));
    used.forEach((r) => r.players.forEach((p) => {
      const k = norm(p.studentId) || "n:" + norm(p.name);
      if (!known.has(k)) { known.add(k); people.push({ key: k, name: p.name, studentId: p.studentId || "", inRoster: false }); }
    }));
    const keyOf = (p) => norm(p.studentId) || "n:" + norm(p.name);

    // 주차 점수: 같은 주차에 여러 번 진행했으면 최고(best) · 합산(sum) · 최근(last)
    function weekScore(person, week) {
      const rs = used.filter((r) => r.week === week);
      const hits = rs.map((r) => ({ r, p: r.players.find((p) => keyOf(p) === person.key) }));
      const maxOf = lqMode === "sum" ? rs.reduce((n, r) => n + r.total, 0) : lqMode === "last" ? rs[rs.length - 1].total : Math.max(...rs.map((r) => r.total));
      const got = hits.filter((h) => h.p);
      if (!got.length) return { score: null, max: maxOf };
      let score;
      if (lqMode === "sum") score = got.reduce((n, h) => n + h.p.correct, 0);
      else if (lqMode === "last") { const h = hits[hits.length - 1]; score = h.p ? h.p.correct : 0; }
      else score = Math.max(...got.map((h) => h.p.correct));
      return { score, max: maxOf };
    }
    const rows = people.map((p) => {
      const cells = weeks.map((w) => weekScore(p, w));
      const sum = cells.reduce((n, x) => n + (x.score || 0), 0);
      const max = cells.reduce((n, x) => n + x.max, 0);
      const joined = cells.filter((x) => x.score != null).length;
      return { p, cells, sum, max, joined, pct: max ? Math.round((sum / max) * 1000) / 10 : 0 };
    });
    const avgPct = rows.length ? (rows.reduce((n, r) => n + r.pct, 0) / rows.length).toFixed(1) : "-";
    const fmtD = (d) => (Sched.fmtDateTime ? Sched.fmtDateTime(new Date(d)) : String(d).slice(0, 16));

    sp.innerHTML = `
      <p class="muted" style="margin-top:0">‘투표 · 퀴즈’ 탭에서 진행 · 저장한 실시간 퀴즈 결과를 주차별로 모았습니다. 점수는 <b>정답 수(문항당 1점)</b>이며, 학번으로 수강생 명단과 맞춥니다. 과제 점수와 함께 성적에 반영할 때 <b>엑셀 내보내기</b>를 쓰세요.</p>
      <div class="stat-grid" style="margin:14px 0">
        <div class="card card-sm stat-card"><div class="stat-value">${weeks.length}</div><div class="stat-label">반영 주차</div></div>
        <div class="card card-sm stat-card"><div class="stat-value">${used.length}<small style="font-size:.5em">/${results.length}</small></div><div class="stat-label">반영 퀴즈 / 전체</div></div>
        <div class="card card-sm stat-card"><div class="stat-value">${roster.length}</div><div class="stat-label">수강생</div></div>
        <div class="card card-sm stat-card"><div class="stat-value">${avgPct}${avgPct === "-" ? "" : '<small style="font-size:.5em">%</small>'}</div><div class="stat-label">평균 득점률</div></div>
      </div>
      <div class="grade-bar">
        <label>같은 주차에 여러 번 진행한 경우
          <select id="lqr-mode">${[["best", "가장 높은 점수"], ["last", "마지막 퀴즈 점수"], ["sum", "모두 합산"]].map(([k, l]) => `<option value="${k}" ${k === lqMode ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <button type="button" class="btn btn-primary btn-sm" id="lqr-x">엑셀 내보내기 (성적용)</button>
      </div>
      ${weeks.length ? `<div class="table-wrap"><table class="tbl tbl-att lqr-tbl">
        <thead><tr><th>이름</th><th>학번</th>${weeks.map((w) => `<th>${w}주차</th>`).join("")}<th>참여</th><th>합계</th><th>득점률</th></tr></thead>
        <tbody>${rows.map((r) => `<tr${r.p.inRoster ? "" : ' class="is-missing"'}>
          <td>${esc(r.p.name)}${r.p.inRoster ? "" : ' <span class="badge badge-pink" title="승인된 수강생 명단에서 같은 학번을 찾지 못했습니다">명단 외</span>'}</td>
          <td><small>${esc(r.p.studentId)}</small></td>
          ${r.cells.map((x) => `<td>${x.score == null ? '<span class="muted">-</span>' : `<b>${x.score}</b><small class="muted">/${x.max}</small>`}</td>`).join("")}
          <td>${r.joined}/${weeks.length}</td><td><b>${r.sum}</b><small class="muted">/${r.max}</small></td><td>${r.pct}%</td>
        </tr>`).join("")}</tbody></table></div>` : `<p class="muted">성적 반영으로 표시된 결과가 없습니다.</p>`}
      <h4 class="lq-h4">주차별 퀴즈 기록</h4>
      ${results.map((r) => {
        const avg = r.players.length ? (r.players.reduce((n, p) => n + p.correct, 0) / r.players.length).toFixed(1) : "-";
        return `<div class="lq-res${r.excluded ? " is-off" : ""}">
          <div><b>${r.week}주차</b> · ${esc(r.title)} <span class="muted">· ${esc(fmtD(r.date))} · ${r.players.length}명 참여 · ${r.total}문항 · 평균 ${avg}점</span>
            ${r.excluded ? ' <span class="badge badge-gray">성적 제외</span>' : ""}</div>
          <div class="row-actions">
            <label class="muted" style="font-size:.86rem"><input type="checkbox" data-inc="${esc(r.id)}" ${r.excluded ? "" : "checked"}> 성적 반영</label>
            <select data-wk="${esc(r.id)}" aria-label="주차 바꾸기">${Array.from({ length: Math.max(16, r.week) }, (_, i) => i + 1).map((n) => `<option value="${n}" ${n === r.week ? "selected" : ""}>${n}주차</option>`).join("")}</select>
            <button type="button" class="btn btn-ghost btn-sm" data-one="${esc(r.id)}">상세</button>
            <button type="button" class="btn btn-danger btn-sm" data-del="${esc(r.id)}">삭제</button>
          </div>
          <div class="lqr-detail" id="lqr-d-${esc(r.id)}" hidden></div>
        </div>`;
      }).join("")}`;

    const find = (id) => (c.liveQuizResults || []).find((x) => x.id === id);
    const redraw = () => subLiveQuiz(sp, c);
    sp.querySelector("#lqr-mode").onchange = (e) => { lqMode = e.target.value; redraw(); };
    sp.querySelector("#lqr-x").onclick = () => {
      const modeL = { best: "최고 점수", last: "마지막 점수", sum: "합산" }[lqMode];
      const head = ["성명", "학번", "명단"].concat(weeks.map((w) => `${w}주차`), ["참여 주차", "합계", "만점", "득점률(%)"]);
      const body = rows.map((r) => [r.p.name, r.p.studentId, r.p.inRoster ? "수강생" : "명단 외"].concat(r.cells.map((x) => (x.score == null ? "" : x.score)), [r.joined, r.sum, r.max, r.pct]));
      const maxRow = ["(주차 만점)", "", ""].concat(weeks.map((w) => weekScore({ key: "\u0000" }, w).max), ["", "", "", ""]);
      const log = [["주차", "제목", "일시", "참여", "문항", "성적 반영"]].concat(results.map((r) => [r.week, r.title, String(r.date).slice(0, 16).replace("T", " "), r.players.length, r.total, r.excluded ? "제외" : "반영"]));
      const detail = [["주차", "제목", "순위", "성명", "학번", "정답 수", "문항"]];
      results.forEach((r) => r.players.forEach((p) => detail.push([r.week, r.title, p.rank, p.name, p.studentId, p.correct, r.total])));
      XLSX.download(`${c.id}_실시간퀴즈_주차별성적_${Sched.ymd(new Date())}.xlsx`, [
        { name: "주차별 점수", rows: [head].concat(body, [maxRow], [[`같은 주차 여러 번: ${modeL}`]]) },
        { name: "퀴즈 기록", rows: log },
        { name: "전체 응답", rows: detail }
      ]);
    };
    sp.querySelectorAll("[data-inc]").forEach((b) => (b.onchange = async () => {
      const r = find(b.dataset.inc); if (!r) return;
      if (b.checked) delete r.excluded; else r.excluded = true;
      if (await persist(b.checked ? "성적에 반영합니다." : "성적에서 제외했습니다.")) redraw();
    }));
    sp.querySelectorAll("[data-wk]").forEach((s) => (s.onchange = async () => {
      const r = find(s.dataset.wk); if (!r) return;
      r.week = Number(s.value);
      if (await persist(`${r.week}주차로 옮겼습니다.`)) redraw();
    }));
    sp.querySelectorAll("[data-one]").forEach((b) => (b.onclick = () => {
      const r = find(b.dataset.one), box = sp.querySelector(`#lqr-d-${CSS.escape(b.dataset.one)}`);
      if (!r || !box) return;
      if (!box.hidden) { box.hidden = true; b.textContent = "상세"; return; }
      box.innerHTML = r.players.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>순위</th><th>성명</th><th>학번</th><th>정답</th></tr></thead><tbody>${r.players.map((p) => `<tr><td>${p.rank}</td><td>${esc(p.name)}</td><td>${esc(p.studentId || "")}</td><td>${p.correct}/${r.total}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">참여자 없음</p>`;
      box.hidden = false; b.textContent = "접기";
    }));
    sp.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
      const r = find(b.dataset.del); if (!r) return;
      if (!(await ask(`${r.week}주차 ‘${r.title}’ 결과(${r.players.length}명)를 삭제할까요?\n삭제하면 되돌릴 수 없습니다. 필요하면 먼저 엑셀로 내보내세요.`, { title: "퀴즈 결과 삭제", ok: "삭제" }))) return;
      c.liveQuizResults = (c.liveQuizResults || []).filter((x) => x.id !== r.id);
      if (await persist("퀴즈 결과를 삭제했습니다.")) redraw();
    }));
  }

  // ---------- 주차별 과제 관리 · AI 채점(3점 만점) ----------
  let gradeWeek = 0;
  async function subGrade(sp, c) {
    const weeks = Sched.buildWeeks(c).filter((w) => w.assignment);
    if (!weeks.length) { sp.innerHTML = `<p class="muted">등록된 과제가 없습니다. ‘운영 · 주차’ 탭에서 과제를 만드세요.</p>`; return; }
    const [all, subs, recs] = await Promise.all([DB.roster(c.id), DB.submissionsAll(c.id), DB.listAI(c.id, "assignment_grade")]);
    const roster = all.filter((r) => r.status === "approved");
    if (!weeks.some((w) => w.week === gradeWeek)) {
      const cur = Sched.currentWeek(Sched.buildWeeks(c));
      const past = weeks.filter((w) => w.week <= cur);
      // 제출물이 있는 가장 최근 주차 → 없으면 이번 주차
      gradeWeek = (past.filter((w) => subs.some((s) => s.week === w.week)).pop() || past.pop() || weeks[0]).week;
    }
    const w = weeks.find((x) => x.week === gradeWeek);
    const a = w.assignment;
    const ws = subs.filter((x) => x.week === w.week);
    const recOf = (sb) => recs.filter((r) => r.targetId === sb.id).sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)))[0] || null;
    const dataOf = (r) => (r ? r.final || r.draft || {} : {});
    const graded = ws.map(recOf).filter(Boolean);
    const pub = graded.filter((r) => r.status === "published");
    const avg = graded.length ? (graded.reduce((n, r) => n + AI.clampScore(dataOf(r).score), 0) / graded.length).toFixed(2) : "-";
    const guide = String((c.assignGrade || {}).guide || "");
    const stale = (r, sb) => r && r.scope && r.scope.submittedAt && r.scope.submittedAt !== sb.submittedAt;
    const weekLabel = (x) => { const n = subs.filter((s) => s.week === x.week).length; const g = subs.filter((s) => s.week === x.week && recs.some((r) => r.targetId === s.id)).length; return `${x.week}주차 · ${x.assignment.title} (제출 ${n} · 채점 ${g})`; };
    const check = (sb) => `${sb.checks.length}/${a.checklist.length}`;

    sp.innerHTML = `
      <div class="grade-bar">
        <label for="gw" class="sr-only">주차</label>
        <select id="gw">${weeks.map((x) => `<option value="${x.week}" ${x.week === w.week ? "selected" : ""}>${esc(weekLabel(x))}</option>`).join("")}</select>
        <button type="button" class="btn btn-primary btn-sm" id="g-all" ${ws.length ? "" : "disabled"}>미채점 제출물 AI 채점</button>
        <button type="button" class="btn btn-ghost btn-sm" id="g-pub" ${graded.length ? "" : "disabled"}>채점 결과 모두 공개</button>
        <span class="muted" id="g-prog" aria-live="polite"></span>
      </div>
      <div class="card card-sm grade-assign">
        <p style="margin:0 0 6px"><span class="badge ${a.type === "text" ? "badge-violet" : "badge-gray"}">${a.type === "text" ? `글쓰기 · ${a.maxChars || 500}자 이내` : "파일 제출"}</span> <b>${esc(a.title)}</b>${a.dueAt ? ` <small class="muted">마감 ${Sched.fmtDateTime(a.dueAt)}</small>` : ""}</p>
        ${a.type === "text" && a.question ? `<div class="assign-q"><b>주제 질문</b><p class="pre">${esc(a.question)}</p></div>` : ""}
        ${a.desc ? `<p class="pre muted" style="margin:6px 0">${esc(a.desc)}</p>` : ""}
        ${a.checklist.length ? `<p class="muted" style="margin:0;font-size:.86rem">자가 점검: ${a.checklist.map((x) => `${x.required ? "[필수] " : ""}${esc(x.text)}`).join(" · ")}</p>` : ""}
      </div>
      <div class="stat-grid" style="margin:14px 0">
        <div class="card card-sm stat-card"><div class="stat-value">${ws.length}<small style="font-size:.5em">/${roster.length}</small></div><div class="stat-label">제출</div></div>
        <div class="card card-sm stat-card"><div class="stat-value">${graded.length}</div><div class="stat-label">AI 채점</div></div>
        <div class="card card-sm stat-card"><div class="stat-value">${pub.length}</div><div class="stat-label">학생에게 공개</div></div>
        <div class="card card-sm stat-card"><div class="stat-value">${avg}</div><div class="stat-label">평균 (3점 만점)</div></div>
      </div>
      <details class="wk-edit"><summary><b>AI 채점 기준</b> <small class="muted">3점 우수 · 2점 대체로 충족 · 1점 일부 충족 · 0점 무관/확인 불가 — 지침을 더할 수 있습니다</small></summary>
        <div class="form-grid">
          <div class="field full"><label for="g-guide">교수자 추가 채점 지침 <span class="hint">모든 주차에 적용 · 선택</span></label><textarea id="g-guide" rows="3" maxlength="2000" placeholder="예: 수업에서 다룬 이론 이름을 정확히 쓰면 가산. 분량이 한도의 절반 미만이면 2점을 넘기지 않음.">${esc(guide)}</textarea></div>
          <div class="form-actions full"><button type="button" class="btn btn-ghost btn-sm" id="g-guide-save">지침 저장</button></div>
        </div>
        <p class="muted" style="font-size:.84rem;margin:8px 0 0">AI 채점은 초안입니다. 점수 · 피드백을 확인 · 수정한 뒤 <b>공개</b>하면 해당 학생의 ‘내 강의실 → 과제’에 표시됩니다. server.py 로 실행하고 Claude 키를 등록해야 실제 채점됩니다(없으면 규칙 기반 데모 채점).</p>
      </details>
      ${roster.length ? `<div class="table-wrap"><table class="tbl grade-tbl">
        <thead><tr><th>이름</th><th>제출</th><th>제출물</th><th>점수</th><th>피드백 (학생에게 보임)</th><th></th></tr></thead>
        <tbody>${roster.map((r) => {
          const sb = ws.find((x) => x.userId === r.userId);
          if (!sb) return `<tr class="is-missing"><td>${esc(r.user.name)}<br><small class="muted">${esc(r.user.studentId || "")}</small></td><td colspan="5" class="muted">미제출</td></tr>`;
          const rec = recOf(sb), d = dataOf(rec);
          const sc = rec ? AI.clampScore(d.score) : null;
          return `<tr data-sid="${esc(sb.id)}">
            <td>${esc(r.user.name)}<br><small class="muted">${esc(r.user.studentId || "")}</small></td>
            <td><small>${Sched.fmtDateTime(new Date(sb.submittedAt))}</small>${sb.late ? ' <span class="badge badge-pink">지각</span>' : ""}<br><small class="muted">점검 ${check(sb)}${(sb.version || 1) > 1 ? ` · ${sb.version}차 제출` : ""}</small></td>
            <td class="grade-work">${sb.answer ? `<p class="pre sub-answer">${esc(sb.answer)}</p><small class="muted">${sb.answer.length}자</small>` : ""}${sb.files.map((fl, i) => `<button type="button" class="link-btn" data-file="${esc(sb.id)}" data-i="${i}">${esc(fl.name)}</button>`).join("<br>")}${sb.note ? `<p class="muted" style="margin:4px 0 0;font-size:.82rem">남긴 말: ${esc(sb.note)}</p>` : ""}</td>
            <td>${rec ? `<select class="g-score" aria-label="${esc(r.user.name)} 점수">${[3, 2, 1, 0].map((n) => `<option value="${n}" ${n === sc ? "selected" : ""}>${n}점</option>`).join("")}</select>` : `<span class="muted">-</span>`}
              ${rec ? `<br><span class="badge ${rec.status === "published" ? "badge-ok" : "badge-gray"}">${rec.status === "published" ? "공개됨" : "초안"}</span>${rec.final ? ' <span class="badge badge-gray">수정됨</span>' : ""}${stale(rec, sb) ? ' <span class="badge badge-pink">재제출 · 다시 채점 필요</span>' : ""}${rec.engine === "demo" ? ' <span class="badge badge-gray">데모</span>' : ""}` : ""}</td>
            <td>${rec ? `<textarea class="g-fb" rows="4" aria-label="${esc(r.user.name)} 피드백">${esc(d.feedback || "")}</textarea>${d.summary ? `<p class="muted" style="font-size:.8rem;margin:4px 0 0">AI 근거: ${esc(d.summary)}</p>` : ""}` : `<span class="muted">아직 채점하지 않았습니다.</span>`}</td>
            <td class="row-actions">
              <button type="button" class="btn ${rec ? "btn-ghost" : "btn-primary"} btn-sm" data-grade="${esc(sb.id)}">${rec ? "다시 채점" : "AI 채점"}</button>
              ${rec ? `<button type="button" class="btn btn-ghost btn-sm" data-save="${esc(rec.id)}">저장</button>
              <button type="button" class="btn btn-sm ${rec.status === "published" ? "btn-ghost" : "btn-primary"}" data-pub="${esc(rec.id)}" data-to="${rec.status === "published" ? "draft" : "published"}">${rec.status === "published" ? "공개 취소" : "공개"}</button>
              <button type="button" class="link-btn" data-detail="${esc(rec.id)}">상세</button>` : ""}
            </td></tr>`;
        }).join("")}</tbody></table></div>` : `<p class="muted">승인된 수강생이 없습니다.</p>`}`;

    const prog = sp.querySelector("#g-prog");
    sp.querySelector("#gw").onchange = (e) => { gradeWeek = Number(e.target.value); renderCourse(); };
    sp.querySelector("#g-guide-save").onclick = async () => {
      c.assignGrade = { ...(c.assignGrade || {}), guide: sp.querySelector("#g-guide").value.trim() };
      await persist("채점 지침을 저장했습니다.");
    };
    const curGuide = () => sp.querySelector("#g-guide").value.trim();
    const gradeOne = (sb) => AI.gradeSubmission(c, sb, { guide: curGuide(), serverCall });
    sp.querySelectorAll("[data-grade]").forEach((b) => (b.onclick = async () => {
      const sb = ws.find((x) => x.id === b.dataset.grade);
      const rec = recOf(sb);
      if (rec && rec.status === "published" && !(await ask("이미 공개한 채점입니다. 다시 채점하면 새 초안으로 바뀌고 학생 화면에서는 다시 공개할 때까지 사라집니다. 계속할까요?"))) return;
      b.disabled = true; b.textContent = "채점 중…";
      try { await gradeOne(sb); UI.toast("AI 채점을 마쳤습니다. 확인 후 공개하세요."); }
      catch (e) { UI.toast(e.message || "채점 실패"); }
      renderCourse();
    }));
    sp.querySelector("#g-all").onclick = async (e) => {
      const todo = ws.filter((sb) => { const r = recOf(sb); return !r || stale(r, sb); });
      if (!todo.length) return UI.toast("모든 제출물이 채점되어 있습니다. 개별 ‘다시 채점’을 사용하세요.");
      if (!(await ask(`${w.week}주차 제출물 ${todo.length}건을 AI로 채점할까요?\n(Claude 키가 등록되어 있으면 제출물마다 1번씩 호출합니다)`))) return;
      e.target.disabled = true;
      let ok = 0;
      for (const sb of todo) {
        prog.textContent = `채점 중… ${ok + 1}/${todo.length}`;
        try { await gradeOne(sb); ok++; }
        catch (err) { UI.toast(`${ok}건 채점 후 중단: ${err.message}`); break; }
      }
      UI.toast(`${ok}건 채점했습니다. 점수 · 피드백을 확인한 뒤 공개하세요.`);
      renderCourse();
    };
    const rowEdit = (recId) => {
      const tr = sp.querySelector(`[data-save="${recId}"]`).closest("tr");
      const rec = recs.find((x) => x.id === recId);
      return { ...dataOf(rec), score: Number(tr.querySelector(".g-score").value), feedback: tr.querySelector(".g-fb").value.trim() };
    };
    sp.querySelectorAll("[data-save]").forEach((b) => (b.onclick = async () => {
      await DB.reviewAI(b.dataset.save, { final: rowEdit(b.dataset.save) });
      UI.toast("점수 · 피드백을 저장했습니다.");
      renderCourse();
    }));
    sp.querySelectorAll("[data-pub]").forEach((b) => (b.onclick = async () => {
      const to = b.dataset.to;
      await DB.reviewAI(b.dataset.pub, to === "published" ? { final: rowEdit(b.dataset.pub), status: "published" } : { status: "draft" });
      UI.toast(to === "published" ? "학생에게 공개했습니다." : "공개를 취소했습니다.");
      renderCourse();
    }));
    sp.querySelector("#g-pub").onclick = async () => {
      const list = ws.map(recOf).filter((r) => r && r.status !== "published");
      if (!list.length) return UI.toast("공개할 채점 결과가 없습니다.");
      if (!(await ask(`${w.week}주차 채점 결과 ${list.length}건을 학생에게 공개할까요?\n(화면에서 고친 점수 · 피드백도 함께 저장됩니다)`))) return;
      for (const r of list) await DB.reviewAI(r.id, { final: sp.querySelector(`[data-save="${r.id}"]`) ? rowEdit(r.id) : undefined, status: "published" });
      UI.toast(`${list.length}건을 공개했습니다.`);
      renderCourse();
    };
    sp.querySelectorAll("[data-detail]").forEach((b) => (b.onclick = () => {
      const r = recs.find((x) => x.id === b.dataset.detail);
      Engage.modal({ title: "AI 채점 상세", wide: true, body: AI.card(r, { admin: true }), actions: [{ label: "닫기", primary: true }] });
    }));
    sp.querySelectorAll("[data-file]").forEach((b) => (b.onclick = async () => {
      const sb = ws.find((x) => x.id === b.dataset.file);
      const f = sb.files[Number(b.dataset.i)];
      const url = await DB.fileUrl(f);
      if (!url) return UI.toast("파일을 찾을 수 없습니다. (로컬 모드에서는 제출한 브라우저에만 저장됨)");
      const el = document.createElement("a");
      el.href = url; el.download = f.name; el.target = "_blank"; el.rel = "noopener";
      document.body.appendChild(el); el.click(); el.remove();
    }));
  }

  /* 교과목별 엑셀 내보내기: 수강생 · 신청 내역 · 출석부 · 과제 · 글쓰기 · 토론 · AI 평가 (이 과목 데이터만) */
  async function exportCourse(c) {
    const [all, att, subs, posts, writings, aiRecs] = await Promise.all([
      DB.roster(c.id), DB.attendanceAll(c.id), DB.submissionsAll(c.id),
      DB.listPosts(c.id).catch(() => []), DB.writingsAll(c.id).catch(() => []), DB.listAI(c.id).catch(() => [])
    ]);
    const roster = all.filter((r) => r.status === "approved");
    const name = (uid) => ((all.find((r) => r.userId === uid) || {}).user || {}).name || "";
    const sid = (uid) => ((all.find((r) => r.userId === uid) || {}).user || {}).studentId || "";
    const weeks = Sched.buildWeeks(c);
    const sessions = weeks.flatMap((w) => w.sessions).filter((s) => !s.cancelled);
    const aw = weeks.filter((w) => w.assignment);
    const now = new Date();
    const stLabel = { pending: "대기", approved: "승인", rejected: "반려" };
    const day = (iso) => (iso ? new Date(iso).toLocaleString("ko-KR") : "");
    const sheets = [
      { name: "수강생", rows: [["이름", "학번", "학과", "학년", "이메일", "연락처", "신청일", "출석", "지각", "결석", "출석률(%)", "과제 제출"]].concat(roster.map((r) => {
        const mine = att.filter((a) => a.userId === r.userId);
        const held = sessions.filter((s) => s.end < now && s.end >= new Date(r.createdAt));
        const ok = mine.filter((a) => a.status === "출석").length, late = mine.filter((a) => a.status === "지각").length;
        const absent = held.filter((s) => !mine.some((a) => a.date === s.date && a.status !== "결석")).length;
        return [r.user.name, r.user.studentId || "", r.user.dept, r.user.year, r.user.email, r.user.phone, String(r.createdAt).slice(0, 10), ok, late, absent, held.length ? Math.round(((ok + late) / held.length) * 100) : "", subs.filter((s) => s.userId === r.userId).length];
      })) },
      { name: "신청 내역", rows: [["상태", "이름", "학번", "학과", "학년", "이메일", "신청일", "처리일", "신청 동기"]].concat(all.map((r) => [stLabel[r.status] || r.status, r.user.name, r.user.studentId || "", r.user.dept, r.user.year, r.user.email, day(r.createdAt), day(r.decidedAt), r.motivation])) },
      { name: "출석부", rows: [["이름", "학번", ...sessions.map((s) => `${s.week}주 ${s.date}`)]].concat(roster.map((r) => [r.user.name, r.user.studentId || "", ...sessions.map((s) => {
        const a = att.find((x) => x.userId === r.userId && x.date === s.date);
        return a ? a.status : s.end < now && s.end >= new Date(r.createdAt) ? "결석" : "";
      })])) },
      { name: "과제 제출", rows: [["주차", "과제", "이름", "학번", "제출 시각", "지각", "자가 점검 충족", "파일", "남긴 말", "제출 횟수"]].concat(aw.flatMap((w) => roster.map((r) => {
        const s = subs.find((x) => x.userId === r.userId && x.week === w.week);
        return [w.week, w.assignment.title, r.user.name, r.user.studentId || "", s ? day(s.submittedAt) : "미제출", s && s.late ? "지각" : "", s ? `${s.checks.length}/${w.assignment.checklist.length}` : "", s ? [s.answer, s.files.map((f) => f.name).join(", ")].filter(Boolean).join(" / ") : "", s ? s.note : "", s ? s.version || 1 : ""];
      }))) },
      { name: "글쓰기", rows: [["과제", "이름", "학번", "제목", "글자 수", "제출 시각", "피드백 상태", "본문"]].concat(writings.map((w) => {
        const p = Store.ai(c).prompts.find((x) => x.id === w.promptId);
        const fb = aiRecs.find((r) => r.kind === "writing_feedback" && r.targetId === w.id);
        return [p ? p.title : w.promptId, w.author || name(w.userId), sid(w.userId), w.title, w.body.length, day(w.submittedAt), fb ? (fb.status === "published" ? "공개" : "초안") : "없음", w.body];
      })) },
      { name: "토론 · 질의응답", rows: [["게시판", "구분", "작성자", "학번", "제목", "내용", "작성 시각"]].concat(posts.map((p) => [p.kind === "qna" ? "질의응답" : "토론", p.parentId ? (p.kind === "qna" ? "답변" : "댓글") : (p.kind === "qna" ? "질문" : "원글"), p.author || name(p.userId), sid(p.userId), p.title, p.body, day(p.createdAt)])) },
      { name: "AI 평가", rows: [["종류", "대상", "상태", "점수(100)", "기준별 점수", "의견", "자료 범위", "엔진", "생성 시각"]].concat(aiRecs.filter((r) => r.kind === "discussion_eval" || r.kind === "writing_feedback").map((r) => {
        const d = r.final || r.draft || {};
        return [AI.KIND[r.kind] || r.kind, name(r.targetUserId), r.status === "published" ? "공개" : "초안", d.total != null ? d.total : "", (d.scores || []).map((x) => `${x.criterion} ${x.score}/5`).join(", "), d.comment || d.summary || "", (r.scope || {}).label || "", r.engine === "demo" ? "데모" : `Claude ${r.model || ""}`, day(r.createdAt)];
      })) }
    ];
    XLSX.download(`${c.id}_${(c.title || "교과목").replace(/[\\/:*?"<>|]/g, "")}_${Sched.ymd(new Date())}.xlsx`, sheets);
    UI.toast("엑셀 파일을 내려받았습니다. (이 과목 데이터만 포함)");
  }

  // ---------- AI 설정 ----------
  function subAI(sp, c) {
    const a = Store.ai(c);
    const rubricText = a.rubric.map((r) => `${r.name} | ${r.weight} | ${r.desc || ""}`).join("\n");
    const promptText = a.prompts.map((p) => `${p.title} | ${p.minChars || ""} | ${p.due || ""} | ${p.desc || ""}`).join("\n");
    sp.innerHTML = `
      <form id="af" class="form-grid">
        <div class="field full card card-sm" style="box-shadow:none;background:var(--violet-100)">
          <label class="switch"><input type="checkbox" name="enabled" ${a.enabled ? "checked" : ""}><span class="track"></span><span>이 교과목에 AI 학습 지원 사용</span></label>
          <p class="muted" style="margin:6px 0 0;font-size:.86rem"><code>python server.py</code> 로 실행하고 ‘Claude 분석’ 메뉴에서 키를 등록하면 Claude 로 분석합니다. 키가 없으면 <b>규칙 기반 데모 분석기</b>로 동작합니다.</p>
        </div>
        <div class="field"><label class="check"><input type="checkbox" name="discussion" ${a.discussion ? "checked" : ""}> <span>토론 게시판 AI 분석 (주제 분류 · 쟁점 요약 · 기준별 평가)</span></label></div>
        <div class="field"><label class="check"><input type="checkbox" name="writing" ${a.writing ? "checked" : ""}> <span>글쓰기 제출 + AI 피드백</span></label></div>
        <div class="field"><label class="check"><input type="checkbox" name="papers" ${a.papers ? "checked" : ""}> <span>논문 검색 · 인사이트</span></label></div>
        <div class="full form-section"><h3>평가 기준 (루브릭)</h3><p class="muted" style="margin:0;font-size:.86rem">한 줄에 하나: <code>기준명 | 가중치(%) | 설명</code> — 가중치 합계 100 권장. 토론 평가와 글쓰기 피드백에 함께 쓰입니다.</p></div>
        ${field("rubric", "평가 기준", rubricText, { area: true, full: true, rows: 5 })}
        <p class="full muted" id="w-sum" style="margin:-6px 0 0;font-size:.86rem"></p>
        <div class="full form-section"><h3>글쓰기 과제</h3><p class="muted" style="margin:0;font-size:.86rem">한 줄에 하나: <code>제목 | 권장 글자 수 | 마감(YYYY-MM-DD) | 안내문</code> — 비우면 ‘자유 글쓰기’ 하나만 표시됩니다.</p></div>
        ${field("prompts", "글쓰기 과제", promptText, { area: true, full: true, rows: 4 })}
        <div class="form-actions full"><button class="btn btn-primary" type="submit">저장</button></div>
      </form>`;
    const f = sp.querySelector("#af");
    const parseRubric = () => lines(f.rubric.value).map((l) => { const [name, w, desc] = cols(l, 3); return { name, weight: Number(w) || 0, desc }; }).filter((r) => r.name);
    const sum = () => { const t = parseRubric().reduce((x, r) => x + r.weight, 0); sp.querySelector("#w-sum").textContent = `가중치 합계: ${t}${t === 100 ? " ✓" : " (100 권장)"}`; };
    f.rubric.addEventListener("input", sum); sum();
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const rubric = parseRubric();
      if (!rubric.length) return UI.toast("평가 기준을 1개 이상 입력해 주세요.");
      const old = Store.ai(c).prompts;
      const prompts = lines(f.prompts.value).map((l, i) => {
        const [title, min, due, desc] = cols(l, 4);
        const keep = old.find((p) => p.title === title);
        return { id: keep ? keep.id : `w${Date.now().toString(36)}${i}`, title, minChars: Number(min) || 0, due, desc };
      }).filter((p) => p.title);
      const bad = prompts.find((p) => p.due && !/^\d{4}-\d{2}-\d{2}/.test(p.due));
      if (bad) return UI.toast(`마감 형식 오류: ${bad.title}`);
      c.ai = { enabled: f.enabled.checked, discussion: f.discussion.checked, writing: f.writing.checked, papers: f.papers.checked, rubric, prompts };
      await persist(c.ai.enabled ? "AI 학습 지원 설정을 저장했습니다." : "저장했습니다. (AI 학습 지원 꺼짐)");
      renderCourse();
    });
  }

  // ---------- AI 검토 (실행 → 초안 검토 · 수정 → 공개) ----------
  async function subReview(sp, c) {
    const a = Store.ai(c);
    if (!a.enabled) {
      sp.innerHTML = `<div class="card card-sm"><p class="muted" style="margin:0">이 교과목은 AI 학습 지원이 꺼져 있습니다. ‘AI 설정’ 탭에서 켜 주세요.</p></div>`;
      return;
    }
    const [posts, recs, all, writings] = await Promise.all([DB.listPosts(c.id, "discussion"), DB.listAI(c.id), DB.roster(c.id), DB.writingsAll(c.id)]);
    const students = all.filter((r) => r.status === "approved").map((r) => ({ id: r.userId, name: r.user.name }));
    const sorted = [...recs].sort((x, y) => (x.status === "draft" ? 0 : 1) - (y.status === "draft" ? 0 : 1) || String(y.createdAt).localeCompare(String(x.createdAt)));
    const filter = sp.dataset.filter || "all";
    const shown = sorted.filter((r) => filter === "all" || (filter === "draft" ? r.status === "draft" : r.kind === filter));
    const nameOf = (uid) => (students.find((s) => s.id === uid) || {}).name || "";
    sp.innerHTML = `
      <div class="card card-sm" style="box-shadow:none;background:var(--pink-50)">
        <h3 style="margin-top:0">토론 분석 실행</h3>
        <p class="muted" style="margin:0 0 10px;font-size:.88rem">현재 토론 글 ${posts.length}건 (원글 ${posts.filter((p) => !p.parentId).length} · 댓글 ${posts.filter((p) => p.parentId).length}) · 수강생 ${students.length}명. 결과는 <b>초안</b>으로 저장되며, 검토 · 수정 후 [공개]해야 학생에게 보입니다.</p>
        <div class="row-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-run="discussion_topics" ${a.discussion ? "" : "disabled"}>주제 자동 분류</button>
          <button type="button" class="btn btn-ghost btn-sm" data-run="discussion_summary" ${a.discussion ? "" : "disabled"}>쟁점 요약</button>
          <button type="button" class="btn btn-ghost btn-sm" data-run="discussion_eval" ${a.discussion ? "" : "disabled"}>평가 기준별 분석 (학생별)</button>
        </div>
        ${writings.length ? `<p class="muted" style="margin:12px 0 0;font-size:.88rem">글쓰기 제출 ${writings.length}편 — 피드백이 없는 글: ${writings.filter((w) => !recs.some((r) => r.targetId === w.id)).length}편 <button type="button" class="btn btn-ghost btn-sm" id="run-wf">빠진 피드백 생성</button></p>` : ""}
      </div>
      <div class="sub-filter" role="group" aria-label="결과 필터">
        ${[["all", `전체 ${recs.length}`], ["draft", `검토 대기 ${recs.filter((r) => r.status === "draft").length}`], ["discussion_topics", "주제 분류"], ["discussion_summary", "쟁점 요약"], ["discussion_eval", "학생별 평가"], ["writing_feedback", "글쓰기 피드백"]]
          .map(([k, l]) => `<button type="button" data-f="${k}" aria-pressed="${filter === k}">${l}</button>`).join("")}
      </div>
      <div id="ai-list">${shown.length ? shown.map((r) => AI.card(r, {
        posts, admin: true,
        actions: `<div class="ai-actions">
          ${r.targetUserId ? `<span class="muted">대상: <b>${esc(nameOf(r.targetUserId) || (r.draft || {}).name || "")}</b></span>` : ""}
          ${r.kind === "writing_feedback" ? `<button type="button" class="btn btn-ghost btn-sm" data-wr="${esc(r.targetId)}">원문 보기</button>` : ""}
          ${AI.PRIVATE.includes(r.kind) ? `<span class="muted">교수자 전용 · 관리자 ‘Claude 분석’ 탭에서 실행</span>` : `<button type="button" class="btn btn-ghost btn-sm" data-edit="${esc(r.id)}">검토 · 수정</button>`}
          ${AI.PRIVATE.includes(r.kind) ? "" : r.status === "published" ? `<button type="button" class="btn btn-ghost btn-sm" data-pub="${esc(r.id)}" data-to="draft">공개 취소</button>` : `<button type="button" class="btn btn-primary btn-sm" data-pub="${esc(r.id)}" data-to="published">공개</button>`}
          <button type="button" class="btn btn-danger btn-sm" data-rm="${esc(r.id)}">삭제</button>
        </div>`
      })).join("") : `<p class="muted">표시할 AI 결과가 없습니다.</p>`}</div>`;

    sp.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => { sp.dataset.filter = b.dataset.f; subReview(sp, c); }));
    sp.querySelectorAll("[data-run]").forEach((b) => (b.onclick = async () => {
      if (!posts.length) return UI.toast("분석할 토론 글이 없습니다.");
      const label = b.textContent;
      b.disabled = true; b.textContent = "분석 중…";
      try { await AI.analyzeDiscussion(c, b.dataset.run, posts, students); UI.toast("분석 초안이 저장되었습니다. 검토 후 공개하세요."); sp.dataset.filter = "draft"; }
      catch (e) { UI.toast(e.message); }
      b.disabled = false; b.textContent = label;
      subReview(sp, c);
    }));
    const wf = sp.querySelector("#run-wf");
    if (wf) wf.onclick = async () => {
      wf.disabled = true; wf.textContent = "생성 중…";
      for (const w of writings.filter((x) => !recs.some((r) => r.targetId === x.id))) {
        try { await AI.writingFeedback(c, w); } catch (e) { UI.toast(e.message); break; }
      }
      subReview(sp, c);
    };
    sp.querySelectorAll("[data-pub]").forEach((b) => (b.onclick = async () => {
      await DB.reviewAI(b.dataset.pub, { status: b.dataset.to });
      UI.toast(b.dataset.to === "published" ? "학생에게 공개했습니다." : "공개를 취소했습니다.");
      subReview(sp, c);
    }));
    sp.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = async () => {
      if (!(await ask("이 AI 결과를 삭제할까요?"))) return;
      await DB.deleteAI(b.dataset.rm);
      subReview(sp, c);
    }));
    sp.querySelectorAll("[data-wr]").forEach((b) => (b.onclick = () => {
      const w = writings.find((x) => x.id === b.dataset.wr);
      if (!w) return UI.toast("원문을 찾을 수 없습니다.");
      Engage.modal({ title: `${esc(w.author || "")} · ${esc(w.title || "(제목 없음)")}`, wide: true, body: `<p class="muted">${w.body.length}자 · ${new Date(w.submittedAt).toLocaleString("ko-KR")}</p><div class="pre">${esc(w.body)}</div>`, actions: [{ label: "닫기", primary: true }] });
    }));
    sp.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => editAI(recs.find((r) => r.id === b.dataset.edit), () => subReview(sp, c))));
  }

  /* 교수자 검토 · 수정 폼: 종류별로 편집 가능한 항목만 노출, 원본 초안(draft)은 보존 */
  function editAI(r, done) {
    const d = JSON.parse(JSON.stringify(r.final || r.draft || {}));
    const ta = (name, label, val, rows = 3) => `<div class="field"><label for="e-${name}">${label}</label><textarea id="e-${name}" rows="${rows}">${esc(val || "")}</textarea></div>`;
    const scoreRows = (scores) => `<table class="tbl"><thead><tr><th>기준</th><th>점수(1~5)</th><th>근거</th></tr></thead><tbody>${(scores || []).map((x, i) => `<tr><td>${esc(x.criterion)}</td><td><input type="number" min="1" max="5" data-score="${i}" value="${esc(x.score)}" style="width:70px"></td><td><input data-reason="${i}" value="${esc(x.reason || "")}" style="width:100%"></td></tr>`).join("")}</tbody></table>`;
    let body = "";
    if (r.kind === "discussion_topics") body = ta("topics", "주제 (한 줄에: 주제명 | 설명 | 키워드1, 키워드2)", (d.topics || []).map((t) => `${t.name} | ${t.description || ""} | ${(t.keywords || []).join(", ")}`).join("\n"), 8);
    else if (r.kind === "discussion_summary") body = ta("summary", "전체 요약", d.summary, 4) + ta("issues", "쟁점 (쟁점 제목 줄 다음에 '- 입장' 줄들, 쟁점 사이 빈 줄)", (d.issues || []).map((i) => [i.title, ...(i.positions || []).map((p) => "- " + p)].join("\n")).join("\n\n"), 10);
    else if (r.kind === "discussion_eval") body = scoreRows(d.scores) + ta("comment", "종합 의견", d.comment, 3);
    else if (r.kind === "writing_feedback") body = ta("summary", "총평", d.summary, 3) + ta("strengths", "잘한 점 (한 줄에 하나)", (d.strengths || []).join("\n"), 4) + ta("improvements", "고쳐 볼 점 (한 줄에 하나)", (d.improvements || []).join("\n"), 4) + scoreRows(d.scores) + ta("comment", "교수자 의견 (선택)", d.comment, 2);
    const m = Engage.modal({
      title: `${AI.KIND[r.kind] || r.kind} 검토 · 수정`,
      wide: true,
      body: `<p class="muted" style="margin-top:0">${r.final ? "교수자 수정본을 편집 중입니다. (AI 원본 초안은 보존됨)" : "AI 초안을 수정하면 수정본이 학생에게 표시됩니다."}</p>${body}${AI.scopeNote(r.scope, r)}`,
      actions: [
        { label: "취소" },
        r.final ? { label: "AI 원본으로 되돌리기", onClick: () => { DB.reviewAI(r.id, { final: null }).then(() => { UI.toast("AI 원본으로 되돌렸습니다."); done(); }); } } : null,
        { label: "저장", onClick: () => { save("keep"); return false; } },
        { label: "저장하고 공개", primary: true, onClick: () => { save("published"); return false; } }
      ].filter(Boolean)
    });
    const el = m.el;
    const val = (n) => (el.querySelector(`#e-${n}`) || {}).value || "";
    const ls = (n) => lines(val(n));
    async function save(to) {
      const out = { ...d };
      if (r.kind === "discussion_topics") out.topics = ls("topics").map((l) => { const [name, description, kw] = cols(l, 3); const old = (d.topics || []).find((t) => t.name === name) || {}; return { ...old, name, description, keywords: kw.split(",").map((x) => x.trim()).filter(Boolean) }; });
      if (r.kind === "discussion_summary") { out.summary = val("summary").trim(); out.issues = val("issues").split(/\n\s*\n/).map((b) => lines(b)).filter((b) => b.length).map((b) => { const old = (d.issues || []).find((i) => i.title === b[0]) || {}; return { ...old, title: b[0], positions: b.slice(1).map((x) => x.replace(/^-\s*/, "")) }; }); }
      if (r.kind === "writing_feedback") { out.summary = val("summary").trim(); out.strengths = ls("strengths"); out.improvements = ls("improvements"); }
      if (out.scores) {
        out.scores = out.scores.map((x, i) => ({ ...x, score: Math.max(1, Math.min(5, Number((el.querySelector(`[data-score="${i}"]`) || {}).value) || x.score)), reason: (el.querySelector(`[data-reason="${i}"]`) || {}).value || "" }));
        if (r.kind === "discussion_eval") {
          const rub = Store.ai(Store.findCourse(cfg, r.courseId)).rubric;
          out.total = Math.round(out.scores.reduce((t, x) => t + (x.score / 5) * (Number((rub.find((q) => q.name === x.criterion) || {}).weight) || 0), 0));
        }
      }
      if (el.querySelector("#e-comment")) out.comment = val("comment").trim();
      try {
        await DB.reviewAI(r.id, { final: out, status: to === "published" ? "published" : undefined });
        m.close();
        UI.toast(to === "published" ? "수정본을 저장하고 공개했습니다." : "수정본을 저장했습니다.");
        done();
      } catch (e) { UI.toast(e.message); }
    }
  }

  // ---------- 공개 콘텐츠 설정 파일 저장 · 불러오기 ----------
  function renderDeploy() {
    panel.innerHTML = `
      <h2 style="font-size:1.3rem"><span class="t-emo" aria-hidden="true">💾</span>공개 콘텐츠 설정 파일 저장 · 불러오기</h2>
      <p class="muted">교수자 소개와 교과목 공개 콘텐츠(소개 · 운영 · 주차 · 공지 · 투표 · AI 설정)를 하나의 파일로 저장하거나 불러옵니다. <b>수강생 개인정보 · 제출물은 포함되지 않습니다.</b> (학생 데이터는 과목별 ‘명단 · 출석 · 과제’ 탭의 엑셀 내보내기 사용)</p>
      <ol>
        <li><b>config.js 내보내기</b>로 파일을 내려받습니다.</li>
        <li>사이트 폴더의 <code>js/config.js</code>를 내려받은 파일로 교체해 배포합니다.</li>
        <li>교체 후 <b>브라우저 저장본 초기화</b>를 누르면 배포된 설정과 동일하게 보입니다.</li>
      </ol>
      <div class="form-actions" style="justify-content:flex-start">
        <button class="btn btn-primary" id="exp-json" type="button">JSON 저장</button>
        <label class="btn btn-ghost">JSON 불러오기<input type="file" accept="application/json,.json" id="imp" hidden></label>
        <button class="btn btn-ghost" id="exp-js" type="button">config.js 내보내기</button>
        <button class="btn btn-danger" id="reset" type="button">브라우저 저장본 초기화</button>
      </div>`;

    const download = (name, text, type) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text], { type }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    panel.querySelector("#exp-js").addEventListener("click", () => {
      const body = `/*\n * 공통 설정 파일 — 관리자 화면에서 ${new Date().toLocaleString("ko-KR")} 에 내보냄\n * courses[].visible 이 true 인 과목만 교수자 홈에 표시됩니다.\n */\nwindow.SITE_CONFIG = ${JSON.stringify(cfg, null, 2)};\n`;
      download("config.js", body, "text/javascript");
    });
    panel.querySelector("#exp-json").addEventListener("click", () =>
      download(`platform-config-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(cfg, null, 2), "application/json")
    );
    panel.querySelector("#imp").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const r = new FileReader();
      r.onload = async () => {
        let data;
        try {
          data = JSON.parse(r.result);
          if (!data.profile || !Array.isArray(data.courses)) throw new Error("형식 오류");
          if (data.courses.some((x) => !x || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(String(x.id || "")))) throw new Error("과목 ID 형식 오류");
        } catch (err) {
          UI.toast(`올바른 설정 파일이 아닙니다. (${err.message})`);
          return;
        }
        const removed = (cfg.courses || []).filter((x) => !data.courses.some((y) => y.id === x.id));
        if (!(await ask(`설정 파일의 교수자 정보와 교과목 ${data.courses.length}개로 바꿀까요?${removed.length ? `\n※ 파일에 없는 교과목 ${removed.length}개(${removed.map((x) => x.title || x.id).join(", ")})는 삭제됩니다.` : ""}`))) return;
        cfg = { ...cfg, ...data };
        if (await persist("설정 파일을 불러왔습니다.")) open("profile");
      };
      r.readAsText(file);
    });
    const reset = panel.querySelector("#reset");
    if (reset)
      reset.addEventListener("click", async () => {
        if (!(await ask(DB.mode === "server" ? "서버에 저장된 설정을 지우고 js/config.js 기본값으로 되돌릴까요? (모든 방문자에게 반영됩니다)" : "이 브라우저에 저장된 수정 내용을 모두 지우고 js/config.js 기본값으로 되돌릴까요?"))) return;
        try { await Store.reset(); } catch (e) { UI.toast(e.message, "error"); return; }
        cfg = DB.mode === "server" ? Store.merge(null) : Store.loadLocal();
        UI.renderHeader(cfg, "admin");
        renderCourseList();
        renderSaveState();
        UI.toast("기본 설정으로 되돌렸습니다.");
      });
  }

  // ---------- 회원 관리 (가입 승인 · 수정 · 삭제) ----------
  let memberFilter = "pending";
  async function renderMembers() {
    panel.innerHTML = `<h2 style="font-size:1.3rem"><span class="t-emo" aria-hidden="true">👥</span>회원 관리</h2><p class="muted">불러오는 중…</p>`;
    let all;
    try { all = await DB.listMembers(); }
    catch (e) { panel.innerHTML = `<h2 style="font-size:1.3rem"><span class="t-emo" aria-hidden="true">👥</span>회원 관리</h2><p class="err">${esc(e.message)}</p>`; return; }
    updateMemberBadge(all);
    const cnt = (s) => all.filter((m) => m.status === s).length;
    if (memberFilter !== "all" && !cnt(memberFilter) && cnt("pending") === 0 && memberFilter === "pending") memberFilter = "all";
    const list = memberFilter === "all" ? all : all.filter((m) => m.status === memberFilter);
    const titleOf = (id) => { const c = Store.findCourse(cfg, id); return c ? c.title : id; };
    const when = (iso) => { if (!iso) return ""; const d = new Date(iso); const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
    const approveCell = (m) => m.status === "approved"
      ? `<span class="st st-ok">승인됨</span> <button type="button" class="link-btn" data-st="pending" data-u="${esc(m.id)}">승인 취소</button>`
      : `<button type="button" class="btn btn-primary btn-sm" data-st="approved" data-u="${esc(m.id)}">승인</button>${m.status === "pending" ? ` <button type="button" class="btn btn-ghost btn-sm" data-st="rejected" data-u="${esc(m.id)}">거절</button>` : ` <span class="st st-absent">거절됨</span>`}`;
    panel.innerHTML = `
      <h2 style="font-size:1.3rem"><span class="t-emo" aria-hidden="true">👥</span>회원 관리</h2>
      <p class="muted" style="font-size:.9rem">회원가입한 계정은 <b>승인</b>해야 로그인할 수 있습니다. 승인하면 가입할 때 고른 수강 교과목에 자동으로 등록됩니다(정원이 찬 과목은 ‘승인 대기’로 등록).</p>
      <div class="sub-filter" role="group" aria-label="상태별 보기">
        ${[["pending", `승인 대기 ${cnt("pending")}`], ["approved", `승인 ${cnt("approved")}`], ["rejected", `거절 ${cnt("rejected")}`], ["all", `전체 ${all.length}`]]
          .map(([k, l]) => `<button type="button" data-f="${k}" aria-pressed="${memberFilter === k}">${l}</button>`).join("")}
      </div>
      ${list.length ? `<div class="table-wrap"><table class="tbl tbl-members">
        <thead><tr><th>일시</th><th>성명</th><th>대학</th><th>학과</th><th>학번</th><th>휴대폰</th><th>이메일</th><th>수강 교과목</th><th>승인</th><th>수정</th><th>삭제</th></tr></thead>
        <tbody>${list.map((m) => `<tr>
          <td>${esc(when(m.createdAt))}</td>
          <td><b>${esc(m.name)}</b></td>
          <td>${esc(m.univ || "")}</td>
          <td>${esc(m.dept || "")}</td>
          <td>${esc(m.studentId || "")}</td>
          <td>${esc(m.phone || "")}</td>
          <td>${esc(m.email || "")}</td>
          <td class="cell-clip" title="${esc((m.courses || []).map(titleOf).join(", "))}">${(m.courses || []).map((id) => `<span class="badge badge-violet">${esc(titleOf(id))}</span>`).join(" ") || '<span class="muted">-</span>'}</td>
          <td class="row-actions">${approveCell(m)}</td>
          <td><button type="button" class="btn btn-ghost btn-sm" data-edit="${esc(m.id)}">수정</button></td>
          <td><button type="button" class="btn btn-danger btn-sm" data-del="${esc(m.id)}">삭제</button></td>
        </tr>`).join("")}</tbody>
      </table></div>` : `<p class="muted">${memberFilter === "pending" ? "승인을 기다리는 회원이 없습니다." : "해당하는 회원이 없습니다."}</p>`}`;

    panel.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => { memberFilter = b.dataset.f; renderMembers(); }));
    panel.querySelectorAll("[data-st]").forEach((b) => (b.onclick = async () => {
      const m = all.find((x) => x.id === b.dataset.u);
      const st = b.dataset.st;
      if (st === "rejected" && !(await ask(`${m.name} 님의 가입을 거절할까요? 거절된 계정은 로그인할 수 없습니다.`))) return;
      if (st === "pending" && !(await ask(`${m.name} 님의 승인을 취소할까요? 다시 승인할 때까지 로그인할 수 없습니다.`))) return;
      try {
        const made = await DB.setMemberStatus(m.id, st);
        const n = Array.isArray(made) ? made.length : 0;
        UI.toast(st === "approved" ? `승인했습니다.${n ? ` 수강 교과목 ${n}개에 등록했습니다.` : ""}` : st === "rejected" ? "가입을 거절했습니다." : "승인을 취소했습니다.");
      } catch (e) { UI.toast(e.message); }
      renderMembers();
    }));
    panel.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => editMember(all.find((x) => x.id === b.dataset.edit))));
    panel.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
      const m = all.find((x) => x.id === b.dataset.del);
      if (!(await ask(`${m.name}(${m.studentId || m.email}) 회원을 삭제할까요?\n※ 이 회원의 수강 신청 · 출석 · 과제 제출 · 게시글 · 글쓰기 · AI 평가 기록이 모두 함께 삭제되며 되돌릴 수 없습니다.`))) return;
      try { await DB.deleteMember(m.id); UI.toast("회원을 삭제했습니다."); }
      catch (e) { UI.toast(e.message); }
      renderMembers();
    }));
  }

  function editMember(m) {
    const fld = (k, l, v, type = "text") => `<div class="field"><label for="m-${k}">${l}</label><input id="m-${k}" name="${k}" type="${type}" value="${esc(v || "")}"></div>`;
    Engage.modal({
      title: `회원 정보 수정 · ${esc(m.name)}`,
      body: `<form id="mf" class="form-grid">
        ${fld("name", "성명", m.name)}${fld("studentId", "학번", m.studentId)}
        ${fld("univ", "대학", m.univ)}${fld("dept", "학과", m.dept)}
        ${fld("phone", "휴대폰", m.phone, "tel")}${fld("email", "이메일", m.email, "email")}
        <p class="err full" id="mf-err"></p>
      </form>`,
      actions: [
        { label: "취소" },
        { label: "저장", primary: true, onClick: (close) => {
          const f = document.getElementById("mf");
          const v = (k) => String(f.elements[k].value).trim();
          const err = document.getElementById("mf-err");
          const bad = !v("name") ? "성명을 입력해 주세요."
            : v("studentId") && !/^\d{10}$/.test(v("studentId")) ? "학번은 숫자 10자리입니다."
            : !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v("email")) ? "이메일 형식이 올바르지 않습니다."
            : v("phone") && !/^01[016789]-?\d{3,4}-?\d{4}$/.test(v("phone")) ? "휴대폰 번호 형식을 확인해 주세요." : "";
          if (bad) { err.textContent = bad; return false; }
          DB.updateMember(m.id, { name: v("name"), studentId: v("studentId"), univ: v("univ"), dept: v("dept"), phone: v("phone"), email: v("email") })
            .then(() => { UI.toast("회원 정보를 수정했습니다."); close(); renderMembers(); })
            .catch((e) => (err.textContent = e.message));
          return false;
        } }
      ]
    });
  }

  function updateMemberBadge(all) {
    const n = all.filter((m) => m.status === "pending").length;
    const b = document.querySelector('.admin-tabs button[data-tab="members"]');
    if (b) b.innerHTML = `회원 관리${n ? ` <span class="badge badge-pink">${n}</span>` : ""}`;
  }

  // ---------- 관리자 로그인 ----------
  /* 관리자 비밀번호 확인
     코드에는 비밀번호 해시만 있음. server.py 로 실행 중이면 서버도 같은 비밀번호로 관리자 토큰을 발급 (API 키 · AI 호출용) */
  function gate() {
    document.querySelector(".admin-wrap").hidden = true;
    const box = document.createElement("div");
    box.className = "card admin-gate";
    box.innerHTML = `<h2 style="font-size:1.3rem;margin-top:0"><span class="t-emo" aria-hidden="true">🔐</span>관리자 모드</h2>
      <p class="muted">관리자 비밀번호를 입력하세요. <small>(${DB.mode === "server" ? "데이터는 서버 DB에 저장됩니다." : "데이터는 이 브라우저에 저장됩니다."})</small></p>
      <form id="gf" class="form-grid" style="grid-template-columns:1fr">
        <div class="field"><label for="g-pw">관리자 비밀번호</label><input id="g-pw" type="password" autocomplete="current-password" required></div>
        <p class="err" id="g-err" role="alert"></p>
        <div class="form-actions"><button class="btn btn-primary" type="submit">관리자 모드 열기</button></div>
      </form>`;
    document.querySelector(".admin-wrap").before(box);
    document.getElementById("save-state").textContent = "관리자 비밀번호가 필요합니다.";
    const pw = box.querySelector("#g-pw");
    pw.focus();
    box.querySelector("#gf").addEventListener("submit", async (e) => {
      e.preventDefault();
      const err = box.querySelector("#g-err");
      const btn = box.querySelector('button[type="submit"]');
      err.textContent = "";
      if (!pw.value) { err.textContent = "비밀번호를 입력해 주세요."; return; }
      btn.disabled = true;
      try {
        await DB.adminLogin(pw.value);
        box.remove();
        start();
      } catch (ex) { err.textContent = ex.message; pw.value = ""; pw.focus(); }
      btn.disabled = false;
    });
  }
  function start() {
    document.querySelector(".admin-wrap").hidden = false;
    const out = document.getElementById("admin-logout");
    out.hidden = false;
    out.onclick = async () => { await DB.adminLogout(); UI.toast("관리자 모드에서 로그아웃되었습니다."); setTimeout(() => location.replace("admin.html"), 500); };
    UI.renderHeader(cfg, "admin");
    renderSaveState();
    const firstTab = UI.qs("tab") === "members" ? "members" : "profile";
    open(firstTab);
    DB.listMembers().then(updateMemberBadge).catch(() => {});
    DB.live.on((m) => { if (m.type === "member" || m.type === "sync") { DB.listMembers().then(updateMemberBadge).catch(() => {}); if (view.tab === "members") renderMembers(); } });
  }

  if (DB.isAdmin()) start();
  else gate();
})();
