/* 대문 히어로 슬라이드 (모션 그래픽)
 *  1번: 개설 교과목 전체 소개 / 2번~: 공개된 교과목별 특징
 *  내용은 config.js(또는 관리자 화면)의 교과목 정보에서 자동으로 만들어집니다. */
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad = (n) => String(n).padStart(2, "0");

  /* ---- 슬라이드별 배경 모션 그래픽 (SVG) ---- */
  const ART = {
    // 세 개의 궤도 — 세 교과목이 하나의 흐름으로
    orbit: () => `
      <svg viewBox="0 0 400 400" class="art art-orbit" aria-hidden="true">
        <g class="spin s1"><circle cx="200" cy="200" r="150" class="ln dash"/><circle cx="350" cy="200" r="7" class="dot acc"/></g>
        <g class="spin s2"><circle cx="200" cy="200" r="105" class="ln"/><circle cx="200" cy="95" r="6" class="dot"/></g>
        <g class="spin s3"><circle cx="200" cy="200" r="60" class="ln dash"/><circle cx="140" cy="200" r="5" class="dot acc"/></g>
        <circle cx="200" cy="200" r="16" class="core"/>
      </svg>`,
    // 경력 경로 — 선이 그려지며 이정표가 차례로 나타남
    path: () => `
      <svg viewBox="0 0 400 400" class="art art-path" aria-hidden="true">
        <g class="grid-faint">${[80, 160, 240, 320].map((v) => `<line x1="${v}" y1="30" x2="${v}" y2="370"/><line x1="30" y1="${v}" x2="370" y2="${v}"/>`).join("")}</g>
        <path class="draw" d="M40 330 C 110 330, 110 250, 170 240 S 230 160, 290 150 S 340 80, 360 60"/>
        ${[[40, 330], [170, 240], [290, 150], [360, 60]].map(([x, y], i) => `<g class="pop" style="--d:${0.5 + i * 0.45}s"><circle cx="${x}" cy="${y}" r="${i === 3 ? 10 : 7}" class="${i === 3 ? "dot acc" : "dot"}"/><circle cx="${x}" cy="${y}" r="18" class="ring"/></g>`).join("")}
      </svg>`,
    // 설계 블록 — 격자 위에 블록이 하나씩 쌓임
    blocks: () => {
      const cells = [];
      for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) {
        const on = [0, 1, 2, 3, 6, 7, 8, 12, 13, 18, 24].includes(r * 5 + c);
        cells.push(`<rect x="${48 + c * 62}" y="${48 + r * 62}" width="52" height="52" class="${on ? "blk" : "cell"} ${on && (r * 5 + c) % 4 === 0 ? "acc" : ""}" style="--d:${(r + c) * 0.12}s"/>`);
      }
      return `<svg viewBox="0 0 400 400" class="art art-blocks" aria-hidden="true">${cells.join("")}</svg>`;
    },
    // 경청의 파동 — 중심에서 퍼져 나가는 원
    ripple: () => `
      <svg viewBox="0 0 400 400" class="art art-ripple" aria-hidden="true">
        ${[0, 1, 2, 3].map((i) => `<circle cx="200" cy="200" r="40" class="wave" style="--d:${i * 1.1}s"/>`).join("")}
        <circle cx="160" cy="200" r="22" class="dot"/>
        <circle cx="240" cy="200" r="22" class="dot acc"/>
      </svg>`
  };
  const COURSE_ART = ["path", "blocks", "ripple"];

  /* ---- 사선 알약형 사진 띠 (참고 디자인) ----
     사진 한 장을 비스듬한 알약 모양 여러 개로 잘라 보여 줍니다. 사진이 없으면 색 띠로 채웁니다. */
  const PILLS = [[18, 150, 92, 210], [120, 62, 92, 318], [222, 14, 92, 392], [324, 96, 92, 268]];
  const TINTS = ["#f5a524", "#149c74", "#2ba6de", "#f0582f"];
  let capSeq = 0;
  function capsules(photo, tint) {
    const id = `cap${++capSeq}`;
    // clipPath 안에는 <g> 를 쓸 수 없으므로 알약마다 회전을 직접 줍니다
    const rects = PILLS.map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${w / 2}" transform="rotate(38 220 220)"/>`).join("");
    const body = photo
      ? `<defs><clipPath id="${id}">${rects}</clipPath></defs>
         <image href="${esc(photo)}" x="-30" y="-30" width="500" height="500" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/>`
      : `<g transform="rotate(38 220 220)"><g class="pill-fill">${PILLS.map(([x, y, w, h], i) => `<rect class="pill" style="--i:${i}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${w / 2}" fill="${i % 2 ? tint : TINTS[(TINTS.indexOf(tint) + i) % TINTS.length]}" opacity="${i % 2 ? 1 : .85}"/>`).join("")}</g></g>`;
    return `<svg viewBox="-30 -30 500 500" class="art art-caps" aria-hidden="true">${body}
      <circle class="fdot" cx="12" cy="400" r="9" fill="#2ba6de"/>
      <circle class="fdot" cx="420" cy="300" r="10" fill="#f0582f" style="--d:1.2s"/>
      <circle class="fdot" cx="40" cy="20" r="6" fill="#8cc63f" style="--d:.6s"/>
    </svg>`;
  }

  /* ---- v1.4.0 슬라이드: 과목 색 무대 · 카드 덱 · 떠다니는 정보 카드 (교수 사진 없음) ---- */
  const SOFT = ["#fff3df", "#e3f4ee", "#e2f2fb", "#fde8e1"];
  const emoji = (c) => (window.UI ? UI.courseEmoji(c) : "");
  const tintOf = (i) => TINTS[i % TINTS.length];
  const softOf = (i) => SOFT[i % SOFT.length];
  const opsOf = (c) => (window.Store && Store.ops ? Store.ops(c) : c.ops || {});
  const days = (c) => {
    const o = opsOf(c);
    const D = (window.Sched && Sched.DAYS) || ["일", "월", "화", "수", "목", "금", "토"];
    return Array.isArray(o.days) && o.days.length ? o.days.map((d) => D[d]).join("·") + "요일" : "";
  };

  function slideOverview(courses, cfg) {
    const totalCap = courses.reduce((s, c) => s + (Number(c.ops?.capacity) || 0), 0);
    return `
      <span class="sc-ghost" aria-hidden="true">01</span>
      <div class="sc-text">
        <p class="sc-kicker"><span class="sc-chip">${esc(cfg.profile.name)} ${esc(cfg.profile.position)}</span><span>개설 교과목 ${courses.length}개</span></p>
        <h2 class="sc-title"><span class="t-emo" aria-hidden="true">✨</span>세 교과목,<br>하나의 배움</h2>
        <p class="sc-sub">${esc(cfg.profile.tagline || "")}</p>
        <div class="sc-actions">
          <a class="btn btn-primary" href="#courses">교과목 둘러보기</a>
          <a class="btn btn-ghost" href="#pathway">학습 로드맵</a>
        </div>
        <div class="sc-stats">
          <div><b data-count="${courses.length}">0</b><span>개설 교과목</span></div>
          <div><b data-count="${courses.reduce((s, c) => s + (Number(c.ops?.weeks) || 15), 0)}">0</b><span>총 수업 주차</span></div>
          ${totalCap ? `<div><b data-count="${totalCap}">0</b><span>전체 정원</span></div>` : ""}
        </div>
      </div>
      <div class="sc-art sc-art-deck">
        <span class="sc-orb" aria-hidden="true"></span>
        <span class="sc-bar b1" aria-hidden="true"></span><span class="sc-bar b2" aria-hidden="true"></span>
        <ol class="sc-deck">
          ${courses.slice(0, 4).map((c, i) => `
            <li style="--i:${i};--n:${Math.min(courses.length, 4)};--tint:${tintOf(i)};--soft:${softOf(i)}">
              <a href="course.html?id=${encodeURIComponent(c.id)}">
                <span class="dk-top"><span class="dk-emo">${emoji(c)}</span><em>${pad(i + 1)}</em></span>
                <b>${esc(c.title)}</b>
                <small>${esc(c.program || c.semester || "")}</small>
                <span class="dk-foot">${esc(c.schedule?.time || "")}<i aria-hidden="true">→</i></span>
              </a>
            </li>`).join("")}
        </ol>
      </div>`;
  }

  function slideCourse(c, i) {
    const feats = (c.features || []).slice(0, 4);
    const t = tintOf(i), o = opsOf(c);
    const facts = [
      days(c) && ["📅", days(c), o.startTime ? `${o.startTime}–${o.endTime || ""}` : (c.schedule?.time || "")],
      ["🗓️", `${Number(o.weeks) || 15}주`, "학기 운영"],
      Number(o.capacity) ? ["👥", `${Number(o.capacity)}명`, "수강 정원"] : null
    ].filter(Boolean);
    return `
      <span class="sc-ghost" aria-hidden="true">${pad(i + 2)}</span>
      <div class="sc-text">
        <p class="sc-kicker"><span class="sc-chip">${pad(i + 1)} · 교과목</span><span>${esc(c.semester || "")}${c.program ? ` · ${esc(c.program)}` : ""}</span></p>
        <h2 class="sc-title">${emoji(c)}${esc(c.title)}</h2>
        <p class="sc-sub">${esc(c.subtitle || "")}</p>
        <ol class="sc-feats">
          ${feats.map((f, k) => `<li style="--i:${k}"><em>${pad(k + 1)}</em><b>${esc(f.title)}</b></li>`).join("")}
        </ol>
        <div class="sc-actions">
          <a class="btn btn-primary" href="course.html?id=${encodeURIComponent(c.id)}">교과목 자세히 보기</a>
          ${c.enrollOpen ? `<a class="btn btn-ghost" href="enroll.html?id=${encodeURIComponent(c.id)}">수강 신청</a>` : ""}
        </div>
      </div>
      <div class="sc-art sc-art-course">
        <div class="caps-wrap" style="--tint:${t}">
          ${capsules(c.cover || "", t)}
          ${c.cover ? "" : `<div class="caps-emoji" aria-hidden="true">${esc((c.emoji) || (window.UI ? UI.courseEmoji(c).replace(/<[^>]+>/g, "") : "📘"))}</div>`}
        </div>
        ${facts.map((f, k) => `<div class="sc-fact f${k + 1}" style="--k:${k}"><span class="fi" aria-hidden="true">${f[0]}</span><span><b>${esc(f[1])}</b><small>${esc(f[2])}</small></span></div>`).join("")}
      </div>`;
  }

  function render(root, cfg) {
    const courses = Store.publicCourses(cfg);
    if (!root || !courses.length) { if (root) root.hidden = true; return; }
    const slides = [slideOverview(courses, cfg), ...courses.map(slideCourse)];
    const labels = ["개설 교과목 소개", ...courses.map((c) => c.title)];

    root.innerHTML = `
      <div class="container">
        <div class="sc-frame">
          <div class="sc-track">
            ${slides.map((s, i) => `<article class="sc-slide sc-${i === 0 ? "all" : "course"}" style="--tint:${i ? tintOf(i - 1) : TINTS[0]};--soft:${i ? softOf(i - 1) : "#fff7ea"}" role="group" aria-roledescription="슬라이드" aria-label="${i + 1} / ${slides.length}: ${esc(labels[i])}" ${i ? 'aria-hidden="true"' : ""}>${s}</article>`).join("")}
          </div>
          <div class="sc-nav">
            <button type="button" class="sc-arrow prev" aria-label="이전 슬라이드"></button>
            <div class="sc-dots" role="tablist" aria-label="슬라이드 선택">
              ${labels.map((l, i) => `<button type="button" role="tab" aria-label="${esc(l)}" aria-selected="${i === 0}"><span class="fill"></span><em>${pad(i + 1)}</em><span class="lb">${esc(i ? labels[i] : "전체 소개")}</span></button>`).join("")}
            </div>
            <button type="button" class="sc-arrow next" aria-label="다음 슬라이드"></button>
            <button type="button" class="sc-play" aria-label="자동 넘김 멈춤"></button>
          </div>
        </div>
      </div>`;

    const els = [...root.querySelectorAll(".sc-slide")];
    const dots = [...root.querySelectorAll(".sc-dots button")];
    const playBtn = root.querySelector(".sc-play");
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const DUR = 7000;
    let cur = -1, timer = null, playing = !reduce;
    root.style.setProperty("--sc-dur", DUR + "ms");

    function countUp(slide) {
      slide.querySelectorAll("[data-count]").forEach((b) => {
        const to = Number(b.dataset.count);
        if (reduce) return (b.textContent = to);
        const t0 = performance.now();
        const step = (t) => {
          const p = Math.min(1, (t - t0) / 1100);
          b.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
          if (p < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
    }

    function go(n) {
      n = (n + els.length) % els.length;
      if (n === cur) return;
      els.forEach((s, i) => {
        const on = i === n;
        s.classList.toggle("is-on", on);
        s.setAttribute("aria-hidden", on ? "false" : "true");
        s.querySelectorAll("a,button").forEach((a) => (a.tabIndex = on ? 0 : -1));
      });
      dots.forEach((d, i) => { d.setAttribute("aria-selected", i === n); d.classList.toggle("is-on", i === n); });
      // 진행 막대 애니메이션 다시 시작
      root.classList.remove("is-ticking"); void root.offsetWidth; if (playing) root.classList.add("is-ticking");
      cur = n;
      countUp(els[n]);
      schedule();
    }
    function schedule() { clearTimeout(timer); if (playing) timer = setTimeout(() => go(cur + 1), DUR); }
    function setPlaying(p) {
      playing = p;
      root.classList.toggle("is-paused", !p);
      playBtn.setAttribute("aria-label", p ? "자동 넘김 멈춤" : "자동 넘김 재생");
      root.classList.remove("is-ticking"); void root.offsetWidth; if (p) root.classList.add("is-ticking");
      schedule();
    }

    root.querySelector(".prev").onclick = () => go(cur - 1);
    root.querySelector(".next").onclick = () => go(cur + 1);
    dots.forEach((d, i) => (d.onclick = () => go(i)));
    playBtn.onclick = () => setPlaying(!playing);
    // 마우스를 올리거나 포커스가 있으면 잠시 멈춤
    const frame = root.querySelector(".sc-frame");
    frame.addEventListener("mouseenter", () => { clearTimeout(timer); root.classList.add("is-hold"); });
    frame.addEventListener("mouseleave", () => {
      root.classList.remove("is-hold", "is-ticking"); void root.offsetWidth;
      if (playing) root.classList.add("is-ticking");
      schedule();
    });
    root.addEventListener("keydown", (e) => {
      if (e.key === "ArrowLeft") go(cur - 1);
      if (e.key === "ArrowRight") go(cur + 1);
    });
    // 터치 스와이프
    let x0 = null;
    frame.addEventListener("touchstart", (e) => (x0 = e.touches[0].clientX), { passive: true });
    frame.addEventListener("touchend", (e) => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0;
      if (Math.abs(dx) > 40) go(cur + (dx < 0 ? 1 : -1));
      x0 = null;
    });
    document.addEventListener("visibilitychange", () => (document.hidden ? clearTimeout(timer) : schedule()));

    root.classList.toggle("is-paused", !playing);
    go(0);
  }

  window.Showcase = { render };
  // 교과목 상세 페이지 등에서 같은 사선 캡슐 그림을 쓰도록 공개
  window.Capsules = { svg: capsules, TINTS };
})();
