/* 회원가입 — 가입 후 관리자 승인이 있어야 로그인할 수 있습니다.
 * 수강 교과목을 여러 개 고를 수 있으며, 관리자가 계정을 승인하면 고른 교과목에 수강 등록됩니다. */
(async function () {
  const { esc } = UI;
  await DB.init();
  const cfg = await Store.load();
  const root = document.getElementById("root");
  UI.renderHeader(cfg, "signup");
  UI.renderFooter(cfg);
  UI.initTopButton();

  const box = (html) => (root.innerHTML = `<section class="section"><div class="container container-narrow">${html}</div></section>`);
  if (DB.currentUser()) {
    box(`<div class="card course-empty"><div class="ce-icon"></div><h1 style="font-size:1.4rem"><span class="t-emo" aria-hidden="true">✅</span>이미 로그인되어 있습니다</h1><p class="muted">${esc(DB.currentUser().name)}님, 내 강의실에서 수업을 이어가세요.</p><div class="course-cta" style="justify-content:center"><a class="btn btn-primary" href="classroom.html">내 강의실</a></div></div>`);
    return;
  }

  const courses = Store.sortCourses((cfg.courses || []).filter((c) => c.visible));
  const pre = UI.qs("course"); // 교과목 페이지에서 넘어온 경우 미리 선택
  const idHint = "로그인은 학번 또는 이메일 + 비밀번호로 합니다.";

  box(`
    <div class="card">
      <nav class="breadcrumb"><a href="index.html">교수자 홈</a> › 회원가입</nav>
      <h1 style="font-size:1.6rem"><span class="t-emo" aria-hidden="true">🙋</span>회원가입</h1>
      <p class="muted" style="margin-top:-4px"><span class="req">*</span> 표시는 필수 항목입니다. 가입 후 <b>관리자 승인</b>이 끝나면 로그인할 수 있습니다.</p>
      <form id="sf" class="form-grid" novalidate>
        <div class="field full"><h3 class="form-h">기본 정보</h3></div>
        ${f("name", "성명", { req: 1, attrs: 'autocomplete="name"' })}
        ${f("studentId", "학번", { req: 1, ph: "숫자 10자리", attrs: 'inputmode="numeric" maxlength="10"' })}
        ${f("univ", "대학", { req: 1, ph: "예: 고려대학교 사범대학" })}
        ${f("dept", "학과", { req: 1, ph: "예: 교육학과" })}
        ${f("phone", "휴대폰", { req: 1, type: "tel", ph: "010-0000-0000", attrs: 'autocomplete="tel"' })}
        ${f("email", "이메일", { req: 1, type: "email", ph: "name@korea.ac.kr", attrs: 'autocomplete="email"' })}

        <div class="field full">
          <h3 class="form-h">수강 교과목 <span class="req">*</span><span class="hint">여러 개 선택 가능</span></h3>
          ${courses.length ? `<div class="course-pick" role="group" aria-describedby="e-courses">
            ${courses.map((c) => {
              const open = c.enrollOpen;
              return `<label class="check pick-item ${open ? "" : "is-off"}">
                <input type="checkbox" name="courses" value="${esc(c.id)}" ${open ? "" : "disabled"} ${open && pre === c.id ? "checked" : ""}>
                <span><b>${esc(c.title)}</b>${c.semester ? ` <small class="muted">${esc(c.semester)}</small>` : ""}${open ? "" : ` <small class="muted">· 신청 기간 아님</small>`}</span>
              </label>`;
            }).join("")}
          </div>` : `<p class="muted">현재 공개된 교과목이 없습니다. 교과목 없이 가입하고, 공개 후 교과목 페이지에서 신청할 수 있습니다.</p>`}
          <p class="err" id="e-courses"></p>
        </div>

        <div class="field full"><h3 class="form-h">계정</h3><p class="muted" style="margin:0;font-size:.88rem">${idHint}</p></div>
        ${f("password", "비밀번호", { req: 1, type: "password", ph: "영문+숫자 8자 이상", attrs: 'autocomplete="new-password"' })}
        ${f("password2", "비밀번호 확인", { req: 1, type: "password", attrs: 'autocomplete="new-password"' })}
        <div class="field full">
          <label class="check"><input type="checkbox" name="agree" aria-describedby="e-agree"> <span><b>개인정보 수집·이용에 동의합니다.</b> <span class="req">*</span><br><span class="muted" style="font-size:.85rem">수집 항목: 성명, 학번, 대학, 학과, 휴대폰, 이메일 · 목적: 회원 관리 및 수업 운영 안내 · 보유 기간: 탈퇴 또는 학기 종료 후 1년</span></span></label>
          <p class="err" id="e-agree"></p>
        </div>
        <div class="form-actions full">
          <a class="btn btn-ghost" href="login.html">이미 계정이 있어요</a>
          <button class="btn btn-primary" type="submit">가입 신청</button>
        </div>
      </form>
    </div>`);

  function f(name, label, { req, type = "text", ph = "", attrs = "" }) {
    return `<div class="field">
      <label for="f-${name}">${label}${req ? ' <span class="req">*</span>' : ""}</label>
      <input id="f-${name}" name="${name}" type="${type}" placeholder="${esc(ph)}" aria-describedby="e-${name}" ${attrs}>
      <p class="err" id="e-${name}"></p>
    </div>`;
  }

  const form = document.getElementById("sf");
  const picked = () => [...form.querySelectorAll('input[name="courses"]:checked')].map((x) => x.value);
  const openCount = courses.filter((c) => c.enrollOpen).length;
  const rules = {
    name: (v) => (!v ? "성명을 입력해 주세요." : !/^[가-힣a-zA-Z\s]{2,30}$/.test(v) ? "성명은 한글 또는 영문 2자 이상으로 입력해 주세요." : ""),
    studentId: (v) => (!v ? "학번을 입력해 주세요." : !/^\d{10}$/.test(v) ? "학번은 숫자 10자리입니다." : ""),
    univ: (v) => (!v ? "대학을 입력해 주세요." : ""),
    dept: (v) => (!v ? "학과를 입력해 주세요." : ""),
    phone: (v) => (!v ? "휴대폰 번호를 입력해 주세요." : !/^01[016789]-?\d{3,4}-?\d{4}$/.test(v) ? "010-0000-0000 형식으로 입력해 주세요." : ""),
    email: (v) => (!v ? "이메일을 입력해 주세요." : !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? "이메일 형식이 올바르지 않습니다." : ""),
    courses: () => (openCount && !picked().length ? "수강할 교과목을 1개 이상 선택해 주세요." : ""),
    password: (v) => (!v ? "비밀번호를 입력해 주세요." : v.length < 8 || !/[a-zA-Z]/.test(v) || !/\d/.test(v) ? "영문과 숫자를 포함해 8자 이상으로 입력해 주세요." : ""),
    password2: (v) => (!v ? "비밀번호를 한 번 더 입력해 주세요." : v !== form.password.value ? "비밀번호가 일치하지 않습니다." : ""),
    agree: () => (!form.agree.checked ? "개인정보 수집·이용에 동의해야 가입할 수 있습니다." : "")
  };
  const elOf = (name) => (name === "courses" ? form.querySelector('input[name="courses"]') : form.elements[name]);

  function check(name) {
    const el = elOf(name);
    if (!el) return "";
    const v = el.type === "checkbox" ? el.checked : String(el.value).trim();
    const msg = rules[name](v);
    document.getElementById("e-" + name).textContent = msg;
    el.setAttribute("aria-invalid", msg ? "true" : "false");
    el.closest(".field").classList.toggle("has-err", !!msg);
    return msg;
  }
  Object.keys(rules).forEach((n) => {
    const els = n === "courses" ? form.querySelectorAll('input[name="courses"]') : [form.elements[n]];
    els.forEach((el) => {
      if (!el) return;
      el.addEventListener("blur", () => n !== "courses" && check(n));
      el.addEventListener("change", () => check(n));
      el.addEventListener("input", () => el.closest(".field").classList.contains("has-err") && check(n));
    });
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const bad = Object.keys(rules).filter((n) => elOf(n) && check(n));
    if (bad.length) {
      elOf(bad[0]).focus();
      UI.toast(`항목 ${bad.length}개를 확인해 주세요.`);
      return;
    }
    const v = (n) => String(form.elements[n].value).trim();
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = "가입 신청 중…";
    try {
      const sel = picked();
      const u = await DB.register({ name: v("name"), studentId: v("studentId"), univ: v("univ"), dept: v("dept"), phone: v("phone"), email: v("email"), courses: sel, password: form.password.value });
      const titles = sel.map((id) => (courses.find((c) => c.id === id) || {}).title).filter(Boolean);
      box(`<div class="card course-empty" style="border-style:solid">
        <div class="ce-icon"></div>
        <h1 style="font-size:1.5rem"><span class="t-emo" aria-hidden="true">🎉</span>가입 신청이 접수되었습니다</h1>
        <p class="muted">${esc(u.name)}님, <b>관리자 승인 후</b> 로그인할 수 있습니다.${titles.length ? `<br>승인되면 <b>${titles.map(esc).join(", ")}</b> 강의실이 함께 열립니다.` : ""}${u.emailConfirm ? "<br>가입 확인 메일의 링크도 눌러 주세요." : ""}</p>
        <div class="course-cta" style="justify-content:center"><a class="btn btn-primary" href="login.html">로그인 화면</a><a class="btn btn-ghost" href="index.html">교수자 홈</a></div>
      </div>`);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      UI.toast(err.message);
      btn.disabled = false;
      btn.textContent = "가입 신청";
    }
  });
})();
