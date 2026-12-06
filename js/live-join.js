/* 실시간 퀴즈 참여 카드 — 교과목 페이지 '투표 · 퀴즈' 섹션 · 내 강의실 '참여' 탭
   · 로그인 · 수강 승인 없이 누구나: 교수자가 퀴즈를 열면(대기실 · 진행 중) QR · PIN · [지금 참여하기] 가 자동으로 나타남
   · 입장할 때 quiz.html 에서 성명 · 학번만 입력 (사이트 계정 불필요)
   · 진행 중인 퀴즈가 없으면 PIN 직접 입력 칸
   LiveJoin.render(el, course) → 정리 함수 */
window.LiveJoin = (() => {
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const STATUS = { lobby: "입장 중", question: "문제 진행 중", reveal: "문제 진행 중" };

  function render(el, course) {
    if (!el || !window.LiveAPI) return () => {};
    let timer = null, alive = true, lastKey = null;

    function pinForm() {
      return `<form class="lj-pin" novalidate>
          <label class="sr-only" for="lj-pin-${esc(course.id)}">PIN 번호</label>
          <input id="lj-pin-${esc(course.id)}" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="PIN 6자리">
          <button class="btn btn-primary btn-sm" type="submit">입장</button>
        </form>`;
    }
    function draw(list) {
      const key = JSON.stringify(list);
      if (key === lastKey) return;
      lastKey = key;
      const live = list.length > 0;
      el.innerHTML = `
        <article class="card lj-card ${live ? "is-live" : ""}">
          <div class="poll-head">
            <h3>⚡ 실시간 퀴즈</h3>
            ${live ? `<span class="live-dot" title="진행 중">LIVE</span>` : `<span class="badge badge-gray">대기</span>`}
          </div>
          ${live ? list.map((z) => {
            const j = LiveAPI.joinInfo(z.pin);
            return `
            <div class="lj-now">
              <div><b>${esc(z.title)}</b><span class="muted"> · ${z.week ? `${z.week}주차 · ` : ""}${STATUS[z.status] || ""}</span></div>
              <a class="btn btn-primary" href="quiz.html?pin=${encodeURIComponent(z.pin)}" target="_blank" rel="noopener">지금 참여하기 ▶</a>
            </div>
            <div class="lj-qr">
              ${window.QR ? `<div class="lj-qr-img" role="img" aria-label="입장 QR 코드">${QR.svg(j.url, { size: 200, margin: 2 })}</div>` : ""}
              <div class="lj-qr-txt">
                <p class="lj-qr-h">📱 휴대폰 카메라로 QR 코드를 찍어 입장하세요</p>
                <p class="lj-qr-pin">PIN <b>${esc(z.pin)}</b></p>
                <p class="lj-qr-url">${esc(j.url)}</p>
                ${j.localOnly ? `<p class="lj-qr-warn">⚠ 이 주소는 이 컴퓨터에서만 열립니다. 휴대폰으로 받으려면 서버를 <b>python server.py --lan</b> 으로 켜 주세요.</p>` : ""}
              </div>
            </div>`;
          }).join("") + `<p class="muted lj-note">로그인 없이 QR 코드나 PIN 으로 입장하고, 성명 · 학번만 입력합니다.</p>`
          : `<p class="muted lj-note">수업 중 교수자가 퀴즈를 열면 여기에 <b>지금 참여하기</b> 버튼이 나타납니다.
             휴대폰으로 화면의 QR 코드를 찍거나, PIN 번호를 입력해 들어오세요. <b>로그인은 필요 없습니다.</b></p>
             ${pinForm()}`}
        </article>`;
      const f = el.querySelector(".lj-pin");
      if (f) f.onsubmit = (e) => {
        e.preventDefault();
        const pin = f.querySelector("input").value.replace(/\D/g, "");
        if (pin.length !== 6) return UI.toast ? UI.toast("PIN 6자리를 입력해 주세요.") : null;
        window.open(`quiz.html?pin=${pin}`, "_blank", "noopener");
      };
    }
    async function tick() {
      if (!alive || !document.body.contains(el)) return stop();
      let list = [];
      try { list = await LiveAPI.active(course.id); } catch (e) { /* 표시만 생략 */ }
      // PIN 입력 중에는 다시 그리지 않음
      if (!(document.activeElement && el.contains(document.activeElement) && document.activeElement.tagName === "INPUT")) draw(list);
      timer = setTimeout(tick, document.hidden ? 15000 : 5000);
    }
    function stop() { alive = false; if (timer) clearTimeout(timer); }
    draw([]);
    tick();
    return stop;
  }
  return { render };
})();
