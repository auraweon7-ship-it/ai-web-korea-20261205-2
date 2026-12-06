/* QR 코드 만들기 (외부 라이브러리 · 네트워크 없이 동작)
   ------------------------------------------------------------------
   · QR Model 2 · 바이트(UTF-8) 모드 · 오류 정정 수준 M · 버전 1~15 (약 410바이트까지)
   · 실시간 퀴즈 입장 주소를 학생 휴대폰으로 찍을 수 있게 SVG 로 그립니다.
   · QR.svg(text, { size, margin }) → SVG 문자열 / QR.matrix(text) → 2차원 배열(true = 검은 칸) */
window.QR = (() => {
  // [전체 코드워드, 블록당 오류정정 코드워드, 그룹1 블록 수, 그룹1 데이터 코드워드, 그룹2 블록 수, 그룹2 데이터 코드워드] — 수준 M
  const TABLE = [null,
    [26, 10, 1, 16, 0, 0], [44, 16, 1, 28, 0, 0], [70, 26, 1, 44, 0, 0], [100, 18, 2, 32, 0, 0], [134, 24, 2, 43, 0, 0],
    [172, 16, 4, 27, 0, 0], [196, 18, 4, 31, 0, 0], [242, 22, 2, 38, 2, 39], [292, 22, 3, 36, 2, 37], [346, 26, 4, 43, 1, 44],
    [404, 30, 1, 50, 4, 51], [466, 22, 6, 36, 2, 37], [532, 22, 8, 37, 1, 38], [581, 24, 4, 40, 5, 41], [655, 24, 5, 41, 5, 42]];
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
    [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70]];
  const EC_BITS_M = 0;

  // ---- GF(256) · Reed-Solomon ----
  const mul = (x, y) => {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xff;
  };
  function divisor(degree) {
    const r = new Array(degree).fill(0);
    r[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < degree; j++) {
        r[j] = mul(r[j], root);
        if (j + 1 < degree) r[j] ^= r[j + 1];
      }
      root = mul(root, 0x02);
    }
    return r;
  }
  function remainder(data, div) {
    const r = new Array(div.length).fill(0);
    for (const b of data) {
      const f = b ^ r.shift();
      r.push(0);
      div.forEach((d, i) => (r[i] ^= mul(d, f)));
    }
    return r;
  }

  const utf8 = (s) => Array.from(new TextEncoder().encode(String(s)));
  const dataCap = (v) => { const t = TABLE[v]; return t[2] * t[3] + t[4] * t[5]; };

  function encodeData(bytes) {
    let v = 1;
    for (; v <= 15; v++) if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= dataCap(v) * 8) break;
    if (v > 15) throw new Error("QR 코드에 담기에는 주소가 너무 깁니다.");
    const bits = [];
    const put = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    put(0b0100, 4);
    put(bytes.length, v < 10 ? 8 : 16);
    bytes.forEach((b) => put(b, 8));
    const cap = dataCap(v) * 8;
    put(0, Math.min(4, cap - bits.length));
    put(0, (8 - (bits.length % 8)) % 8);
    for (let p = 0xec; bits.length < cap; p ^= 0xec ^ 0x11) put(p, 8);
    const cw = [];
    for (let i = 0; i < bits.length; i += 8) cw.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
    return { v, cw };
  }

  function interleave(v, cw) {
    const [, ecLen, n1, d1, n2, d2] = TABLE[v];
    const div = divisor(ecLen);
    const blocks = [];
    let k = 0;
    for (let i = 0; i < n1 + n2; i++) {
      const len = i < n1 ? d1 : d2;
      const data = cw.slice(k, k + len);
      k += len;
      blocks.push({ data, ec: remainder(data, div) });
    }
    const out = [];
    const maxD = Math.max(d1, d2);
    for (let i = 0; i < maxD; i++) blocks.forEach((b) => { if (i < b.data.length) out.push(b.data[i]); });
    for (let i = 0; i < ecLen; i++) blocks.forEach((b) => out.push(b.ec[i]));
    return out;
  }

  function build(v) {
    const size = v * 4 + 17;
    const m = Array.from({ length: size }, () => new Array(size).fill(false));
    const fn = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, dark) => { m[y][x] = dark; fn[y][x] = true; };
    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(([cx, cy]) => {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, d !== 2 && d !== 4);
      }
    });
    const al = ALIGN[v], last = al.length - 1;
    al.forEach((ax, i) => al.forEach((ay, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }));
    format(m, fn, size, 0, set); // 자리 확보 (나중에 다시 씀)
    if (v >= 7) {
      let r = v;
      for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
      const bits = (v << 12) | r;
      for (let i = 0; i < 18; i++) {
        const b = ((bits >>> i) & 1) === 1, a = size - 11 + (i % 3), c = Math.floor(i / 3);
        set(a, c, b); set(c, a, b);
      }
    }
    return { size, m, fn, set };
  }

  function format(m, fn, size, mask, set) {
    const data = (EC_BITS_M << 3) | mask;
    let r = data;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const bits = ((data << 10) | r) ^ 0x5412;
    const bit = (i) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  }

  /* 코드워드를 지그재그로 놓을 칸 순서 (기능 패턴 제외) */
  function order(size, fn) {
    const out = [];
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
        if (!fn[y][x]) out.push([x, y]);
      }
    }
    return out;
  }

  const MASKS = [
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];

  function penalty(m, size) {
    let p = 0;
    const lines = [];
    for (let i = 0; i < size; i++) { lines.push(m[i]); lines.push(m.map((row) => row[i])); }
    for (const line of lines) {
      let run = 1;
      for (let i = 1; i <= size; i++) {
        if (i < size && line[i] === line[i - 1]) run++;
        else { if (run >= 5) p += run - 2; run = 1; }
      }
      const s = line.map((b) => (b ? "1" : "0")).join("");
      p += 40 * ((s.match(/(?=10111010000)/g) || []).length + (s.match(/(?=00001011101)/g) || []).length);
    }
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
      const c = m[y][x];
      if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) p += 3;
    }
    const dark = m.reduce((n, row) => n + row.filter(Boolean).length, 0);
    p += Math.floor(Math.abs((dark * 20) / (size * size) - 10)) * 10;
    return p;
  }

  function matrix(text) {
    const { v, cw } = encodeData(utf8(text));
    const all = interleave(v, cw);
    const base = build(v);
    const cells = order(base.size, base.fn);
    let best = null;
    for (let mask = 0; mask < 8; mask++) {
      const m = base.m.map((r) => r.slice());
      const fn = base.fn.map((r) => r.slice());
      const set = (x, y, d) => { m[y][x] = d; fn[y][x] = true; };
      cells.forEach(([x, y], i) => {
        const bit = i < all.length * 8 ? ((all[i >>> 3] >>> (7 - (i & 7))) & 1) === 1 : false;
        m[y][x] = bit !== MASKS[mask](x, y);
      });
      format(m, fn, base.size, mask, set);
      const p = penalty(m, base.size);
      if (!best || p < best.p) best = { p, m, mask, v };
    }
    const out = best.m;
    out.version = best.v;
    out.mask = best.mask;
    return out;
  }

  function svg(text, { size = 240, margin = 4, dark = "#111", light = "#fff" } = {}) {
    const m = matrix(text);
    const n = m.length + margin * 2;
    let d = "";
    m.forEach((row, y) => row.forEach((on, x) => { if (on) d += `M${x + margin} ${y + margin}h1v1h-1z`; }));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="QR 코드"><rect width="${n}" height="${n}" fill="${light}"/><path d="${d}" fill="${dark}"/></svg>`;
  }

  return { matrix, svg, _internal: { TABLE, divisor, remainder, mul, order, build, MASKS, interleave, encodeData } };
})();
