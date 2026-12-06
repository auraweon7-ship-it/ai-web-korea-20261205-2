/* 홈 '학습 로드맵' 섹션 — 교과목별 수강 전(사전 학습) · 수강 중(강의 정보) · 수강 후(경쟁력)
 * 내용: config.js 의 courses[].pathway(prep · outcomes · careers) + 교과목 일정·수업 방식 정보 */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function info(c) {
    const s = c.schedule || {};
    const o = c.ops || {};
    const lines = String(c.format || "").split("\n").map((x) => x.trim()).filter(Boolean);
    const evalLine = lines.find((l) => /^평가\s*[:：]/.test(l));
    const method = lines.find((l) => l !== evalLine);
    return [
      ["기간", s.period],
      ["시간", s.time],
      ["장소", s.place],
      ["정원", o.capacity ? `${o.capacity}명` : ""],
      ["수업 방식", method],
      ["평가", evalLine && evalLine.replace(/^평가\s*[:：]\s*/, "")],
      ["활용 도구", (c.tools || []).join(" · ")]
    ].filter(([, v]) => v);
  }

  const items = (arr) => arr.map((x, i) => `<li style="--i:${i}"><b>${esc(x.title)}</b><span>${esc(x.desc)}</span></li>`).join("");

  function panel(c) {
    const pw = c.pathway || {};
    const prep = pw.prep || [];
    const outs = pw.outcomes || [];
    const careers = pw.careers || [];
    return `
      <div class="pw-steps">
        <section class="pw-step">
          <header><span class="pw-no">01</span><div><small>BEFORE</small><h3>수강 전 · 사전 학습</h3></div></header>
          ${prep.length ? `<ul class="pw-list">${items(prep)}</ul>` : `<p class="muted">사전 준비 안내는 개강 전 공지됩니다.</p>`}
          ${(c.materials || []).length ? `<p class="pw-note"><b>준비물</b> ${c.materials.map(esc).join(" · ")}</p>` : ""}
        </section>
        <section class="pw-step">
          <header><span class="pw-no">02</span><div><small>DURING</small><h3>강의 정보</h3></div></header>
          <dl class="pw-info">${info(c).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
        </section>
        <section class="pw-step pw-after">
          <header><span class="pw-no">03</span><div><small>AFTER</small><h3>수강 후 · 경쟁력</h3></div></header>
          ${outs.length ? `<ul class="pw-list pw-outs">${items(outs)}</ul>` : `<p class="muted">입력 예정</p>`}
        </section>
      </div>
      <div class="pw-foot">
        ${careers.length ? `<div class="pw-careers"><span>이어지는 진로</span><ul>${careers.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : "<div></div>"}
        <div class="pw-cta">
          <a class="btn btn-ghost" href="course.html?id=${encodeURIComponent(c.id)}#curriculum">주차별 커리큘럼</a>
          ${c.enrollOpen ? `<a class="btn btn-primary" href="course.html?id=${encodeURIComponent(c.id)}">수강 신청하기</a>` : ""}
        </div>
      </div>`;
  }

  function render(root, cfg) {
    const courses = Store.publicCourses(cfg);
    if (!root) return;
    if (!courses.length) { root.hidden = true; return; }
    root.hidden = false;
    const tabs = root.querySelector(".pw-tabs");
    const body = root.querySelector(".pw-body");
    tabs.innerHTML = courses
      .map((c, i) => `<button type="button" role="tab" id="pw-tab-${i}" aria-controls="pw-panel" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}"><em>${String(i + 1).padStart(2, "0")}</em>${esc(c.title)}</button>`)
      .join("");
    const btns = [...tabs.querySelectorAll("button")];
    function show(i, focus) {
      btns.forEach((b, k) => { b.setAttribute("aria-selected", k === i); b.tabIndex = k === i ? 0 : -1; });
      body.setAttribute("aria-labelledby", `pw-tab-${i}`);
      body.innerHTML = panel(courses[i]);
      body.classList.remove("is-in"); void body.offsetWidth; body.classList.add("is-in");
      if (tabs.scrollWidth > tabs.clientWidth) tabs.scrollTo({ left: btns[i].offsetLeft - 16, behavior: "smooth" });
      if (focus) btns[i].focus();
    }
    btns.forEach((b, i) => (b.onclick = () => show(i)));
    tabs.addEventListener("keydown", (e) => {
      const cur = btns.findIndex((b) => b.getAttribute("aria-selected") === "true");
      if (e.key === "ArrowRight") show((cur + 1) % btns.length, true);
      if (e.key === "ArrowLeft") show((cur - 1 + btns.length) % btns.length, true);
    });
    show(0);
  }

  window.Pathway = { render };
})();
