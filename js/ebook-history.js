/* eBook 히스토리 — 관리자가 'eBook 제작'에서 만든 eBook 보관함
   ------------------------------------------------------------------
   · 웹앱에서 'HTML 내려받기'를 누르면 곧바로 게시하지 않고 여기에 먼저 보관합니다.
   · 보관한 eBook은 '배포'를 눌러야 고른 교과목 · 주차에 게시됩니다(DB.saveEbook).
   · 이 브라우저의 IndexedDB(cjh-ebook-history)에 저장됩니다 — 관리자 작업 공간이라
     학생 화면에서는 읽지 않습니다. */
window.EbookHistory = (() => {
  const NAME = "cjh-ebook-history";
  const STORE = "items";
  const MAX_ITEMS = 100;

  function open() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error("이 브라우저는 eBook 히스토리를 저장할 수 없습니다."));
      const r = indexedDB.open(NAME, 1);
      r.onupgradeneeded = () => {
        const s = r.result.createObjectStore(STORE, { keyPath: "id" });
        s.createIndex("createdAt", "createdAt");
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  async function run(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
      t.onerror = t.onabort = () => { db.close(); reject(t.error || new Error("히스토리 저장소 오류")); };
    });
  }
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

  async function list() {
    const all = (await run("readonly", (s) => s.getAll())) || [];
    return all.sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1));
  }
  async function get(id) { return run("readonly", (s) => s.get(id)); }
  async function add({ title, name, blob, courseId = "", week = 0 }) {
    if (!blob || !blob.size) throw new Error("eBook 파일이 비어 있습니다.");
    const item = {
      id: uid(),
      title: String(title || "").trim().slice(0, 120) || "제목 없는 eBook",
      fileName: String(name || "").slice(0, 200),
      size: blob.size,
      createdAt: new Date().toISOString(),
      courseId: String(courseId || ""),      // 제작할 때 고른 교과목 · 주차 (배포 대상, 히스토리에서 바꿀 수 있음)
      week: Number(week) || 0,
      deploys: [],
      blob
    };
    await run("readwrite", (s) => s.put(item));
    // 너무 많이 쌓이면 오래된 것부터 정리 (배포 기록이 있는 것도 원본만 지워짐 — 게시본은 그대로)
    const all = await list();
    for (const old of all.slice(MAX_ITEMS)) await remove(old.id);
    return item;
  }
  async function update(id, patch) {
    const it = await get(id);
    if (!it) throw new Error("히스토리에서 찾을 수 없습니다.");
    const next = { ...it, ...patch, id };
    await run("readwrite", (s) => s.put(next));
    return next;
  }
  async function remove(id) { await run("readwrite", (s) => s.delete(id)); }

  return { list, get, add, update, remove };
})();
