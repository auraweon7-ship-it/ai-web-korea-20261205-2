/* 참여 기능: 모달 · 개강 안내 팝업 · 첫 방문 환영 효과 · 실시간 투표 */
(function () {
  const { esc } = UI;
  const todayKey = () => Sched.ymd(new Date());
  const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- 공통 모달 ---------- */
  function modal({ title, body, actions = [], onClose, wide }) {
    const prevFocus = document.activeElement;
    const wrap = document.createElement("div");
    wrap.className = "modal-backdrop";
    wrap.innerHTML = `
      <div class="modal ${wide ? "modal-wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="mdl-t">
        <button type="button" class="modal-x" aria-label="닫기">×</button>
        <h2 id="mdl-t">${title}</h2>
        <div class="modal-body">${body}</div>
        ${actions.length ? `<div class="modal-actions">${actions.map((a, i) => `<button type="button" class="btn ${a.primary ? "btn-primary" : "btn-ghost"}" data-i="${i}">${esc(a.label)}</button>`).join("")}</div>` : ""}
      </div>`;
    document.body.appendChild(wrap);
    document.body.classList.add("modal-open");
    requestAnimationFrame(() => wrap.classList.add("is-in"));
    const m = wrap.querySelector(".modal");
    function close() {
      wrap.classList.remove("is-in");
      document.body.classList.remove("modal-open");
      document.removeEventListener("keydown", onKey);
      setTimeout(() => wrap.remove(), 200);
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      onClose && onClose();
    }
    function onKey(e) {
      if (e.key === "Escape") close();
      if (e.key === "Tab") {
        const f = [...m.querySelectorAll("button,a[href],input,textarea,select")].filter((x) => !x.disabled && x.offsetParent !== null);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    }
    document.addEventListener("keydown", onKey);
    wrap.addEventListener("click", (e) => e.target === wrap && close());
    wrap.querySelector(".modal-x").onclick = close;
    wrap.querySelectorAll(".modal-actions button").forEach((b) => (b.onclick = () => { const a = actions[b.dataset.i]; if (!a.onClick || a.onClick(close) !== false) close(); }));
    setTimeout(() => (m.querySelector("input,textarea,.modal-actions .btn-primary") || m.querySelector(".modal-x")).focus(), 50);
    return { el: m, close };
  }


  /* ---------- 사이트 안 확인 · 입력 창 ----------
     브라우저 기본 confirm() · prompt() 는 앱 내장 브라우저나 차단 설정에서 창 없이 '취소'로 끝나
     삭제 · 승인 같은 버튼이 아무 반응 없이 멈춥니다. 그래서 모든 화면이 이 모달을 씁니다. */
  const OK_WORDS = [[/삭제/, "삭제"], [/반려/, "반려"], [/거절/, "거절"], [/되돌/, "되돌리기"], [/지우|지울/, "지우기"], [/취소/, "네, 진행"]];
  function ask(message, { title = "확인", ok, danger } = {}) {
    const msg = String(message || "");
    const hit = OK_WORDS.find(([re]) => re.test(msg));   // 위험한 작업이면 빨간 버튼 + 알맞은 이름
    if (danger === undefined) danger = !!hit;
    if (!ok) ok = hit ? hit[1] : "확인";
    return new Promise((resolve) => {
      let answered = false;
      const done = (v) => () => { answered = true; resolve(v); };
      const m = modal({
        title: esc(title),
        body: `<p class="ask-msg">${esc(msg).replace(/\n/g, "<br>")}</p>`,
        actions: [{ label: "닫기", onClick: done(false) }, { label: ok, primary: true, onClick: done(true) }],
        onClose: () => { if (!answered) resolve(false); }
      });
      if (danger) { const b = m.el.querySelector(".modal-actions .btn-primary"); b.classList.remove("btn-primary"); b.classList.add("btn-danger"); }
    });
  }
  function askText(label, value = "", { title = "입력", ok = "저장", max = 120 } = {}) {
    return new Promise((resolve) => {
      let answered = false;
      const m = modal({
        title: esc(title),
        body: `<div class="field"><label for="ask-in">${esc(label)}</label><input type="text" id="ask-in" maxlength="${max}" value="${esc(value)}"></div>`,
        actions: [
          { label: "닫기", onClick: () => { answered = true; resolve(null); } },
          { label: ok, primary: true, onClick: () => { const v = m.el.querySelector("#ask-in").value.trim(); if (!v) return false; answered = true; resolve(v); } }
        ],
        onClose: () => { if (!answered) resolve(null); }
      });
      const inp = m.el.querySelector("#ask-in");
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); m.el.querySelector(".modal-actions .btn-primary").click(); } });
      setTimeout(() => inp.select(), 60);
    });
  }

  /* ---------- 개강 안내 팝업 (오늘 하루 보지 않기) ---------- */
  function popup(course) {
    const p = course.popup || {};
    if (!p.enabled || !(p.title || p.body)) return false;
    const key = `cjh-popup-hide-${course.id}`;
    if (localStorage.getItem(key) === todayKey()) return false;
    modal({
      title: `${esc(p.title || "개강 안내")}`,
      body: `<p class="pre" style="margin:0">${esc(p.body || "")}</p>`,
      actions: [
        { label: "오늘 하루 보지 않기", onClick: () => localStorage.setItem(key, todayKey()) },
        { label: "확인", primary: true }
      ]
    });
    return true;
  }

  /* ---------- 첫 방문 환영 효과 (꽃잎) ---------- */
  function welcome(course, delay = 0) {
    const w = course.welcome || {};
    if (!w.enabled) return;
    const key = `cjh-visited-${course.id}`;
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, new Date().toISOString());
    setTimeout(() => {
      if (!reduced()) {
        const layer = document.createElement("div");
        layer.className = "petals";
        layer.setAttribute("aria-hidden", "true");
        for (let i = 0; i < 28; i++) {
          const s = document.createElement("span");
          s.style.left = Math.random() * 100 + "vw";
          s.style.animationDelay = Math.random() * 1.6 + "s";
          s.style.animationDuration = 3.2 + Math.random() * 2.4 + "s";
          s.style.setProperty("--drift", (Math.random() * 160 - 80).toFixed(0) + "px");
          s.style.transform = `scale(${0.6 + Math.random() * 0.8})`;
          layer.appendChild(s);
        }
        document.body.appendChild(layer);
        setTimeout(() => layer.remove(), 6500);
      }
      const b = document.createElement("div");
      b.className = "welcome-banner";
      b.setAttribute("role", "status");
      b.innerHTML = `<span aria-hidden="true"></span><div><strong>환영합니다!</strong><p>${esc(w.message || `${course.title}에 오신 것을 환영합니다.`)}</p></div><button type="button" aria-label="닫기">×</button>`;
      document.body.appendChild(b);
      requestAnimationFrame(() => b.classList.add("is-in"));
      const close = () => { b.classList.remove("is-in"); setTimeout(() => b.remove(), 300); };
      b.querySelector("button").onclick = close;
      setTimeout(close, 6000);
    }, delay);
  }

  /* 팝업 → 환영 효과 순서로 실행 */
  function onCourseEnter(course) {
    const shown = popup(course);
    welcome(course, shown ? 300 : 400);
  }

  /* ---------- 실시간 주제 투표 ---------- */
  function renderPolls(el, course, { user, canVote, loginHref, lockHint }) {
    const polls = (course.polls || []).filter((p) => p.question && (p.options || []).length >= 2 && p.open !== false);
    if (!polls.length) {
      el.innerHTML = `<div class="card card-sm"><p class="muted" style="margin:0">진행 중인 투표가 없습니다.</p></div>`;
      return () => {};
    }
    // 퀴즈(정답이 있는 투표): 교수자가 정답을 공개하기 전에는 다른 학생의 응답 분포를 보여 주지 않음
    const isQuiz = (p) => Number.isInteger(p.answer) && p.answer >= 0 && p.answer < p.options.length;
    const hidden = (p) => isQuiz(p) && !p.reveal;
    function meta(p, r) {
      const mine = r.mine != null ? ` · 내 선택: <b>${esc(p.options[r.mine])}</b>` : "";
      if (!isQuiz(p)) return `총 ${r.total}명 참여${mine}`;
      if (hidden(p)) return `총 ${r.total}명 응답${mine} · 정답은 교수자가 공개하면 표시됩니다`;
      return `총 ${r.total}명 응답${mine}${r.mine != null ? (r.mine === p.answer ? ` · <b class="ok-t">정답</b>` : ` · <b class="err-t">오답</b>`) : ""}`;
    }
    function draw() {
      el.innerHTML = polls
        .map((p) => {
          const r = { counts: p.options.map(() => 0), total: 0, mine: null }; // 집계는 update() 가 비동기로 채움
          const max = Math.max(1, ...r.counts);
          return `
          <article class="card poll" data-poll="${esc(p.id)}">
            <div class="poll-head">
              <h3>${isQuiz(p) ? `<span class="badge badge-violet">퀴즈</span> ` : ""}${esc(p.question)}</h3>
              <span class="live-dot" title="실시간 집계">LIVE</span>
            </div>
            <p class="muted poll-meta">총 ${r.total}명 참여${r.mine != null ? " · 내 선택: <b>" + esc(p.options[r.mine]) + "</b>" : ""}</p>
            <ul class="poll-opts">
              ${p.options
                .map((opt, i) => {
                  const pct = r.total ? Math.round((r.counts[i] / r.total) * 100) : 0;
                  return `<li>
                    <button type="button" class="poll-opt ${r.mine === i ? "is-mine" : ""} ${r.counts[i] === max && r.total ? "is-top" : ""}" data-i="${i}" ${canVote && !(isQuiz(p) && p.reveal) ? "" : "disabled"} aria-pressed="${r.mine === i}">
                      <span class="po-label">${esc(opt)}</span>
                      <span class="po-num">${r.counts[i]}표 · ${pct}%</span>
                      <span class="po-bar" style="width:${pct}%"></span>
                    </button>
                  </li>`;
                })
                .join("")}
            </ul>
            ${canVote ? `<p class="muted poll-hint">${isQuiz(p) ? (p.reveal ? "정답이 공개되었습니다." : "답을 누르면 제출됩니다. 정답 공개 전까지 바꿀 수 있어요.") : "항목을 누르면 투표됩니다. 다시 누르면 선택을 바꿀 수 있어요."}</p>` : (lockHint ? `<p class="poll-hint">${lockHint}</p>` : `<p class="poll-hint"><a href="${esc(loginHref || "login.html")}">로그인한 수강생</a>만 투표할 수 있습니다.</p>`)}
          </article>`;
        })
        .join("");
      if (canVote)
        el.querySelectorAll(".poll").forEach((card) =>
          card.querySelectorAll(".poll-opt").forEach((b) =>
            (b.onclick = async () => {
              try { await DB.vote(course.id, card.dataset.poll, Number(b.dataset.i)); await update(); }
              catch (e) { UI.toast(e.message); }
            })
          )
        );
    }
    async function update() {
      for (const card of el.querySelectorAll(".poll")) {
        const p = polls.find((x) => x.id === card.dataset.poll);
        let r;
        try { r = await DB.results(course.id, p.id, p.options.length); } catch (e) { continue; }
        const max = Math.max(1, ...r.counts);
        const hide = hidden(p);
        card.querySelector(".poll-meta").innerHTML = meta(p, r);
        card.querySelectorAll(".poll-opt").forEach((b, i) => {
          const pct = r.total ? Math.round((r.counts[i] / r.total) * 100) : 0;
          const ans = isQuiz(p) && p.reveal && p.answer === i;
          b.querySelector(".po-num").textContent = hide ? "" : `${ans ? "정답 · " : ""}${r.counts[i]}표 · ${pct}%`;
          b.querySelector(".po-bar").style.width = (hide ? 0 : pct) + "%";
          b.classList.toggle("is-mine", r.mine === i);
          b.classList.toggle("is-answer", ans);
          b.classList.toggle("is-top", !hide && !isQuiz(p) && r.counts[i] === max && r.total > 0);
          b.setAttribute("aria-pressed", r.mine === i);
        });
      }
    }
    draw();
    update(); // 막대가 0에서 실제 비율로 자라남
    if (DB.live.watchCourse) DB.live.watchCourse(course.id);
    return DB.live.on((msg) => { if (msg.type === "sync" || (msg.type === "vote" && msg.courseId === course.id)) update(); });
  }

  window.Engage = { modal, ask, askText, popup, welcome, onCourseEnter, renderPolls };
})();
