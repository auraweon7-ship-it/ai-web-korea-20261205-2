/* 교과목 상세 공통 템플릿 렌더러 */
(async function () {
  const { esc, nl2br } = UI;
  await DB.init();
  const cfg = await Store.load();
  const id = UI.qs("id");
  const preview = UI.qs("preview") === "1";
  const root = document.getElementById("course-root");
  const course = id ? Store.findCourse(cfg, id) : null;

  UI.renderHeader(cfg, id);
  UI.renderFooter(cfg);
  UI.initTopButton();

  // 없는 과목이거나, 비공개 과목(관리자 미리보기 제외)
  if (!course || (!course.visible && !preview)) {
    document.title = `교과목 공개 예정 · ${cfg.site.title}`;
    root.innerHTML = `
      <section class="section">
        <div class="container">
          <div class="card course-empty">
            <div class="ce-icon" aria-hidden="true"></div>
            <h1 style="font-size:1.4rem"><span class="t-emo" aria-hidden="true">⏳</span>교과목 공개 예정</h1>
            <p class="muted">요청하신 교과목은 아직 공개되지 않았습니다.</p>
            <a class="btn btn-primary" href="index.html#courses">개설 교과목 목록으로</a>
          </div>
        </div>
      </section>`;
    return;
  }

  const c = course;
  document.title = `${c.title} · ${cfg.site.title}`;
  const s = c.schedule || {};
  const list = (a) => (Array.isArray(a) ? a.filter((x) => x && String(x).trim()) : []);
  const objectives = list(c.objectives);
  const tools = list(c.tools);
  const materials = list(c.materials);
  const features = (c.features || []).filter((f) => f && f.title);
  const stats = (c.stats || []).filter((x) => x && x.value);
  const faq = (c.faq || []).filter((x) => x && x.q);
  const curri = (c.curriculum || []).filter((x) => x && (x.title || x.week));
  const o = Store.ops(c);
  const useWeekly = !!o.startDate || Object.keys(c.weekly || {}).length > 0;
  const icons = [""];
  const tints = (window.Capsules && Capsules.TINTS) || ["#f5a524"];
  const order = (cfg.courses || []).findIndex((x) => x.id === c.id);
  const tint = tints[Math.max(0, order) % tints.length];

  const infoCard = (icon, title, body, wide) =>
    `<article class="card card-sm info-card${wide ? " wide" : ""} reveal"><h3><span class="ic" aria-hidden="true">${icon}</span>${title}</h3>${body}</article>`;
  const ul = (arr, cls = "") => `<ul class="${cls}">${arr.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
  const empty = `<p class="muted">추후 안내 예정</p>`;

  root.innerHTML = `
    ${preview && !c.visible ? `<div class="container" style="padding-top:16px"><div class="notice-bar">관리자 미리보기 — 이 과목은 현재 <b>비공개</b> 상태로, 홈에는 표시되지 않습니다.</div></div>` : ""}

    <!-- 히어로: 왼쪽 큰 제목 · 오른쪽 사선 캡슐 그림 (대문과 같은 디자인) -->
    <section class="course-hero" style="--tint:${tint}">
      <div class="container ch-grid">
        <div class="ch-text reveal">
          <nav class="breadcrumb" aria-label="현재 위치"><a href="index.html">교수자 홈</a> › <a href="index.html#courses">개설 교과목</a> › <span>${esc(c.title)}</span></nav>
          <div class="course-badges">
            ${c.semester ? `<span class="badge badge-pink">${esc(c.semester)}</span>` : ""}
            ${c.program ? `<span class="badge badge-violet">${esc(c.program)}</span>` : ""}
            ${c.enrollOpen ? `<span class="badge badge-gray">수강 신청 중</span>` : ""}
          </div>
          <h1 class="course-title">${UI.courseEmoji(c)}${esc(c.title)}</h1>
          ${c.subtitle ? `<p class="course-subtitle">${esc(c.subtitle)}</p>` : ""}
          <div class="course-cta">
            <button type="button" class="btn btn-primary js-enroll">수강 신청</button>
            <a class="btn btn-ghost" href="#curriculum">커리큘럼 보기</a>
            <button type="button" class="btn btn-ghost js-print" title="강의계획서를 인쇄하거나 PDF 로 저장">강의계획서 인쇄 · PDF</button>
          </div>
        </div>
        <div class="ch-art" aria-hidden="true">${window.Capsules ? Capsules.svg(c.cover || "", tint) : ""}</div>
      </div>
    </section>

    ${stats.length ? `
    <!-- 주요 수치 -->
    <section class="section" style="padding-top:16px" aria-label="주요 수치">
      <div class="container">
        <div class="stat-grid">
          ${stats.map((x) => `<div class="card card-sm stat-card reveal"><div class="stat-value">${esc(x.value)}</div><div class="stat-label">${esc(x.label)}</div></div>`).join("")}
        </div>
      </div>
    </section>` : ""}

    ${features.length ? `
    <!-- 강의 특징 슬라이드 -->
    <section class="section" id="features">
      <div class="container">
        <p class="kicker">Highlights</p>
        <h2 class="section-title"><span class="t-emo" aria-hidden="true">✨</span>강의 특징</h2>
        <div class="slider" aria-roledescription="carousel">
          <div class="slides" tabindex="0">
            ${features.map((f, i) => `
              <article class="card card-sm slide" aria-roledescription="slide" aria-label="${i + 1} / ${features.length}">
                <div class="sl-icon" aria-hidden="true">${esc(f.icon || icons[i % icons.length])}</div>
                <h3>${esc(f.title)}</h3>
                <p>${esc(f.desc || "")}</p>
              </article>`).join("")}
          </div>
          <div class="slider-ctrl">
            <button class="slider-btn prev" type="button" aria-label="이전 특징">‹</button>
            <div class="dots" role="tablist"></div>
            <button class="slider-btn next" type="button" aria-label="다음 특징">›</button>
          </div>
        </div>
      </div>
    </section>` : ""}

    <!-- 강의 정보 -->
    <section class="section" id="info">
      <div class="container">
        <p class="kicker">Course Info</p>
        <h2 class="section-title"><span class="t-emo" aria-hidden="true">📋</span>강의 정보</h2>
        <div class="info-grid">
          ${infoCard("", "강의 목표", objectives.length ? ul(objectives, "objective-list") : empty, true)}
          ${infoCard("", "일정 · 시간 · 장소", `
            <dl class="sched-list">
              <div><dt>일정</dt><dd>${esc(s.period) || "추후 안내"}</dd></div>
              <div><dt>시간</dt><dd>${esc(s.time) || "추후 안내"}</dd></div>
              <div><dt>장소</dt><dd>${esc(s.place) || "추후 안내"}</dd></div>
            </dl>`)}
          ${infoCard("‍", "수업 방식", c.format ? `<p>${esc(c.format)}</p>` : empty)}
          ${infoCard("", "수강 대상", c.target ? `<p>${esc(c.target)}</p>` : empty)}
          ${infoCard("", "실습 도구", tools.length ? ul(tools, "tag-list") : empty)}
          ${infoCard("", "준비물", materials.length ? ul(materials) : empty, true)}
        </div>
      </div>
    </section>

    <!-- 공지사항 (교과목 공지 — 중요 공지 먼저, 누르면 펼침) -->
    <section class="section" id="notices">
      <div class="container">
        <p class="kicker">Notice</p>
        <h2 class="section-title"><span class="t-emo" aria-hidden="true">📢</span>공지사항</h2>
        <div id="course-notices"></div>
      </div>
    </section>

    <!-- 커리큘럼 (주차별 펼침) -->
    <section class="section" id="curriculum">
      <div class="container">
        <p class="kicker">Curriculum</p>
        <h2 class="section-title"><span class="t-emo" aria-hidden="true">🗂️</span>커리큘럼</h2>
        ${useWeekly ? `<p class="section-lead">${o.weeks}주 · 매주 ${o.days.map((d) => Sched.DAYS[d]).join("·")}요일 ${esc(o.startTime)}–${esc(o.endTime)}. 주차를 누르면 수업 일시·학습 내용·과제를 볼 수 있습니다.</p><div id="weeks"></div>`
        : curri.length
          ? `<ol class="curri">${curri.map((w) => `
              <li class="card card-sm reveal">
                <span class="wk">${esc(w.week)}</span>
                <div><h4>${esc(w.title)}</h4>${w.desc ? `<p>${esc(w.desc)}</p>` : ""}</div>
              </li>`).join("")}</ol>`
          : `<div class="card card-sm"><p class="muted" style="margin:0">주차별 커리큘럼은 추후 공개됩니다.</p></div>`}
        <!-- 주차별 eBook 뷰어 (수강 승인 학생만 읽기) -->
        <div class="ebook-embed reveal" id="ebook-embed" aria-live="polite"></div>
      </div>
    </section>

    ${o.startDate ? `
    <!-- 월간 달력 -->
    <section class="section" id="calendar">
      <div class="container">
        <p class="kicker">Calendar</p>
        <h2 class="section-title"><span class="t-emo" aria-hidden="true">📅</span>수업 · 과제 달력</h2>
        <div id="cal"></div>
      </div>
    </section>` : ""}

    <!-- 투표 · 퀴즈 (보기는 누구나, 참여는 수강 승인 학생) -->
    <section class="section" id="polls">
      <div class="container">
        <p class="kicker">Poll · Quiz</p>
        <h2 class="section-title"><span class="t-emo" aria-hidden="true">🗳️</span>투표 · 퀴즈</h2>
        <div id="course-live" class="lj-wrap"></div>
        <div id="course-polls" class="poll-grid"></div>
      </div>
    </section>

    ${faq.length ? `
    <!-- FAQ -->
    <section class="section" id="faq">
      <div class="container">
        <p class="kicker">FAQ</p>
        <h2 class="section-title"><span class="t-emo" aria-hidden="true">❓</span>자주 묻는 질문</h2>
        <div class="faq">
          ${faq.map((x) => `<details class="reveal"><summary>${esc(x.q)}</summary><div class="faq-a">${esc(x.a || "")}</div></details>`).join("")}
        </div>
      </div>
    </section>` : ""}

    <!-- 하단 CTA -->
    <section class="section">
      <div class="container">
        <div class="cta-band reveal">
          <i class="cb-pill p1" aria-hidden="true"></i><i class="cb-pill p2" aria-hidden="true"></i><i class="cb-dot" aria-hidden="true"></i>
          <p class="kicker">Join the class</p>
          <h2><span class="t-emo" aria-hidden="true">🙌</span>${esc(c.title)}에 함께하세요</h2>
          <p class="cb-sub">${c.enrollOpen ? "지금 수강 신청이 가능합니다." : "수강 신청 일정은 추후 안내됩니다."}</p>
          <div class="course-cta" style="justify-content:center">
            <button type="button" class="btn btn-primary js-enroll">수강 신청</button>
            <a class="btn btn-ghost" href="index.html#courses">다른 교과목 보기</a>
          </div>
        </div>
      </div>
    </section>

    <div class="mobile-cta" aria-hidden="true">
      <button type="button" class="btn btn-primary js-enroll" tabindex="-1">수강 신청</button>
      <a class="btn btn-ghost" href="#curriculum" tabindex="-1">커리큘럼</a>
    </div>`;

  // 수강 신청 버튼: 수강 중이면 강의실, 신청 기간이면 과목별 신청서(또는 외부 링크)
  const enr = await DB.enrollmentOf(c.id);
  const enrolled = !!enr && enr.status === "approved";
  const pending = !!enr && enr.status === "pending";
  // 강의계획서 인쇄: 접힌 주차 · 질문을 모두 펼쳐 인쇄하고 끝나면 원래대로
  root.querySelectorAll(".js-print").forEach((b) => (b.onclick = () => window.print()));
  if (!window.__syllabusPrint) {
    window.__syllabusPrint = true;
    let opened = [];
    window.addEventListener("beforeprint", () => {
      opened = [...document.querySelectorAll("main details:not([open])")];
      opened.forEach((d) => (d.open = true));
      document.querySelectorAll(".reveal").forEach((el) => el.classList.add("is-in"));
    });
    window.addEventListener("afterprint", () => { opened.forEach((d) => (d.open = false)); opened = []; });
  }
  root.querySelectorAll(".js-enroll").forEach((b) => {
    if (enrolled) b.textContent = "내 강의실 입장";
    else if (pending) b.textContent = "승인 대기 중";
    b.addEventListener("click", () => {
      if (enrolled) location.href = `classroom.html?id=${encodeURIComponent(c.id)}`;
      else if (pending) UI.toast("수강 신청이 접수되어 교수자 승인을 기다리고 있습니다.");
      else if (!c.enrollOpen) UI.toast("현재 수강 신청 기간이 아닙니다.");
      else location.href = c.enrollUrl || `enroll.html?id=${encodeURIComponent(c.id)}`;
    });
  });

  // 주차별 펼침 + 달력
  const weeksEl = document.getElementById("weeks");
  // 수강 승인 학생 · 관리자에게만 주차 eBook 링크가 보입니다 (그 외에는 빈 목록)
  // 관리자 모드로 로그인한 탭이면 수강 신청 없이도 eBook 을 읽을 수 있음
  const adminView = !!DB.adminSession?.();
  const canRead = enrolled || adminView;
  const books = canRead ? await DB.listEbooks(c.id).catch(() => []) : [];
  if (weeksEl)
    Sched.renderWeeks(weeksEl, c, {
      mode: "public",
      ebookOf: (w) => { const b = books.find((x) => x.week === w); return b ? { title: b.title, href: `ebook.html?course=${encodeURIComponent(c.id)}&id=${encodeURIComponent(b.id)}` } : null; },
      submitHref: (w) => (enrolled ? `classroom.html?id=${encodeURIComponent(c.id)}&week=${w}#assign` : `login.html?next=${encodeURIComponent(`classroom.html?id=${c.id}&week=${w}#assign`)}`)
    });
  renderEbookEmbed(document.getElementById("ebook-embed"), c, { enrolled: canRead, pending, books });
  renderCourseNotices(document.getElementById("course-notices"), c);
  {
    const user = DB.currentUser();
    const here = `course.html?id=${encodeURIComponent(c.id)}#polls`;
    const lockHint = !user
      ? `<a href="login.html?next=${encodeURIComponent(here)}">로그인한 수강생</a>만 참여할 수 있습니다.`
      : pending ? "수강 승인 후 참여할 수 있습니다." : "수강 승인된 학생만 참여할 수 있습니다.";
    Engage.renderPolls(document.getElementById("course-polls"), c, { user, canVote: enrolled, lockHint });
    if (window.LiveJoin) LiveJoin.render(document.getElementById("course-live"), c); // 로그인 없이 QR · PIN 으로 입장
  }

  const calEl = document.getElementById("cal");
  if (calEl) Sched.renderCalendar(calEl, c, { onWeek: (w) => weeksEl && Sched.openWeek(weeksEl, w) });

  // 개강 안내 팝업 · 첫 방문 환영 효과 (과목별 on/off)
  if (c.visible) Engage.onCourseEnter(c);

  // 모바일 하단 CTA: 히어로를 지나면 표시
  const mcta = root.querySelector(".mobile-cta");
  const hero = root.querySelector(".course-hero");
  document.body.classList.add("has-mobile-cta");
  const onScroll = () => {
    const show = hero.getBoundingClientRect().bottom < 0;
    mcta.classList.toggle("is-visible", show);
    mcta.setAttribute("aria-hidden", !show);
    mcta.querySelectorAll("a,button").forEach((el) => (el.tabIndex = show ? 0 : -1));
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // 슬라이더
  const slider = root.querySelector(".slider");
  if (slider) initSlider(slider);

  UI.initReveal();

  function initSlider(el) {
    const track = el.querySelector(".slides");
    const slides = [...track.children];
    const dotsEl = el.querySelector(".dots");
    const perView = () => Math.max(1, Math.round(track.clientWidth / slides[0].getBoundingClientRect().width));
    const pages = () => Math.max(1, slides.length - perView() + 1);
    let timer;

    function renderDots() {
      const n = pages();
      dotsEl.innerHTML = Array.from({ length: n }, (_, i) => `<button type="button" role="tab" aria-label="${i + 1}번째 특징으로"></button>`).join("");
      dotsEl.querySelectorAll("button").forEach((d, i) => d.addEventListener("click", () => go(i, true)));
      el.querySelector(".slider-ctrl").style.display = n > 1 ? "" : "none";
      sync();
    }
    function current() {
      const w = slides[0].getBoundingClientRect().width + 18;
      return Math.round(track.scrollLeft / w);
    }
    function go(i, user) {
      const n = pages();
      i = (i + n) % n;
      track.scrollTo({ left: slides[i].offsetLeft - track.offsetLeft - 4, behavior: "smooth" });
      if (user) restart();
    }
    function sync() {
      const i = current();
      dotsEl.querySelectorAll("button").forEach((d, k) => {
        d.classList.toggle("is-active", k === i);
        d.setAttribute("aria-selected", k === i);
      });
    }
    function restart() {
      clearInterval(timer);
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      timer = setInterval(() => go(current() + 1), 5000);
    }
    el.querySelector(".prev").addEventListener("click", () => go(current() - 1, true));
    el.querySelector(".next").addEventListener("click", () => go(current() + 1, true));
    track.addEventListener("scroll", () => requestAnimationFrame(sync), { passive: true });
    el.addEventListener("mouseenter", () => clearInterval(timer));
    el.addEventListener("mouseleave", restart);
    el.addEventListener("focusin", () => clearInterval(timer));
    window.addEventListener("resize", renderDots);
    renderDots();
    restart();
  }
})();

