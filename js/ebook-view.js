/* 주차 eBook 읽기 (ebook.html?course=과목ID&id=eBookID)
 * - 관리자 · 수강 승인 학생만 열 수 있습니다.
 * - eBook 은 격리된 틀(iframe sandbox, 다른 출처 취급) 안에서 열려 이 사이트의 로그인 정보에 접근할 수 없습니다.
 */
(async function () {
  const { esc } = UI;
  await DB.init();
  const cfg = await Store.load();
  const courseId = UI.qs("course");
  const id = UI.qs("id");
  const root = document.getElementById("root");
  const c = courseId ? Store.findCourse(cfg, courseId) : null;

  UI.renderHeader(cfg, "classroom");
  UI.renderFooter(cfg);

  const box = (html) => (root.innerHTML = `<section class="section" style="padding-top:28px"><div class="container">${html}</div></section>`);
  if (!DB.currentUser() && !DB.adminSession?.()) {   // 관리자 모드 탭은 로그인 없이 읽기 허용
    location.replace(`login.html?next=${encodeURIComponent(location.pathname.split("/").pop() + location.search)}`);
    return;
  }
  if (!c || !id) {
    box(`<div class="card course-empty"><h1 style="font-size:1.4rem">${UI.emo("📖")}eBook을 찾을 수 없습니다</h1><p class="muted">주소를 확인해 주세요.</p><a class="btn btn-primary" href="classroom.html">내 강의실로</a></div>`);
    return;
  }
  const back = !DB.currentUser() && DB.adminSession?.() ? `course.html?id=${encodeURIComponent(c.id)}#ebook-embed` : `classroom.html?id=${encodeURIComponent(c.id)}#ebook`;
  box(`<div class="card card-sm"><p class="muted" style="margin:0">eBook을 불러오는 중…</p></div>`);

  let meta, html;
  try {
    const list = await DB.listEbooks(c.id);
    meta = list.find((e) => e.id === id);
    if (!meta) throw new Error("eBook을 찾을 수 없거나 볼 권한이 없습니다.");
    html = await (await DB.ebookBlob(c.id, id)).text();
  } catch (e) {
    box(`<div class="card course-empty"><h1 style="font-size:1.4rem">${UI.emo("🔒")}eBook을 열 수 없습니다</h1><p class="muted">${esc(e.message)}</p><a class="btn btn-primary" href="${back}">강의실로 돌아가기</a></div>`);
    return;
  }

  document.title = `${meta.title} · ${c.title}`;
  root.innerHTML = `
    <section class="ebook-view">
      <div class="container ev-bar">
        <div class="ev-title">
          <nav class="breadcrumb"><a href="classroom.html">내 강의실</a> › <a href="${back}">${esc(c.title)}</a> › <span>${meta.week ? `${meta.week}주차 eBook` : "통합 eBook"}</span></nav>
          <h1>${UI.emo("📖")}${esc(meta.title)}</h1>
        </div>
        <div class="ev-actions">
          <button type="button" class="btn btn-ghost btn-sm" id="ev-full">크게 보기</button>
          <a class="btn btn-primary btn-sm" href="${back}">강의실로</a>
        </div>
      </div>
      <div class="ev-frame"><iframe id="ev-frame" title="${esc(meta.title)}" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals" referrerpolicy="no-referrer"></iframe></div>
    </section>`;
  const frame = document.getElementById("ev-frame");
  UI.mountEbook(frame, html);
  const wrapEl = root.querySelector(".ebook-view");
  const fullBtn = document.getElementById("ev-full");
  fullBtn.addEventListener("click", () => {
    const on = wrapEl.classList.toggle("is-full");
    fullBtn.textContent = on ? "작게 보기" : "크게 보기";
    document.body.style.overflow = on ? "hidden" : "";
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && wrapEl.classList.contains("is-full")) fullBtn.click(); });
})();
