/* 과목별 수강 신청서 (로그인한 승인 회원 전용 · 계정 생성은 signup.html) */
(async function () {
  const { esc } = UI;
  await DB.init();
  const cfg = await Store.load();
  const id = UI.qs("id");
  const c = id ? Store.findCourse(cfg, id) : null;
  const root = document.getElementById("root");
  let user = DB.currentUser();

  UI.renderHeader(cfg, id);
  UI.renderFooter(cfg);
  UI.initTopButton();

  const box = (html) => (root.innerHTML = `<section class="section"><div class="container container-narrow">${html}</div></section>`);
  const backLink = c ? `<a class="btn btn-ghost" href="course.html?id=${encodeURIComponent(c.id)}">교과목 소개로</a>` : `<a class="btn btn-ghost" href="index.html#courses">개설 교과목</a>`;

  if (!c || !c.visible) {
    box(`<div class="card course-empty"><div class="ce-icon"></div><h1 style="font-size:1.4rem"><span class="t-emo" aria-hidden="true">⏳</span>교과목 공개 예정</h1><p class="muted">신청할 수 있는 교과목이 아닙니다.</p>${backLink}</div>`);
    return;
  }
  document.title = `수강 신청 · ${c.title}`;
  const o = Store.ops(c);

  if (!user) { // 계정은 회원가입(관리자 승인)으로만 만듭니다
    const nx = encodeURIComponent("enroll.html?id=" + c.id);
    box(`<div class="card course-empty"><div class="ce-icon"></div><h1 style="font-size:1.4rem"><span class="t-emo" aria-hidden="true">🔑</span>로그인 후 신청할 수 있습니다</h1>
      <p class="muted">${esc(c.title)} 수강 신청은 승인된 회원만 할 수 있습니다.<br>처음이라면 회원가입에서 이 교과목을 선택해 주세요. 관리자가 계정을 승인하면 바로 강의실이 열립니다.</p>
      <div class="course-cta" style="justify-content:center"><a class="btn btn-primary" href="signup.html?course=${encodeURIComponent(c.id)}">회원가입</a><a class="btn btn-ghost" href="login.html?next=${nx}">로그인</a>${backLink}</div></div>`);
    return;
  }
  const enr = await DB.enrollmentOf(c.id);
  if (enr && enr.status === "approved") {
    box(`<div class="card course-empty"><div class="ce-icon"></div><h1 style="font-size:1.4rem"><span class="t-emo" aria-hidden="true">✅</span>이미 신청한 교과목입니다</h1><p class="muted">${esc(c.title)} — 내 강의실에서 수업을 이어가세요.</p>
      <div class="course-cta" style="justify-content:center"><a class="btn btn-primary" href="classroom.html?id=${encodeURIComponent(c.id)}">내 강의실로</a>${backLink}</div></div>`);
    return;
  }
  if (enr && enr.status === "pending") {
    box(`<div class="card course-empty"><div class="ce-icon"></div><h1 style="font-size:1.4rem"><span class="t-emo" aria-hidden="true">⏳</span>승인 대기 중입니다</h1><p class="muted">${esc(c.title)} 수강 신청이 접수되었습니다. 교수자가 승인하면 내 강의실이 열립니다.</p>${backLink}</div>`);
    return;
  }
  if (!c.enrollOpen) {
    box(`<div class="card course-empty"><div class="ce-icon"></div><h1 style="font-size:1.4rem"><span class="t-emo" aria-hidden="true">🚫</span>수강 신청 기간이 아닙니다</h1><p class="muted">${esc(c.title)}의 신청 일정은 추후 안내됩니다.</p>${backLink}</div>`);
    return;
  }
  const taken = await DB.seatCount(c.id);
  if (o.capacity && taken >= o.capacity) {
    box(`<div class="card course-empty"><div class="ce-icon"></div><h1 style="font-size:1.4rem"><span class="t-emo" aria-hidden="true">🙏</span>정원이 마감되었습니다</h1><p class="muted">정원 ${o.capacity}명이 모두 찼습니다.</p>${backLink}</div>`);
    return;
  }

  const lock = user ? "readonly" : "";
  const seats = o.capacity ? `<span class="badge badge-violet">잔여 ${o.capacity - taken}석 / 정원 ${o.capacity}명</span>` : "";
  box(`
    <div class="card">
      <nav class="breadcrumb"><a href="index.html">교수자 홈</a> › <a href="course.html?id=${encodeURIComponent(c.id)}">${esc(c.title)}</a> › 수강 신청</nav>
      <div class="course-badges">${c.semester ? `<span class="badge badge-pink">${esc(c.semester)}</span>` : ""}${seats}</div>
      <h1 style="font-size:1.6rem"><span class="t-emo" aria-hidden="true">📝</span>수강 신청서</h1>
      <p class="muted" style="margin-top:-4px">${esc(c.title)} · <span class="req">*</span> 표시는 필수 항목입니다.</p>
      ${user ? `<div class="notice-bar" style="background:var(--violet-100);color:var(--violet-600)">${esc(user.name)}님(${esc(user.studentId || user.email)})으로 로그인되어 있습니다. 기본 정보는 계정 정보로 채워집니다.</div>`
             : `<div class="notice-bar" style="background:var(--violet-100);color:var(--violet-600)">이미 계정이 있나요? <a href="login.html?next=${encodeURIComponent("enroll.html?id=" + c.id)}">로그인 후 신청</a>하면 입력이 간편해집니다.</div>`}
      <form id="ef" class="form-grid" novalidate>
        <div class="field full"><h3 class="form-h">기본 정보</h3></div>
        ${f("name", "이름", { req: 1, val: user && user.name, attrs: `autocomplete="name" ${lock}` })}
        ${f("studentId", "학번", { req: 1, val: user && user.studentId, ph: "숫자 10자리", attrs: `inputmode="numeric" maxlength="10" ${lock}` })}
        ${f("dept", "소속 학과", { req: 1, val: user && user.dept, ph: "예: 교육학과" })}
        <div class="field">
          <label for="f-year">학년 <span class="req">*</span></label>
          <select id="f-year" name="year" required aria-describedby="e-year">
            <option value="">선택하세요</option>
            ${["1학년", "2학년", "3학년", "4학년", "5학년 이상", "대학원생", "기타"].map((y) => `<option ${user && user.year === y ? "selected" : ""}>${y}</option>`).join("")}
          </select>
          <p class="err" id="e-year"></p>
        </div>
        ${f("email", "이메일", { req: 1, type: "email", val: user && user.email, ph: "name@korea.ac.kr", attrs: `autocomplete="email" ${lock}` })}
        ${f("phone", "연락처", { req: 1, type: "tel", val: user && user.phone, ph: "010-0000-0000", attrs: `autocomplete="tel"` })}
        <div class="field full">
          <label for="f-motivation">신청 동기 <span class="req">*</span><span class="hint">20자 이상</span></label>
          <textarea id="f-motivation" name="motivation" rows="4" maxlength="1000" placeholder="이 교과목을 신청한 이유와 기대하는 점을 적어 주세요." aria-describedby="e-motivation"></textarea>
          <div class="counter"><span id="m-count">0</span>/1000</div>
          <p class="err" id="e-motivation"></p>
        </div>
        ${user ? "" : `
        <div class="field full"><h3 class="form-h">계정 만들기</h3><p class="muted" style="margin:0;font-size:.88rem">내 강의실 로그인에 사용합니다. (학번 또는 이메일 + 비밀번호)</p></div>
        ${f("password", "비밀번호", { req: 1, type: "password", ph: "영문+숫자 8자 이상", attrs: `autocomplete="new-password"` })}
        ${f("password2", "비밀번호 확인", { req: 1, type: "password", attrs: `autocomplete="new-password"` })}`}
        <div class="field full">
          <label class="check"><input type="checkbox" name="agree" aria-describedby="e-agree"> <span><b>개인정보 수집·이용에 동의합니다.</b> <span class="req">*</span><br><span class="muted" style="font-size:.85rem">수집 항목: 이름, 학번, 학과, 학년, 이메일, 연락처 · 목적: 수강 관리 및 수업 운영 안내 · 보유 기간: 해당 학기 종료 후 1년</span></span></label>
          <p class="err" id="e-agree"></p>
        </div>
        <div class="form-actions full">
          ${backLink}
          <button class="btn btn-primary" type="submit">신청서 제출</button>
        </div>
      </form>
    </div>`);

  function f(name, label, { req, type = "text", val = "", ph = "", attrs = "" }) {
    return `<div class="field">
      <label for="f-${name}">${label}${req ? ' <span class="req">*</span>' : ""}</label>
      <input id="f-${name}" name="${name}" type="${type}" value="${esc(val || "")}" placeholder="${esc(ph)}" aria-describedby="e-${name}" ${attrs}>
      <p class="err" id="e-${name}"></p>
    </div>`;
  }

  const form = document.getElementById("ef");
  const mc = document.getElementById("m-count");
  form.motivation.addEventListener("input", () => (mc.textContent = form.motivation.value.length));

  const rules = {
    name: (v) => (!v ? "이름을 입력해 주세요." : !/^[가-힣a-zA-Z\s]{2,30}$/.test(v) ? "이름은 한글 또는 영문 2자 이상으로 입력해 주세요." : ""),
    studentId: (v) => (!v ? "학번을 입력해 주세요." : !/^\d{10}$/.test(v) ? "학번은 숫자 10자리입니다." : ""),
    dept: (v) => (!v ? "소속 학과를 입력해 주세요." : ""),
    year: (v) => (!v ? "학년을 선택해 주세요." : ""),
    email: (v) => (!v ? "이메일을 입력해 주세요." : !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? "이메일 형식이 올바르지 않습니다." : ""),
    phone: (v) => (!v ? "연락처를 입력해 주세요." : !/^01[016789]-?\d{3,4}-?\d{4}$/.test(v) ? "010-0000-0000 형식으로 입력해 주세요." : ""),
    motivation: (v) => (!v ? "신청 동기를 입력해 주세요." : v.length < 20 ? `20자 이상 입력해 주세요. (현재 ${v.length}자)` : ""),
    password: (v) => (!v ? "비밀번호를 입력해 주세요." : v.length < 8 || !/[a-zA-Z]/.test(v) || !/\d/.test(v) ? "영문과 숫자를 포함해 8자 이상으로 입력해 주세요." : ""),
    password2: (v) => (!v ? "비밀번호를 한 번 더 입력해 주세요." : v !== form.password.value ? "비밀번호가 일치하지 않습니다." : ""),
    agree: () => (!form.agree.checked ? "개인정보 수집·이용에 동의해야 신청할 수 있습니다." : "")
  };

  function check(name) {
    const el = form.elements[name];
    if (!el) return "";
    const v = el.type === "checkbox" ? el.checked : String(el.value).trim();
    const msg = rules[name](v);
    document.getElementById("e-" + name).textContent = msg;
    el.setAttribute("aria-invalid", msg ? "true" : "false");
    el.closest(".field").classList.toggle("has-err", !!msg);
    return msg;
  }
  Object.keys(rules).forEach((n) => {
    const el = form.elements[n];
    if (!el) return;
    el.addEventListener("blur", () => check(n));
    el.addEventListener("change", () => check(n));
    el.addEventListener("input", () => el.closest(".field").classList.contains("has-err") && check(n));
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const bad = Object.keys(rules).filter((n) => form.elements[n] && check(n));
    if (bad.length) {
      form.elements[bad[0]].focus();
      UI.toast(`필수 항목 ${bad.length}개를 확인해 주세요.`);
      return;
    }
    const v = (n) => String(form.elements[n].value).trim();
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = "제출 중…";
    try {
      if (!user) {
        user = await DB.register({ name: v("name"), studentId: v("studentId"), dept: v("dept"), year: v("year"), email: v("email"), phone: v("phone"), password: form.password.value });
      } else {
        await DB.updateProfile({ dept: v("dept"), year: v("year"), phone: v("phone") });
      }
      const e2 = await DB.enroll(c.id, { motivation: v("motivation") }); // 정원 · 기간 검증은 서버(RPC)에서 다시 수행
      UI.renderHeader(cfg, id);
      const ok = e2.status === "approved";
      box(`<div class="card course-empty" style="border-style:solid">
        <div class="ce-icon">${ok ? "" : ""}</div>
        <h1 style="font-size:1.5rem"><span class="t-emo" aria-hidden="true">🎉</span>${ok ? "수강 신청이 완료되었습니다" : "수강 신청이 접수되었습니다"}</h1>
        <p class="muted">${esc(user.name)}님, <b>${esc(c.title)}</b> 수강 신청이 접수되었습니다.<br>${ok ? "내 강의실에서 공지 확인, 출석 체크, 과제 제출을 할 수 있습니다." : "교수자가 승인하면 내 강의실이 열립니다."}</p>
        <div class="course-cta" style="justify-content:center">${ok ? `<a class="btn btn-primary" href="classroom.html?id=${encodeURIComponent(c.id)}">내 강의실로 이동</a>` : ""}${backLink}</div>
      </div>`);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      UI.toast(err.message);
      btn.disabled = false;
      btn.textContent = "신청서 제출";
    }
  });
})();
