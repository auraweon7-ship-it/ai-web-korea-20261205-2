/* 실시간 퀴즈 — 교수자 진행 화면 (관리자 화면 위 전체화면, 프로젝터용)
   대기실(QR · PIN · 입장한 학생) → 문항(카운트다운 · 응답 수) → 정답 공개(분포 · 해설 · 상위 5명) → 최종 시상대
   LiveHost.open({ course, quiz:{title, week, timeLimit, questions}, call, onSave(summary) }) */
window.LiveHost = (() => {
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  let root = null;

  async function open({ course, quiz, call = (fn) => fn(), onSave }) {
    if (root) return;
    const host = (action, body = {}) => call(() => LiveAPI.host(action, body));
    let lan = { ips: [], lan: true };
    try { lan = await host("lanInfo"); } catch (e) { /* 정보 없이 진행 */ }
    const st0 = await host("create", { courseId: course.id, title: quiz.title, week: quiz.week, questions: quiz.questions, timeLimit: quiz.timeLimit });
    const ip = (lan.ips || [])[0] || "";
    const url = LiveAPI.joinUrl(st0.pin, lan.lan ? ip : "");
    const localOnly = /^(localhost|127\.)/.test(location.hostname) && !lan.lan;

    root = document.createElement("div");
    root.className = "lq-host";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "실시간 퀴즈 진행");
    document.body.appendChild(root);
    document.body.style.overflow = "hidden";

    let st = st0, timer = null, busy = false, saved = false, view = "", showQr = false;
    const stop = () => { if (timer) clearTimeout(timer); timer = null; };

    async function close() {
      if (st.status !== "ended" && !(await Engage.ask("퀴즈를 끝내고 진행 화면을 닫을까요?\n학생 화면도 종료됩니다.", { title: "퀴즈 닫기", ok: "닫기" }))) return;
      if (st.status === "ended" && !saved && st.playerCount && !(await Engage.ask("결과를 저장하지 않았습니다. 그래도 닫을까요?", { title: "결과 미저장", ok: "저장하지 않고 닫기" }))) return;
      stop();
      QuizMusic.stop();
      try { await host("close", { id: st.id }); } catch (e) { /* 이미 정리됨 */ }
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      root.remove(); root = null;
      document.body.style.overflow = "";
    }

    async function act(action) {
      if (busy) return;
      busy = true;
      try { st = await host(action, { id: st.id }); view = ""; render(); }
      catch (e) { UI.toast(e.message); }
      finally { busy = false; }
    }

    async function save() {
      const summary = {
        id: "lr" + Date.now().toString(36), title: st.title, week: st.week, date: new Date().toISOString(),
        total: st.total, questions: quiz.questions.map((q) => q.q),
        players: st.players.map((p, i) => ({ rank: i + 1, name: p.name, studentId: p.studentId, score: p.score, correct: p.correct }))
      };
      if (await onSave(summary)) { saved = true; view = ""; render(); }
    }

    function bar() {
      const stage = st.status === "lobby" ? "대기실" : st.status === "ended" ? "최종 결과" : st.status === "reveal" ? `${st.current + 1} / ${st.total} · 정답 공개` : `${st.current + 1} / ${st.total} 문항`;
      const next = st.status === "lobby" ? "▶ 퀴즈 시작" : st.status === "question" ? "정답 공개" : st.status === "reveal" ? (st.current + 1 < st.total ? "다음 문항 ▶" : "최종 결과 ▶") : "";
      const steps = st.status === "lobby" ? "" : `<div class="lq-steps" aria-hidden="true">${Array.from({ length: st.total }, (_, i) => `<i class="${st.status === "ended" || i < st.current || (i === st.current && st.status === "reveal") ? "done" : i === st.current ? "now" : ""}"></i>`).join("")}</div>`;
      return `<div class="lq-bar">
        <div class="lq-brand"><span class="lq-logo" aria-hidden="true">⚡</span><div>
          <h2>${esc(st.title)}</h2>
          <div class="lq-chips"><span class="lq-chip">PIN <b>${esc(st.pin)}</b></span><span class="lq-chip">${stage}</span><span class="lq-chip">👥 ${st.playerCount}명</span></div>
        </div></div>
        <div class="lq-actions">
        ${next ? `<button type="button" class="lq-go" data-act="${st.status === "question" ? "reveal" : "next"}" ${st.status === "lobby" && !st.playerCount ? "disabled title='학생이 입장하면 시작할 수 있습니다'" : ""}>${next}</button>` : ""}
        ${st.status === "ended" ? `<button type="button" class="lq-go" data-save ${saved ? "disabled" : ""}>${saved ? "✔ 저장됨" : "결과 저장"}</button>` : ""}
        ${st.status !== "ended" && st.status !== "lobby" ? `<button type="button" class="lq-ghost" data-act="end">퀴즈 끝내기</button>` : ""}
        ${st.status === "question" || st.status === "reveal" ? `<button type="button" class="lq-ghost" data-qr aria-pressed="${showQr}">${showQr ? "QR 숨기기" : "📱 입장 QR"}</button>` : ""}
        <button type="button" class="lq-ghost" data-music aria-pressed="${!QuizMusic.muted()}" title="문항이 제시되는 동안 배경음악">${QuizMusic.muted() ? "🔇 음악 끔" : "🔊 음악 켬"}</button>
        <button type="button" class="lq-ghost" data-fs>⛶ 전체화면</button>
        <button type="button" class="lq-ghost" data-close aria-label="닫기">✕</button>
        </div>
      </div>${steps}`;
    }

    const opts = (q, reveal) => {
      const most = Math.max(1, ...st.counts);
      return `<div class="lq-opts">${q.options.map((o, i) => `
      <div class="lq-opt ${reveal ? (i === q.answer ? "is-right" : "is-wrong") : ""}" style="--c:${LiveAPI.COLORS[i]}">
        ${reveal ? `<i class="lq-fill" style="--w:${Math.round(((st.counts[i] || 0) / most) * 100)}%"></i>` : ""}
        <span class="qz-shape" aria-hidden="true">${LiveAPI.SHAPES[i]}</span><span>${esc(o)}</span>${reveal ? `<em>${st.counts[i] || 0}명</em>` : ""}
      </div>`).join("")}</div>`;
    };
    const left = () => Math.ceil(st.timeLeft / 1000);
    const ratio = () => Math.max(0, Math.min(1, st.timeLeft / ((st.timeLimit || 20) * 1000)));
    const initial = (n) => esc(String(n || "?").trim().charAt(0));

    const board = (n) => st.players.length ? `<div class="lq-board"><h3>🏅 순위</h3><ol>${st.players.slice(0, n).map((p, i) => `<li><span class="n">${i + 1}</span>${esc(p.name)}<b>${p.score.toLocaleString()}점</b></li>`).join("")}</ol></div>` : "";

    function main() {
      if (st.status === "lobby") {
        return `<div class="lq-lobby">
          <div class="lq-join">
            ${QR.svg(url, { size: 320, margin: 2 })}
            <p class="lq-join-hint">📱 휴대폰 카메라로 QR 코드를 찍어 입장하세요</p>
            <p class="lq-pin-label">GAME PIN</p>
            <p class="lq-pin">${esc(st.pin)}</p>
            <p class="lq-url">${esc(url)}</p>
            ${localOnly ? `<p class="lq-warn">⚠ 지금은 이 컴퓨터에서만 열리는 주소입니다. 학생 휴대폰으로 받으려면 서버를 <b>python server.py --lan</b> 으로 다시 켜고, 학생과 같은 Wi-Fi 에 연결하세요.</p>` : ""}
          </div>
          <div class="lq-players">
            <div class="lq-players-head"><span class="lq-big">${st.playerCount}</span><h3>명 입장</h3><span class="lq-waiting" aria-label="입장 대기 중"><i></i><i></i><i></i></span></div>
            <div class="lq-names">${st.players.map((p, i) => `<span><i style="--c:${LiveAPI.COLORS[i % 4]}">${initial(p.name)}</i>${esc(p.name)}</span>`).join("") || `<p class="lq-empty">학생이 성명 · 학번을 입력하고 입장하면 여기에 나타납니다…</p>`}</div>
            <ul class="lq-rules"><li>📝 ${st.total}문항</li><li>⏱ 문항당 ${st.timeLimit}초</li><li>⭐ 정답 1문항당 1점</li><li>⚡ 동점이면 빨리 맞힌 순</li></ul>
          </div>
        </div>`;
      }
      if (st.status === "question" && st.question) {
        const l = left();
        return `<div class="lq-qhead">
            <div class="lq-count ${l <= 5 ? "is-hurry" : ""}" data-left style="--p:${ratio()}"><span>${l}</span></div>
            <p class="lq-qtext"><span class="lq-qno">Q${st.current + 1}</span>${esc(st.question.q)}</p>
            <div class="lq-answered"><b data-ans>${st.answered}</b><small>/ ${st.playerCount}명 응답</small></div>
          </div>${opts(st.question, false)}`;
      }
      if (st.status === "reveal" && st.question) {
        const rate = st.playerCount ? Math.round(((st.counts[st.question.answer] || 0) / st.playerCount) * 100) : 0;
        return `<div class="lq-reveal"><div class="lq-reveal-main">
            <p class="lq-qtext"><span class="lq-qno">Q${st.current + 1} · 정답 공개</span>${esc(st.question.q)}</p>
            ${opts(st.question, true)}
            <p class="lq-explain"><span class="lq-rate">정답률 ${rate}%</span>✔ 정답: <b>${esc(st.question.options[st.question.answer])}</b>${st.question.explain ? `<br>${esc(st.question.explain)}` : ""}</p>
          </div>${board(5)}</div>`;
      }
      if (st.status === "ended") {
        const top = st.players.slice(0, 3);
        const pod = (p, i) => p ? `<div class="p${i + 1}"><span class="m">${["🥇", "🥈", "🥉"][i]}</span>${esc(p.name)}<small>${p.score.toLocaleString()}점 · ${p.correct}/${st.total} 정답</small></div>` : "";
        const confetti = Array.from({ length: 70 }, (_, i) => `<i style="--x:${Math.random() * 100}vw;--dx:${Math.round(Math.random() * 200 - 100)}px;--d:${(2.6 + Math.random() * 2.4).toFixed(2)}s;--t:${(Math.random() * 1.2).toFixed(2)}s;--c:${["#ffd23f", "#ff4d6d", "#22d3ee", "#a3e635", "#ffffff", "#c084fc"][i % 6]}"></i>`).join("");
        return `<div class="lq-confetti" aria-hidden="true">${confetti}</div>
          <h2 class="lq-final-title">🏆 최종 결과</h2>
          <div class="lq-final">
            <div class="lq-podium">${pod(top[1], 1)}${pod(top[0], 0)}${pod(top[2], 2)}</div>
            ${board(10)}
          </div>
          <p class="lq-note">${saved ? "결과를 저장했습니다. ‘투표 · 퀴즈’ 탭의 지난 결과와 ‘실시간 퀴즈 결과’ 탭에서 볼 수 있습니다." : "[결과 저장]을 누르면 성명 · 학번 · 점수가 이 교과목에 기록됩니다."}</p>`;
      }
      return `<p>불러오는 중…</p>`;
    }

    // 배경음악: 문항이 제시되는 동안만 재생
    const music = () => (st.status === "question" && root ? QuizMusic.start() : QuizMusic.stop());

    function render() {
      music();
      // 문항 진행 중에는 숫자만 바꿔 깜빡임을 줄임
      const key = `${st.status}:${st.current}:${st.playerCount}:${saved}:${showQr}:${QuizMusic.muted()}`;
      if (key === view) {
        const l = root.querySelector("[data-left]");
        if (l) { l.style.setProperty("--p", ratio()); l.querySelector("span").textContent = left(); l.classList.toggle("is-hurry", left() <= 5); }
        const a = root.querySelector("[data-ans]"); if (a) a.textContent = st.answered;
        return;
      }
      view = key;
      const float = showQr && (st.status === "question" || st.status === "reveal")
        ? `<aside class="lq-qrfloat" aria-label="입장 QR 코드">${QR.svg(url, { size: 220, margin: 2 })}<p>PIN <b>${esc(st.pin)}</b></p><small>늦게 온 학생도 입장할 수 있습니다</small></aside>` : "";
      root.innerHTML = `${bar()}<div class="lq-main">${main()}</div>${float}`;
      root.querySelectorAll("[data-act]").forEach((b) => (b.onclick = () => { QuizMusic.unlock(); act(b.dataset.act); }));
      const mu = root.querySelector("[data-music]");
      if (mu) mu.onclick = () => { QuizMusic.unlock(); QuizMusic.setMuted(!QuizMusic.muted()); view = ""; render(); };
      root.querySelector("[data-close]").onclick = close;
      root.querySelector("[data-fs]").onclick = () => (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()).catch(() => {});
      const sv = root.querySelector("[data-save]"); if (sv) sv.onclick = save;
      const qb = root.querySelector("[data-qr]"); if (qb) qb.onclick = () => { showQr = !showQr; view = ""; render(); };
    }

    async function poll() {
      if (!root) return;
      try { if (!busy) { st = await host("state", { id: st.id }); render(); } }
      catch (e) { if (/찾을 수 없/.test(e.message)) { UI.toast(e.message); stop(); return; } }
      if (root && st.status !== "ended") timer = setTimeout(poll, st.status === "question" ? 500 : 1000);
    }
    render();
    poll();
  }
  return { open };
})();
