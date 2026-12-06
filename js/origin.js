/* 접속 주소 하나로 맞추기 — 회원가입 · 수강 · 설정 데이터가 사라져 보이는 문제 방지
   ------------------------------------------------------------------
   브라우저 저장소(localStorage · IndexedDB)는 주소마다 따로입니다.
   http://127.0.0.1:5510 에서 가입한 계정은 http://localhost:5510 에서 보이지 않습니다.
   · 127.0.0.1 / [::1] 로 열면 같은 포트의 localhost 로 옮겨 갑니다.
   · 처음 한 번은 127.0.0.1 에 있던 데이터를 server.py 를 거쳐 localhost 로 함께 옮깁니다
     (원본은 지우지 않음, 겹치는 항목은 localhost 쪽을 그대로 둠).
   · quiz.html(학생 휴대폰 입장)과 server.py 없이 연 경우에는 아무것도 하지 않습니다.
   각 페이지에서 가장 먼저 불러옵니다. */
(function () {
  const PREFIX = "cjh-";
  const MOVED = "cjh-moved-to-localhost";
  const DB_KEY = "cjh-db-v1";
  const CFG_KEY = "cjh-platform-config-v1";
  const IDBS = [
    { name: "cjh-files", store: "files", keyPath: null },
    { name: "cjh-ebook-history", store: "items", keyPath: "id", index: "createdAt" }
  ];
  if (!/^https?:$/.test(location.protocol)) return;
  const loopbackIp = /^(127\.0\.0\.1|\[::1\])$/.test(location.hostname);

  // ---------- IndexedDB ----------
  function openIdb(d) {
    return new Promise((res, rej) => {
      const r = indexedDB.open(d.name, 1);
      r.onupgradeneeded = () => {
        const s = r.result.createObjectStore(d.store, d.keyPath ? { keyPath: d.keyPath } : undefined);
        if (d.index) s.createIndex(d.index, d.index);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  const done = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
  const b64 = (buf) => { let s = ""; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => { const t = atob(s); const a = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) a[i] = t.charCodeAt(i); return a; };
  // Blob · ArrayBuffer 를 JSON 으로 보낼 수 있게 바꿈
  async function pack(v) {
    if (v instanceof Blob) return { __blob: b64(await v.arrayBuffer()), type: v.type, name: v.name || undefined };
    if (v instanceof ArrayBuffer) return { __buf: b64(v) };
    if (Array.isArray(v)) return Promise.all(v.map(pack));
    if (v && typeof v === "object" && !(v instanceof Date)) {
      const o = {};
      for (const k of Object.keys(v)) o[k] = await pack(v[k]);
      return o;
    }
    return v;
  }
  function unpack(v) {
    if (Array.isArray(v)) return v.map(unpack);
    if (v && typeof v === "object") {
      if (typeof v.__blob === "string") return v.name ? new File([unb64(v.__blob)], v.name, { type: v.type || "" }) : new Blob([unb64(v.__blob)], { type: v.type || "" });
      if (typeof v.__buf === "string") return unb64(v.__buf).buffer;
      const o = {};
      for (const k of Object.keys(v)) o[k] = unpack(v[k]);
      return o;
    }
    return v;
  }
  async function readIdb(d) {
    if (!window.indexedDB || !indexedDB.databases) return [];
    const has = (await indexedDB.databases()).some((x) => x.name === d.name);
    if (!has) return [];
    const db = await openIdb(d);
    try {
      const st = db.transaction(d.store).objectStore(d.store);
      const [keys, vals] = await Promise.all([done(st.getAllKeys()), done(st.getAll())]);
      return Promise.all(keys.map(async (k, i) => [k, await pack(vals[i])]));
    } finally { db.close(); }
  }
  async function writeIdb(d, entries) {
    if (!entries || !entries.length) return 0;
    const db = await openIdb(d);
    try {
      const st0 = db.transaction(d.store).objectStore(d.store);
      const have = new Set((await done(st0.getAllKeys())).map(String));
      const add = entries.filter(([k]) => !have.has(String(k)));
      if (!add.length) return 0;
      await new Promise((res, rej) => {
        const tx = db.transaction(d.store, "readwrite");
        const st = tx.objectStore(d.store);
        add.forEach(([k, v]) => (d.keyPath ? st.put(unpack(v)) : st.put(unpack(v), k)));
        tx.oncomplete = res;
        tx.onerror = tx.onabort = () => rej(tx.error);
      });
      return add.length;
    } finally { db.close(); }
  }

  // ---------- localStorage 합치기 ----------
  function mergeDb(src, dst) {
    let a, b;
    try { a = JSON.parse(src) || {}; } catch (e) { return dst; }
    try { b = JSON.parse(dst) || {}; } catch (e) { return src; }
    for (const t of Object.keys(a)) {
      if (!Array.isArray(a[t])) { if (!(t in b)) b[t] = a[t]; continue; }
      b[t] = Array.isArray(b[t]) ? b[t] : [];
      const ids = new Set(b[t].map((x) => x && x.id));
      a[t].forEach((x) => {
        if (!x || ids.has(x.id)) return;
        // 같은 학번 · 이메일 계정이 이미 있으면 localhost 쪽을 둠
        if (t === "users" && b.users.some((u) => u.studentId === x.studentId || String(u.email).toLowerCase() === String(x.email).toLowerCase())) return;
        b[t].push(x);
      });
    }
    return JSON.stringify(b);
  }
  function mergeLocal(items) {
    let n = 0;
    for (const [k, v] of Object.entries(items || {})) {
      if (!k.startsWith(PREFIX) || k === MOVED) continue;
      const cur = localStorage.getItem(k);
      if (cur === null) { localStorage.setItem(k, v); n++; continue; }
      if (cur === v) continue;
      if (k === DB_KEY) { localStorage.setItem(k, mergeDb(v, cur)); n++; }
      else if (k === CFG_KEY) localStorage.setItem("cjh-platform-config-backup-127", v); // 설정은 localhost 쪽 유지, 127.0.0.1 쪽은 백업
    }
    return n;
  }

  function overlay(text) {
    const show = () => {
      const o = document.createElement("div");
      o.setAttribute("role", "status");
      o.style.cssText = "position:fixed;inset:0;z-index:99999;display:grid;place-items:center;background:rgba(255,255,255,.92);font:600 1.05rem/1.6 system-ui,sans-serif;color:#1d2b4f;text-align:center;padding:24px";
      o.textContent = text;
      document.body.appendChild(o);
    };
    document.body ? show() : document.addEventListener("DOMContentLoaded", show);
  }
  const post = (body) => fetch("/api/handoff", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || r.status); return j; });

  // ---------- 127.0.0.1 → localhost ----------
  if (loopbackIp) {
    if (/\/quiz\.html$/.test(location.pathname)) return;
    const target = new URL(location.href);
    target.hostname = "localhost";
    if (localStorage.getItem(MOVED)) return location.replace(target.href);
    const items = {};
    Object.keys(localStorage).forEach((k) => k.startsWith(PREFIX) && (items[k] = localStorage.getItem(k)));
    overlay("데이터를 localhost 주소로 옮기는 중입니다…");
    (async () => {
      const idb = {};
      for (const d of IDBS) { try { idb[d.name] = await readIdb(d); } catch (e) { idb[d.name] = []; } }
      const empty = !Object.keys(items).length && !Object.values(idb).some((x) => x.length);
      let code = "";
      if (!empty) {
        try { code = (await post({ action: "put", data: { items, idb } })).code; }
        catch (e) { document.querySelector('[role="status"]')?.remove(); return; } // server.py 가 아니면 이 주소 그대로 사용
      }
      localStorage.setItem(MOVED, new Date().toISOString());
      if (code) target.searchParams.set("handoff", code);
      location.replace(target.href);
    })();
    return;
  }

  // ---------- localhost: 넘겨받은 데이터 합치기 ----------
  const url = new URL(location.href);
  const code = url.searchParams.get("handoff");
  if (!code || !/^[a-f0-9]{32}$/.test(code)) return;
  url.searchParams.delete("handoff");
  overlay("이전 주소(127.0.0.1)의 회원 · 수강 · 설정 데이터를 가져오는 중입니다…");
  (async () => {
    try {
      const { data } = await post({ action: "take", code });
      mergeLocal(data.items);
      for (const d of IDBS) { try { await writeIdb(d, (data.idb || {})[d.name]); } catch (e) { console.warn("[origin] IndexedDB", d.name, e); } }
    } catch (e) { console.warn("[origin] 데이터 옮기기 실패:", e.message); }
    location.replace(url.href); // 합친 데이터로 다시 열기
  })();
})();
