(async function () {
  const { esc, nl2br } = UI;
  await DB.init();
  const cfg = await Store.load();
  const p = cfg.profile;

  document.title = cfg.site.title;
  UI.renderHeader(cfg, "home");
  UI.renderFooter(cfg);
  UI.initTopButton();

  // 대문 슬라이드
  if (window.Showcase) Showcase.render(document.getElementById("showcase"), cfg);

  // 프로필
  const photo = document.getElementById("p-photo");
  photo.src = p.photo || "assets/profile-placeholder.svg";
  photo.alt = `${p.name} ${p.position} 사진`;
  photo.onerror = () => (photo.src = "assets/profile-placeholder.svg");
  document.getElementById("p-affil").textContent = p.affiliation;
  document.getElementById("p-name").innerHTML = `${esc(p.name)} ${esc(p.position)}${p.nameEn ? `<small>${esc(p.nameEn)}</small>` : ""}`;
  document.getElementById("p-tagline").textContent = p.tagline || "";
  document.getElementById("p-intro").innerHTML = nl2br(p.intro);

  // 연구·교육 분야
  const fields = (p.fields || []).filter(Boolean);
  document.getElementById("p-fields").innerHTML = fields.length
    ? fields.map((f) => `<li class="chip">${esc(f)}</li>`).join("")
    : `<li class="muted">분야 정보 입력 예정</li>`;

  // 학력 · 주요 경력 (둘 다 비어 있으면 섹션 숨김)
  const edu = (p.education || []).filter(Boolean);
  const career = (p.career || []).filter(Boolean);
  const li = (arr) => arr.length ? arr.map((x) => `<li>${esc(x)}</li>`).join("") : `<li class="muted">입력 예정</li>`;
  document.getElementById("p-edu").innerHTML = li(edu);
  document.getElementById("p-career").innerHTML = li(career);
  document.getElementById("bio").hidden = !edu.length && !career.length;

  // 개설 교과목 (공개 설정된 과목만)
  const area = document.getElementById("course-area");
  const list = Store.publicCourses(cfg);
  if (!list.length) {
    area.innerHTML = `
      <div class="card course-empty">
        <div class="ce-icon" aria-hidden="true"></div>
        <h3><span class="t-emo" aria-hidden="true">⏳</span>교과목 공개 예정</h3>
        <p class="muted">개설 교과목 정보가 곧 공개됩니다. 조금만 기다려 주세요.</p>
        <div class="course-slots" aria-hidden="true">
          <div class="course-slot">교과목 1 · 공개 예정</div>
          <div class="course-slot">교과목 2 · 공개 예정</div>
          <div class="course-slot">교과목 3 · 공개 예정</div>
        </div>
      </div>`;
  } else {
    area.innerHTML = `<div class="course-grid">${list
      .map((c) => {
        const s = c.schedule || {};
        return `
        <a class="card course-card" href="course.html?id=${encodeURIComponent(c.id)}">
          ${c.cover ? `<div class="cc-cover"><img src="${esc(c.cover)}" alt="" loading="lazy"></div>` : `<div class="cc-art" aria-hidden="true"><i></i><i></i><i></i><i></i></div>`}
          <div class="cc-top">
            <div class="cc-badges">
              ${c.semester ? `<span class="badge badge-pink">${esc(c.semester)}</span>` : ""}
              ${c.program ? `<span class="badge badge-violet">${esc(c.program)}</span>` : ""}
            </div>
            <h3>${UI.courseEmoji(c)}${esc(c.title)}</h3>
            ${c.subtitle ? `<p class="cc-sub">${esc(c.subtitle)}</p>` : ""}
          </div>
          <div class="cc-body">
            ${s.time ? `<div class="cc-meta"><span aria-hidden="true"></span><span>${esc(s.time)}</span></div>` : ""}
            ${s.place ? `<div class="cc-meta"><span aria-hidden="true"></span><span>${esc(s.place)}</span></div>` : ""}
            ${c.target ? `<div class="cc-meta"><span aria-hidden="true"></span><span>${esc(c.target.split("\n")[0])}</span></div>` : ""}
            <span class="cc-more">자세히 보기 →</span>
          </div>
        </a>`;
      })
      .join("")}</div>`;
  }

  // 학습 로드맵
  if (window.Pathway) Pathway.render(document.getElementById("pathway"), cfg);

  // 연락처
  const ct = p.contact || {};
  const rows = [
    ["", "이메일", ct.email && `<a href="mailto:${esc(ct.email)}">${esc(ct.email)}</a>`],
    ["", "연구실", ct.office && esc(ct.office)],
    ["", "전화", ct.phone && `<a href="tel:${esc(ct.phone.replace(/[^0-9+]/g, ""))}">${esc(ct.phone)}</a>`],
    ["", "면담 시간", ct.officeHours && esc(ct.officeHours)],
    ["", "홈페이지", ct.website && `<a href="${esc(ct.website)}" target="_blank" rel="noopener">${esc(ct.website)}</a>`]
  ];
  document.getElementById("p-contact").innerHTML = rows
    .map(
      ([icon, label, val]) => `
      <div class="contact-item">
        <span class="ci-icon" aria-hidden="true">${icon}</span>
        <div><dt>${label}</dt><dd>${val || '<span class="muted" style="font-weight:400">입력 예정</span>'}</dd></div>
      </div>`
    )
    .join("");

  UI.initReveal();
})();
