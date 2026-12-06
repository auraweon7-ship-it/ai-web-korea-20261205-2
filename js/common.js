/* 공통 UI: 고정 헤더, 모바일 메뉴, 맨 위로 버튼, 토스트, 유틸 */
(function () {
  // 웹앱 버전 — 수정할 때마다 올립니다 (기록: CHANGELOG.md)
  //   MAJOR: 구조가 크게 바뀜 · MINOR: 기능 · 디자인 추가 · PATCH: 오류 수정 · 문구 수정
  const APP_VERSION = "3.0.0";
  window.APP_VERSION = APP_VERSION;
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function nl2br(s) {
    return esc(s).replace(/\n/g, "<br>");
  }

  function qs(name) {
    return new URLSearchParams(location.search).get(name);
  }

  function authLinks(active) {
    if (!window.DB) return "";
    const u = DB.currentUser();
    const sep = `<span class="nav-sep" aria-hidden="true"></span>`;
    // 관리자 모드: 관리자 화면 바로가기 + 관리자 로그아웃
    if (DB.adminSession && DB.adminSession()) {
      return `${sep}<a href="admin.html" class="nav-admin is-on ${active === "admin" ? "is-active" : ""}">관리자 모드</a>
        <button type="button" class="nav-logout js-admin-logout" title="관리자 모드에서 로그아웃">관리자 로그아웃</button>`;
    }
    const adminLink = `<a href="admin.html" class="nav-admin ${active === "admin" ? "is-active" : ""}" title="관리자 모드 로그인">관리자</a>`;
    if (!u) return `${sep}<a href="signup.html" class="${active === "signup" ? "is-active" : ""}">회원가입</a><a href="login.html" class="nav-login ${active === "login" ? "is-active" : ""}">로그인</a>${adminLink}`;
    return `${sep}<a href="classroom.html" class="nav-class ${active === "classroom" ? "is-active" : ""}">내 강의실</a>
      <button type="button" class="nav-logout js-logout" title="${esc(u.name)}님 로그아웃">로그아웃</button>${adminLink}`;
  }

  /* 로그인 후 돌아갈 주소: 같은 사이트의 상대 경로만 허용 */
  function safeNext(next, fallback) {
    if (!next || /^[a-z]+:|^\/\/|\\/i.test(next)) return fallback;
    return next;
  }

  function renderHeader(cfg, active) {
    const el = document.getElementById("site-header");
    if (!el) return;
    // 본문 바로가기 (키보드 사용자용, Tab 첫 번째)
    const main = document.querySelector("main");
    if (main && !document.querySelector(".skip-link")) {
      if (!main.id) main.id = "main";
      main.setAttribute("tabindex", "-1");
      const sk = document.createElement("a");
      sk.className = "skip-link"; sk.href = `#${main.id}`; sk.textContent = "본문 바로가기";
      document.body.prepend(sk);
    }
    const courses = Store.publicCourses(cfg);
    const courseLinks = courses
      .map((c) => `<a href="course.html?id=${encodeURIComponent(c.id)}" class="${active === c.id ? "is-active" : ""}">${esc(c.title)}</a>`)
      .join("");
    el.innerHTML = `
      <div class="header-inner">
        <a class="brand" href="index.html" aria-label="교수자 홈으로">
          <span class="brand-mark" aria-hidden="true"></span>
          <span class="brand-text">
            <strong>${esc(cfg.profile.name)} ${esc(cfg.profile.position)}<span class="app-ver" title="웹앱 버전">v${APP_VERSION}</span></strong>
            <small>${esc(cfg.site.shortTitle)}</small>
          </span>
        </a>
        <button class="menu-toggle" aria-expanded="false" aria-controls="site-nav" aria-label="메뉴 열기">
          <span></span><span></span><span></span>
        </button>
        <nav id="site-nav" class="site-nav">
          <a href="index.html#about" class="${active === "home" ? "is-active" : ""}">교수 소개</a>
          ${courseLinks
            ? `<div class="nav-drop">
                <button type="button" class="nav-drop-btn ${courses.some((c) => c.id === active) ? "is-active" : ""}" aria-expanded="false" aria-haspopup="true" aria-controls="nav-drop-menu">개설 교과목<span class="caret" aria-hidden="true"></span></button>
                <div class="nav-drop-menu" id="nav-drop-menu">
                  <a href="index.html#courses" class="nav-drop-all">전체 교과목 보기</a>
                  ${courseLinks}
                </div>
              </div>`
            : `<a href="index.html#courses">개설 교과목</a>`}
          <a href="index.html#contact">연락처</a>
          ${authLinks(active)}
        </nav>
      </div>`;

    const out = el.querySelector(".js-logout");
    if (out)
      out.addEventListener("click", async () => {
        await DB.logout();
        toast("로그아웃되었습니다.");
        setTimeout(() => (location.href = "index.html"), 600);
      });

    const aout = el.querySelector(".js-admin-logout");
    if (aout)
      aout.addEventListener("click", async () => {
        await DB.adminLogout();
        toast("관리자 모드에서 로그아웃되었습니다.");
        setTimeout(() => (location.href = /admin\.html$/.test(location.pathname) ? "admin.html" : location.href), 600);
      });

    const btn = el.querySelector(".menu-toggle");
    const nav = el.querySelector(".site-nav");
    btn.addEventListener("click", () => {
      const open = nav.classList.toggle("is-open");
      btn.setAttribute("aria-expanded", open);
      btn.setAttribute("aria-label", open ? "메뉴 닫기" : "메뉴 열기");
    });
    nav.addEventListener("click", (e) => {
      if (e.target.tagName === "A") {
        nav.classList.remove("is-open");
        btn.setAttribute("aria-expanded", "false");
      }
    });

    // 개설 교과목 드롭다운: PC는 마우스를 올리거나 클릭, 모바일은 클릭으로 펼침
    const drop = el.querySelector(".nav-drop");
    if (drop) {
      const dbtn = drop.querySelector(".nav-drop-btn");
      const setDrop = (open) => { drop.classList.toggle("is-open", open); dbtn.setAttribute("aria-expanded", open); };
      dbtn.addEventListener("click", (e) => { e.stopPropagation(); setDrop(!drop.classList.contains("is-open")); });
      drop.addEventListener("keydown", (e) => { if (e.key === "Escape") { setDrop(false); dbtn.focus(); } });
      drop.addEventListener("focusout", (e) => { if (!drop.contains(e.relatedTarget)) setDrop(false); });
      document.addEventListener("click", (e) => { if (!drop.contains(e.target)) setDrop(false); });
    }

    const onScroll = () => el.classList.toggle("is-scrolled", window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  function renderFooter(cfg) {
    const el = document.getElementById("site-footer");
    if (!el) return;
    el.innerHTML = `
      <div class="footer-inner">
        <p>${esc(cfg.site.footer)}</p>
        <p class="muted">© ${new Date().getFullYear()} ${esc(cfg.profile.affiliation)}</p>
      </div>`;
  }

  function initTopButton() {
    const b = document.createElement("button");
    b.className = "to-top";
    b.type = "button";
    b.setAttribute("aria-label", "맨 위로 이동");
    b.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 5l-7 7 1.4 1.4L11 8.8V20h2V8.8l4.6 4.6L19 12z" fill="currentColor"/></svg>`;
    b.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
    document.body.appendChild(b);
    const onScroll = () => b.classList.toggle("is-visible", window.scrollY > 400);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  let toastTimer;
  function toast(msg) {
    let t = document.querySelector(".toast");
    if (!t) {
      t = document.createElement("div");
      t.className = "toast";
      t.setAttribute("role", "status");
      t.setAttribute("aria-live", "polite");
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("is-visible"), 2600);
  }

  function initReveal() {
    const items = document.querySelectorAll(".reveal");
    if (!("IntersectionObserver" in window)) {
      items.forEach((i) => i.classList.add("is-in"));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && (e.target.classList.add("is-in"), io.unobserve(e.target))),
      { threshold: 0.12 }
    );
    items.forEach((i) => io.observe(i));
  }

  // 제목 앞 이모지 (화면 읽기 프로그램은 읽지 않음)
  const emo = (e) => `<span class="t-emo" aria-hidden="true">${e}</span>`;
  const COURSE_EMOJI = { "career-design": "💼", "instructional-design": "🧩", "youth-counseling": "💬" };
  // 교과목별 이모지: 교과목 설정의 emoji 값 → 기본 목록 → 📘
  const courseEmoji = (c) => emo(esc((c && (c.emoji || COURSE_EMOJI[c.id])) || "📘"));
  /* ---------- eBook 을 틀(iframe)에 넣기 — 교과목 페이지 뷰어 · 내 강의실 · eBook 페이지 · 관리자 미리보기 공용 ----------
   * 1) 기본: 격리된 틀(sandbox, 다른 출처 취급)에서 책의 읽기 기능(쪽 넘김 · 목차 · 검색)까지 그대로 실행
   * 2) 일부 브라우저 화면(예: 앱 안의 미리보기 창)은 '다른 출처 틀'을 아예 그리지 않거나 애니메이션 시계를 멈춰 둬서
   *    흰 화면만 보임 → 틀 안에서 화면이 실제로 그려지는지(requestAnimationFrame) 알려 오게 하고,
   *    화면에 보이는데도 그려지지 않으면 '정적 읽기'로 바꿈: 스크립트를 전혀 실행하지 않는 틀(allow-scripts 없음)에
   *    모든 장을 이어서 펼쳐 보임 (목차 링크로 이동 가능). 스크립트가 없으므로 사이트 정보에 접근할 수 없음.
   * 3) 어느 쪽이든 쪽 넘김 페이드 인 같은 애니메이션은 끔 (멈추면 opacity 0 에 머물러 흰 화면이 됨) */
  const SANDBOX_LIVE = "allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals";
  const SANDBOX_STATIC = "allow-same-origin allow-popups allow-popups-to-escape-sandbox";
  const NOANIM = `<style id="cjh-embed-fix">*,*::before,*::after{animation:none!important;transition:none!important}</style>`;
  const PROBE = `<script>(function(){var r=window.requestAnimationFrame,ok=false,n=0;if(r)r.call(window,function(){ok=true});`
    + `window.requestAnimationFrame=function(cb){return ok?r.call(window,cb):setTimeout(function(){cb(performance.now())},16)};`
    + `function t(){n++;try{parent.postMessage({type:"cjh-ebook-tick",ok:ok},"*")}catch(e){}if(!ok&&n<12)setTimeout(t,600)}setTimeout(t,600)})();<\/script>`;
  const STATIC_CSS = `<style id="cjh-embed-static">.page{display:block!important;opacity:1!important}#btn-download,#settings,.pop{display:none!important}</style>`;
  function injectHead(html, extra) {
    html = String(html || "");
    const m = html.match(/<head[^>]*>/i);
    return m ? html.slice(0, m.index + m[0].length) + extra + html.slice(m.index + m[0].length) : extra + html;
  }
  const staticDoc = (html) => injectHead(String(html || "").replace(/(<html\b[^>]*?)\sdata-mode="page"/i, '$1 data-mode="scroll"'), NOANIM + STATIC_CSS);
  let ebookStatic = false;          // 이 화면에서 다른 출처 틀이 그려지지 않는 것이 확인되면 이후 eBook 은 바로 정적 읽기
  const ebookFrames = new Set();
  function mountEbook(frame, html) {
    if (!frame) return;
    frame.__ebHtml = html;
    ebookFrames.add(frame);
    const stat = ebookStatic;
    frame.setAttribute("sandbox", stat ? SANDBOX_STATIC : SANDBOX_LIVE);
    frame.dataset.ebMode = stat ? "static" : "live";
    frame.srcdoc = stat ? staticDoc(html) : injectHead(html, NOANIM + PROBE);
  }
  window.addEventListener("message", (e) => {
    const m = e.data;
    if (!m || m.type !== "cjh-ebook-tick" || m.ok) return;
    for (const f of ebookFrames) {
      if (!f.isConnected) { ebookFrames.delete(f); continue; }
      if (f.contentWindow !== e.source || f.dataset.ebMode !== "live") continue;
      const r = f.getBoundingClientRect();
      const onScreen = document.visibilityState === "visible" && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
      if (!onScreen) return;        // 화면 밖(아래쪽)이라 브라우저가 쉬게 둔 것일 수 있음 → 다음 알림까지 기다림
      ebookStatic = true;
      mountEbook(f, f.__ebHtml);
    }
  });

  window.UI = { esc, nl2br, qs, safeNext, renderHeader, renderFooter, initTopButton, toast, initReveal, emo, courseEmoji, mountEbook };
})();
