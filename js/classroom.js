/* 내 강의실: 과목별 공지 · 출석 · 과제 · 토론 · 글쓰기 · 자료 검색 · 참여 · 일정 · 내 제출
 * 수강 "승인"된 과목만 열리며, 본인 기록만 조회합니다.
 */
(async function () {
  const { esc } = UI;
  await DB.init();
  const cfg = await Store.load();
  const id = UI.qs("id");
  const root = document.getElementById("root");
  const user = DB.currentUser();

  UI.renderHeader(cfg, "classroom");
  UI.renderFooter(cfg);
  UI.initTopButton();

  if (!user) {
    location.replace(`login.html?next=${encodeURIComponent(location.pathname.split("/").pop() + location.search + location.hash)}`);
    return;
  }

  const wrap = (html) => (root.innerHTML = `<section class="section" style="padding-top:28px"><div class="container">${html}</div></section>`);
  const fmtWhen = (iso) => (iso ? new Date(iso).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" }) : "");

  // ---------- 과목 목록 ----------
  if (!id) {
    const enrs = await DB.myEnrollments();
    const items = enrs.map((e) => ({ e, c: Store.findCourse(cfg, e.courseId) })).filter((x) => x.c && x.e.status !== "rejected");
    const cards = [];
    for (const { e, c } of items) {
      let meta = `<div class="cc-meta">교수자 승인 대기 중</div>`;
      if (e.status === "approved") {
        const [subs, read] = await Promise.all([DB.mySubmissions(c.id), DB.readNotices(c.id)]);
        const due = Sched.buildWeeks(c).filter((w) => w.assignment && w.assignment.dueAt > new Date() && !subs.some((s) => s.week === w.week)).length;
        const unread = (c.notices || []).filter((n) => !read.includes(n.id)).length;
        meta = `<div class="cc-meta">새 공지 ${unread}건</div><div class="cc-meta">제출할 과제 ${due}건</div><span class="cc-more">강의실 입장 →</span>`;
      }
      cards.push(`<a class="card course-card" href="${e.status === "approved" ? `classroom.html?id=${encodeURIComponent(c.id)}` : `course.html?id=${encodeURIComponent(c.id)}`}">
        <div class="cc-top"><div class="cc-badges">${c.semester ? `<span class="badge badge-pink">${esc(c.semester)}</span>` : ""}${e.status === "pending" ? `<span class="badge badge-gray">승인 대기</span>` : ""}</div><h3>${esc(c.title)}</h3></div>
        <div class="cc-body">${meta}</div></a>`);
    }
    wrap(`
      <div class="card card-sm room-hello"><div><p class="muted" style="margin:0">내 강의실</p><h1 style="font-size:1.5rem;margin:0"><span class="t-emo" aria-hidden="true">👋</span>${esc(user.name)}님, 안녕하세요</h1></div><span class="badge badge-violet">${esc(user.studentId || user.email || "")}</span></div>
      <h2 class="section-title" style="margin-top:28px"><span class="t-emo" aria-hidden="true">📚</span>수강 중인 교과목</h2>
      ${cards.length ? `<div class="course-grid">${cards.join("")}</div>`
        : `<div class="card course-empty"><div class="ce-icon"></div><h3>수강 중인 교과목이 없습니다</h3><p class="muted">교과목 상세 페이지에서 수강 신청을 해 주세요.</p><a class="btn btn-primary" href="index.html#courses">개설 교과목 보기</a></div>`}`);
    UI.initReveal();
    return;
  }

  const c = Store.findCourse(cfg, id);
  if (!c) { wrap(`<div class="card course-empty"><h3>교과목을 찾을 수 없습니다</h3><a class="btn btn-primary" href="classroom.html">내 강의실</a></div>`); return; }
  const enr = await DB.enrollmentOf(c.id);
  if (!enr || enr.status !== "approved") {
    const pending = enr && enr.status === "pending";
    wrap(`<div class="card course-empty"><div class="ce-icon">${pending ? "" : ""}</div><h3>${pending ? "승인 대기 중입니다" : "수강생 전용 공간입니다"}</h3>
      <p class="muted">${esc(c.title)} ${pending ? "수강 신청이 접수되었습니다. 교수자가 승인하면 강의실이 열립니다." : "수강 신청 후 이용할 수 있습니다."}</p>
      <div class="course-cta" style="justify-content:center">${pending ? "" : `<a class="btn btn-primary" href="enroll.html?id=${encodeURIComponent(c.id)}">수강 신청</a>`}<a class="btn btn-ghost" href="course.html?id=${encodeURIComponent(c.id)}">교과목 소개</a></div></div>`);
    return;
  }

  document.title = `내 강의실 · ${c.title}`;
  const o = Store.ops(c);
  const ai = Store.ai(c);
  const TABS = [
    ["notice", "공지"],
    ["attend", "출석"],
    ["assign", "과제"],
    ["ebook", "eBook"],
    ["discuss", "토론"],
    ["qna", "질의응답"],
    ai.enabled && ai.writing ? ["write", "글쓰기"] : null,
    ai.enabled && ai.papers ? ["papers", "자료 검색"] : null,
    ["poll", "참여"],
    ["calendar", "일정"],
    ["mine", "내 제출"]
  ].filter(Boolean);
  wrap(`
    <div class="card room-head">
      <nav class="breadcrumb"><a href="classroom.html">내 강의실</a> › <span>${esc(c.title)}</span></nav>
      <div class="course-badges">${c.semester ? `<span class="badge badge-pink">${esc(c.semester)}</span>` : ""}${c.program ? `<span class="badge badge-violet">${esc(c.program)}</span>` : ""}${ai.enabled ? `<span class="badge badge-gray">AI 학습 지원</span>` : ""}</div>
      <h1 class="course-title" style="font-size:clamp(1.4rem,3.6vw,2rem)">${UI.courseEmoji(c)}${esc(c.title)}</h1>
      <p class="muted" style="margin:0">${esc(user.name)}님 · ${o.days.map((d) => Sched.DAYS[d]).join("·")}요일 ${esc(o.startTime)}–${esc(o.endTime)}${o.place ? " · " + esc(o.place) : ""}</p>
    </div>
    <div class="wk-brief" id="wk-brief" aria-label="이번 주 요약"></div>
    <div class="room-tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" data-tab="${k}" aria-controls="tab-panel">${l}<span class="tab-count" data-count="${k}"></span></button>`).join("")}</div>
    <div id="tab-panel" role="tabpanel"></div>`);

  const panel = document.getElementById("tab-panel");
  const VIEWS = { notice, attend, assign, ebook, discuss, qna, write, papers, poll, calendar, mine };
  let unsub = null;
  let current = "";
  async function show(tab) {
    if (!TABS.some(([k]) => k === tab)) tab = "notice";
    current = tab;
    if (unsub) { unsub(); unsub = null; }
    document.querySelectorAll(".room-tabs button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === tab));
    history.replaceState(null, "", `${location.search}#${tab}`);
    panel.innerHTML = `<div class="card card-sm"><p class="muted" style="margin:0">불러오는 중…</p></div>`;
    try { await VIEWS[tab](); } catch (e) { console.error(e); panel.innerHTML = `<div class="card card-sm"><p class="err" style="margin:0">${esc(e.message)}</p></div>`; }
    counts();
    brief().catch((e) => console.warn(e));
  }
  document.querySelectorAll(".room-tabs button").forEach((b) => b.addEventListener("click", () => show(b.dataset.tab)));

  async function counts() {
    const [read, subs, att] = await Promise.all([DB.readNotices(c.id), DB.mySubmissions(c.id), DB.myAttendance(c.id)]);
    const unread = (c.notices || []).filter((n) => !read.includes(n.id)).length;
    const weeks = Sched.buildWeeks(c);
    const todo = weeks.filter((w) => w.assignment && !subs.some((s) => s.week === w.week) && (w.assignment.dueAt > new Date() || o.allowLate)).length;
    const openNow = weeks.flatMap((w) => w.sessions).some((s) => Sched.sessionState(s, o) === "open" && !att.some((a) => a.date === s.date));
    const set = (k, v) => { const el = document.querySelector(`[data-count="${k}"]`); if (el) { el.textContent = v || ""; el.hidden = !v; } };
    set("notice", unread);
    set("assign", todo);
    set("attend", openNow ? "!" : "");
  }

  // ---------- 이번 주 요약: 주차 · 다음 수업 · 이번 주 과제 · 새 공지 (누르면 해당 탭) ----------
  async function brief() {
    const box = document.getElementById("wk-brief");
    if (!box) return;
    const [read, subs, att] = await Promise.all([DB.readNotices(c.id), DB.mySubmissions(c.id), DB.myAttendance(c.id)]);
    const now = new Date();
    const weeks = Sched.buildWeeks(c);
    const k = Sched.currentWeek(weeks, now);
    const w = weeks.find((x) => x.week === k) || weeks[0];
    const sessions = weeks.flatMap((x) => x.sessions).filter((x) => !x.cancelled);
    const next = sessions.find((x) => x.end >= now);
    const live = next && Sched.sessionState(next, o, now) === "open";
    const checked = live && att.some((a) => a.date === next.date);
    // 아직 내지 않은 과제 중 마감이 가장 가까운 것
    const pending = weeks.filter((x) => x.assignment && !subs.some((sb) => sb.week === x.week) && x.assignment.dueAt && (x.assignment.dueAt > now || o.allowLate))
      .sort((a, b) => a.assignment.dueAt - b.assignment.dueAt)[0];
    const unread = (c.notices || []).filter((n) => !read.includes(n.id));
    const fmt = (d) => `${d.getMonth() + 1}/${d.getDate()}(${Sched.DAYS[d.getDay()]}) ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const cell = (tab, label, main, sub, cls = "") => `<button type="button" data-go="${tab}" class="${cls}"><small>${label}</small><b>${esc(main)}</b><span>${esc(sub)}</span></button>`;
    box.innerHTML = [
      cell("calendar", "이번 주", w ? `${w.week}주차${w.title ? ` · ${w.title}` : ""}` : "-", `전체 ${weeks.length}주 중`),
      cell("attend", live ? "지금 수업 중" : "다음 수업", next ? (live ? (checked ? "출석 완료" : "출석 체크하기") : fmt(next.start)) : "일정 없음",
        next ? `${next.week ? next.week + "주차 · " : ""}${o.place || ""}` : "", live ? (checked ? "is-ok" : "is-warn") : ""),
      cell("assign", "가장 가까운 과제", pending ? `${pending.week}주차 · ${pending.assignment.type === "text" ? "글쓰기 500자" : "파일 제출"}` : "남은 과제 없음",
        pending ? `마감 ${fmt(pending.assignment.dueAt)} · ${Sched.remain(pending.assignment.dueAt, now).text}` : "모두 제출했습니다",
        pending ? (Sched.remain(pending.assignment.dueAt, now).urgent || Sched.remain(pending.assignment.dueAt, now).over ? "is-warn" : "") : "is-ok"),
      cell("notice", "새 공지", unread.length ? `${unread.length}건` : "없음", unread[0] ? unread[0].title : "모든 공지를 읽었습니다", unread.length ? "is-warn" : "")
    ].join("");
    box.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => show(b.dataset.go)));
  }

  // ---------- 공지 ----------
  async function notice() {
    const list = [...(c.notices || [])].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(b.date).localeCompare(String(a.date)));
    const read = await DB.readNotices(c.id);
    panel.innerHTML = list.length
      ? `<div class="notice-list">${list
          .map((n) => `
          <details class="notice-item card card-sm" data-id="${esc(n.id)}">
            <summary>
              ${n.pinned ? `<span class="badge badge-pink">중요</span>` : ""}
              <span class="n-title">${esc(n.title)}</span>
              ${!read.includes(n.id) ? `<span class="new-dot">NEW</span>` : ""}
              <span class="n-date muted">${esc(n.date || "")}</span>
            </summary>
            <div class="pre n-body">${esc(n.body || "")}</div>
          </details>`)
          .join("")}</div>`
      : `<div class="card card-sm"><p class="muted" style="margin:0">등록된 공지가 없습니다.</p></div>`;
    panel.querySelectorAll(".notice-item").forEach((d) =>
      d.addEventListener("toggle", async () => {
        if (!d.open) return;
        const dot = d.querySelector(".new-dot");
        if (dot) dot.remove();
        await DB.markRead(c.id, d.dataset.id);
        counts();
      })
    );
  }

  // ---------- 출석 ----------
  async function attend() {
    const weeks = Sched.buildWeeks(c);
    const sessions = weeks.flatMap((w) => w.sessions);
    const recs = await DB.myAttendance(c.id);
    const now = new Date();
    const joined = new Date(enr.createdAt || 0);
    if (!sessions.length) { panel.innerHTML = `<div class="card card-sm"><p class="muted" style="margin:0">학기 일정이 아직 등록되지 않았습니다.</p></div>`; return; }

    const rows = sessions.map((s) => {
      const r = recs.find((a) => a.date === s.date);
      const st = Sched.sessionState(s, o, now);
      const status = r ? r.status : st === "cancelled" ? "휴강" : st === "closed" ? (s.end < joined ? "신청 전" : "결석") : st === "open" ? "출석 가능" : "예정";
      return { s, r, st, status };
    });
    const cnt = (k) => rows.filter((x) => x.status === k).length;
    const held = rows.filter((x) => ["출석", "지각", "결석"].includes(x.status)).length;
    const rate = held ? Math.round(((cnt("출석") + cnt("지각")) / held) * 100) : 0;
    const openRow = rows.find((x) => x.st === "open");
    const nextRow = rows.find((x) => x.st === "upcoming");

    panel.innerHTML = `
      <div class="stat-grid" style="margin-bottom:18px">
        <div class="card card-sm stat-card"><div class="stat-value">${rate}%</div><div class="stat-label">출석률</div></div>
        <div class="card card-sm stat-card"><div class="stat-value">${cnt("출석")}</div><div class="stat-label">출석</div></div>
        <div class="card card-sm stat-card"><div class="stat-value">${cnt("지각")}</div><div class="stat-label">지각</div></div>
        <div class="card card-sm stat-card"><div class="stat-value">${cnt("결석")}</div><div class="stat-label">결석</div></div>
      </div>
      <div class="card checkin ${openRow && !openRow.r ? "is-open" : ""}">
        ${openRow
          ? openRow.r
            ? `<div class="ci-big"></div><div><h3>${openRow.s.week}주차 출석 완료</h3><p class="muted">${Sched.fmtDate(openRow.s.start)} · ${esc(openRow.r.status)} (${Sched.fmtTime(new Date(openRow.r.at))} 체크)</p></div>`
            : `<div class="ci-big"></div><div style="flex:1"><h3>${openRow.s.week}주차 수업 출석 체크</h3><p class="muted">${Sched.fmtDate(openRow.s.start)} ${Sched.fmtTime(openRow.s.start)}–${Sched.fmtTime(openRow.s.end)} · ${esc(openRow.s.place || "")}<br>수업 시작 ${o.lateAfter}분 이후에는 지각으로 기록됩니다. (서버 시각 기준)</p></div>
               <button type="button" class="btn btn-primary" id="checkin">출석 체크</button>`
          : `<div class="ci-big"></div><div><h3>지금은 출석 체크 시간이 아닙니다</h3><p class="muted">${nextRow ? `다음 수업: ${nextRow.s.week}주차 · ${Sched.fmtDate(nextRow.s.start)} ${Sched.fmtTime(nextRow.s.start)} (수업 ${o.attendBefore}분 전부터 체크 가능)` : "남은 수업이 없습니다."}</p></div>`}
      </div>
      <h3 style="margin-top:26px">출석 기록</h3>
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th>주차</th><th>수업일</th><th>시간</th><th>상태</th></tr></thead>
        <tbody>${rows.map((x) => `<tr><td>${x.s.week}주차</td><td>${Sched.fmtDate(x.s.start)}</td><td>${Sched.fmtTime(x.s.start)}–${Sched.fmtTime(x.s.end)}</td><td><span class="st st-${statusCls(x.status)}">${x.status}</span>${x.r && x.r.at ? ` <small class="muted">${Sched.fmtTime(new Date(x.r.at))}</small>` : ""}</td></tr>`).join("")}</tbody>
      </table></div>`;

    const btn = document.getElementById("checkin");
    if (btn)
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          const a = await DB.checkIn(c.id); // 출석 · 지각 판정은 서버가 함
          UI.toast(a.status === "출석" ? "출석이 기록되었습니다. " : "지각으로 기록되었습니다.");
        } catch (e) { UI.toast(e.message); }
        await attend();
        counts();
      });
  }
  const statusCls = (s) => ({ 출석: "ok", 지각: "late", 결석: "absent", 휴강: "off", "출석 가능": "open", "신청 전": "pre" }[s] || "wait");

  // ---------- eBook (주차별 전자책) ----------
  const ebookHref = (b) => `ebook.html?course=${encodeURIComponent(c.id)}&id=${encodeURIComponent(b.id)}`;
  let ebookStart = "";   // 과제 탭 '이번 주 eBook' 에서 고른 eBook — eBook 탭 뷰어에서 바로 열기
  async function ebook() {
    const books = await DB.listEbooks(c.id);
    const weeks = Sched.buildWeeks(c);
    const cur = Sched.currentWeek(weeks);
    if (!books.length) {
      panel.innerHTML = `<div class="card card-sm"><p class="muted" style="margin:0">아직 게시된 eBook이 없습니다. 교수자가 주차별 eBook을 올리면 여기에 나타납니다.</p></div>`;
      return;
    }
    // 위: 교과목 페이지와 같은 embed 뷰어 (페이지 이동 없이 바로 읽기) · 아래: 전체 eBook 목록 (누르면 위 뷰어에서 열림)
    panel.innerHTML = `
      <div class="ebook-embed cr-ebook" id="cr-ebook" aria-live="polite"></div>
      <h3 class="form-h" style="margin-top:26px">${UI.emo("📚")}전체 eBook <small class="muted">${books.length}권 · 누르면 위 뷰어에서 열립니다</small></h3>
      <div class="ebook-grid">${books.map((b) => {
        const w = weeks.find((x) => x.week === b.week);
        return `
        <a class="ebook-card card card-sm${b.week === cur ? " is-now" : ""}" href="${ebookHref(b)}" data-ebook="${esc(b.id)}">
          <span class="ec-cover" aria-hidden="true">${b.week ? `<em>${b.week}</em><small>주차</small>` : `<em>📚</em><small>통합본</small>`}</span>
          <span class="ec-body">
            ${b.week === cur ? `<span class="badge badge-violet">이번 주</span>` : ""}
            <b>${esc(b.title)}</b>
            <small>${b.week ? esc((w && w.title) || "") : "전체 주차를 한 권으로 엮은 통합 eBook"}</small>
            <span class="ec-go">읽기 →</span>
          </span>
        </a>`;
      }).join("")}</div>`;
    const viewer = renderEbookEmbed(document.getElementById("cr-ebook"), c, { enrolled: true, books, start: ebookStart });
    if (ebookStart) { ebookStart = ""; document.getElementById("cr-ebook").scrollIntoView({ behavior: "smooth", block: "start" }); }
    panel.querySelectorAll("[data-ebook]").forEach((a) => a.addEventListener("click", (e) => {
      if (!viewer || e.ctrlKey || e.metaKey || e.shiftKey) return;   // Ctrl/⌘ 클릭은 새 탭(eBook 페이지)으로
      e.preventDefault();
      viewer.open(a.dataset.ebook);
    }));
  }

  // ---------- 과제 ----------
  async function assign() {
    panel.innerHTML = `<div class="card card-sm wk-track" id="wk-track"></div><div id="wk"></div>`;
    const wk = document.getElementById("wk");
    const track = document.getElementById("wk-track");
    let subs = await DB.mySubmissions(c.id);
    const books = await DB.listEbooks(c.id).catch(() => []);
    // 교수자가 검토 · 공개한 AI 채점(3점 만점) — 본인 것만 내려옴
    const grades = await DB.listAI(c.id, "assignment_grade").catch(() => []);
    const gradeOf = (week) => {
      const sb = subs.find((x) => x.week === week);
      const r = sb && grades.filter((g) => g.targetId === sb.id && g.status === "published").sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)))[0];
      return r ? { ...(r.final || r.draft || {}), stale: !!(r.scope && r.scope.submittedAt && r.scope.submittedAt !== sb.submittedAt) } : null;
    };
    // 매주 과제 제출 현황: 주차마다 제출 · 지각 · 미제출 · 진행 중 · 예정 · 과제 없음 (누르면 그 주차로)
    function drawTrack() {
      const weeks = Sched.buildWeeks(c);
      const cur = Sched.currentWeek(weeks);
      const now = new Date();
      let done = 0, due = 0;
      const chips = weeks.map((w) => {
        const a = w.assignment;
        if (!a) return `<span class="wk-chip st-none" title="과제 없음"><b>${w.week}</b>없음</span>`;
        const sb = subs.find((x) => x.week === w.week);
        const over = a.dueAt && a.dueAt < now;
        if (sb || over) due++;
        const [cls, label] = sb ? (sb.late ? ["st-late", "지각 제출"] : ["st-ok", "제출"]) : over ? ["st-absent", "미제출"] : w.week <= cur ? ["st-open", "제출 가능"] : ["", "예정"];
        if (sb) done++;
        const g = gradeOf(w.week);
        return `<button type="button" class="wk-chip ${cls}" data-week="${w.week}" title="${esc(a.title)}${a.dueAt ? ` · 마감 ${Sched.fmtDateTime(a.dueAt)}` : ""}${g ? ` · ${AI.clampScore(g.score)}/3점` : ""}"><b>${w.week}주</b>${label}${g ? `<em class="wk-score">${AI.clampScore(g.score)}/3</em>` : ""}</button>`;
      }).join("");
      const rate = due ? Math.round((done / due) * 100) : 0;
      track.innerHTML = `
        <div class="wk-track-head"><h3>📝 매주 과제 제출 현황</h3><span class="muted"><b>${done}개 제출</b> · 마감 지난 미제출 ${due - done}개 · 제출률 ${rate}% · 전체 ${weeks.filter((w) => w.assignment).length}주</span></div>
        <div class="wk-track-bar" aria-hidden="true"><span style="width:${rate}%"></span></div>
        <div class="wk-track-chips">${chips}</div>`;
      track.querySelectorAll(".wk-chip[data-week]").forEach((b) => (b.onclick = () => Sched.openWeek(wk, Number(b.dataset.week))));
    }
    const draw = () => {
      drawTrack();
      Sched.renderWeeks(wk, c, {
        mode: "student",
        submissionOf: (w) => subs.find((s) => s.week === w) || null,
        gradeOf,
        ebookOf: (w) => { const b = books.find((x) => x.week === w); return b ? { title: b.title, href: ebookHref(b) } : null; },
        onSubmit: openSubmit
      });
    };
    draw();
    // 주차 카드의 '이번 주 eBook' → eBook 탭의 embed 뷰어에서 열기
    wk.addEventListener("click", (e) => {
      const a = e.target.closest(".ebook-link");
      if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      ebookStart = new URL(a.href, location.href).searchParams.get("id") || "";
      show("ebook");
    });
    const target = Number(UI.qs("week"));
    if (target) setTimeout(() => Sched.openWeek(wk, target), 100);

    function openSubmit(w) {
      const a = w.assignment;
      const prev = subs.find((s) => s.week === w.week);
      const accept = a.accept || "";
      const MAX_FILES = 5, MAX_MB = 20;
      const reqTotal = a.checklist.filter((x) => x.required).length;
      const isText = a.type === "text";
      const MAX_CHARS = Number(a.maxChars) || 500;
      const m = Engage.modal({
        title: `${w.week}주차 과제 제출`,
        wide: true,
        body: `
          <p style="margin:0 0 4px"><b>${esc(a.title)}</b></p>
          ${isText && a.question ? `<div class="assign-q"><b>주제 질문</b><p class="pre">${esc(a.question)}</p></div>` : ""}
          <p class="muted" style="margin:0 0 14px">마감 ${a.dueAt ? Sched.fmtDateTime(a.dueAt) : "-"} · <span data-due="${a.dueAt ? a.dueAt.getTime() : ""}"></span></p>
          ${prev ? `<div class="notice-bar" style="background:var(--violet-100);color:var(--violet-600)">이미 제출한 과제입니다 (${Sched.fmtDateTime(new Date(prev.submittedAt))}). 다시 제출하면 이전 제출물이 교체됩니다.</div>` : ""}
          ${a.checklist.length ? `
          <fieldset class="checklist">
            <legend>자가 점검 <span class="muted" style="font-weight:400">— <b>필수</b> 기준을 모두 충족해야 제출할 수 있습니다.</span></legend>
            ${a.checklist.map((x, i) => `<label class="check"><input type="checkbox" name="ck" value="${i}" ${prev && prev.checks.includes(i) ? "checked" : ""}><span>${x.required ? '<span class="badge badge-pink">필수</span> ' : '<span class="badge badge-gray">선택</span> '}${esc(x.text)}</span></label>`).join("")}
          </fieldset>` : ""}
          ${isText ? `
          <div class="field" style="margin-top:14px">
            <label for="sf-answer">나의 답 <span class="req">*</span><span class="hint">${MAX_CHARS}자 이내 · 이번 주 수업 개념을 근거로 쓰세요</span></label>
            <textarea id="sf-answer" rows="9" maxlength="${MAX_CHARS}" placeholder="질문에 대한 자신의 생각을 써 주세요.">${esc(prev ? prev.answer || "" : "")}</textarea>
            <p class="char-count" id="sf-count" aria-live="polite"></p>
          </div>` : `
          <div class="field" style="margin-top:14px">
            <label for="sf-file">제출 파일 <span class="req">*</span><span class="hint">최대 ${MAX_FILES}개, 파일당 ${MAX_MB}MB${accept ? ` · 허용 형식 ${esc(accept)}` : ""}</span></label>
            <label class="dropzone" id="dz"><input type="file" id="sf-file" multiple ${accept ? `accept="${esc(accept)}"` : ""}><span>파일을 끌어 놓거나 눌러서 선택하세요</span></label>
            <ul class="file-list" id="fl"></ul>
          </div>`}
          <div class="field" style="margin-top:10px">
            <label for="sf-note">남길 말 <span class="hint">선택</span></label>
            <textarea id="sf-note" rows="3" maxlength="500">${esc(prev ? prev.note : "")}</textarea>
          </div>
          <div class="submit-gate" id="gate" aria-live="polite"></div>`,
        actions: [
          { label: "취소" },
          { label: "제출하기", primary: true, onClick: (close) => { doSubmit(close); return false; } }
        ]
      });
      const el = m.el;
      let files = [];
      const submitBtn = el.querySelector(".modal-actions .btn-primary");
      const fileInput = el.querySelector("#sf-file");
      const dz = el.querySelector("#dz");
      const ans = el.querySelector("#sf-answer");
      const answerLen = () => (ans ? ans.value.trim().length : 0);

      function addFiles(list) {
        const allowed = accept ? accept.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
        for (const f of list) {
          const ext = "." + f.name.split(".").pop().toLowerCase();
          if (allowed.length && !allowed.includes(ext)) { UI.toast(`${f.name}: 허용되지 않은 형식입니다.`); continue; }
          if (f.size > MAX_MB * 1024 * 1024) { UI.toast(`${f.name}: ${MAX_MB}MB를 넘습니다.`); continue; }
          if (files.length >= MAX_FILES) { UI.toast(`파일은 최대 ${MAX_FILES}개까지입니다.`); break; }
          if (!files.some((x) => x.name === f.name && x.size === f.size)) files.push(f);
        }
        renderFiles();
      }
      function renderFiles() {
        el.querySelector("#fl").innerHTML = files.map((f, i) => `<li><span>${esc(f.name)} <small class="muted">${fmtSize(f.size)}</small></span><button type="button" data-i="${i}" aria-label="${esc(f.name)} 빼기">×</button></li>`).join("");
        el.querySelectorAll("#fl button").forEach((b) => (b.onclick = () => { files.splice(Number(b.dataset.i), 1); renderFiles(); }));
        gate();
      }
      function gate() {
        const checked = [...el.querySelectorAll('input[name="ck"]:checked')].map((x) => Number(x.value));
        const reqOk = a.checklist.every((x, i) => !x.required || checked.includes(i));
        const reqDone = a.checklist.filter((x, i) => x.required && checked.includes(i)).length;
        const n = answerLen();
        const bodyOk = isText ? n > 0 && n <= MAX_CHARS : files.length > 0;
        const ok = reqOk && bodyOk;
        submitBtn.disabled = !ok;
        if (ans) {
          const cc = el.querySelector("#sf-count");
          cc.textContent = `${n} / ${MAX_CHARS}자`;
          cc.classList.toggle("is-over", n > MAX_CHARS);
        }
        const need = isText ? (n > MAX_CHARS ? `${MAX_CHARS}자 이내로 줄여 주세요` : "답을 작성하세요") : "파일을 1개 이상 첨부하세요";
        el.querySelector("#gate").innerHTML = ok
          ? `<span class="gate-ok">제출 준비 완료</span>`
          : `<span class="gate-no">${reqTotal ? `필수 기준 ${reqDone}/${reqTotal} 충족` : ""}${reqTotal && !bodyOk ? " · " : ""}${!bodyOk ? need : ""}</span>`;
        el.querySelectorAll(".checklist .check").forEach((lb, i) => lb.classList.toggle("is-miss", a.checklist[i].required && !checked.includes(i)));
        return { ok, checked };
      }
      if (fileInput) {
        fileInput.addEventListener("change", () => { addFiles(fileInput.files); fileInput.value = ""; });
        ["dragover", "dragenter"].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.add("is-over"); }));
        ["dragleave", "drop"].forEach((t) => dz.addEventListener(t, () => dz.classList.remove("is-over")));
        dz.addEventListener("drop", (e) => { e.preventDefault(); addFiles(e.dataTransfer.files); });
      }
      if (ans) ans.addEventListener("input", gate);
      el.querySelectorAll('input[name="ck"]').forEach((x) => x.addEventListener("change", gate));
      gate();
      Sched.tickCountdowns();

      async function doSubmit(close) {
        const { ok, checked } = gate();
        if (!ok) { UI.toast(isText ? "필수 자가 점검 기준과 답 작성을 확인해 주세요." : "필수 자가 점검 기준과 파일 첨부를 확인해 주세요."); return; }
        submitBtn.disabled = true;
        submitBtn.textContent = "제출 중…";
        try {
          const sub = await DB.submit(c.id, w.week, { files: isText ? [] : files, answer: isText ? ans.value.trim() : "", checks: checked, note: el.querySelector("#sf-note").value.trim() });
          close();
          UI.toast(sub.late ? "지각 제출로 접수되었습니다." : "과제가 제출되었습니다. ");
          subs = await DB.mySubmissions(c.id);
          draw();
          setTimeout(() => Sched.openWeek(wk, w.week), 50);
          counts();
        } catch (e) {
          console.error(e);
          UI.toast(e.message || "제출 중 오류가 발생했습니다. 다시 시도해 주세요.");
          submitBtn.disabled = false;
          submitBtn.textContent = "제출하기";
        }
      }
    }
  }
  const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + "MB" : Math.max(1, Math.round(b / 1024)) + "KB");

  // ---------- 토론 · 질의응답 게시판 (같은 화면, kind 로 구분) ----------
  function discuss() { return board("discussion"); }
  function qna() { return board("qna"); }
  async function board(kind) {
    const isQ = kind === "qna";
    const tab = isQ ? "qna" : "discuss";
    const reload = () => board(kind);
    const [posts, aiRecs] = await Promise.all([
      DB.listPosts(c.id, kind),
      !isQ && ai.enabled && ai.discussion ? DB.listAI(c.id) : Promise.resolve([])
    ]);
    const published = aiRecs.filter((r) => r.status === "published" && r.kind.startsWith("discussion_"));
    const roots = posts.filter((p) => !p.parentId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const replies = (pid) => posts.filter((p) => p.parentId === pid).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const del = (p) => (p.userId === user.id ? `<button type="button" class="link-btn js-del" data-id="${esc(p.id)}">삭제</button>` : "");
    panel.innerHTML = `
      ${published.length ? `<section class="ai-section"><h3 class="ai-sec-title">AI 토론 분석 <small class="muted">교수자가 검토 · 공개한 결과입니다</small></h3>${published.map((r) => AI.card(r, { posts })).join("")}</section>` : ""}
      <form class="card card-sm post-form" id="pf">
        <h3 style="margin-top:0">${isQ ? "질문하기" : "새 글 쓰기"}</h3>
        ${isQ ? `<p class="muted" style="margin:-4px 0 10px;font-size:.88rem">수업 내용 · 과제 · 운영에 대해 궁금한 점을 남기세요. 교수자와 수강생 모두 답변할 수 있습니다.</p>` : ""}
        <div class="field"><label for="pf-title">제목</label><input id="pf-title" maxlength="100" placeholder="${isQ ? "질문 요지 (예: 3주차 과제 분량 기준)" : "토론 주제 또는 의견 요약"}"></div>
        <div class="field"><label for="pf-body">내용 <span class="req">*</span></label><textarea id="pf-body" rows="4" maxlength="5000" placeholder="${isQ ? "무엇이 궁금한지 구체적으로 적어 주세요." : "근거(연구 · 사례 · 경험)를 들어 의견을 적어 주세요."}"></textarea></div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">등록</button></div>
      </form>
      <div class="post-list">
        ${roots.length ? roots.map((p) => `
          <article class="card card-sm post" data-id="${esc(p.id)}">
            <div class="post-head">${isQ ? (replies(p.id).length ? `<span class="badge badge-ok">답변 ${replies(p.id).length}</span>` : `<span class="badge badge-pink">답변 대기</span>`) : ""}<b>${esc(p.title || "(제목 없음)")}</b><span class="muted">${esc(p.author)} · ${fmtWhen(p.createdAt)}</span>${del(p)}</div>
            <div class="pre">${esc(p.body)}</div>
            <div class="replies">
              ${replies(p.id).map((r) => `<div class="reply"><div class="post-head"><span>↳ <b>${esc(r.author)}</b></span><span class="muted">${fmtWhen(r.createdAt)}</span>${del(r)}</div><div class="pre">${esc(r.body)}</div></div>`).join("")}
              <form class="reply-form"><input aria-label="${isQ ? "답변" : "댓글"}" placeholder="${isQ ? "답변 달기" : "댓글 달기"}" maxlength="2000"><button class="btn btn-ghost btn-sm" type="submit">${isQ ? "답변" : "댓글"}</button></form>
            </div>
          </article>`).join("") : `<div class="card card-sm"><p class="muted" style="margin:0">${isQ ? "아직 질문이 없습니다. 궁금한 점을 먼저 남겨 보세요." : "첫 글을 남겨 토론을 시작해 보세요."}</p></div>`}
      </div>`;
    panel.querySelector("#pf").addEventListener("submit", async (e) => {
      e.preventDefault();
      const body = panel.querySelector("#pf-body").value;
      if (body.trim().length < 5) { UI.toast("내용을 5자 이상 입력해 주세요."); return; }
      try { await DB.createPost(c.id, { title: panel.querySelector("#pf-title").value, body, kind }); UI.toast(isQ ? "질문이 등록되었습니다." : "글이 등록되었습니다."); reload(); }
      catch (ex) { UI.toast(ex.message); }
    });
    panel.querySelectorAll(".reply-form").forEach((f) =>
      f.addEventListener("submit", async (e) => {
        e.preventDefault();
        const input = f.querySelector("input");
        if (!input.value.trim()) return;
        try { await DB.createPost(c.id, { body: input.value, parentId: f.closest(".post").dataset.id, kind }); reload(); }
        catch (ex) { UI.toast(ex.message); }
      })
    );
    panel.querySelectorAll(".js-del").forEach((b) =>
      b.addEventListener("click", async () => {
        if (!(await Engage.ask("이 글을 삭제할까요? 달린 댓글도 함께 삭제됩니다."))) return;
        try { await DB.deletePost(c.id, b.dataset.id); reload(); } catch (ex) { UI.toast(ex.message); }
      })
    );
    unsub = DB.live.on((m) => { if ((m.type === "post" || m.type === "ai" || m.type === "sync") && (!m.courseId || m.courseId === c.id) && current === tab && !panel.contains(document.activeElement)) reload(); });
  }

  // ---------- 글쓰기 + AI 피드백 ----------
  async function write() {
    const prompts = ai.prompts.length ? ai.prompts : [{ id: "free", title: "자유 글쓰기", desc: "수업 주제와 관련해 자유롭게 써 보세요.", minChars: 300 }];
    const [mineW, recs] = await Promise.all([DB.myWritings(c.id), DB.listAI(c.id, "writing_feedback")]);
    const pid = UI.qs("prompt") && prompts.some((p) => p.id === UI.qs("prompt")) ? UI.qs("prompt") : prompts[0].id;
    const render = (pidSel) => {
      const p = prompts.find((x) => x.id === pidSel);
      const w = mineW.find((x) => x.promptId === p.id);
      const fb = w ? recs.find((r) => r.targetId === w.id && r.status === "published") : null;
      panel.innerHTML = `
        <div class="write-grid">
          <aside class="card card-sm prompt-list">
            <h3 style="margin-top:0">글쓰기 과제</h3>
            ${prompts.map((x) => `<button type="button" class="prompt-btn ${x.id === p.id ? "is-active" : ""}" data-p="${esc(x.id)}"><b>${esc(x.title)}</b>${mineW.some((m) => m.promptId === x.id) ? `<span class="badge badge-violet">제출함</span>` : ""}${x.due ? `<small class="muted">마감 ${esc(String(x.due).replace("T", " "))}</small>` : ""}</button>`).join("")}
          </aside>
          <div>
            <form class="card card-sm" id="wf">
              <h3 style="margin-top:0">${esc(p.title)}</h3>
              ${p.desc ? `<p class="muted pre" style="margin-top:-4px">${esc(p.desc)}</p>` : ""}
              <div class="field"><label for="wf-title">제목</label><input id="wf-title" maxlength="100" value="${esc(w ? w.title : "")}"></div>
              <div class="field"><label for="wf-body">본문 <span class="req">*</span><span class="hint">50자 이상${p.minChars ? ` · 권장 ${p.minChars}자` : ""}</span></label>
                <textarea id="wf-body" rows="12" maxlength="20000">${esc(w ? w.body : "")}</textarea>
                <div class="counter"><span id="wf-count">0</span>자</div></div>
              ${w ? `<p class="muted" style="margin:0 0 10px">마지막 제출: ${fmtWhen(w.submittedAt)} — 다시 제출하면 교체되고 새 피드백 초안이 만들어집니다.</p>` : ""}
              <div class="form-actions"><button class="btn btn-primary" type="submit">${w ? "다시 제출" : "제출하고 AI 피드백 요청"}</button></div>
            </form>
            <section class="ai-section" id="wf-fb">
              ${fb ? AI.card(fb) : w ? `<div class="card card-sm ai-wait"><b>피드백 검토 중</b><p class="muted" style="margin:4px 0 0">AI 피드백 초안이 만들어졌고, 교수자가 검토 · 수정한 뒤 이곳에 공개됩니다.</p></div>` : `<div class="card card-sm"><p class="muted" style="margin:0">글을 제출하면 AI가 평가 기준(${ai.rubric.map((r) => esc(r.name)).join(" · ")})에 따른 피드백 초안을 만들고, 교수자가 검토한 뒤 공개합니다.</p></div>`}
            </section>
          </div>
        </div>`;
      const ta = panel.querySelector("#wf-body");
      const cnt = panel.querySelector("#wf-count");
      const upd = () => (cnt.textContent = ta.value.length);
      ta.addEventListener("input", upd); upd();
      panel.querySelectorAll(".prompt-btn").forEach((b) => b.addEventListener("click", () => render(b.dataset.p)));
      panel.querySelector("#wf").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = e.target.querySelector("button[type=submit]");
        btn.disabled = true; btn.textContent = "제출 중…";
        try {
          const saved = await DB.submitWriting(c.id, { promptId: p.id, title: panel.querySelector("#wf-title").value, body: ta.value });
          UI.toast("글이 제출되었습니다. AI 피드백 초안을 만드는 중…");
          try { await AI.writingFeedback(c, saved); UI.toast("AI 피드백 초안이 생성되었습니다. 교수자 검토 후 공개됩니다."); }
          catch (ex) { UI.toast(`글은 제출되었지만 AI 피드백 생성에 실패했습니다: ${ex.message}`); }
          const i = mineW.findIndex((x) => x.promptId === p.id);
          if (i >= 0) mineW.splice(i, 1);
          mineW.push(saved);
          render(p.id);
        } catch (ex) { UI.toast(ex.message); btn.disabled = false; btn.textContent = "제출"; }
      });
    };
    render(pid);
  }

  // ---------- 자료(논문) 검색 ----------
  async function papers() {
    panel.innerHTML = `
      <form class="card card-sm paper-search" id="ps">
        <div class="field" style="flex:1 1 260px"><label for="ps-q">검색어</label><input id="ps-q" placeholder="예: formative assessment feedback, 자기조절학습" maxlength="200"></div>
        <div class="field" style="width:110px"><label for="ps-from">시작 연도</label><input id="ps-from" inputmode="numeric" maxlength="4" placeholder="2015"></div>
        <div class="field" style="width:110px"><label for="ps-to">끝 연도</label><input id="ps-to" inputmode="numeric" maxlength="4" placeholder="${new Date().getFullYear()}"></div>
        <label class="check" style="align-self:end;margin-bottom:12px"><input type="checkbox" id="ps-oa"> <span>무료 원문만</span></label>
        <button class="btn btn-primary" type="submit" style="align-self:end;margin-bottom:6px">검색</button>
        <p class="muted" style="flex-basis:100%;margin:0;font-size:.85rem">학술 데이터베이스 <a href="https://openalex.org" target="_blank" rel="noopener">OpenAlex</a>에서 검색합니다. 영어 검색어의 결과가 더 많습니다.</p>
      </form>
      <div id="ps-out"></div>`;
    const out = panel.querySelector("#ps-out");
    const form = panel.querySelector("#ps");
    async function run(q) {
      const from = panel.querySelector("#ps-from").value.trim();
      const to = panel.querySelector("#ps-to").value.trim();
      if ((from && !/^\d{4}$/.test(from)) || (to && !/^\d{4}$/.test(to))) { UI.toast("연도는 4자리 숫자로 입력해 주세요."); return; }
      out.innerHTML = `<div class="card card-sm"><p class="muted" style="margin:0">검색 중…</p></div>`;
      let r;
      try { r = await AI.searchPapers(c, q, { from, to, oaOnly: panel.querySelector("#ps-oa").checked }); }
      catch (ex) { out.innerHTML = `<div class="card card-sm"><p class="err" style="margin:0">${esc(ex.message)} — 네트워크 연결을 확인해 주세요.</p></div>`; return; }
      if (!r.papers.length) { out.innerHTML = `<div class="card card-sm"><p class="muted" style="margin:0">「${esc(q)}」 검색 결과가 없습니다.</p></div>`; return; }
      out.innerHTML = `
        <div class="ps-head"><p class="muted" style="margin:0">「${esc(q)}」 전체 ${r.total.toLocaleString()}건 중 관련도 상위 ${r.papers.length}편 · ${esc(r.source)}</p>
          <button type="button" class="btn btn-ghost btn-sm" id="ps-ai">AI 인사이트</button></div>
        <div id="ps-insight"></div>
        <ol class="paper-list">${r.papers.map(paperCard).join("")}</ol>`;
      out.querySelector("#ps-ai").addEventListener("click", async (e) => {
        const b = e.currentTarget; b.disabled = true; b.textContent = "분석 중…";
        try {
          const res = await AI.paperInsight(c, q, r.papers);
          out.querySelector("#ps-insight").innerHTML = AI.card({ kind: "paper_insight", engine: res.engine, model: res.model, scope: res.scope, result: res.result });
          out.querySelectorAll(".kw-btn").forEach((k) => k.addEventListener("click", () => { panel.querySelector("#ps-q").value = k.dataset.kw; run(k.dataset.kw); }));
        } catch (ex) { UI.toast(ex.message); }
        b.disabled = false; b.textContent = "AI 인사이트";
      });
    }
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = panel.querySelector("#ps-q").value.trim();
      if (q.length < 2) { UI.toast("검색어를 2자 이상 입력해 주세요."); return; }
      run(q);
    });
  }
  function paperCard(p) {
    const authors = p.authors.length ? esc(p.authors.slice(0, 4).join(", ")) + (p.authors.length > 4 ? ` 외 ${p.authors.length - 4}명` : "") : "저자 정보 없음";
    const absLabel = p.abstractType === "abstract" ? "초록" : p.abstractType === "overview" ? "개요 (초록 미제공)" : "";
    const abs = p.abstract ? (p.abstract.length > 600 ? p.abstract.slice(0, 600) + "…" : p.abstract) : "";
    return `<li class="card card-sm paper">
      <h4><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.title)}</a></h4>
      <p class="paper-bib">${authors} · ${esc(p.year || "연도 미상")}${p.venue ? ` · <i>${esc(p.venue)}</i>` : ""}${p.type ? ` · ${esc(p.type)}` : ""} · 피인용 ${p.citedBy}회${p.doi ? ` · DOI <a href="${esc(p.doi)}" target="_blank" rel="noopener">${esc(p.doi.replace("https://doi.org/", ""))}</a>` : ""}</p>
      ${abs ? `<details class="paper-abs"><summary>${absLabel}</summary><p>${esc(abs)}</p></details>` : `<p class="muted" style="margin:6px 0 0;font-size:.85rem">초록 · 개요 정보가 없습니다.</p>`}
      <p class="paper-links"><a class="btn btn-ghost btn-sm" href="${esc(p.url)}" target="_blank" rel="noopener">원문 링크 ↗</a>${p.oaUrl ? `<a class="btn btn-ghost btn-sm" href="${esc(p.oaUrl)}" target="_blank" rel="noopener">무료 원문(OA) ↗</a>` : ""}</p>
    </li>`;
  }

  // ---------- 참여(투표) ----------
  async function poll() {
    panel.innerHTML = `<div id="live-join" class="lj-wrap"></div><div id="polls" class="poll-grid"></div>`;
    const offLive = window.LiveJoin ? LiveJoin.render(document.getElementById("live-join"), c) : () => {};
    const offPolls = Engage.renderPolls(document.getElementById("polls"), c, { user, canVote: true });
    unsub = () => { offLive(); if (typeof offPolls === "function") offPolls(); };
  }

  // ---------- 일정 ----------
  async function calendar() {
    panel.innerHTML = `<div id="cal"></div>`;
    Sched.renderCalendar(document.getElementById("cal"), c, {
      onWeek: (w) => { show("assign").then(() => setTimeout(() => Sched.openWeek(document.getElementById("wk"), w), 80)); }
    });
  }

  // ---------- 내 제출 (본인 기록만) ----------
  async function mine() {
    const [subs, att, wr, recs] = await Promise.all([DB.mySubmissions(c.id), DB.myAttendance(c.id), DB.myWritings(c.id), DB.listAI(c.id)]);
    const weeks = Sched.buildWeeks(c).filter((w) => w.assignment);
    const own = recs.filter((r) => r.targetUserId === user.id && r.status === "published");
    panel.innerHTML = `
      <h3 style="margin-top:0">과제 제출 내역</h3>
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th>주차</th><th>과제</th><th>제출</th><th>파일</th></tr></thead>
        <tbody>${weeks.length ? weeks.map((w) => {
          const s = subs.find((x) => x.week === w.week);
          return `<tr><td>${w.week}주차</td><td>${esc(w.assignment.title)}</td>
            <td>${s ? `${fmtWhen(s.submittedAt)}${s.late ? ' <span class="badge badge-pink">지각</span>' : ""}${s.version > 1 ? ` <small class="muted">(${s.version}번째)</small>` : ""}` : '<span class="st st-wait">미제출</span>'}</td>
            <td>${s ? s.files.map((f, i) => `<button type="button" class="link-btn js-file" data-w="${w.week}" data-i="${i}">${esc(f.name)}</button>`).join("<br>") : "-"}</td></tr>`;
        }).join("") : `<tr><td colspan="4" class="muted">과제가 없습니다.</td></tr>`}</tbody>
      </table></div>
      <h3>글쓰기 제출</h3>
      ${wr.length ? `<ul class="plain-list">${wr.map((w) => {
        const p = ai.prompts.find((x) => x.id === w.promptId);
        const fb = own.find((r) => r.targetId === w.id);
        return `<li><b>${esc(p ? p.title : "자유 글쓰기")}</b> — ${esc(w.title || "(제목 없음)")} · ${w.body.length}자 · ${fmtWhen(w.submittedAt)} ${fb ? '<span class="badge badge-violet">피드백 공개됨</span>' : '<span class="badge badge-gray">피드백 검토 중</span>'}</li>`;
      }).join("")}</ul>` : `<p class="muted">제출한 글이 없습니다.</p>`}
      ${own.filter((r) => r.kind === "discussion_eval").map((r) => AI.card(r)).join("")}
      <h3>출석 요약</h3>
      <p>출석 ${att.filter((a) => a.status === "출석").length}회 · 지각 ${att.filter((a) => a.status === "지각").length}회 · 결석 ${att.filter((a) => a.status === "결석").length}회 <span class="muted">(자세한 기록은 출석 탭)</span></p>`;
    panel.querySelectorAll(".js-file").forEach((b) =>
      b.addEventListener("click", async () => {
        const s = subs.find((x) => x.week === Number(b.dataset.w));
        const f = s.files[Number(b.dataset.i)];
        const url = await DB.fileUrl(f);
        if (!url) { UI.toast("파일을 찾을 수 없습니다."); return; }
        const a = document.createElement("a");
        a.href = url; a.download = f.name; a.target = "_blank"; a.rel = "noopener";
        document.body.appendChild(a); a.click(); a.remove();
      })
    );
  }

  if (DB.live.watchCourse) DB.live.watchCourse(c.id);
  await show(location.hash.slice(1));
  Engage.onCourseEnter(c);
  DB.live.on((msg) => { if (msg.type === "sync") counts(); });
})();
