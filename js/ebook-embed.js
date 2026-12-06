
/* ---------- 주차별 eBook 뷰어 (embed) — 교과목 페이지 커리큘럼 아래 · 관리자 'eBook 제작' 탭 공용 ----------
 * 수강 승인 학생: 게시된 주차 eBook 을 이 자리에서 바로 읽기 (주차 선택 · 이전/다음 · 크게 보기)
 * 그 외: 잠금 안내 (eBook 파일은 수강생에게만 내려갑니다)
 * eBook 은 격리된 틀(iframe sandbox, 다른 출처 취급) 안에서 열려 사이트 로그인 정보에 접근할 수 없습니다. */
function renderEbookEmbed(el, c, { enrolled, pending, books, admin = false, start = "" }) {
  if (!el) return null;
  const { esc } = UI;
  const head = (sub) => `<div class="ee-head"><div><p class="kicker">eBook Reader</p><h3>${UI.emo("📖")}주차별 eBook</h3></div>${sub || ""}</div>`;
  if (!enrolled) {
    const user = DB.currentUser();
    const here = `course.html?id=${encodeURIComponent(c.id)}#ebook-embed`;
    const btn = !user
      ? `<a class="btn btn-primary btn-sm" href="login.html?next=${encodeURIComponent(here)}">로그인하고 읽기</a>`
      : pending ? `<span class="badge badge-gray">수강 승인 대기 중</span>`
      : c.enrollOpen ? `<button type="button" class="btn btn-primary btn-sm js-enroll-eb">수강 신청</button>` : "";
    el.innerHTML = `${head()}<div class="ee-lock"><span class="ee-lock-ic" aria-hidden="true">🔒</span><div><b>수강생 전용 읽기 자료</b><p class="muted">주차마다 게시되는 eBook은 수강 승인된 학생이 이 자리에서 바로 읽을 수 있습니다.</p></div>${btn}</div>`;
    el.querySelector(".js-enroll-eb")?.addEventListener("click", () => (location.href = c.enrollUrl || `enroll.html?id=${encodeURIComponent(c.id)}`));
    return null;
  }
  const list = (books || []).slice().sort((a, b) => a.week - b.week);
  if (!list.length) {
    el.innerHTML = `${head()}<div class="ee-lock"><span class="ee-lock-ic" aria-hidden="true">📚</span><div><b>아직 게시된 eBook이 없습니다</b><p class="muted">${admin ? `${esc(c.title)}에 eBook을 배포하면 이곳에서 학생 화면과 똑같이 읽어 볼 수 있습니다.` : "교수자가 주차 eBook을 배포하면 이곳에서 바로 읽을 수 있습니다."}</p></div></div>`;
    return null;
  }
  const weeks = Sched.buildWeeks(c);
  const cur = Sched.currentWeek(weeks);
  const titleOf = (w) => (w === 0 ? "전체 주차 통합본" : (weeks.find((x) => x.week === w) || {}).title || "");
  const label = (w) => (w === 0 ? "📚 통합본" : `${w}주차`);
  // 기본: 이번 주 eBook → 없으면 통합본(0주차) → 없으면 이번 주 이전의 가장 최근 것 → 첫 eBook
  let idx = list.findIndex((b) => b.week === cur);
  if (idx < 0) idx = list.findIndex((b) => b.week === 0);
  if (idx < 0) { const before = list.filter((b) => b.week <= cur); idx = before.length ? list.indexOf(before[before.length - 1]) : 0; }
  if (start) { const si = list.findIndex((b) => b.id === start); if (si >= 0) idx = si; }   // 바깥에서 고른 eBook 부터 열기
  const cache = new Map();

  el.innerHTML = `
    ${head(`<span class="muted ee-count">${list.length}권</span>`)}
    <div class="ee-chips" role="tablist" aria-label="eBook 주차 선택">
      ${list.map((b, i) => `<button type="button" role="tab" class="ee-chip${b.week === cur ? " is-now" : ""}" data-i="${i}" title="${esc(b.title)}">${label(b.week)}</button>`).join("")}
    </div>
    <div class="ee-reader" id="ee-reader">
      <div class="ee-bar">
        <button type="button" class="ee-nav" id="ee-prev" aria-label="이전 eBook">‹</button>
        <div class="ee-title"><small id="ee-week"></small><b id="ee-name"></b></div>
        <button type="button" class="ee-nav" id="ee-next" aria-label="다음 eBook">›</button>
        <span class="ee-actions">
          <select class="ee-goto" id="ee-goto" aria-label="통합본에서 주차로 이동" hidden>
            <option value="">주차로 이동…</option>${weeks.map((w) => `<option value="${w.week}">${w.week}주차${w.title ? ` · ${esc(w.title)}` : ""}</option>`).join("")}
          </select>
          ${admin ? "" : `<a class="btn btn-ghost btn-sm" id="ee-open" target="_blank" rel="noopener">새 창 ↗</a>`}
          <button type="button" class="btn btn-primary btn-sm" id="ee-full">크게 보기</button>
        </span>
      </div>
      <div class="ee-stage"><p class="muted ee-msg" id="ee-msg">불러오는 중…</p>
        <iframe id="ee-frame" title="eBook" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals" referrerpolicy="no-referrer"></iframe></div>
    </div>`;
  const $ = (q) => el.querySelector(q);
  const frame = $("#ee-frame"), msg = $("#ee-msg"), reader = $("#ee-reader");
  async function show(i) {
    idx = Math.max(0, Math.min(list.length - 1, i));
    const b = list[idx];
    el.querySelectorAll(".ee-chip").forEach((x) => { const on = Number(x.dataset.i) === idx; x.classList.toggle("is-on", on); x.setAttribute("aria-selected", on); });
    $("#ee-week").textContent = b.week ? `${b.week}주차${titleOf(b.week) ? ` · ${titleOf(b.week)}` : ""}` : "📚 전체 주차 통합본";
    $("#ee-goto").hidden = b.week !== 0;
    $("#ee-goto").value = "";
    $("#ee-name").textContent = b.title;
    if ($("#ee-open")) $("#ee-open").href = `ebook.html?course=${encodeURIComponent(c.id)}&id=${encodeURIComponent(b.id)}`;
    $("#ee-prev").disabled = idx === 0;
    $("#ee-next").disabled = idx === list.length - 1;
    msg.hidden = false; msg.textContent = "불러오는 중…"; frame.hidden = true;
    try {
      if (!cache.has(b.id)) cache.set(b.id, await (await DB.ebookBlob(c.id, b.id)).text());
      if (list[idx] !== b) return;   // 그 사이 다른 주차를 골랐으면 무시
      UI.mountEbook(frame, cache.get(b.id));
      frame.hidden = false; msg.hidden = true;
    } catch (e) {
      msg.textContent = `eBook을 열 수 없습니다: ${e.message}`;
    }
  }
  el.querySelectorAll(".ee-chip").forEach((x) => (x.onclick = () => show(Number(x.dataset.i))));
  // 통합본 안에서 주차(장)로 이동 — 격리된 틀이라 주소 대신 메시지로 요청 (값은 주차 번호뿐)
  $("#ee-goto").onchange = (e) => {
    const wk = Number(e.target.value);
    if (!wk) return;
    if (frame.dataset.ebMode === "static") {   // 정적 읽기(스크립트 없는 같은 출처 틀): 바깥에서 직접 그 장으로 스크롤
      try { frame.contentDocument.getElementById(`week-${wk}`)?.scrollIntoView({ block: "start" }); } catch (err) { /* 무시 */ }
    } else frame.contentWindow?.postMessage({ type: "cjh-goto-week", week: wk }, "*");
  };
  $("#ee-prev").onclick = () => show(idx - 1);
  $("#ee-next").onclick = () => show(idx + 1);
  const full = $("#ee-full");
  full.onclick = () => {
    const on = reader.classList.toggle("is-full");
    full.textContent = on ? "작게 보기" : "크게 보기";
    document.body.style.overflow = on ? "hidden" : "";
  };
  // Esc 로 크게 보기 닫기 (관리자 탭처럼 다시 그려지는 곳에서도 처리기가 쌓이지 않도록 하나만 둠)
  window.__eeEsc = () => { if (reader.isConnected && reader.classList.contains("is-full")) full.click(); };
  if (!window.__eeEscBound) { window.__eeEscBound = true; document.addEventListener("keydown", (e) => { if (e.key === "Escape") window.__eeEsc?.(); }); }
  // 주차 목록의 '이번 주 eBook' 링크 → 페이지 이동 대신 아래 뷰어에서 열기
  document.querySelectorAll("#weeks .ebook-link").forEach((a) => a.addEventListener("click", (e) => {
    const id = new URL(a.href, location.href).searchParams.get("id");
    const i = list.findIndex((b) => b.id === id);
    if (i < 0) return;
    e.preventDefault();
    show(i);
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  show(idx);
  // 바깥(관리자 게시 목록 등)에서 특정 eBook 열기
  return { open: (id) => { const i = list.findIndex((b) => b.id === id); if (i >= 0) { show(i); el.scrollIntoView({ behavior: "smooth", block: "start" }); } } };
}
