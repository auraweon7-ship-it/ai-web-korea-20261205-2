/*
 * AI 학습 지원 · 논문 검색 (클라이언트)
 * ------------------------------------------------------------------
 * - server.py 로 실행하고 Claude 키를 등록하면 server.py(local_ai.py)가 Claude API 를 대신 호출합니다. (키는 서버 쪽 파일에만)
 * - 키가 없거나 단순 파일 서버로 열면 "규칙 기반 데모 분석"을 수행합니다.
 *   결과에는 engine: "demo" 가 표시되어 실제 AI 결과와 구분됩니다.
 * 모든 결과에는 scope(분석에 사용한 자료 범위)가 붙습니다.
 */
(function () {

  // ---------- 텍스트 유틸 ----------
  const STOP = new Set("따르면 다만 반면 예를 들어 실제로 생각합니다 생각한다 있습니다 됩니다 것이다 대해서 위한 통한 그리고 그러나 하지만 그래서 또한 때문 대한 대해 통해 위해 있는 없는 하는 하고 했다 한다 합니다 입니다 있다 없다 같은 이런 저런 그런 우리 저는 제가 나는 내가 것이 것을 것은 수업 생각 정말 너무 아주 매우 조금 정도 경우 부분 내용 관련 다른 많은 the and for with that this from are was were have has into their about of in on to an is be as by at or it its we our these those using use used based study studies than between how what which who not can its also more".split(" "));
  const SUFFIX = /(으로써|으로서|에서는|에게서|으로|에서|에게|까지|부터|보다|처럼|이라|라고|하며|하고|해서|하여|하는|했다|한다|합니다|입니다|이며|이고|이다|들은|들이|들을|들의|은|는|이|가|을|를|의|에|와|과|도|만|로|들)$/;
  function tokens(text) {
    return String(text || "")
      .toLowerCase()
      .split(/[^0-9a-z가-힣]+/)
      .map((w) => (w.length > 2 ? w.replace(SUFFIX, "") : w))
      .filter((w) => w.length >= 2 && !STOP.has(w) && !/^\d+$/.test(w));
  }
  function topTerms(texts, n) {
    const df = new Map();
    texts.forEach((t) => new Set(tokens(t)).forEach((w) => df.set(w, (df.get(w) || 0) + 1)));
    return [...df.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([w, c]) => ({ term: w, count: c }));
  }
  const sentences = (t) => String(t || "").split(/(?<=[.!?。]|다\.|요\.)\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 8);
  const EVIDENCE = /(연구|자료|사례|통계|논문|따르면|예를 들어|예컨대|실제로|조사|\d+\s*%|\d{4}년)/g;
  const CONTRAST = /(반면|하지만|그러나|반대로|동의하지|다르게|한편|우려)/;
  const clamp = (v) => Math.max(1, Math.min(5, Math.round(v)));
  const range = (dates) => {
    const s = dates.filter(Boolean).sort();
    return s.length ? { from: s[0].slice(0, 10), to: s[s.length - 1].slice(0, 10) } : {};
  };

  function postScope(posts, extra) {
    const r = range(posts.map((p) => p.createdAt));
    return {
      type: "discussion",
      label: `토론 게시판 글 ${posts.length}건 (원글 ${posts.filter((p) => !p.parentId).length} · 댓글 ${posts.filter((p) => p.parentId).length}), 작성자 ${new Set(posts.map((p) => p.userId)).size}명${r.from ? `, ${r.from} ~ ${r.to}` : ""}`,
      count: posts.length, ...r, generatedAt: new Date().toISOString(), ...extra
    };
  }

  // ---------- 데모 분석기 ----------
  const demo = {
    discussion_topics({ posts }) {
      const roots = posts.filter((p) => !p.parentId);
      const terms = topTerms(roots.map((p) => `${p.title} ${p.body}`), 6).filter((t) => t.count >= 1);
      const groups = new Map(terms.map((t) => [t.term, []]));
      const other = [];
      roots.forEach((p) => {
        const tk = tokens(`${p.title} ${p.body}`);
        let best = null, bestN = 0;
        terms.forEach((t) => { const n = tk.filter((w) => w === t.term).length; if (n > bestN) { best = t.term; bestN = n; } });
        (best ? groups.get(best) : other).push(p.id);
      });
      const topics = [...groups.entries()].filter(([, ids]) => ids.length).map(([term, ids]) => {
        const kw = topTerms(roots.filter((p) => ids.includes(p.id)).map((p) => `${p.title} ${p.body}`), 4).map((t) => t.term);
        return { name: term, description: `‘${term}’ 관련 논의`, keywords: kw, postIds: ids };
      });
      if (other.length) topics.push({ name: "기타", description: "분류되지 않은 글", keywords: [], postIds: other });
      return { topics };
    },
    discussion_summary({ posts }) {
      const t = demo.discussion_topics({ posts }).topics;
      const issues = t.filter((x) => x.name !== "기타").slice(0, 4).map((x) => {
        const ps = posts.filter((p) => x.postIds.includes(p.id) || x.postIds.includes(p.parentId));
        const sents = ps.flatMap((p) => sentences(p.body).slice(0, 1));
        const contrast = ps.some((p) => CONTRAST.test(p.body));
        return {
          title: `${x.name}${contrast ? "에 대한 견해 차이" : " 논의"}`,
          positions: sents.slice(0, 3),
          postIds: ps.map((p) => p.id)
        };
      });
      return { summary: `총 ${posts.length}건의 글에서 ${issues.length}개의 쟁점이 확인되었습니다.${issues.length ? " 주요 쟁점: " + issues.map((i) => i.title).join(", ") + "." : ""}`, issues };
    },
    discussion_eval({ posts, rubric, students }) {
      const kw = topTerms(posts.map((p) => p.body), 10).map((t) => t.term);
      const evaluations = students.map((s) => {
        const mine = posts.filter((p) => p.userId === s.id);
        const text = mine.map((p) => p.body).join("\n");
        const ev = (text.match(EVIDENCE) || []).length;
        const replies = mine.filter((p) => p.parentId).length;
        const avgLen = mine.length ? text.length / mine.length : 0;
        const cover = kw.filter((k) => tokens(text).includes(k)).length;
        const metric = { 이해: 1 + cover * 0.6, 근거: 1 + ev * 1.2, 상호: 1 + replies * 1.5, 표현: 1 + avgLen / 120 };
        const scores = rubric.map((r) => {
          const key = Object.keys(metric).find((k) => r.name.includes(k));
          const v = mine.length ? clamp(key ? metric[key] : (metric.이해 + metric.근거) / 2) : 1;
          return { criterion: r.name, score: v, reason: mine.length ? `글 ${mine.length}건 · 근거 표현 ${ev}회 · 댓글 ${replies}건 기준` : "참여 글 없음" };
        });
        const total = Math.round(scores.reduce((a, x, i) => a + (x.score / 5) * (Number(rubric[i].weight) || 0), 0));
        return { userId: s.id, name: s.name, posts: mine.length, scores, total, comment: mine.length ? (ev ? "근거를 활용한 참여가 확인됩니다." : "주장에 자료나 사례 근거를 더해 보세요.") : "토론 참여 기록이 없습니다." };
      });
      return { evaluations };
    },
    writing_feedback({ writing, prompt, rubric }) {
      const t = writing.body;
      const paras = t.split(/\n\s*\n/).filter((x) => x.trim()).length;
      const sents = sentences(t);
      const avg = sents.length ? Math.round(t.length / sents.length) : t.length;
      const ev = (t.match(EVIDENCE) || []).length;
      const strengths = [], improvements = [];
      if (t.length >= (prompt && prompt.minChars ? prompt.minChars : 600)) strengths.push(`권장 분량을 충족했습니다 (${t.length}자).`); else improvements.push(`분량이 부족합니다 (${t.length}자). 논지를 뒷받침할 내용을 보강해 보세요.`);
      if (paras >= 3) strengths.push(`${paras}개 문단으로 구성되어 흐름이 보입니다.`); else improvements.push("서론-본론-결론이 드러나도록 문단을 나누어 보세요.");
      if (ev >= 2) strengths.push(`근거 표현이 ${ev}회 사용되었습니다.`); else improvements.push("연구 결과나 사례 등 근거를 1~2개 이상 제시해 보세요.");
      if (avg > 90) improvements.push(`문장이 평균 ${avg}자로 깁니다. 핵심 문장을 짧게 나누어 보세요.`);
      const scores = rubric.map((r) => ({ criterion: r.name, score: clamp(r.name.includes("근거") ? 1 + ev : r.name.includes("표현") ? (avg > 90 ? 3 : 4) : 2 + paras / 2), reason: "규칙 기반 데모 점수" }));
      return { summary: `${t.length}자, ${paras}개 문단, 근거 표현 ${ev}회.`, strengths, improvements, scores };
    },
    paper_insight({ query, papers }) {
      const years = papers.map((p) => p.year).filter(Boolean);
      const q = new Set(tokens(query));
      const terms = topTerms(papers.map((p) => `${p.title} ${p.abstract || ""}`), 14).map((t) => t.term).filter((t) => !q.has(t)).slice(0, 8);
      const top = [...papers].sort((a, b) => (b.citedBy || 0) - (a.citedBy || 0))[0];
      const oa = papers.filter((p) => p.oaUrl).length;
      return {
        insights: [
          years.length ? `검색 결과는 ${Math.min(...years)}~${Math.max(...years)}년 사이에 발표되었습니다.` : "발표 연도 정보가 부족합니다.",
          top ? `가장 많이 인용된 문헌은 「${top.title}」(${top.citedBy || 0}회)입니다.` : "",
          `자주 등장하는 주제어: ${terms.slice(0, 6).join(", ")}`,
          `원문 무료 열람 가능(OA) ${oa}/${papers.length}편`
        ].filter(Boolean),
        suggestedKeywords: terms.slice(0, 5)
      };
    }
  };


  // ---------- 과제 · 퀴즈 · 질의응답 분석 (교수자 전용) ----------
  const esc2 = (s) => String(s == null ? "" : s).replace(/</g, "‹").replace(/>/g, "›");
  const day = (iso) => String(iso || "").slice(0, 10);
  const PROMPTS = {
    assignment: (week, a, lines) => `${week}주차 과제 제출물을 분석하세요. 첨부 PDF 문서의 제목은 "학생번호 · 파일명"입니다. PDF 본문이 없는 학생은 제출 정보만으로 판단하고 그 사실을 요약에 밝힙니다.
1) 제출물을 내용 · 접근 방식 · 완성도에 따라 3~5개 유형으로 분류합니다.
2) 전체적으로 잘한 점, 부족한 점, 다음 수업에서 다룰 점을 정리합니다.
3) 학생마다 과제 요구사항 충족도(1~5), 한두 문장 요약, 구체적인 개별 피드백 초안을 씁니다.
과제 제목: ${esc2(a.title)}
과제 설명: ${esc2(a.desc || "")}
자가 점검 기준: ${(a.checklist || []).map((c, i) => `${i + 1}. ${esc2(c.text)}${c.required ? "(필수)" : ""}`).join(" / ") || "없음"}
JSON 형식: {"summary":"전체 총평 2~4문장","categories":[{"name":"유형명","description":"특징","students":["S1"]}],"strengths":["..."],"weaknesses":["..."],"teachingTips":["..."],"students":[{"student":"S1","category":"유형명","fit":4,"summary":"요약","feedback":"개별 피드백 초안"}]}
<data>\n${lines}\n</data>`,
    grade: (ctx, lines) => `${ctx.week}주차 과제 제출물 1건을 3점 만점으로 채점하고 학생에게 줄 피드백을 쓰세요.
채점 기준(정수 점수):
3점 — 과제 요구사항(주제 질문 · 과제 설명 · 필수 점검 기준)을 모두 충족하고, 이번 주 수업 개념을 정확하게 활용하며 근거 · 사례가 구체적임
2점 — 요구사항을 대체로 충족하지만 개념 활용이나 근거 · 사례가 일부 부족함
1점 — 요구사항을 일부만 충족하거나 내용이 피상적 · 부정확함
0점 — 과제와 무관하거나 내용을 확인할 수 없음
${ctx.guide ? `교수자 추가 채점 지침: ${esc2(ctx.guide)}\n` : ""}수업 주제: ${esc2(ctx.topic || "")}
이번 주 학습 내용: ${esc2(ctx.content || "")}
과제 제목: ${esc2(ctx.a.title)}
과제 종류: ${ctx.a.type === "text" ? `글쓰기 (${ctx.a.maxChars || 500}자 이내)` : "파일 제출"}
${ctx.a.type === "text" && ctx.a.question ? `주제 질문: ${esc2(ctx.a.question)}\n` : ""}과제 설명: ${esc2(ctx.a.desc || "")}
자가 점검 기준: ${(ctx.a.checklist || []).map((c, i) => `${i + 1}. ${esc2(c.text)}${c.required ? "(필수)" : ""}`).join(" / ") || "없음"}
파일 본문을 읽지 못한 경우에는 확인한 범위만으로 판단하고 그 사실을 summary 에 밝힙니다. feedback 은 학생에게 그대로 전달되므로 존댓말로, 잘한 점과 다음에 고칠 점을 구체적으로 3~5문장 씁니다.
JSON 형식: {"score":2,"summary":"제출물 요약과 채점 근거 1~2문장","criteria":[{"name":"요구사항 충족","met":true,"note":"근거"},{"name":"수업 개념 활용","met":false,"note":"근거"},{"name":"근거 · 사례의 구체성","met":true,"note":"근거"}],"strengths":["..."],"improvements":["..."],"feedback":"학생에게 줄 피드백"}
<data>\n${lines}\n</data>`,
    liveQuiz: (c, n) => `「${esc2(c.course || "")}」 ${c.week}주차 수업 내용을 바탕으로 실시간 퀴즈(Kahoot 형식) 객관식 ${n}문항을 만드세요.
- 문항은 이번 주 학습 내용의 핵심 개념 · 단계 · 사례를 확인하는 것으로, 자료에 없는 사실은 만들지 않습니다.
- 문항(q)은 70자 이내 한 문장, 보기(options)는 정확히 4개이고 각 30자 이내, 정답은 1개입니다.
- 오답은 그럴듯하되 명백히 틀려야 하며, 정답 위치(answer: 0~3)는 문항마다 고르게 섞습니다.
- 쉬운 문항부터 어려운 문항 순으로 배치하고, explain 에 정답 근거를 한 문장(80자 이내)으로 씁니다.
JSON 형식: {"questions":[{"q":"문항","options":["보기1","보기2","보기3","보기4"],"answer":0,"explain":"해설"}]}
<data>
수업 주제: ${esc2(c.topic || "")}
이번 주 학습 내용: ${esc2(c.content || "")}
${c.a ? `이번 주 과제: ${esc2(c.a.title || "")}${c.a.question ? ` — 주제 질문: ${esc2(c.a.question)}` : ""}\n과제 설명: ${esc2(c.a.desc || "")}` : ""}
</data>`,
    quiz: (lines) => `실시간 퀴즈 · 투표 결과입니다. 정답이 있는 문항은 퀴즈, 없는 문항은 의견 투표입니다.
1) 퀴즈 문항마다 난이도(쉬움/보통/어려움)를 정답률로 판정하고, 많이 고른 오답에서 드러나는 오개념과 다시 가르칠 방법을 제안합니다.
2) 의견 투표는 응답 분포가 말해 주는 학생들의 관심 · 경향을 해석합니다(난이도는 "해당 없음").
3) 다음 수업에서 할 일을 3개 이내로 제안합니다.
JSON 형식: {"summary":"전체 요약 2~3문장","questions":[{"q":"Q1","difficulty":"보통","insight":"해석","misconception":"오개념(없으면 빈 문자열)","reteach":"다시 가르칠 방법"}],"actions":["..."]}
<data>\n${lines}\n</data>`,
    qna: (lines) => `수업 질의응답 게시판 글입니다. 원글은 질문, 답글은 답변입니다.
1) 질문을 주제별로 3~6개 범주로 분류합니다.
2) 아직 답이 없거나 답이 충분하지 않은 질문을 골라 이유를 적습니다.
3) 반복되거나 중요한 질문으로 FAQ(질문 · 모범 답변 초안)를 3~6개 만듭니다.
4) 수업 운영에 반영할 점을 3개 이내로 제안합니다.
JSON 형식: {"summary":"전체 요약 2~3문장","categories":[{"name":"범주","description":"설명","postIds":["P1"]}],"unresolved":[{"postId":"P1","question":"질문 요지","reason":"이유"}],"faq":[{"q":"질문","a":"답변 초안","postIds":["P1"]}],"actions":["..."]}
<data>\n${lines}\n</data>`
  };
  const PDF_MAX = 4.5 * 1024 * 1024, PDF_COUNT = 8, PDF_TOTAL = 20 * 1024 * 1024;
  const isPdf = (f) => (f && f.type === "application/pdf") || /\.pdf$/i.test(String((f && f.name) || ""));
  const b64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] || ""); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });

  /* 퀴즈 통계 (코드로 계산) */
  function quizStats(polls, votes, students) {
    const questions = polls.map((p, i) => {
      const vs = votes.filter((v) => v.pollId === p.id);
      const counts = p.options.map((_, k) => vs.filter((v) => v.option === k).length);
      const answer = Number.isInteger(p.answer) && p.answer >= 0 && p.answer < p.options.length ? p.answer : null;
      return { id: p.id, key: `Q${i + 1}`, question: p.question, options: p.options, answer, counts, total: vs.length, correctRate: answer == null || !vs.length ? null : Math.round((counts[answer] / vs.length) * 100) };
    });
    const quiz = questions.filter((q) => q.answer != null);
    const studs = students.map((s) => {
      const mine = votes.filter((v) => v.userId === s.id);
      return { userId: s.id, name: s.name, answered: quiz.filter((q) => mine.some((v) => v.pollId === q.id)).length, correct: quiz.filter((q) => mine.some((v) => v.pollId === q.id && v.option === q.answer)).length, quizCount: quiz.length };
    });
    const lines = questions.map((q) => `[${q.key}] ${q.answer != null ? "퀴즈" : "의견 투표"} · 응답 ${q.total}명${q.correctRate != null ? ` · 정답률 ${q.correctRate}%` : ""}\n질문: ${esc2(q.question)}\n${q.options.map((o, k) => `  ${k + 1}) ${esc2(o)}${q.answer === k ? " (정답)" : ""} — ${q.counts[k]}명`).join("\n")}`).join("\n\n");
    return { questions, students: studs, lines };
  }

  /* 자료 모으기 (브라우저에 있는 자료) */
  async function gather(course, kind, opts) {
    const roster = (await DB.roster(course.id)).filter((r) => r.status === "approved");
    const students = roster.map((r) => ({ id: r.userId, name: r.user.name }));
    const now = new Date().toISOString();
    if (kind === "assignment_review") {
      const week = Number(opts.week);
      const w = Sched.buildWeeks(course).find((x) => x.week === week);
      if (!w || !w.assignment) throw new Error("과제가 없는 주차입니다.");
      const a = w.assignment;
      const subs = (await DB.submissionsAll(course.id)).filter((s) => s.week === week).sort((x, y) => String(x.submittedAt).localeCompare(String(y.submittedAt)));
      if (!subs.length) throw new Error("이 주차에 제출된 과제가 없습니다.");
      const skey = new Map(subs.map((s, i) => [s.userId, `S${i + 1}`]));
      const documents = [], lines = [];
      let total = 0, skipped = 0;
      for (const s of subs) {
        const k = skey.get(s.userId);
        const fl = [];
        for (const f of s.files || []) {
          let note = "본문 미포함: PDF 아님";
          if (isPdf(f)) {
            if (!opts.withPdf) note = "본문 미포함: 데모 분석";
            else if (documents.length >= PDF_COUNT) note = "본문 미포함: PDF 개수 한도";
            else if ((f.size || 0) > PDF_MAX || total + (f.size || 0) > PDF_TOTAL) note = "본문 미포함: 용량 초과";
            else {
              const blob = await DB.fileBlob(f).catch(() => null);
              if (blob) { total += blob.size; documents.push({ title: `${k} · ${String(f.name).slice(0, 80)}`, data: await b64(blob) }); note = "PDF 본문 첨부"; }
              else note = "본문 미포함: 이 브라우저에 파일 없음";
            }
          }
          if (!note.startsWith("PDF")) skipped++;
          fl.push(`${esc2(f.name)}(${note})`);
        }
        lines.push(`[${k}] 제출 ${day(s.submittedAt)}${s.late ? " · 지각" : ""} · 자가 점검 ${(s.checks || []).length}/${(a.checklist || []).length}\n파일: ${fl.join(", ") || "없음"}${s.answer ? `\n답: ${esc2(s.answer)}` : ""}${s.note ? `\n남긴 말: ${esc2(s.note)}` : ""}`);
      }
      const scope = { type: "assignment", label: `${week}주차 과제 「${a.title}」 제출 ${subs.length}건 · PDF ${documents.length}개 본문 분석${skipped ? ` · 파일 ${skipped}개는 파일명만 사용(PDF 아님 · 용량 초과 등)` : ""}`, count: subs.length, week, generatedAt: now };
      const back = new Map([...skey.entries()].map(([id, k]) => [k, id]));
      return { scope, documents, prompt: PROMPTS.assignment(week, a, lines.join("\n\n")), week, a, subs, students, skey, back };
    }
    if (kind === "quiz_analysis") {
      const polls = (course.polls || []).filter((p) => p && p.question && (p.options || []).length >= 2);
      if (!polls.length) throw new Error("분석할 퀴즈 · 투표가 없습니다.");
      const votes = await DB.votesAll(course.id);
      const st = quizStats(polls, votes, students);
      const quizN = st.questions.filter((q) => q.answer != null).length;
      const scope = { type: "quiz", label: `퀴즈 ${quizN}문항 · 의견 투표 ${st.questions.length - quizN}개 · 응답 ${votes.length}건 (학생 이름은 AI 에 보내지 않음)`, count: st.questions.length, generatedAt: now };
      return { scope, documents: [], prompt: PROMPTS.quiz(st.lines), st };
    }
    // qna_analysis
    const all = await DB.listPosts(course.id, "qna");
    const list = all.slice(-400);
    if (!list.length) throw new Error("분석할 질의응답 글이 없습니다.");
    const key = new Map(list.map((p, i) => [p.id, `P${i + 1}`]));
    const back = new Map([...key.entries()].map(([id, k]) => [k, id]));
    const text = list.map((p) => `[${key.get(p.id)}] ${p.parentId ? `답변 → ${key.get(p.parentId) || "?"}` : "질문"}${p.title ? ` 제목=${esc2(p.title)}` : ""}\n${esc2(p.body)}`).join("\n\n");
    const roots = list.filter((p) => !p.parentId);
    const scope = { type: "qna", label: `질의응답 글 ${list.length}건 (질문 ${roots.length} · 답변 ${list.length - roots.length}), 답변 없는 질문 ${roots.filter((r) => !list.some((p) => p.parentId === r.id)).length}건`, count: list.length, generatedAt: now, truncated: all.length > list.length };
    return { scope, documents: [], prompt: PROMPTS.qna(text), list, back };
  }

  /* AI 결과(학생번호 · 글번호)를 실제 이름 · 글 id 로 되돌림 */
  function finish(kind, g, result) {
    result = result || {};
    if (kind === "assignment_review") {
      const nameOf = (k) => (g.students.find((x) => x.id === g.back.get(k)) || {}).name || k;
      result.categories = (result.categories || []).map((c) => ({ ...c, students: (c.students || []).map(nameOf) }));
      result.students = (result.students || []).map((x) => ({ ...x, userId: g.back.get(x.student) || null, name: nameOf(x.student), fit: Math.max(1, Math.min(5, Math.round(Number(x.fit) || 1))) }));
      result.week = g.week; result.title = g.a.title;
      return result;
    }
    if (kind === "quiz_analysis") {
      const ai = new Map((result.questions || []).map((q) => [q.q, q]));
      return { summary: result.summary || "", actions: result.actions || [], questions: g.st.questions.map((q) => ({ ...q, ...(ai.get(q.key) || {}) })), students: g.st.students };
    }
    const ids = (arr) => (arr || []).map((k) => g.back.get(k)).filter(Boolean);
    result.categories = (result.categories || []).map((c) => ({ ...c, postIds: ids(c.postIds) }));
    result.unresolved = (result.unresolved || []).map((u) => ({ ...u, postId: g.back.get(u.postId) || null }));
    result.faq = (result.faq || []).map((f) => ({ ...f, postIds: ids(f.postIds) }));
    return result;
  }

  /* 데모 분석기 (키 없이 화면 확인용 · 규칙 기반) — AI 형식과 같은 결과를 만듭니다 */
  const demoAdmin = {
    assignment_review(g) {
      const req = (g.a.checklist || []).length || 1;
      const students = g.subs.map((s) => {
        const k = g.skey.get(s.userId);
        const ratio = (s.checks || []).length / req;
        const fit = Math.max(1, Math.min(5, Math.round(1 + ratio * 4 - (s.late ? 1 : 0))));
        const cat = ratio >= 1 ? (s.late ? "충족 · 지각" : "기준 충족") : ratio >= 0.5 ? "일부 충족" : "보완 필요";
        return { student: k, category: cat, fit, summary: `자가 점검 ${(s.checks || []).length}/${req}${s.late ? " · 지각 제출" : ""} · 파일 ${(s.files || []).length}개`, feedback: ratio >= 1 ? "과제 요구사항을 모두 점검했습니다. 핵심 주장을 뒷받침하는 사례를 한 가지 더 보태 보세요." : "점검 기준 중 빠진 항목을 확인하고 보완해 제출해 보세요." };
      });
      const cats = [...new Set(students.map((x) => x.category))].map((name) => ({ name, description: "자가 점검 · 제출 시각 기준 (데모)", students: students.filter((x) => x.category === name).map((x) => x.student) }));
      return { summary: `제출 ${g.subs.length}건을 자가 점검 충족도와 제출 시각으로 분류했습니다. (데모: 파일 본문은 읽지 않음)`, categories: cats, strengths: ["대부분 기한 안에 제출했습니다."], weaknesses: ["본문 분석은 Claude 키 등록 후 가능합니다."], teachingTips: ["보완 필요 유형 학생에게 점검 기준을 다시 안내하세요."], students };
    },
    quiz_analysis(g) {
      const questions = g.st.questions.map((q) => {
        if (q.answer == null) return { q: q.key, difficulty: "해당 없음", insight: q.total ? `가장 많은 선택: ‘${q.options[q.counts.indexOf(Math.max(...q.counts))]}’` : "응답 없음", misconception: "", reteach: "" };
        const wrong = q.counts.map((n, k) => ({ n, k })).filter((x) => x.k !== q.answer).sort((a, b) => b.n - a.n)[0];
        const r = q.correctRate;
        return { q: q.key, difficulty: r == null ? "해당 없음" : r >= 80 ? "쉬움" : r >= 50 ? "보통" : "어려움", insight: r == null ? "응답 없음" : `정답률 ${r}%`, misconception: wrong && wrong.n ? `오답 ‘${q.options[wrong.k]}’ 선택 ${wrong.n}명` : "", reteach: r != null && r < 60 ? "정답 근거를 예시와 함께 다시 설명하고 비슷한 문항으로 확인하세요." : "" };
      });
      return { summary: `문항 ${questions.length}개의 응답 분포를 정리했습니다. (데모: 규칙 기반)`, questions, actions: ["정답률 60% 미만 문항을 다음 수업 도입에서 복습하세요."] };
    },
    qna_analysis(g) {
      const roots = g.list.filter((p) => !p.parentId);
      const keyOf = new Map([...g.back.entries()].map(([k, id]) => [id, k]));
      const terms = topTerms(roots.map((p) => `${p.title} ${p.body}`), 5);
      const groups = new Map(terms.map((t) => [t.term, []]));
      const other = [];
      roots.forEach((p) => { const tk = tokens(`${p.title} ${p.body}`); const hit = terms.find((t) => tk.includes(t.term)); (hit ? groups.get(hit.term) : other).push(keyOf.get(p.id)); });
      const categories = [...groups.entries()].filter(([, v]) => v.length).map(([name, ids]) => ({ name, description: `‘${name}’ 관련 질문`, postIds: ids }));
      if (other.length) categories.push({ name: "기타", description: "분류되지 않은 질문", postIds: other });
      const unresolved = roots.filter((r) => !g.list.some((p) => p.parentId === r.id)).map((r) => ({ postId: keyOf.get(r.id), question: r.title || r.body.slice(0, 40), reason: "답변이 없습니다." }));
      const faq = roots.filter((r) => g.list.some((p) => p.parentId === r.id)).slice(0, 5).map((r) => ({ q: r.title || r.body.slice(0, 60), a: g.list.find((p) => p.parentId === r.id).body.slice(0, 200), postIds: [keyOf.get(r.id)] }));
      return { summary: `질문 ${roots.length}건, 답변 없는 질문 ${unresolved.length}건. (데모: 규칙 기반)`, categories, unresolved, faq, actions: unresolved.length ? ["답변 없는 질문에 먼저 답해 주세요."] : [] };
    }
  };

  // ---------- 과제 채점 (제출물 1건 · 3점 만점) ----------
  const DOC_TYPES = /\.(pdf|docx|hwpx|pptx|txt|md|png|jpe?g|webp|gif)$/i;
  const clampScore = (n) => Math.max(0, Math.min(3, Math.round(Number(n) || 0)));
  async function gatherGrade(course, sub, opts) {
    const weeks = Sched.buildWeeks(course);
    const w = weeks.find((x) => x.week === sub.week);
    if (!w || !w.assignment) throw new Error("과제가 없는 주차입니다.");
    const a = w.assignment;
    const documents = [], fl = [];
    let total = 0;
    for (const f of sub.files || []) {
      let note = "본문 미포함: 지원하지 않는 형식(PDF · DOCX · HWPX · PPTX · TXT · 이미지만 읽음)";
      if (DOC_TYPES.test(String(f.name || ""))) {
        if (!opts.withFiles) note = "본문 미포함: 데모 채점";
        else if (documents.length >= PDF_COUNT) note = "본문 미포함: 파일 개수 한도";
        else if ((f.size || 0) > PDF_MAX || total + (f.size || 0) > PDF_TOTAL) note = "본문 미포함: 용량 초과";
        else {
          const blob = await DB.fileBlob(f).catch(() => null);
          if (blob) { total += blob.size; documents.push({ title: String(f.name).slice(0, 100), name: String(f.name), data: await b64(blob) }); note = "본문 첨부"; }
          else note = "본문 미포함: 이 브라우저에 파일 없음";
        }
      }
      fl.push(`${esc2(f.name)}(${note})`);
    }
    const lines = `제출 ${day(sub.submittedAt)}${sub.late ? " · 지각" : ""} · 자가 점검 ${(sub.checks || []).length}/${(a.checklist || []).length} 충족 표시
파일: ${fl.join(", ") || "없음"}${a.type === "text" ? `\n답(${String(sub.answer || "").length}자):\n${esc2(sub.answer || "")}` : ""}${sub.note ? `\n남긴 말: ${esc2(sub.note)}` : ""}`;
    const ctx = { week: sub.week, topic: w.title, content: (w.plan && w.plan.content) || "", a, guide: opts.guide || "" };
    const scope = { type: "grade", label: `${sub.week}주차 「${a.title}」 · ${a.type === "text" ? `글 ${String(sub.answer || "").length}자` : `파일 ${(sub.files || []).length}개 (본문 ${documents.length}개 읽음)`} · 3점 만점`, count: 1, week: sub.week, submissionVersion: sub.version || 1, submittedAt: sub.submittedAt, generatedAt: new Date().toISOString() };
    return { a, ctx, documents, scope, prompt: PROMPTS.grade(ctx, lines) };
  }
  function finishGrade(result) {
    result = result || {};
    return {
      score: clampScore(result.score), max: 3,
      summary: String(result.summary || ""),
      criteria: (result.criteria || []).slice(0, 6).map((c) => ({ name: String(c.name || ""), met: !!c.met, note: String(c.note || "") })),
      strengths: (result.strengths || []).map(String).slice(0, 5),
      improvements: (result.improvements || []).map(String).slice(0, 5),
      feedback: String(result.feedback || "")
    };
  }
  /* 데모 채점 (키 없이 화면 확인용 · 규칙 기반) */
  function demoGrade(g, sub) {
    const a = g.a;
    const req = (a.checklist || []).filter((c) => c.required).length;
    const reqOk = (a.checklist || []).every((c, i) => !c.required || (sub.checks || []).includes(i));
    const len = String(sub.answer || "").length;
    const max = Number(a.maxChars) || 500;
    const body = a.type === "text" ? (len >= max * 0.6 ? 2 : len >= max * 0.3 ? 1 : 0) : Math.min(2, (sub.files || []).length);
    const score = clampScore(body + (reqOk ? 1 : 0) - (sub.late ? 1 : 0));
    return {
      score,
      summary: `${a.type === "text" ? `답 ${len}자` : `파일 ${(sub.files || []).length}개`} · 필수 기준 ${reqOk ? "충족" : "미충족"}${sub.late ? " · 지각" : ""} (데모: 내용은 읽지 않고 분량 · 점검 기준으로만 계산)`,
      criteria: [
        { name: "요구사항 충족", met: reqOk, note: req ? `필수 기준 ${req}개 ${reqOk ? "모두 표시" : "일부 누락"}` : "필수 기준 없음" },
        { name: "분량", met: body >= 2, note: a.type === "text" ? `${len} / ${max}자` : `파일 ${(sub.files || []).length}개` }
      ],
      strengths: ["기한 내 제출했습니다."].filter(() => !sub.late),
      improvements: ["Claude 키를 등록하면 내용 기반으로 채점합니다."],
      feedback: score >= 2 ? "과제 요구사항을 잘 갖추어 제출했습니다. 수업에서 다룬 개념을 근거로 한 가지 더 연결해 보면 더 좋은 글이 됩니다." : "과제 요구사항 중 빠진 부분이 있습니다. 주제 질문과 자가 점검 기준을 다시 확인하고 보완해 보세요."
    };
  }

  // ---------- 실시간 퀴즈 문항 만들기 ----------
  function quizContext(course, week) {
    const w = Sched.buildWeeks(course).find((x) => x.week === week);
    if (!w) throw new Error("주차를 찾을 수 없습니다.");
    const plan = w.plan || {};
    if (!w.title && !plan.content) throw new Error("이 주차의 강의 내용이 없습니다. 운영 · 주차 탭에서 먼저 입력해 주세요.");
    const a = w.assignment && w.assignment.title ? w.assignment : null;
    return { course: course.title || "", week, topic: w.title || "", content: plan.content || "", a, weeks: Sched.buildWeeks(course) };
  }
  /* AI 결과 검증: 문항 · 보기 2~4개 · 정답 번호가 맞는 것만 남김 */
  function finishQuiz(result, n) {
    const qs = ((result && result.questions) || []).map((q) => {
      const options = (q.options || []).map((o) => String(o == null ? "" : o).trim().slice(0, 120)).filter(Boolean).slice(0, 4);
      const answer = Number(q.answer);
      return { q: String(q.q || "").trim().slice(0, 300), options, answer, explain: String(q.explain || "").trim().slice(0, 400) };
    }).filter((q) => q.q && q.options.length >= 2 && Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length);
    if (!qs.length) throw new Error("AI가 쓸 수 있는 문항을 만들지 못했습니다. 다시 시도해 주세요.");
    return qs.slice(0, n);
  }
  /* 데모 (키 없이 화면 확인용): 이번 주 학습 내용 문장을 정답으로, 다른 주차 문장을 오답으로 */
  function demoQuiz(c, n) {
    const clip = (t) => { t = String(t).replace(/\s+/g, " ").trim(); return t.length > 60 ? t.slice(0, 58) + "…" : t; };
    const sents = (t) => String(t || "").split(/(?<=[.。!?])\s+|\n+/).map((x) => x.trim()).filter((x) => x.length >= 12);
    const mine = sents(c.content);
    const others = c.weeks.filter((w) => w.week !== c.week && !w.none).flatMap((w) => sents((w.plan || {}).content).map((t) => ({ t, w })));
    const otherTitles = [...new Set(c.weeks.filter((w) => w.week !== c.week && w.title && w.title !== c.topic).map((w) => w.title))];
    let seed = c.week * 97 + 13;
    const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
    const pick = (arr, k, avoid = []) => { const pool = arr.filter((x) => !avoid.includes(x)); const out = []; while (pool.length && out.length < k) out.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]); return out; };
    const make = (q, right, wrongs, explain) => {
      const opts = [right, ...wrongs].slice(0, 4);
      const order = opts.map((o) => ({ o, r: rnd() })).sort((a, b) => a.r - b.r).map((x) => x.o);
      return { q, options: order, answer: order.indexOf(right), explain };
    };
    const out = [];
    if (c.topic && otherTitles.length >= 3) out.push(make(`${c.week}주차 수업의 주제는 무엇일까요?`, c.topic, pick(otherTitles, 3), `이번 주는 「${c.topic}」을(를) 배웠습니다.`));
    for (const s of mine) {
      if (out.length >= n) break;
      const wrong = pick([...new Set(others.map((x) => clip(x.t)))].filter((t) => t !== clip(s)), 3);
      if (wrong.length < 3) break;
      out.push(make(`다음 중 「${c.topic}」 수업에서 다룬 내용은?`, clip(s), wrong, clip(s)));
    }
    if (c.a && (c.a.checklist || []).length && out.length < n) {
      const pool = c.weeks.filter((w) => w.week !== c.week && w.assignment).flatMap((w) => (w.assignment.checklist || []).map((x) => clip(x.text)));
      const right = clip(c.a.checklist[0].text);
      const wrong = pick(pool, 3, [right]);
      if (wrong.length === 3) out.push(make(`「${c.a.title}」 과제의 점검 기준으로 알맞은 것은?`, right, wrong, "이번 주 과제의 자가 점검 기준입니다."));
    }
    const used = new Set();
    for (let tries = 0; out.length < n && others.length >= 3 && tries < 60; tries++) {
      const base = pick(others, 1)[0];
      if (used.has(base.t)) continue;
      used.add(base.t);
      const wrong = pick([...new Set(others.filter((x) => x.w.week !== base.w.week).map((x) => clip(x.t)))].filter((t) => t !== clip(base.t)), 3);
      if (wrong.length < 3) break;
      out.push(make(`다음 중 ${base.w.week}주차 「${base.w.title}」에서 다룬 내용은? (복습)`, clip(base.t), wrong, clip(base.t)));
    }
    return { questions: out.slice(0, n) };
  }

  // ---------- 공개 API ----------
  async function run(action, payload, scope) {
    await new Promise((r) => setTimeout(r, 450)); // 데모: 처리 중 표시 확인용
    return { engine: "demo", model: "규칙 기반 데모 분석기", scope, result: demo[action](payload) };
  }

  const AI = {
    /* 교수자: 토론 분석 3종 → 초안으로 저장 */
    async analyzeDiscussion(course, kind, posts, students) {
      const scope = postScope(posts, { rubric: kind === "discussion_eval" ? Store.ai(course).rubric.map((r) => r.name) : undefined });
      const out = await run(kind, { courseId: course.id, posts, rubric: Store.ai(course).rubric, students }, scope);
      if (kind === "discussion_eval") {
        const recs = [];
        for (const ev of out.result.evaluations)
          recs.push(await DB.saveAIDraft({ courseId: course.id, kind, targetUserId: ev.userId, targetId: null, scope: { ...out.scope, label: out.scope.label + ` · 대상: ${ev.name}` }, draft: ev, engine: out.engine, model: out.model }));
        return recs;
      }
      return DB.saveAIDraft({ courseId: course.id, kind, targetUserId: null, targetId: null, scope: out.scope, draft: out.result, engine: out.engine, model: out.model });
    },
    /* 수강생: 글 제출 후 AI 피드백 초안 생성 (교수자 검토 후 공개) */
    async writingFeedback(course, writing) {
      const a = Store.ai(course);
      const prompt = a.prompts.find((p) => p.id === writing.promptId) || null;
      const scope = { type: "writing", label: `제출 글 1편 (${writing.body.length}자) · 과제 「${prompt ? prompt.title : "자유 글쓰기"}」 · 평가 기준 ${a.rubric.length}개`, count: 1, generatedAt: new Date().toISOString() };
      const out = await run("writing_feedback", { courseId: course.id, writingId: writing.id, writing, prompt, rubric: a.rubric }, scope);
      return DB.saveAIDraft({ courseId: course.id, kind: "writing_feedback", targetUserId: writing.userId, targetId: writing.id, scope: out.scope, draft: out.result, engine: out.engine, model: out.model });
    },
    /* 교수자: 과제 · 퀴즈 · 질의응답 분석 → 교수자 전용 초안 저장
       engine: "auto" — server.py + 키 등록이면 Claude, 아니면 데모 */
    async analyzeAdmin(course, kind, opts = {}) {
      const call = opts.serverCall || ((fn) => fn());
      let useClaude = false;
      if (await DB.localServer()) { const st = await call(() => DB.claudeKeyStatus()); useClaude = !!st.configured; }
      const g = await gather(course, kind, { ...opts, withPdf: useClaude });
      let out;
      if (useClaude) out = await call(() => DB.claudeAnalyze({ kind, prompt: g.prompt, documents: g.documents }));
      else { await new Promise((r) => setTimeout(r, 450)); out = { engine: "demo", model: "규칙 기반 데모 분석기", result: demoAdmin[kind](g) }; }
      return DB.saveAIDraft({ courseId: course.id, kind, targetUserId: null, targetId: null, scope: g.scope, draft: finish(kind, g, out.result), engine: out.engine, model: out.model });
    },
    /* 교수자: 제출물 1건 AI 채점(3점 만점) → 초안 저장 (교수자가 검토 · 수정 후 공개하면 그 학생만 봄)
       같은 제출물의 이전 채점 결과는 새 결과로 교체됩니다. */
    async gradeSubmission(course, sub, opts = {}) {
      const call = opts.serverCall || ((fn) => fn());
      let useClaude = false;
      if (await DB.localServer()) { const st = await call(() => DB.claudeKeyStatus()); useClaude = !!st.configured; }
      const g = await gatherGrade(course, sub, { withFiles: useClaude, guide: opts.guide });
      let out;
      if (useClaude) out = await call(() => DB.claudeAnalyze({ kind: "assignment_grade", prompt: g.prompt, documents: g.documents }));
      else { await new Promise((r) => setTimeout(r, 250)); out = { engine: "demo", model: "규칙 기반 데모 채점기", result: demoGrade(g, sub) }; }
      const old = (await DB.listAI(course.id, "assignment_grade")).filter((r) => r.targetId === sub.id);
      for (const r of old) await DB.deleteAI(r.id);
      return DB.saveAIDraft({ courseId: course.id, kind: "assignment_grade", targetUserId: sub.userId, targetId: sub.id, scope: g.scope, draft: finishGrade(out.result), engine: out.engine, model: out.model });
    },
    /* 교수자: 실시간 퀴즈 문항 초안 (저장하지 않고 돌려줌) → [{q, options[4], answer, explain}] */
    async generateQuiz(course, week, count, opts = {}) {
      const n = Math.max(1, Math.min(20, Number(count) || 5));
      let out;
      const c = quizContext(course, week);
      const call = opts.serverCall || ((fn) => fn());
      let useClaude = false;
      if (await DB.localServer()) { const st = await call(() => DB.claudeKeyStatus()); useClaude = !!st.configured; }
      if (useClaude) {
        try { out = await call(() => DB.claudeAnalyze({ kind: "quiz_generate", prompt: PROMPTS.liveQuiz(c, n), documents: [] })); }
        catch (e) { throw /알 수 없는 분석 종류/.test(e.message) ? new Error("서버(server.py)가 예전 버전으로 실행 중입니다. 터미널에서 server.py 를 끄고(Ctrl+C) 다시 실행해 주세요.") : e; }
      }
      else { await new Promise((r) => setTimeout(r, 300)); out = { engine: "demo", model: "규칙 기반 데모 출제기", result: demoQuiz(c, n) }; }
      return { engine: out.engine, model: out.model, questions: finishQuiz(out.result, n) };
    },
    /* 논문 검색 (OpenAlex) */
    async searchPapers(course, query, opts = {}) {
      return searchOpenAlex(query, opts);
    },
    /* 검색 결과 인사이트 (즉시 표시, 저장하지 않음) */
    async paperInsight(course, query, papers) {
      const scope = { type: "papers", label: `검색어 「${query}」 · OpenAlex 검색 결과 상위 ${papers.length}편 (초록 제공 ${papers.filter((p) => p.abstractType === "abstract").length}편)`, count: papers.length, source: "OpenAlex", generatedAt: new Date().toISOString() };
      const slim = papers.map((p) => ({ title: p.title, year: p.year, venue: p.venue, authors: p.authors, abstract: p.abstract, citedBy: p.citedBy, oaUrl: p.oaUrl }));
      return run("paper_insight", { courseId: course.id, query, papers: slim }, scope);
    }
  };

  // ---------- OpenAlex (로컬 모드: 브라우저에서 직접 호출) ----------
  function reconstruct(inv) {
    if (!inv) return "";
    const arr = [];
    Object.entries(inv).forEach(([w, pos]) => pos.forEach((i) => (arr[i] = w)));
    return arr.filter(Boolean).join(" ");
  }
  function normalizeWork(w) {
    const abs = reconstruct(w.abstract_inverted_index);
    const loc = w.primary_location || {};
    const topics = [(w.primary_topic || {}).display_name, ...((w.keywords || []).map((k) => k.display_name))].filter(Boolean);
    return {
      id: w.id,
      title: w.display_name || w.title || "(제목 없음)",
      authors: (w.authorships || []).map((a) => (a.author || {}).display_name).filter(Boolean),
      year: w.publication_year,
      venue: (loc.source || {}).display_name || "",
      type: w.type || "",
      doi: w.doi || "",
      citedBy: w.cited_by_count || 0,
      abstract: abs || (topics.length ? `주제 분류: ${topics.slice(0, 5).join(", ")}` : ""),
      abstractType: abs ? "abstract" : topics.length ? "overview" : "none",
      url: w.doi || loc.landing_page_url || w.id,
      oaUrl: (w.open_access || {}).oa_url || ""
    };
  }
  async function searchOpenAlex(query, { from, to, oaOnly, perPage = 10 } = {}) {
    const filters = [];
    if (from) filters.push(`from_publication_date:${from}-01-01`);
    if (to) filters.push(`to_publication_date:${to}-12-31`);
    if (oaOnly) filters.push("is_oa:true");
    const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${perPage}${filters.length ? `&filter=${filters.join(",")}` : ""}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`논문 검색 실패 (${res.status})`);
    const j = await res.json();
    return { total: (j.meta || {}).count || 0, papers: (j.results || []).map(normalizeWork), source: "OpenAlex", searchedAt: new Date().toISOString() };
  }


  // ---------- 결과 표시 (수강생 · 교수자 공용) ----------
  const KIND = {
    discussion_topics: "주제 자동 분류",
    discussion_summary: "쟁점 요약",
    discussion_eval: "평가 기준별 분석",
    writing_feedback: "글쓰기 피드백",
    paper_insight: "문헌 인사이트",
    assignment_review: "과제 · 보고서 분석",
    quiz_analysis: "퀴즈 · 투표 분석",
    qna_analysis: "질의응답 분석",
    assignment_grade: "과제 채점 · 3점 만점"
  };
  const PRIVATE = ["assignment_review", "quiz_analysis", "qna_analysis"];
  function e(s) { return UI.esc(s == null ? "" : String(s)); }
  function body(kind, d, ctx = {}) {
    d = d || {};
    const titleOf = (id) => (ctx.posts || []).find((p) => p.id === id);
    const refs = (ids) => {
      const ps = (ids || []).map(titleOf).filter(Boolean);
      return ps.length ? `<p class="ai-refs">근거 글: ${ps.slice(0, 6).map((p) => `<span>${e(p.title || p.body.slice(0, 18) + "…")}</span>`).join("")}${ps.length > 6 ? ` 외 ${ps.length - 6}건` : ""}</p>` : "";
    };
    const scores = (arr) => (arr && arr.length ? `<table class="tbl ai-scores"><thead><tr><th>기준</th><th>점수</th><th>근거</th></tr></thead><tbody>${arr.map((x) => `<tr><td>${e(x.criterion)}</td><td><b>${e(x.score)}</b>/5</td><td>${e(x.reason)}</td></tr>`).join("")}</tbody></table>` : "");
    const list = (arr, cls) => (arr && arr.length ? `<ul class="${cls || ""}">${arr.map((x) => `<li>${e(x)}</li>`).join("")}</ul>` : "");
    switch (kind) {
      case "discussion_topics":
        return (d.topics || []).map((t) => `<div class="ai-block"><h4>${e(t.name)} <small class="muted">${(t.postIds || []).length}건</small></h4>${t.description ? `<p>${e(t.description)}</p>` : ""}${(t.keywords || []).length ? `<p class="kw">${t.keywords.map((k) => `<span>#${e(k)}</span>`).join("")}</p>` : ""}${refs(t.postIds)}</div>`).join("") || `<p class="muted">분류 결과가 없습니다.</p>`;
      case "discussion_summary":
        return `<p>${e(d.summary)}</p>${(d.issues || []).map((i) => `<div class="ai-block"><h4>${e(i.title)}</h4>${list(i.positions)}${refs(i.postIds)}</div>`).join("")}`;
      case "discussion_eval":
        return `<p><b>${e(d.name)}</b> · 참여 글 ${e(d.posts)}건 · 종합 <b>${e(d.total)}</b>점 / 100</p>${scores(d.scores)}${d.comment ? `<p class="ai-comment">${e(d.comment)}</p>` : ""}`;
      case "writing_feedback":
        return `<p>${e(d.summary)}</p>${(d.strengths || []).length ? `<h4>잘한 점</h4>${list(d.strengths, "ai-good")}` : ""}${(d.improvements || []).length ? `<h4>고쳐 볼 점</h4>${list(d.improvements, "ai-fix")}` : ""}${scores(d.scores)}${d.comment ? `<p class="ai-comment">교수자 의견: ${e(d.comment)}</p>` : ""}`;
      case "assignment_review": {
        const fit = (n) => `<span class="fit fit-${e(n)}" aria-label="충족도 ${e(n)}/5">${"●".repeat(Number(n) || 0)}${"○".repeat(5 - (Number(n) || 0))}</span>`;
        return `<p>${e(d.summary)}</p>
          ${(d.categories || []).length ? `<h4>제출물 유형</h4><div class="ai-cats">${d.categories.map((c) => `<div class="ai-block"><h4>${e(c.name)} <small class="muted">${(c.students || []).length}명</small></h4>${c.description ? `<p>${e(c.description)}</p>` : ""}<p class="kw">${(c.students || []).map((n) => `<span>${e(n)}</span>`).join("")}</p></div>`).join("")}</div>` : ""}
          ${(d.strengths || []).length ? `<h4>잘한 점</h4>${list(d.strengths, "ai-good")}` : ""}
          ${(d.weaknesses || []).length ? `<h4>부족한 점</h4>${list(d.weaknesses, "ai-fix")}` : ""}
          ${(d.teachingTips || []).length ? `<h4>다음 수업에서 다룰 점</h4>${list(d.teachingTips)}` : ""}
          ${(d.students || []).length ? `<h4>학생별 분석 <small class="muted">개별 피드백은 초안입니다 — 검토 후 활용하세요</small></h4><div class="table-wrap"><table class="tbl ai-scores"><thead><tr><th>이름</th><th>유형</th><th>충족도</th><th>요약</th><th>피드백 초안</th></tr></thead><tbody>${d.students.map((x) => `<tr><td>${e(x.name)}</td><td>${e(x.category)}</td><td>${fit(x.fit)}</td><td>${e(x.summary)}</td><td>${e(x.feedback)}</td></tr>`).join("")}</tbody></table></div>` : ""}`;
      }
      case "quiz_analysis": {
        const qs = (d.questions || []).map((q) => {
          return `<div class="ai-block quiz-block"><h4>${e(q.key)} ${e(q.question)} ${q.answer != null ? `<span class="badge badge-violet">퀴즈</span>` : `<span class="badge badge-gray">의견 투표</span>`}${q.difficulty && q.difficulty !== "해당 없음" ? ` <span class="badge diff-${({ 쉬움: "easy", 보통: "mid", 어려움: "hard" })[q.difficulty] || "mid"}">${e(q.difficulty)}</span>` : ""}</h4>
            <div class="bars">${(q.options || []).map((o, k) => { const pct = q.total ? Math.round((q.counts[k] / q.total) * 100) : 0; return `<div class="bar-row ${q.answer === k ? "is-answer" : ""}"><span>${q.answer === k ? "✓ " : ""}${e(o)}</span><div class="bar"><i style="width:${pct}%"></i></div><b>${q.counts[k]}</b></div>`; }).join("")}</div>
            <p class="muted" style="font-size:.86rem;margin:6px 0">응답 ${e(q.total)}명${q.correctRate != null ? ` · 정답률 <b>${e(q.correctRate)}%</b>` : ""}</p>
            ${q.insight ? `<p>${e(q.insight)}</p>` : ""}${q.misconception ? `<p><b>오개념</b> ${e(q.misconception)}</p>` : ""}${q.reteach ? `<p><b>다시 가르치기</b> ${e(q.reteach)}</p>` : ""}</div>`;
        }).join("");
        const quizN = (d.questions || []).filter((q) => q.answer != null).length;
        return `<p>${e(d.summary)}</p>${qs}${(d.actions || []).length ? `<h4>다음 수업에서 할 일</h4>${list(d.actions)}` : ""}
          ${quizN && (d.students || []).length ? `<h4>학생별 정답 <small class="muted">퀴즈 ${quizN}문항 · 코드로 계산 (AI 에 이름을 보내지 않음)</small></h4><div class="table-wrap"><table class="tbl"><thead><tr><th>이름</th><th>응답</th><th>정답</th></tr></thead><tbody>${d.students.map((x) => `<tr><td>${e(x.name)}</td><td>${e(x.answered)}/${e(x.quizCount)}</td><td><b>${e(x.correct)}</b></td></tr>`).join("")}</tbody></table></div>` : ""}`;
      }
      case "qna_analysis":
        return `<p>${e(d.summary)}</p>
          ${(d.categories || []).map((c) => `<div class="ai-block"><h4>${e(c.name)} <small class="muted">${(c.postIds || []).length}건</small></h4>${c.description ? `<p>${e(c.description)}</p>` : ""}${refs(c.postIds)}</div>`).join("")}
          ${(d.unresolved || []).length ? `<h4>답이 필요한 질문</h4><ul class="ai-fix">${d.unresolved.map((u) => `<li><b>${e(u.question)}</b> — ${e(u.reason)}</li>`).join("")}</ul>` : ""}
          ${(d.faq || []).length ? `<h4>FAQ 초안</h4>${d.faq.map((f) => `<div class="ai-block faq"><p><b>Q.</b> ${e(f.q)}</p><p><b>A.</b> ${e(f.a)}</p>${refs(f.postIds)}</div>`).join("")}` : ""}
          ${(d.actions || []).length ? `<h4>수업 운영에 반영할 점</h4>${list(d.actions)}` : ""}`;
      case "assignment_grade": {
        const sc = clampScore(d.score);
        return `<div class="grade-head"><span class="grade-score grade-${sc}" aria-label="${sc}점 / 3점"><b>${sc}</b><small>/ 3</small></span>${d.summary && ctx.admin ? `<p>${e(d.summary)}</p>` : ""}</div>
          ${d.feedback ? `<div class="ai-comment grade-fb"><b>피드백</b><p class="pre">${e(d.feedback)}</p></div>` : ""}
          ${(d.strengths || []).length ? `<h4>잘한 점</h4>${list(d.strengths, "ai-good")}` : ""}
          ${(d.improvements || []).length ? `<h4>고쳐 볼 점</h4>${list(d.improvements, "ai-fix")}` : ""}
          ${(d.criteria || []).length ? `<div class="table-wrap"><table class="tbl ai-scores"><thead><tr><th>기준</th><th>충족</th><th>근거</th></tr></thead><tbody>${d.criteria.map((c) => `<tr><td>${e(c.name)}</td><td>${c.met ? "○" : "△"}</td><td>${e(c.note)}</td></tr>`).join("")}</tbody></table></div>` : ""}`;
      }
      case "paper_insight":
        return `${list(d.insights)}${(d.suggestedKeywords || []).length ? `<p class="kw">추천 검색어: ${d.suggestedKeywords.map((k) => `<button type="button" class="kw-btn" data-kw="${e(k)}">${e(k)}</button>`).join("")}</p>` : ""}`;
      default:
        return `<pre class="pre">${e(JSON.stringify(d, null, 2))}</pre>`;
    }
  }
  /* 자료 범위 표시 — 모든 AI 결과 아래에 붙습니다. */
  function scopeNote(scope, rec) {
    const s = scope || {};
    const when = s.generatedAt ? new Date(s.generatedAt).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" }) : "";
    const engine = rec.engine === "demo" ? "데모 분석기(규칙 기반)" : `Claude${rec.model ? " · " + rec.model : ""}`;
    return `<div class="ai-scope"><b>분석에 사용한 자료 범위</b><span>${e(s.label || "범위 정보 없음")}</span><span class="muted">${when ? "생성 " + e(when) + " · " : ""}${e(engine)}${s.truncated ? " · 최근 자료만 사용" : ""}</span></div>`;
  }
  function card(rec, ctx = {}) {
    const data = rec.final || rec.draft || rec.result;
    const badge = rec.kind === "paper_insight" ? `<span class="badge badge-gray">AI 생성 · 참고용</span>`
      : PRIVATE.includes(rec.kind) ? `<span class="badge badge-gray">교수자 전용 · 비공개</span>`
      : rec.status === "published" ? `<span class="badge badge-violet">교수자 검토 완료</span>`
      : `<span class="badge badge-pink">초안 · 미공개</span>`;
    return `<article class="card card-sm ai-card" data-ai="${e(rec.id || "")}">
      <div class="ai-head"><h3>${KIND[rec.kind] || e(rec.kind)}</h3>${badge}${rec.final && ctx.admin ? `<span class="badge badge-gray">수정됨</span>` : ""}</div>
      <div class="ai-body">${body(rec.kind, data, ctx)}</div>
      ${scopeNote(rec.scope, rec)}
      ${ctx.actions || ""}
    </article>`;
  }
  AI.KIND = KIND;
  AI.card = card;
  AI.PRIVATE = PRIVATE;
  AI.quizStats = quizStats;
  AI.scopeNote = scopeNote;
  AI.clampScore = clampScore;

  window.AI = AI;
  window.AIDemo = { tokens, topTerms, normalizeWork };
})();
