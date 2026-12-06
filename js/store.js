/*
 * 설정 저장소 (교수자 소개 · 교과목 공개 콘텐츠)
 * - js/config.js 기본값 + localStorage 수정본
 * 페이지는 `const cfg = await Store.load()` 로 한 번 불러온 뒤 동기적으로 사용합니다.
 */
(function () {
  const STORE_KEY = "cjh-platform-config-v1";
  let cache = null;

  const clone = (o) => JSON.parse(JSON.stringify(o));

  /* js/config.js 기본값 위에 저장된 수정본(saved)을 덮어씀 — saved 가 없으면 기본값 */
  function merge(saved) {
    const base = clone(window.SITE_CONFIG || {});
    if (!saved) return base;
    return {
      ...base,
      ...saved,
      site: { ...base.site, ...(saved.site || {}) },
      profile: {
        ...base.profile,
        ...(saved.profile || {}),
        contact: { ...(base.profile || {}).contact, ...((saved.profile || {}).contact || {}) }
      },
      courses: Array.isArray(saved.courses) ? saved.courses : base.courses || []
    };
  }

  function loadLocal() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return merge(JSON.parse(raw));
    } catch (e) {
      console.warn("저장된 설정을 읽지 못했습니다.", e);
    }
    return merge(null);
  }
  function saveLocal(cfg) { localStorage.setItem(STORE_KEY, JSON.stringify(cfg)); }

  async function load() {
    cache = await DB.loadConfig();
    return cache;
  }
  async function save(cfg) {
    cache = cfg;
    await DB.saveConfig(cfg);
  }
  const cached = () => cache || loadLocal();
  /* 기본값으로 되돌리기 — 서버 DB 모드면 서버에 저장된 설정을 지움 */
  async function reset() {
    localStorage.removeItem(STORE_KEY);
    if (window.DB && DB.mode === "server") await DB.saveConfig(null);
  }
  const hasLocalChanges = () => !!localStorage.getItem(STORE_KEY);

  const sortCourses = (list) => [...list].sort((a, b) => (Number(a.order) || 99) - (Number(b.order) || 99));
  const publicCourses = (cfg) => sortCourses((cfg.courses || []).filter((c) => c.visible));
  const findCourse = (cfg, id) => (cfg.courses || []).find((c) => c.id === id) || null;

  /* 과목 운영 설정 기본값 — ops.days: 0=일 … 6=토 */
  function ops(c) {
    const o = (c && c.ops) || {};
    const n = (v, d) => (v === "" || v == null || isNaN(Number(v)) ? d : Number(v));
    return {
      startDate: o.startDate || "",
      weeks: Math.min(30, Math.max(1, n(o.weeks, 15))),
      days: Array.isArray(o.days) && o.days.length ? o.days.map(Number) : [2],
      startTime: o.startTime || "13:00",
      endTime: o.endTime || "15:45",
      place: o.place || ((c && c.schedule) || {}).place || "",
      skipDates: Array.isArray(o.skipDates) ? o.skipDates : [],
      attendBefore: n(o.attendBefore, 15),
      lateAfter: n(o.lateAfter, 10),
      allowLate: o.allowLate !== false,
      capacity: n(o.capacity, 0),
      autoApprove: o.autoApprove !== false
    };
  }

  /* 과목별 AI 학습 지원 설정 (3단계) */
  function ai(c) {
    const a = (c && c.ai) || {};
    return {
      enabled: !!a.enabled,
      discussion: a.discussion !== false,
      writing: a.writing !== false,
      papers: a.papers !== false,
      rubric: Array.isArray(a.rubric) && a.rubric.length
        ? a.rubric
        : [
            { name: "주제 이해", desc: "핵심 개념을 정확히 이해하고 설명한다", weight: 30 },
            { name: "근거 제시", desc: "주장에 이론·자료·사례 근거를 든다", weight: 30 },
            { name: "상호작용", desc: "다른 의견에 응답하고 논의를 발전시킨다", weight: 20 },
            { name: "표현", desc: "논리적이고 명확하게 쓴다", weight: 20 }
          ],
      prompts: Array.isArray(a.prompts) ? a.prompts.filter((p) => p && p.title) : []
    };
  }

  window.Store = { load, save, cached, merge, loadLocal, saveLocal, reset, hasLocalChanges, publicCourses, sortCourses, findCourse, ops, ai, STORE_KEY };
})();
