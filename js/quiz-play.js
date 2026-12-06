/* 실시간 퀴즈 — 학생 화면 (휴대폰)
   입장(PIN · 성명 · 학번) → 대기 → 문항마다 보기 누르기 → 정답 · 점수 · 순위 → 최종 결과 */
(() => {
  const app = document.getElementById("app");
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const params = new URLSearchParams(location.search);
  let pin = (params.get("pin") || "").replace(/\D/g, "").slice(0, 6);
  const KEY = (p) => `cjh-live-${p}`;
  let me = null;            // { token, name, studentId }
  let timer = null, last = null, sending = false, view = "";

  const saved = (p) => { try { return JSON.parse(localStorage.getItem(KEY(p))) || null; } catch (e) { return null; } };
  const keep = (p, v) => { try { v ? localStorage.setItem(KEY(p), JSON.stringify(v)) : localStorage.removeItem(KEY(p)); } catch (e) { /* 저장 불가 브라우저 */ } };

  function joinForm(msg = "") {
    stop();
    const prev = pin ? saved(pin) : null;
    view = "join";
    app.innerHTML = `
      <section class="qz-card qz-join">
        <h1 class="qz-logo">실시간 퀴즈</h1>
        <form id="jf" autocomplete="on">
          <label>PIN 번호<input id="j-pin" inputmode="numeric" pattern="[0-9]*" maxlength="6" value="${esc(pin)}" placeholder="6자리 숫자" required></label>
          <label>성명<input id="j-name" maxlength="20" value="${esc(prev ? prev.name : "")}" autocomplete="name" placeholder="예: 홍길동" required></label>
          <label>학번<input id="j-sid" maxlength="20" inputmode="text" value="${esc(prev ? prev.studentId : "")}" placeholder="예: 202612345" required></label>
          ${msg ? `<p class="qz-err" role="alert">${esc(msg)}</p>` : ""}
          <button class="qz-btn" type="submit">입장하기</button>
        </form>
        <p class="qz-note">성명과 학번은 이 퀴즈의 점수 기록에만 쓰입니다.</p>
      </section>`;
    const f = document.getElementById("jf");
    f.onsubmit = async (e) => {
      e.preventDefault();
      const p = f.querySelector("#j-pin").value.replace(/\D/g, "");
      const name = f.querySelector("#j-name").value.trim();
      const sid = f.querySelector("#j-sid").value.trim();
      if (p.length !== 6) return joinForm("PIN 6자리를 입력해 주세요.");
      if (!name || !sid) return joinForm("성명과 학번을 입력해 주세요.");
      const btn = f.querySelector("button");
      btn.disabled = true; btn.textContent = "입장 중…";
      try {
        const r = await LiveAPI.play("join", { pin: p, name, studentId: sid });
        pin = p;
        me = { token: r.token, name: r.name, studentId: sid };
        keep(pin, me);
        history.replaceState(null, "", `?pin=${pin}`);
        start();
      } catch (err) { joinForm(err.message); }
    };
  }

  function stop() { if (timer) clearTimeout(timer); timer = null; }
  function start() { stop(); poll(); }
  async function poll() {
    try {
      const s = await LiveAPI.play("state", { pin, token: me.token });
      render(s);
      last = s;
      timer = setTimeout(poll, s.status === "question" ? 700 : 1200);
    } catch (e) {
      if (e.status === 401 || /다시 입장/.test(e.message)) { keep(pin, null); return joinForm("다시 입장해 주세요."); }
      if (e.status === 404 || /PIN/.test(e.message)) { keep(pin, null); return joinForm(e.message); }
      app.querySelector(".qz-net")?.remove();
      app.insertAdjacentHTML("afterbegin", `<p class="qz-net">연결이 불안정합니다. 다시 시도하는 중…</p>`);
      timer = setTimeout(poll, 2000);
    }
  }

  const bar = (s) => `<div class="qz-top"><span>${esc(s.name)}</span><span>${s.total && s.current >= 0 && s.status !== "lobby" ? `${s.current + 1} / ${s.total}` : `${s.total}문항`}</span><b>${s.score.toLocaleString()}점</b></div>`;

  function render(s) {
    // 같은 문항을 이미 그렸으면 타이머만 갱신 (버튼이 깜빡이지 않게)
    const key = `${s.status}:${s.current}:${s.mine ? "a" : "-"}`;
    if (key === view && s.status === "question") {
      const t = app.querySelector(".qz-timer i");
      if (t) t.style.width = `${Math.round((s.timeLeft / (s.timeLimit * 1000)) * 100)}%`;
      const n = app.querySelector(".qz-left");
      if (n) n.textContent = Math.ceil(s.timeLeft / 1000);
      return;
    }
    if (key === view && s.status !== "question") return;
    view = key;
    if (s.status === "lobby") {
      app.innerHTML = `${bar(s)}<section class="qz-card qz-wait"><h2>입장 완료!</h2><p><b>${esc(s.name)}</b> 님, 화면에 문제가 나오면 여기서 답을 고르세요.</p><p class="qz-muted">지금 ${s.playerCount}명 입장</p><div class="qz-dots"><i></i><i></i><i></i></div></section>`;
      return;
    }
    if (s.status === "question" && s.question && !s.mine) {
      app.innerHTML = `${bar(s)}
        <section class="qz-q">
          <div class="qz-timer"><i style="width:${Math.round((s.timeLeft / (s.timeLimit * 1000)) * 100)}%"></i></div>
          <p class="qz-qtext"><span class="qz-left">${Math.ceil(s.timeLeft / 1000)}</span>${esc(s.question.q)}</p>
          <div class="qz-opts n${s.question.options.length}">${s.question.options.map((o, i) => `
            <button type="button" class="qz-opt" data-i="${i}" style="--c:${LiveAPI.COLORS[i]}"><span class="qz-shape" aria-hidden="true">${LiveAPI.SHAPES[i]}</span><span>${esc(o)}</span></button>`).join("")}</div>
        </section>`;
      app.querySelectorAll(".qz-opt").forEach((b) => (b.onclick = () => answer(s, Number(b.dataset.i), b)));
      return;
    }
    if (s.status === "question") {
      const i = s.mine.option;
      app.innerHTML = `${bar(s)}<section class="qz-card qz-wait"><div class="qz-picked" style="--c:${LiveAPI.COLORS[i]}">${LiveAPI.SHAPES[i]}</div><h2>답을 보냈어요!</h2><p class="qz-muted">다른 친구들을 기다리는 중…</p></section>`;
      return;
    }
    if (s.status === "reveal" && s.question) {
      const m = s.mine;
      const ok = m && m.correct;
      app.innerHTML = `${bar(s)}
        <section class="qz-card qz-result ${ok ? "is-ok" : "is-no"}">
          <h2>${ok ? "정답!" : m ? "아쉬워요" : "시간 초과"}</h2>
          ${ok ? `<p class="qz-plus">+${m.points.toLocaleString()}</p>` : ""}
          <p class="qz-ans">정답: <span style="--c:${LiveAPI.COLORS[s.answer]}">${LiveAPI.SHAPES[s.answer]}</span> ${esc(s.question.options[s.answer])}</p>
          ${s.explain ? `<p class="qz-exp">${esc(s.explain)}</p>` : ""}
          <p class="qz-rank">지금 <b>${s.rank}위</b> / ${s.playerCount}명 · 총 ${s.score.toLocaleString()}점</p>
        </section>`;
      return;
    }
    if (s.status === "ended") {
      stop();
      app.innerHTML = `<section class="qz-card qz-final">
          <h1 class="qz-logo">${esc(s.title)}</h1>
          <p class="qz-medal">${s.rank <= 3 ? ["🥇", "🥈", "🥉"][s.rank - 1] : "🎉"}</p>
          <h2>${s.rank}위 / ${s.playerCount}명</h2>
          <p>총점 <b>${s.score.toLocaleString()}점</b> · 정답 ${s.correctCount} / ${s.total}문항</p>
          <p class="qz-muted">${esc(s.name)} 님, 참여해 주셔서 고마워요!</p>
        </section>`;
      keep(pin, null);
    }
  }

  async function answer(s, i, btn) {
    if (sending) return;
    sending = true;
    app.querySelectorAll(".qz-opt").forEach((b) => { b.disabled = true; if (b !== btn) b.classList.add("is-dim"); });
    try {
      await LiveAPI.play("answer", { pin, token: me.token, q: s.current, option: i });
      view = "";
      start();
    } catch (e) {
      app.insertAdjacentHTML("beforeend", `<p class="qz-err">${esc(e.message)}</p>`);
      view = "";
      setTimeout(start, 800);
    } finally { sending = false; }
  }

  // 시작: 같은 PIN 으로 입장한 기록이 있으면 이어서
  const prev = pin ? saved(pin) : null;
  if (prev && prev.token) { me = prev; start(); } else joinForm();
})();
