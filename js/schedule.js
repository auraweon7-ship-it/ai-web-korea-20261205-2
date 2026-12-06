/* 과목별 학사 일정: 주차 계산 · 주차별 펼침 화면 · 월간 달력 · 남은 시간 */
(function () {
  const { esc } = UI;
  const DAYS = ["일", "월", "화", "수", "목", "금", "토"];
  const pad = (n) => String(n).padStart(2, "0");

  function parseDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || "");
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  function at(dateStr, hm) {
    const d = parseDate(dateStr);
    const [h, m] = String(hm || "00:00").split(":").map(Number);
    d.setHours(h || 0, m || 0, 0, 0);
    return d;
  }
  const fmtDate = (d) => `${d.getMonth() + 1}월 ${d.getDate()}일 (${DAYS[d.getDay()]})`;
  const fmtTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const fmtDateTime = (d) => `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} (${DAYS[d.getDay()]}) ${fmtTime(d)}`;

  function remain(due, now = new Date()) {
    const ms = due - now;
    if (ms <= 0) return { text: "마감됨", over: true, urgent: false };
    const m = Math.floor(ms / 60000), dd = Math.floor(m / 1440), hh = Math.floor((m % 1440) / 60), mm = m % 60;
    const s = Math.floor(ms / 1000) % 60;
    const text = dd > 0 ? `${dd}일 ${hh}시간 남음` : hh > 0 ? `${hh}시간 ${mm}분 남음` : `${mm}분 ${pad(s)}초 남음`;
    return { text, over: false, urgent: ms < 86400000 };
  }

  /* ---------- 매주 과제 ----------
   * 모든 주차에 과제가 있음(기본). 주차에 과제명을 쓰면 그 과제, 비우면 교과목 공통 '주간 과제'(course.assignWeekly)로 채움.
   * 주차에서 '이 주는 과제 없음'(assignment.none) 을 켜거나 공통 주간 과제를 끄면(assignWeekly.enabled=false) 그 주는 과제 없음.
   * ※ 제출(DB.submit)도 같은 규칙으로 다시 확인 */
  const AW_DESC = "이번 주 수업 내용을 정리하고, 배운 점과 궁금한 점을 적어 제출합니다.";
  function weeklyDefaults(course) {
    const a = (course && course.assignWeekly) || {};
    return {
      enabled: a.enabled !== false,
      title: String(a.title || "").trim(),          // 비우면 'N주차 과제 — 주제'. {주차} {주제} 사용 가능
      desc: String(a.desc || "").trim(),
      accept: String(a.accept || "").trim(),
      checklist: Array.isArray(a.checklist) ? a.checklist.filter((x) => x && x.text) : []
    };
  }
  /* 제출 방식 규칙: 파일 제출 주차(course.assignFileWeeks, 기본 8 · 15주차)만 파일 제출,
     나머지 주차는 모두 주제 질문에 500자 이내 글로 답하는 글쓰기 과제 */
  const TEXT_MAX = 500;
  function fileWeeks(course) {
    const f = course && course.assignFileWeeks;
    return Array.isArray(f) ? f.map(Number).filter((n) => n >= 1) : [8, 15];
  }
  function asText(base, course, k, plan, auto) {
    if (base.type === "text") return { ...base, maxChars: Number(base.maxChars) || TEXT_MAX };
    const topic = String((plan && plan.title) || "").trim();
    const sug = window.WeekPlan ? WeekPlan.suggest(k, plan || {}, "text").assignment : null;
    const question = String(base.question || "").trim()
      || (!auto ? `‘${base.title}’ — 이번 주 「${topic || k + "주차 수업"}」 수업에서 배운 개념을 근거로, 이 주제에 대한 자신의 생각과 구체적인 사례를 정리하세요.` : "")
      || (sug && sug.question)
      || `이번 주 「${topic || k + "주차 수업"}」 수업에서 가장 중요하다고 생각하는 개념 하나를 고르고, 그 개념을 실제 상황에 적용한 예를 들어 설명하세요.`;
    return {
      ...base, type: "text", maxChars: TEXT_MAX, accept: "",
      title: auto ? `${k}주차 주제 질문${topic ? ` — ${topic}` : ""}` : base.title,
      question,
      desc: `위 주제 질문에 대한 자신의 생각을 ${TEXT_MAX}자 이내의 글로 작성해 제출합니다. 이번 주 수업에서 다룬 개념을 근거로 사용하세요.`,
      checklist: (window.WeekPlan && WeekPlan.TEXT_CK) || []
    };
  }
  function weekAssignment(course, k, plan) {
    const a = (plan && plan.assignment) || {};
    if (a.none) return null;
    let base, auto = false;
    if (String(a.title || "").trim()) base = { ...a, checklist: Array.isArray(a.checklist) ? a.checklist : [], auto: false };
    else {
      const d = weeklyDefaults(course);
      if (!d.enabled) return null;
      const topic = String((plan && plan.title) || "").trim();
      const title = d.title
        ? d.title.replace(/\{주차\}/g, String(k)).replace(/\{주제\}/g, topic).trim()
        : `${k}주차 과제${topic ? ` — ${topic}` : ""}`;
      base = { type: "file", title, desc: d.desc || AW_DESC, accept: d.accept, checklist: d.checklist, due: a.due || "", auto: true };
      auto = true;
    }
    if (fileWeeks(course).includes(k)) return { ...base, type: "file", maxChars: 0 };
    return asText(base, course, k, plan, auto);
  }

  /* 주차 목록 생성: 학기 시작일 기준, 선택 요일마다 수업 */
  function buildWeeks(course) {
    const o = Store.ops(course);
    const start = parseDate(o.startDate);
    const weekly = course.weekly || {};
    const skip = new Set(o.skipDates);
    const out = [];
    for (let k = 1; k <= o.weeks; k++) {
      const plan = weekly[k] || {};
      const sessions = [];
      if (start) {
        [...o.days].sort((a, b) => ((a - start.getDay() + 7) % 7) - ((b - start.getDay() + 7) % 7)).forEach((day) => {
          const d = new Date(start);
          d.setDate(d.getDate() + ((day - start.getDay() + 7) % 7) + 7 * (k - 1));
          const ds = ymd(d);
          sessions.push({
            week: k, date: ds, start: at(ds, o.startTime), end: at(ds, o.endTime),
            place: plan.place || o.place, cancelled: skip.has(ds)
          });
        });
      }
      let assignment = null;
      const a = weekAssignment(course, k, plan);
      const allCancelled = sessions.length > 0 && sessions.every((s) => s.cancelled);
      if (a && !(a.auto && allCancelled)) {   // 전부 휴강인 주는 공통 과제를 만들지 않음
        let due = a.due ? new Date(a.due) : null;
        if (!due && sessions.length) {
          due = new Date(sessions[sessions.length - 1].start);
          due.setDate(due.getDate() + 6);
          due.setHours(23, 59, 0, 0);
        }
        assignment = { ...a, checklist: (a.checklist || []).filter((c) => c && c.text), dueAt: due };
      }
      out.push({ week: k, sessions, plan, assignment, title: plan.title || "" });
    }
    return out;
  }

  /* 오늘 기준 현재 주차 */
  function currentWeek(weeks, now = new Date()) {
    const all = weeks.flatMap((w) => w.sessions);
    if (!all.length) return 1;
    const upcoming = weeks.find((w) => w.sessions.some((s) => s.end >= now));
    return upcoming ? upcoming.week : weeks[weeks.length - 1].week;
  }

  /* 출석 가능 여부 */
  function sessionState(s, o, now = new Date()) {
    if (s.cancelled) return "cancelled";
    const open = new Date(s.start.getTime() - o.attendBefore * 60000);
    if (now < open) return "upcoming";
    if (now <= s.end) return "open";
    return "closed";
  }

  function youtubeId(url) {
    const m = String(url || "").match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([\w-]{11})/);
    return m ? m[1] : null;
  }
  function videoHtml(url) {
    if (!url) return "";
    const id = youtubeId(url);
    if (id)
      return `<div class="video-wrap" data-yt="${esc(id)}"><button type="button" class="video-poster" aria-label="참고 영상 재생"><img src="https://i.ytimg.com/vi/${esc(id)}/hqdefault.jpg" alt="" loading="lazy"><span class="play">▶</span></button></div>`;
    return `<a class="btn btn-ghost btn-sm" href="${esc(url)}" target="_blank" rel="noopener">참고 영상 열기 ↗</a>`;
  }

  /* ---------- 주차별 펼침 화면 ----------
   * opts.mode: "public" | "student"
   * opts.submissionOf(week) -> 제출 정보 | null  (student)
   * opts.onSubmit(weekObj)                         (student)
   * opts.submitHref(week) -> 공개 모드에서 제출 버튼 링크
   * opts.ebookOf(week) -> { title, href } | null   해당 주차 eBook (관리자 'eBook 제작'에서 게시)
   */
  function renderWeeks(el, course, opts = {}) {
    const weeks = buildWeeks(course);
    const cur = currentWeek(weeks);
    const o = Store.ops(course);
    el.innerHTML = `<div class="weeks">${weeks
      .map((w) => {
        const sub = opts.submissionOf ? opts.submissionOf(w.week) : null;
        const eb = opts.ebookOf ? opts.ebookOf(w.week) : null;
        const first = w.sessions[0];
        const allCancelled = w.sessions.length && w.sessions.every((s) => s.cancelled);
        return `
        <details class="week" data-week="${w.week}" ${w.week === cur ? "open" : ""}>
          <summary>
            <span class="wk-no">${w.week}주차</span>
            <span class="wk-title">${esc(w.title || "주제 공개 예정")}</span>
            <span class="wk-tags">
              ${first ? `<span class="wk-date">${first.start.getMonth() + 1}/${first.start.getDate()}</span>` : ""}
              ${allCancelled ? `<span class="badge badge-gray">휴강</span>` : ""}
              ${eb ? `<span class="badge badge-ebook">📖 eBook</span>` : ""}
              ${w.assignment ? (sub ? `<span class="badge badge-ok">제출 완료</span>` : `<span class="badge badge-pink">과제</span>`) : ""}
              ${w.week === cur && first ? `<span class="badge badge-violet">이번 주</span>` : ""}
            </span>
          </summary>
          <div class="week-body">
            <div class="wb-row">
              <h4>수업 일시 · 장소</h4>
              ${w.sessions.length
                ? `<ul class="sess">${w.sessions
                    .map((s) => `<li class="${s.cancelled ? "is-cancel" : ""}"><b>${fmtDate(s.start)}</b> ${fmtTime(s.start)}–${fmtTime(s.end)} · ${esc(s.place || "장소 추후 안내")}${s.cancelled ? ' <span class="badge badge-gray">휴강</span>' : ""}</li>`)
                    .join("")}</ul>`
                : `<p class="muted">학기 일정 공개 예정</p>`}
            </div>
            <div class="wb-row">
              <h4>학습 내용</h4>
              <p class="pre">${esc(w.plan.content || "추후 안내 예정")}</p>
            </div>
            ${eb ? `<div class="wb-row wb-ebook"><h4>이번 주 eBook</h4><a class="ebook-link" href="${esc(eb.href)}"><span class="el-ic" aria-hidden="true">📖</span><span><b>${esc(eb.title)}</b><small>눌러서 읽기</small></span><i aria-hidden="true">→</i></a></div>` : ""}
            ${w.plan.video ? `<div class="wb-row"><h4>참고 영상</h4>${videoHtml(w.plan.video)}</div>` : ""}
            ${w.assignment ? assignmentHtml(w, sub, opts, o) : ""}
          </div>
        </details>`;
      })
      .join("")}</div>`;

    el.querySelectorAll(".video-poster").forEach((b) =>
      b.addEventListener("click", () => {
        const id = b.parentElement.dataset.yt;
        b.parentElement.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1" title="참고 영상" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen loading="lazy"></iframe>`;
      })
    );
    el.querySelectorAll(".js-submit").forEach((b) =>
      b.addEventListener("click", () => opts.onSubmit && opts.onSubmit(weeks.find((w) => w.week === Number(b.dataset.week))))
    );
    tickCountdowns();
    return weeks;
  }

  function assignmentHtml(w, sub, opts, o) {
    const a = w.assignment;
    const due = a.dueAt;
    const r = due ? remain(due) : null;
    const closed = r && r.over && !o.allowLate;
    let action;
    if (opts.mode === "student") {
      const label = sub ? "다시 제출" : r && r.over ? "지각 제출" : "제출하기";
      action = closed
        ? `<button class="btn btn-ghost btn-sm" disabled>제출 마감</button>`
        : `<button type="button" class="btn btn-primary btn-sm js-submit" data-week="${w.week}">${label}</button>`;
    } else {
      action = `<a class="btn btn-primary btn-sm" href="${esc(opts.submitHref ? opts.submitHref(w.week) : "#")}">제출하기</a>`;
    }
    const req = a.checklist.filter((c) => c.required).length;
    return `
      <div class="wb-row assign">
        <div class="assign-head">
          <h4>과제 · ${esc(a.title)}</h4>
          ${due ? `<span class="countdown ${r.urgent ? "is-urgent" : ""} ${r.over ? "is-over" : ""}" data-due="${due.getTime()}">${r.text}</span>` : ""}
        </div>
        ${a.type === "text" && a.question ? `<div class="assign-q"><b>주제 질문</b><p class="pre">${esc(a.question)}</p></div>` : ""}
        ${a.desc ? `<p class="pre">${esc(a.desc)}</p>` : ""}
        <dl class="assign-meta">
          <div><dt>제출 방식</dt><dd>${a.type === "text" ? `글쓰기 · ${a.maxChars || 500}자 이내` : "파일 제출"}</dd></div>
          <div><dt>마감</dt><dd>${due ? fmtDateTime(due) : "추후 안내"}</dd></div>
          ${a.checklist.length ? `<div><dt>자가 점검</dt><dd>${a.checklist.length}개 기준 (필수 ${req}개)</dd></div>` : ""}
          ${sub ? `<div><dt>내 제출</dt><dd>${fmtDateTime(new Date(sub.submittedAt))}${sub.late ? ' <span class="badge badge-pink">지각</span>' : ""} · ${a.type === "text" ? `글 ${String(sub.answer || "").length}자` : `파일 ${sub.files.length}개`}</dd></div>` : ""}
        </dl>
        ${(() => {
          const g = sub && opts.gradeOf ? opts.gradeOf(w.week) : null;
          if (!g) return "";
          const sc = Math.max(0, Math.min(3, Math.round(Number(g.score) || 0)));
          return `<div class="grade-mini"><span class="grade-score grade-${sc}"><b>${sc}</b><small>/ 3</small></span><div><b>교수자 확인 피드백</b>${g.stale ? ' <span class="badge badge-gray">이전 제출물 기준</span>' : ""}<p class="pre">${esc(g.feedback || "")}</p></div></div>`;
        })()}
        <div class="assign-actions">${action}</div>
      </div>`;
  }

  /* ---------- 남은 시간 실시간 갱신 ---------- */
  function tickCountdowns() {
    document.querySelectorAll("[data-due]").forEach((el) => {
      const r = remain(new Date(Number(el.dataset.due)));
      el.textContent = r.text;
      el.classList.toggle("is-urgent", r.urgent);
      el.classList.toggle("is-over", r.over);
    });
  }
  setInterval(tickCountdowns, 1000);

  /* ---------- 월간 달력 ---------- */
  function renderCalendar(el, course, opts = {}) {
    const weeks = buildWeeks(course);
    const events = {};
    const add = (key, ev) => (events[key] = events[key] || []).push(ev);
    weeks.forEach((w) => {
      w.sessions.forEach((s) =>
        add(s.date, { type: s.cancelled ? "cancel" : "class", week: w.week, title: `${w.week}주차 ${s.cancelled ? "휴강" : "수업"}`, sub: w.title, time: `${fmtTime(s.start)}–${fmtTime(s.end)}`, place: s.place })
      );
      if (w.assignment && w.assignment.dueAt) {
        const d = w.assignment.dueAt;
        add(ymd(d), { type: "due", week: w.week, title: `${w.week}주차 과제 마감`, sub: w.assignment.title, time: fmtTime(d), dueAt: d });
      }
    });

    const today = new Date();
    const firstS = weeks[0] && weeks[0].sessions[0];
    const lastW = weeks[weeks.length - 1];
    const lastS = lastW && lastW.sessions[lastW.sessions.length - 1];
    let view = new Date(today.getFullYear(), today.getMonth(), 1);
    if (firstS && (today < firstS.start || (lastS && today > lastS.end))) view = new Date(firstS.start.getFullYear(), firstS.start.getMonth(), 1);
    let selected = null;

    function draw() {
      const y = view.getFullYear(), m = view.getMonth();
      const first = new Date(y, m, 1);
      const daysIn = new Date(y, m + 1, 0).getDate();
      const cells = [];
      for (let i = 0; i < first.getDay(); i++) cells.push(`<div class="cal-cell is-empty" aria-hidden="true"></div>`);
      for (let d = 1; d <= daysIn; d++) {
        const key = `${y}-${pad(m + 1)}-${pad(d)}`;
        const evs = events[key] || [];
        const isToday = key === ymd(today);
        const dow = (first.getDay() + d - 1) % 7;
        cells.push(`
          <button type="button" class="cal-cell ${isToday ? "is-today" : ""} ${selected === key ? "is-selected" : ""} ${evs.length ? "has-ev" : ""} ${dow === 0 ? "is-sun" : dow === 6 ? "is-sat" : ""}" data-date="${key}"
            aria-label="${m + 1}월 ${d}일${evs.length ? ", " + evs.map((e) => e.title).join(", ") : ""}">
            <span class="cal-d">${d}</span>
            <span class="cal-evs">${evs.map((e) => `<span class="ev ev-${e.type}"><span class="ev-txt">${e.type === "due" ? "마감" : e.type === "cancel" ? "휴강" : `${e.week}주`}</span></span>`).join("")}</span>
          </button>`);
      }
      el.innerHTML = `
        <div class="cal card">
          <div class="cal-head">
            <button type="button" class="slider-btn cal-prev" aria-label="이전 달">‹</button>
            <h3 aria-live="polite">${y}년 ${m + 1}월</h3>
            <button type="button" class="slider-btn cal-next" aria-label="다음 달">›</button>
          </div>
          <div class="cal-legend"><span><i class="ev-class"></i>수업</span><span><i class="ev-due"></i>과제 마감</span><span><i class="ev-cancel"></i>휴강</span><button type="button" class="btn btn-ghost btn-sm cal-today">오늘</button></div>
          <div class="cal-grid" role="grid">
            ${DAYS.map((d, i) => `<div class="cal-dow ${i === 0 ? "is-sun" : i === 6 ? "is-sat" : ""}">${d}</div>`).join("")}
            ${cells.join("")}
          </div>
          <div class="cal-detail" aria-live="polite">${detail()}</div>
        </div>`;
      el.querySelector(".cal-prev").onclick = () => { view = new Date(y, m - 1, 1); draw(); };
      el.querySelector(".cal-next").onclick = () => { view = new Date(y, m + 1, 1); draw(); };
      el.querySelector(".cal-today").onclick = () => { view = new Date(today.getFullYear(), today.getMonth(), 1); selected = ymd(today); draw(); };
      el.querySelectorAll(".cal-cell[data-date]").forEach((b) => (b.onclick = () => { selected = b.dataset.date; draw(); el.querySelector(`[data-date="${selected}"]`).focus(); }));
      el.querySelectorAll(".js-goweek").forEach((b) => (b.onclick = () => opts.onWeek && opts.onWeek(Number(b.dataset.week))));
    }
    function detail() {
      if (!selected) return `<p class="muted">날짜를 누르면 수업과 과제 마감 내용을 볼 수 있습니다.</p>`;
      const d = parseDate(selected);
      const evs = events[selected] || [];
      return `<h4>${fmtDate(d)}</h4>${
        evs.length
          ? `<ul class="cal-list">${evs
              .map((e) => `<li class="ev-${e.type}">
                  <div><b>${esc(e.title)}</b>${e.sub ? ` · ${esc(e.sub)}` : ""}</div>
                  <div class="muted">${e.type === "due" ? `마감 ${e.time} · <span data-due="${e.dueAt.getTime()}"></span>` : `${e.time}${e.place ? " · " + esc(e.place) : ""}`}</div>
                  ${opts.onWeek ? `<button type="button" class="btn btn-ghost btn-sm js-goweek" data-week="${e.week}">${e.week}주차 자세히</button>` : ""}
                </li>`)
              .join("")}</ul>`
          : `<p class="muted">일정이 없습니다.</p>`
      }`;
    }
    draw();
    tickCountdowns();
  }

  function openWeek(container, week) {
    const d = container.querySelector(`details.week[data-week="${week}"]`);
    if (!d) return;
    d.open = true;
    d.scrollIntoView({ behavior: "smooth", block: "start" });
    d.classList.add("flash");
    setTimeout(() => d.classList.remove("flash"), 1500);
  }

  window.Sched = { weeklyDefaults, weekAssignment, fileWeeks, DAYS, parseDate, ymd, at, fmtDate, fmtTime, fmtDateTime, remain, buildWeeks, currentWeek, sessionState, renderWeeks, renderCalendar, openWeek, tickCountdowns };
})();
