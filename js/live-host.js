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
      const stage = st.status === "lobby" ? "대기실" : st.status === "ended" ? "최종 결과" : `${st.current + 1} / ${st.total}`;
      const next = st.status === "lobby" ? "▶ 퀴즈 시작" : st.status === "question" ? "정답 공개" : st.status === "reveal" ? (st.current + 1 < st.total ? "다음 문항 ▶" : "최종 결과 ▶") : "";
      return `<div class="lq-bar">
        <h2>⚡ ${esc(st.title)} <small style="opacity:.75;font-weight:600">· PIN ${esc(st.pin)} · ${stage} · 참여 ${st.playerCount}명</small></h2>
        ${next ? `<button type="button" class="lq-go" data-act="${st.status === "question" ? "reveal" : "next"}" ${st.status === "lobby" && !st.playerCount ? "disabled title='학생이 입장하면 시작할 수 있습니다'" : ""}>${next}</button>` : ""}
        ${st.status === "ended" ? `<button type="button" class="lq-go" data-save ${saved ? "disabled" : ""}>${saved ? "✔ 저장됨" : "결과 저장"}</button>` : ""}
        ${st.status !== "ended" && st.status !== "lobby" ? `<button type="button" class="lq-ghost" data-act="end">퀴즈 끝내기</button>` : ""}
        ${st.status === "question" || st.status === "reveal" ? `<button type="button" class="lq-ghost" data-qr aria-pressed="${showQr}">${showQr ? "QR 숨기기" : "📱 입장 QR"}</button>` : ""}
        <button type="button" class="lq-ghost" data-fs>전체화면</button>
        <button type="button" class="lq-ghost" data-close aria-label="닫기">✕ 닫기</button>
      </div>`;
    }

    const opts = (q, reveal) => `<div class="lq-opts">${q.options.map((o, i) => `
      <div class="lq-opt ${reveal ? (i === q.answer ? "is-right" : "is-wrong") : ""}" style="--c:${LiveAPI.COLORS[i]}">
        <span class="qz-shape" aria-hidden="true">${LiveAPI.SHAPES[i]}</span><span>${esc(o)}</span>${reveal ? `<em>${st.counts[i] || 0}명</em>` : ""}
      </div>`).join("")}</div>`;

    const board = (n) => st.players.length ? `<div class="lq-board"><h3>순위</h3><ol>${st.players.slice(0, n).map((p, i) => `<li><span class="n">${i + 1}</span>${esc(p.name)}<b>${p.score.toLocaleString()}점</b></li>`).join("")}</ol></div>` : "";

    function main() {
      if (st.status === "lobby") {
        return `<div class="lq-lobby">
          <div class="lq-join">
            ${QR.svg(url, { size: 320, margin: 2 })}
            <p style="margin:8px 0 0;font-weight:700">휴대폰 카메라로 QR 코드를 찍거나 주소로 들어오세요</p>
            <p class="lq-pin">${esc(st.pin)}</p>
            <p class="lq-url">${esc(url)}</p>
            ${localOnly ? `<p class="lq-warn">⚠ 지금은 이 컴퓨터에서만 열리는 주소입니다. 학생 휴대폰으로 받으려면 서버를 <b>python server.py --lan</b> 으로 다시 켜고, 학생과 같은 Wi-Fi 에 연결하세요.</p>` : ""}
          </div>
          <div class="lq-players">
            <h3>입장한 학생 ${st.playerCount}명</h3>
            <div class="lq-names">${st.players.map((p) => `<span>${esc(p.name)}</span>`).join("") || `<p style="opacity:.8">학생이 성명 · 학번을 입력하고 입장하면 여기에 나타납니다…</p>`}</div>
            <p style="opacity:.8;margin-top:18px">문항 ${st.total}개 · 문항당 ${st.timeLimit}초 · 빨리 맞힐수록 높은 점수(최대 1,000점)</p>
          </div>
        </div>`;
      }
      if (st.status === "question" && st.question) {
        return `<div class="lq-qhead"><div class="lq-count" data-left>${Math.ceil(st.timeLeft / 1000)}</div><p class="lq-qtext">${esc(st.question.q)}</p>
          <div class="lq-answered"><b data-ans>${st.answered}</b>명 응답</div></div>${opts(st.question, false)}`;
      }
      if (st.status === "reveal" && st.question) {
        const rate = st.answered ? Math.round(((st.counts[st.question.answer] || 0) / st.playerCount) * 100) : 0;
        return `<p class="lq-qtext">${esc(st.question.q)}</p>${opts(st.question, true)}
          <p class="lq-explain">✔ 정답: <b>${esc(st.question.options[st.question.answer])}</b> · 정답률 ${rate}%${st.question.explain ? `<br>${esc(st.question.explain)}` : ""}</p>
          ${board(5)}`;
      }
      if (st.status === "ended") {
        const top = st.players.slice(0, 3);
        const pod = (p, i) => p ? `<div class="p${i + 1}"><span class="m">${["🥇", "🥈", "🥉"][i]}</span>${esc(p.name)}<br><small>${p.score.toLocaleString()}점 · ${p.correct}/${st.total}</small></div>` : "";
        return `<h2 style="text-align:center;font-size:2rem;margin:0">🏆 최종 결과</h2>
          <div class="lq-podium">${pod(top[1], 1)}${pod(top[0], 0)}${pod(top[2], 2)}</div>
          ${board(10)}
          <p style="text-align:center;opacity:.85">${saved ? "결과를 저장했습니다. ‘투표 · 퀴즈’ 탭의 지난 결과에서 엑셀로 내려받을 수 있습니다." : "[결과 저장]을 누르면 성명 · 학번 · 점수가 이 교과목에 기록됩니다."}</p>`;
      }
      return `<p>불러오는 중…</p>`;
    }

    function render() {
      // 문항 진행 중에는 숫자만 바꿔 깜빡임을 줄임
      const key = `${st.status}:${st.current}:${st.playerCount}:${saved}:${showQr}`;
      if (key === view) {
        const l = root.querySelector("[data-left]"); if (l) l.textContent = Math.ceil(st.timeLeft / 1000);
        const a = root.querySelector("[data-ans]"); if (a) a.textContent = st.answered;
        return;
      }
      view = key;
      const float = showQr && (st.status === "question" || st.status === "reveal")
        ? `<aside class="lq-qrfloat" aria-label="입장 QR 코드">${QR.svg(url, { size: 220, margin: 2 })}<p>PIN <b>${esc(st.pin)}</b></p><small>늦게 온 학생도 입장할 수 있습니다</small></aside>` : "";
      root.innerHTML = `${bar()}<div class="lq-main">${main()}</div>${float}`;
      root.querySelectorAll("[data-act]").forEach((b) => (b.onclick = () => act(b.dataset.act)));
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