/* ---------- 교과목 공지사항 ----------
 * 관리자 화면 '교과목 → 공지'에서 쓴 공지를 중요 공지 먼저 · 최신순으로 보여 줌 (처음 5개, '더 보기'로 전체)
 * 내 강의실에서 읽음 표시하는 것과 같은 공지 (교과목 페이지에서는 읽음 표시를 바꾸지 않음) */
function renderCourseNotices(el, c) {
  if (!el) return;
  const { esc } = UI;
  const list = [...(c.notices || [])].filter((n) => n && n.title)
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(b.date || "").localeCompare(String(a.date || "")));
  if (!list.length) {
    el.innerHTML = `<div class="card card-sm"><p class="muted" style="margin:0">등록된 공지가 없습니다.</p></div>`;
    return;
  }
  const LIMIT = 5;
  const item = (n, i) => `
    <details class="notice-item card card-sm"${i >= LIMIT ? " hidden" : ""}${i === 0 && n.pinned ? " open" : ""}>
      <summary>
        ${n.pinned ? `<span class="badge badge-pink">중요</span>` : ""}
        <span class="n-title">${esc(n.title)}</span>
        <span class="n-date muted">${esc(n.date || "")}</span>
      </summary>
      <div class="pre n-body">${esc(n.body || "")}</div>
    </details>`;
  el.innerHTML = `<div class="notice-list">${list.map(item).join("")}</div>
    ${list.length > LIMIT ? `<div class="notice-more"><button type="button" class="btn btn-ghost btn-sm">공지 ${list.length - LIMIT}개 더 보기</button></div>` : ""}`;
  el.querySelector(".notice-more button")?.addEventListener("click", (e) => {
    el.querySelectorAll(".notice-item[hidden]").forEach((d) => (d.hidden = false));
    e.currentTarget.parentElement.remove();
  });
}
