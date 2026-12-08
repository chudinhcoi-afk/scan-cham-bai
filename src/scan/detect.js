// Tìm tờ giấy trong ảnh và tính tỉ lệ thật của trang (không cần OpenCV, chạy được cả trong Node để kiểm thử).
//
// Cách làm:
//  1. Thu nhỏ ảnh (~400px), tính độ sáng, độ bão hoà màu, độ dốc (Sobel).
//  2. Tạo vài "ứng viên" vùng giấy: vùng sáng (Otsu), vùng sáng ít màu, vùng cùng màu với giữa ảnh.
//     Mỗi vùng: đóng lỗ (chữ, dòng kẻ), lấy bao lồi, rút về tứ giác.
//  3. Nắn từng cạnh tứ giác vào đúng đường mép trên ảnh (điểm độ dốc lớn nhất), khớp đường thẳng,
//     giao các cạnh -> 4 góc chính xác (góc bị ngón tay che, quăn góc vẫn đúng).
//  4. Chấm điểm: tỉ lệ điểm trên 4 cạnh trùng mép thật; chọn ứng viên tốt nhất.

const FULL = [[0, 0], [1, 0], [1, 1], [0, 1]];

// img: { data: RGBA, width, height } (đã thu nhỏ). Trả về { quad: 4 góc chuẩn hoá TL,TR,BR,BL, score } hoặc null.
export function findDocument(img) {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const L = new Float32Array(n), sat = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    L[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    sat[i] = Math.max(r, g, b) - Math.min(r, g, b);
  }
  const Lb = boxBlur(boxBlur(L, w, h), w, h);
  const Sb = boxBlur(boxBlur(Float32Array.from(sat), w, h), w, h);
  const { gx, gy, mag } = sobel(Lb, w, h);
  const gMed = percentile(mag, 0.5);
  const ctx = {
    Lb, Sb, gx, gy, mag, w, h,
    Tc: Math.max(4, gMed * 5), // chênh sáng tối thiểu giữa hai bên mép
    Te: Math.max(1.5, gMed * 2.5), // độ dốc tối thiểu của một điểm mép
    diag: Math.hypot(w, h),
  };

  const pc = paperColor(data, Lb, w, h);
  ctx.ridgeMin = pc[3] * 0.8; // gáy vở: hai bên phải sáng như giấy
  const quads = [];
  // 1) Ứng viên theo vùng
  const t = otsuF(Lb);
  const masks = [
    { m: maskOf(n, (i) => Lb[i] > t), pick: 'largest' }, // vùng sáng
    { m: maskOf(n, (i) => Lb[i] > t && sat[i] < 48), pick: 'largest' }, // sáng, ít màu
  ];
  const ring = borderColor(data, w, h);
  const sep = Math.hypot(pc[0] - ring[0], pc[1] - ring[1], pc[2] - ring[2]);
  for (const k of [0.45, 0.7]) {
    const tol = Math.min(90, Math.max(14, sep * k));
    masks.push({ m: maskOf(n, (i) => Math.hypot(data[i * 4] - pc[0], data[i * 4 + 1] - pc[1], data[i * 4 + 2] - pc[2]) < tol || Lb[i] > pc[3] + 6), pick: 'center' });
  }
  for (const { m, pick } of masks) {
    const closed = erode(dilate(m, w, h, 2), w, h, 2);
    const comp = component(closed, w, h, pick);
    if (!comp || comp.size < n * 0.08) continue;
    const q = quadFromComponent(comp.label, w, h);
    if (q) quads.push(q);
  }
  // 2) Ứng viên theo đường thẳng (mép giấy là 4 đường thẳng dài)
  quads.push(...houghQuads(ctx));

  // Chấm nhanh, nắn mép các ứng viên tốt nhất rồi chấm lại
  const scored = quads.map((q) => ({ q, s: contrastScore(q, ctx, 20) })).filter((c) => c.s > 0).sort((a, b) => b.s - a.s).slice(0, 8);
  // Bản đã nắn mép khớp đường mép thật chính xác hơn (điểm tương phản không phân biệt lệch 1–2px),
  // nên dùng bản nắn nếu điểm không kém rõ rệt.
  let best = null;
  for (const c of scored) {
    const raw = contrastScore(c.q, ctx, 40);
    const rq = refineQuad(c.q, ctx);
    const rs = rq === c.q ? -1 : contrastScore(rq, ctx, 40);
    const pick = rs >= raw - 0.04 ? { q: rq, s: Math.max(rs, raw) } : { q: c.q, s: raw };
    if (!best || pick.s > best.s + 1e-9) best = pick;
  }
  if (!best || best.s < 0.5) return null;
  // Vở mở đôi / hai tờ nằm cạnh nhau: tách theo gáy, giữ trang đang chụp
  const part = splitSpread(best.q, ctx);
  if (part) best = { q: part, s: best.s };
  return {
    quad: best.q.map(([x, y]) => [clamp01(x / (w - 1)), clamp01(y / (h - 1))]),
    score: best.s,
  };
}

// ---------- Tách vở mở đôi ----------
// Tứ giác tìm được có thể là cả hai trang vở (mép ngoài của cả cuốn vở rõ hơn gáy). Tìm bên trong
// một đường gáy chạy suốt từ cạnh này sang cạnh đối diện (vệt tối, hoặc chỗ giấy sáng cạnh giấy
// hơi tối hơn) rồi giữ một bên:
//  - bên kia bị viền ảnh cắt (trang bên cạnh lọt vào khung) -> giữ bên này;
//  - cả hai bên trọn vẹn -> giữ bên to hơn, xấp xỉ nhau thì bên gần giữa ảnh hơn.
// Đường kẻ lề, khung bảng gần mép trang không bị tách nhầm: mỗi bên phải đủ rộng (30%),
// trừ khi phần hẹp là trang bên cạnh bị viền ảnh cắt.
function splitSpread(q, ctx) {
  const { Lb, w, h, Tc, diag, ridgeMin } = ctx;
  const d = Math.max(2.5, diag * 0.008);
  const onBorder = (a, b) => [a, b].every(([x, y]) => x < 2.5 || y < 2.5 || x > w - 3.5 || y > h - 3.5);
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  // Gáy: chỗ giấy sáng cạnh giấy tối hơn, chênh đều ở hai khoảng cách (không tính vệt tối mảnh:
  // dòng kẻ ngang của vở cũng là vệt tối mảnh chạy suốt trang)
  const isSpine = (x, y, nx, ny) => {
    let sg = 0;
    if (paperStep(ctx, x, y, nx, ny, d)) sg = Math.sign(bilinear(Lb, w, h, x - nx * d, y - ny * d) - bilinear(Lb, w, h, x + nx * d, y + ny * d));
    else {
      const a = bilinear(Lb, w, h, x - nx * d, y - ny * d), b = bilinear(Lb, w, h, x + nx * d, y + ny * d);
      if (Math.abs(a - b) <= Tc || Math.min(a, b) < ridgeMin) return false;
      const a2 = bilinear(Lb, w, h, x - nx * 2.5 * d, y - ny * 2.5 * d), b2 = bilinear(Lb, w, h, x + nx * 2.5 * d, y + ny * 2.5 * d);
      if ((a2 - b2) * Math.sign(a - b) <= Tc * 0.7) return false;
      sg = Math.sign(a - b);
    }
    // cả một dải rộng hai bên vẫn chênh cùng chiều (trang này sáng hơn trang kia); mép dưới một dòng chữ
    // thì dải rộng gồm cả chữ lẫn khoảng trống ở cả hai bên -> như nhau
    let A = 0, B = 0, m = 0;
    for (const o of [2, 3.5, 5, 6.5]) {
      const xa = x - nx * o * d, ya = y - ny * o * d, xb = x + nx * o * d, yb = y + ny * o * d;
      if (Math.min(xa, xb, ya, yb) < 1 || Math.max(xa, xb) > w - 2 || Math.max(ya, yb) > h - 2) continue;
      A += bilinear(Lb, w, h, xa, ya); B += bilinear(Lb, w, h, xb, yb); m++;
    }
    return m >= 2 && (A - B) / m * sg > Math.max(3, Tc * 0.5);
  };
  const score = (k, t1, t2) => {
    const [A0, A1] = k === 0 ? [q[0], q[1]] : [q[1], q[2]]; // cạnh thứ nhất
    const [B0, B1] = k === 0 ? [q[3], q[2]] : [q[0], q[3]]; // cạnh đối diện (cùng chiều)
    const P = lerp(A0, A1, t1), Q = lerp(B0, B1, t2);
    const len = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
    if (len < 20) return null;
    const nx = (Q[1] - P[1]) / len, ny = -(Q[0] - P[0]) / len;
    let hit = 0, n = 0;
    for (let s = 0.06; s <= 0.94; s += 0.04) {
      const [x, y] = lerp(P, Q, s);
      n++;
      if (isSpine(x, y, nx, ny)) hit++;
    }
    return { f: hit / n, k, t1, t2, P, Q };
  };
  let best = null;
  // k = 0: đường cắt nối cạnh trên với cạnh dưới (gáy dọc); k = 1: nối cạnh trái với cạnh phải.
  // Dò thô (bước 1%) rồi dò kỹ quanh chỗ tốt nhất (bước 0,25%).
  for (let k = 0; k < 2; k++) {
    for (let t1 = 0.05; t1 <= 0.95; t1 += 0.01) {
      for (let t2 = Math.max(0.05, t1 - 0.25); t2 <= Math.min(0.95, t1 + 0.25); t2 += 0.01) {
        const c = score(k, t1, t2);
        if (c && c.f >= 0.6 && (!best || c.f > best.f)) best = c;
      }
    }
  }
  if (best) {
    const c0 = best;
    for (let a = -0.01; a <= 0.01; a += 0.0025) for (let b = -0.01; b <= 0.01; b += 0.0025) {
      const c = score(c0.k, c0.t1 + a, c0.t2 + b);
      if (c && c.f > best.f) best = c;
    }
    if (best.f < 0.65) best = null;
  }
  if (!best) return null;
  const { k, t1, t2, P, Q } = best;
  // hai phần: phần 1 chứa đầu cạnh (A0/B0), phần 2 chứa cuối cạnh (A1/B1)
  const parts = k === 0
    ? [[q[0], P, Q, q[3]], [P, q[1], q[2], Q]]
    : [[q[0], q[1], P, Q], [Q, P, q[2], q[3]]];
  const frac = [(t1 + t2) / 2, 1 - (t1 + t2) / 2];
  const cut = parts.map((pq) => pq.some((_, i) => onBorder(pq[i], pq[(i + 1) % 4])));
  const ok = [0, 1].map((i) => frac[i] >= 0.3 || (cut[i] && frac[i] >= 0.08));
  if (!ok[0] || !ok[1]) return null;
  // lượng chữ/nét mực trong mỗi phần (trang trắng ít khi là trang cần chụp)
  // (đo bằng độ gắt trung bình của ảnh: chữ viết nhiều nét gắt, trang trắng có dòng kẻ thì ít)
  const ink = parts.map((pq) => {
    let sum = 0, tot = 0;
    for (let a = 0.08; a < 0.92; a += 0.02) for (let b = 0.08; b < 0.92; b += 0.02) {
      const [x, y] = lerp(lerp(pq[0], pq[1], a), lerp(pq[3], pq[2], a), b);
      sum += ctx.mag[(Math.round(y) * w + Math.round(x))] || 0; tot++;
    }
    return sum / tot;
  });
  let keep;
  if (cut[0] !== cut[1]) keep = cut[0] ? 1 : 0;
  else if (Math.max(...ink) > 1.5 * Math.min(...ink)) keep = ink[0] > ink[1] ? 0 : 1;
  else if (Math.max(frac[0], frac[1]) / Math.min(frac[0], frac[1]) > 1.25) keep = frac[0] > frac[1] ? 0 : 1;
  else {
    const dc = parts.map((pq) => Math.hypot(pq.reduce((t, p) => t + p[0], 0) / 4 - w / 2, pq.reduce((t, p) => t + p[1], 0) / 4 - h / 2));
    keep = dc[0] <= dc[1] ? 0 : 1;
  }
  return parts[keep];
}

// ---------- Tìm đường thẳng (Hough) và ghép tứ giác ----------
function houghQuads(ctx) {
  const { gx, gy, mag, w, h, Te } = ctx;
  const diag = Math.ceil(Math.hypot(w, h));
  const NT = 180;
  const cosT = new Float32Array(NT), sinT = new Float32Array(NT);
  for (let k = 0; k < NT; k++) { cosT[k] = Math.cos((k * Math.PI) / NT); sinT[k] = Math.sin((k * Math.PI) / NT); }
  const NR = diag * 2 + 1;
  const acc = new Uint16Array(NT * NR);
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x, m = mag[i];
      if (m < Te) continue;
      // chỉ giữ điểm cực đại theo hướng độ dốc (mép mảnh 1 điểm)
      const ax = Math.abs(gx[i]), ay = Math.abs(gy[i]);
      let j1, j2;
      if (ax > 2.4 * ay) { j1 = i - 1; j2 = i + 1; } else if (ay > 2.4 * ax) { j1 = i - w; j2 = i + w; } else if (gx[i] * gy[i] > 0) { j1 = i - w - 1; j2 = i + w + 1; } else { j1 = i - w + 1; j2 = i + w - 1; }
      if (m < mag[j1] || m < mag[j2]) continue;
      let th = Math.atan2(gy[i], gx[i]);
      if (th < 0) th += Math.PI;
      const k0 = Math.round((th * NT) / Math.PI);
      for (let dk = -2; dk <= 2; dk++) {
        const k = (k0 + dk + NT) % NT;
        const r = Math.round(x * cosT[k] + y * sinT[k]) + diag;
        acc[k * NR + r]++;
      }
    }
  }
  // Làm mịn bảng phiếu (±1 góc, ±1 vị trí): mép mờ có hướng độ dốc dao động, phiếu bị tán ra
  const sm = new Uint32Array(NT * NR);
  for (let k = 0; k < NT; k++) {
    for (let r = 1; r < NR - 1; r++) {
      let v = 0;
      for (let dk = -1; dk <= 1; dk++) { const o = ((k + dk + NT) % NT) * NR + r; v += acc[o - 1] + acc[o] + acc[o + 1]; }
      sm[k * NR + r] = v;
    }
  }
  const minVotes = Math.min(w, h) * 0.06 * 3; // ~3 ô mỗi điểm mép
  const peaks = [];
  for (let k = 0; k < NT; k++) {
    for (let r = 0; r < NR; r++) {
      const v = sm[k * NR + r];
      if (v < minVotes) continue;
      let isMax = true;
      for (let dk = -3; dk <= 3 && isMax; dk++) {
        const kk = (k + dk + NT) % NT;
        for (let dr = -4; dr <= 4; dr++) {
          const rr = r + dr;
          if ((dk || dr) && rr >= 0 && rr < NR && sm[kk * NR + rr] > v) { isMax = false; break; }
        }
      }
      if (isMax) peaks.push({ k, rho: r - diag, v });
    }
  }
  peaks.sort((a, b) => b.v - a.v);
  // Mỗi hướng: giữ các đường nhiều điểm nhất và các đường có dải chênh sáng liền mạch dài nhất
  // (mép giấy liền một dải; dòng chữ, dòng kẻ chấm thì đứt quãng)
  const pickLines = (horiz) => {
    const all = peaks.filter((p) => (p.k >= 45 && p.k < 135) === horiz).slice(0, 80)
      .map((p) => { const l = { c: cosT[p.k], s: sinT[p.k], rho: p.rho, v: p.v }; profile(l, ctx); return l; });
    const byRun = all.slice().sort((a, b) => b.run - a.run).slice(0, 16);
    const byVotes = all.slice(0, 12);
    const byRidge = all.slice().sort((a, b) => b.rrun - a.rrun).slice(0, 4);
    return [...new Set([...byRun, ...byVotes, ...byRidge])];
  };
  const H = pickLines(true), V = pickLines(false);
  // Viền ảnh cũng là ứng viên (giấy tràn ra ngoài khung)
  for (const l of [{ c: 0, s: 1, rho: 0 }, { c: 0, s: 1, rho: h - 1 }]) { profile(l, ctx); H.push(l); }
  for (const l of [{ c: 1, s: 0, rho: 0 }, { c: 1, s: 0, rho: w - 1 }]) { profile(l, ctx); V.push(l); }
  const yAt = (l, x) => (l.rho - x * l.c) / l.s;
  const xAt = (l, y) => (l.rho - y * l.s) / l.c;
  const meet = (a, b) => {
    const det = a.c * b.s - a.s * b.c;
    if (Math.abs(det) < 1e-6) return null;
    return [(a.rho * b.s - a.s * b.rho) / det, (a.c * b.rho - a.rho * b.c) / det];
  };
  const best = [];
  for (let i = 0; i < H.length; i++) for (let j = i + 1; j < H.length; j++) {
    let top = H[i], bot = H[j];
    if (yAt(top, w / 2) > yAt(bot, w / 2)) [top, bot] = [bot, top];
    if (yAt(bot, w / 2) - yAt(top, w / 2) < h * 0.25) continue;
    for (let a = 0; a < V.length; a++) for (let b = a + 1; b < V.length; b++) {
      let lf = V[a], rt = V[b];
      if (xAt(lf, h / 2) > xAt(rt, h / 2)) [lf, rt] = [rt, lf];
      if (xAt(rt, h / 2) - xAt(lf, h / 2) < w * 0.2) continue;
      const q = [meet(top, lf), meet(top, rt), meet(bot, rt), meet(bot, lf)];
      if (q.some((p) => !p || p[0] < -0.1 * w || p[0] > 1.1 * w || p[1] < -0.1 * h || p[1] > 1.1 * h)) continue;
      const sc = quickScore(q, [top, rt, bot, lf], w, h);
      if (sc <= 0) continue;
      if (best.length < 12 || sc > best[best.length - 1].s) {
        best.push({ q, s: sc });
        best.sort((x, y) => y.s - x.s);
        if (best.length > 12) best.pop();
      }
    }
  }
  return best.map((b) => b.q);
}

// Hồ sơ chênh sáng dọc một đường thẳng (mỗi 1px), cộng dồn để chấm cạnh bất kỳ trong O(1)
function profile(l, ctx) {
  const { Lb, w, h, Tc, diag } = ctx;
  const D = Math.ceil(diag);
  const d = Math.max(2.5, diag * 0.008);
  const n = 2 * D + 1;
  const pos = new Uint16Array(n + 1), neg = new Uint16Array(n + 1), out = new Uint16Array(n + 1), rid = new Uint16Array(n + 1);
  const posF = new Uint16Array(n + 1), negF = new Uint16Array(n + 1); // như pos/neg nhưng phía tối vẫn tối ở xa
  const pst = new Uint16Array(n + 1); // mép giấy-giấy (trang vở cạnh trang vở): chênh nhẹ nhưng đều
  const ox = l.rho * l.c, oy = l.rho * l.s, dx = -l.s, dy = l.c;
  const ok = (x, y) => x >= 1 && y >= 1 && x <= w - 2 && y <= h - 2;
  let run = 0, best = 0, sign = 0, gap = 0, rrun = 0, rbest = 0, rgap = 0;
  for (let k = 0; k < n; k++) {
    const u = k - D, x = ox + dx * u, y = oy + dy * u;
    const xa = x - l.c * d, ya = y - l.s * d, xb = x + l.c * d, yb = y + l.s * d;
    let p = 0, q = 0, o = 0, r = 0, f = 0, ps = 0;
    if (!ok(xa, ya) || !ok(xb, yb)) o = 1;
    else {
      const diff = bilinear(Lb, w, h, xa, ya) - bilinear(Lb, w, h, xb, yb); // phía -n trừ phía +n
      if (diff > Tc) p = 1; else if (diff < -Tc) q = 1;
      if (p || q) f = darkStays(ctx, x, y, l.c * (p ? 1 : -1), l.s * (p ? 1 : -1), d);
      r = ridgeAt(ctx, x, y, l.c, l.s, d) > Tc ? 1 : 0;
      ps = paperStep(ctx, x, y, l.c, l.s, d);
    }
    pos[k + 1] = pos[k] + p; neg[k + 1] = neg[k] + q; out[k + 1] = out[k] + o; rid[k + 1] = rid[k] + r;
    posF[k + 1] = posF[k] + (p & f); negF[k + 1] = negF[k] + (q & f); pst[k + 1] = pst[k] + ps;
    if (r) { rrun += 1 + rgap; rgap = 0; } else if (rrun && ++rgap > 3) { rrun = 0; rgap = 0; }
    if (rrun > rbest) rbest = rrun;
    // dải chênh sáng cùng dấu dài nhất (cho phép hở 3px)
    const sg = p ? 1 : q ? -1 : 0;
    if (sg && sg === sign) { run += 1 + gap; gap = 0; }
    else if (sg) { sign = sg; run = 1; gap = 0; }
    else if (sign && ++gap > 3) { sign = 0; run = 0; gap = 0; }
    if (run > best) best = run;
  }
  Object.assign(l, { D, pos, neg, out, rid, posF, negF, pst, ox, oy, dx, dy, run: best, rrun: rbest });
}

function quickScore(q, lines, w, h) {
  const area = polyArea(q) / (w * h);
  if (area < 0.08 || area > 1.05) return 0;
  const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
  let sum = 0, min = 1, outAll = 0;
  for (let k = 0; k < 4; k++) {
    const l = lines[k], a = q[k], b = q[(k + 1) % 4];
    const ua = (a[0] - l.ox) * l.dx + (a[1] - l.oy) * l.dy, ub = (b[0] - l.ox) * l.dx + (b[1] - l.oy) * l.dy;
    let u0 = Math.min(ua, ub), u1 = Math.max(ua, ub);
    const m = (u1 - u0) * 0.06;
    const k0 = Math.max(0, Math.min(2 * l.D + 1, Math.round(u0 + m) + l.D)), k1 = Math.max(0, Math.min(2 * l.D + 1, Math.round(u1 - m) + l.D));
    const total = k1 - k0;
    if (total <= 0) return 0;
    // phía ngoài là phía +n hay -n của đường thẳng
    const mx = (a[0] + b[0]) / 2 - cx, my = (a[1] + b[1]) / 2 - cy;
    const outwardPlus = mx * l.c + my * l.s > 0;
    const P = l.pos[k1] - l.pos[k0], N = l.neg[k1] - l.neg[k0], O = l.out[k1] - l.out[k0], Rd = l.rid[k1] - l.rid[k0];
    const PF = l.posF[k1] - l.posF[k0], NF = l.negF[k1] - l.negF[k0], PS = l.pst[k1] - l.pst[k0];
    const brighterInside = outwardPlus ? P : N, darkerInside = outwardPlus ? NF : PF;
    const side = (Math.max(brighterInside, darkerInside * 0.7, Rd * RIDGE_W, PS * PSTEP_W) + O * 0.35) / total;
    outAll += O / total;
    sum += side; min = Math.min(min, side);
  }
  if (outAll > 2.5) return 0;
  return (0.5 * sum / 4 + 0.5 * min) * (0.85 + 0.15 * Math.min(1, area / 0.5));
}

// Điểm của tứ giác: dọc mỗi cạnh, phía trong và phía ngoài chênh sáng rõ và đều (mép giấy thật);
// dòng kẻ, khung bảng trong tờ giấy thì hai bên như nhau -> điểm thấp.
function contrastScore(q, ctx, N) {
  const { Lb, w, h, Tc, diag } = ctx;
  const area = polyArea(q) / (w * h);
  if (area < 0.08 || area > 1.05) return 0;
  for (let k = 0; k < 4; k++) {
    const a = q[(k + 3) % 4], b = q[k], c = q[(k + 1) % 4];
    const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]];
    const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2) || 1);
    if (cos > 0.8 || cos < -0.8) return 0;
    const cr = (c[0] - b[0]) * (a[1] - b[1]) - (c[1] - b[1]) * (a[0] - b[0]);
    if (cr < 0) return 0;
  }
  const d = Math.max(2.5, diag * 0.008);
  const inside = (x, y) => x >= 1 && y >= 1 && x <= w - 2 && y <= h - 2;
  const sides = [];
  let sum = 0, min = 1, outAll = 0;
  for (let k = 0; k < 4; k++) {
    const a = q[k], b = q[(k + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const nx = (b[1] - a[1]) / len, ny = -(b[0] - a[0]) / len; // pháp tuyến hướng ra ngoài
    let pos = 0, neg = 0, cnt = 0, out = 0, rid = 0, pst = 0;
    for (let s = 0; s <= N; s++) {
      const t = 0.06 + 0.88 * (s / N);
      const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
      const xo = x + nx * d, yo = y + ny * d, xi = x - nx * d, yi = y - ny * d;
      if (!inside(xo, yo) || !inside(xi, yi)) { out++; continue; }
      const diff = bilinear(Lb, w, h, xi, yi) - bilinear(Lb, w, h, xo, yo);
      cnt++;
      if (diff > Tc) pos++; else if (diff < -Tc && darkStays(ctx, x, y, -nx, -ny, d)) neg++;
      if (ridgeAt(ctx, x, y, nx, ny, d) > Tc) rid++;
      pst += paperStep(ctx, x, y, nx, ny, d);
    }
    const side = (Math.max(pos, neg * 0.7, rid * RIDGE_W, pst * PSTEP_W) + out * 0.35) / (cnt + out);
    sides.push(side);
    outAll += out / (cnt + out);
    sum += side; min = Math.min(min, side);
  }
  if (outAll > 2.5) return 0; // gần như cả khung ảnh: không phải tờ giấy
  return (0.5 * sum / 4 + 0.5 * min) * (0.85 + 0.15 * Math.min(1, area / 0.5));
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));

// Gáy vở / chỗ hai tờ giấy chồng mép: vệt tối mảnh, giấy sáng ở CẢ HAI bên (không có bậc sáng-tối).
// Mép như vậy vẫn là mép trang (điểm thấp hơn mép thật một chút để dòng kẻ trong trang không lấn).
// Phía tối (hướng (nx,ny) tính từ (x,y)) vẫn tối ở xa hơn (2,5d)? Sườn của một nét kẻ mảnh (đường lề,
// dòng kẻ trong trang) thì đi xa lại sáng: không phải mép giấy tối hơn nền.
function darkStays({ Lb, w, h, Tc }, x, y, nx, ny, d) {
  const e = 2.5 * d, fx = x + nx * e, fy = y + ny * e;
  if (fx < 1 || fy < 1 || fx > w - 2 || fy > h - 2) return 1;
  const bright = bilinear(Lb, w, h, x - nx * d, y - ny * d);
  return bilinear(Lb, w, h, fx, fy) < bright - Tc * 0.5 ? 1 : 0;
}

const RIDGE_W = 0.55;

// Mép giữa hai tờ giấy sáng (trang vở nằm cạnh trang vở, tờ giấy đặt trên tờ giấy): không có vệt tối,
// chỉ chênh sáng nhẹ (vài %), nhưng đều ở cả hai khoảng cách d và 2,5d (nét kẻ, chữ thì không đều).
const PSTEP_W = 0.6;
function paperStep({ Lb, w, h, Tc, ridgeMin }, x, y, nx, ny, d) {
  const e = 2.5 * d;
  const xa = x - nx * e, ya = y - ny * e, xb = x + nx * e, yb = y + ny * e;
  if (Math.min(xa, xb, ya, yb) < 1 || Math.max(xa, xb) > w - 2 || Math.max(ya, yb) > h - 2) return 0;
  const a1 = bilinear(Lb, w, h, x - nx * d, y - ny * d), b1 = bilinear(Lb, w, h, x + nx * d, y + ny * d);
  if (Math.min(a1, b1) < ridgeMin) return 0;
  const t = Math.max(3, Tc * 0.5), d1 = a1 - b1;
  if (Math.abs(d1) < t) return 0;
  const d2 = bilinear(Lb, w, h, xa, ya) - bilinear(Lb, w, h, xb, yb);
  return d2 * Math.sign(d1) > t * 0.7 && Math.abs(d2) < Math.abs(d1) * 2 ? 1 : 0;
}
function ridgeAt({ Lb, Sb, w, h, ridgeMin }, x, y, nx, ny, d) {
  const e = 1.5 * d;
  const xa = x - nx * e, ya = y - ny * e, xb = x + nx * e, yb = y + ny * e;
  if (Math.min(xa, xb, ya, yb) < 1 || Math.max(xa, xb) > w - 2 || Math.max(ya, yb) > h - 2) return 0;
  const la = bilinear(Lb, w, h, xa, ya), lb = bilinear(Lb, w, h, xb, yb);
  const sides = Math.min(la, lb);
  if (sides < ridgeMin) return 0;
  let mid = Infinity, mx = x, my = y;
  for (const o of [-0.5, 0, 0.5]) {
    const v = bilinear(Lb, w, h, x + nx * d * o, y + ny * d * o);
    if (v < mid) { mid = v; mx = x + nx * d * o; my = y + ny * d * o; }
  }
  const depth = sides - mid;
  // đường lề đỏ/hồng, nét bút màu: tối đi kèm đậm màu lên; bóng gáy vở thì không
  const satRise = bilinear(Sb, w, h, mx, my) - (bilinear(Sb, w, h, xa, ya) + bilinear(Sb, w, h, xb, yb)) / 2;
  if (satRise > depth * 0.5) return 0;
  return depth;
}

function maskOf(n, f) {
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (f(i)) m[i] = 1;
  return m;
}

function boxBlur(src, w, h) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) {
      const a = src[o + Math.max(0, x - 1)], b = src[o + x], c = src[o + Math.min(w - 1, x + 1)];
      tmp[o + x] = (a + b + c) / 3;
    }
  }
  for (let y = 0; y < h; y++) {
    const up = Math.max(0, y - 1) * w, mid = y * w, dn = Math.min(h - 1, y + 1) * w;
    for (let x = 0; x < w; x++) out[mid + x] = (tmp[up + x] + tmp[mid + x] + tmp[dn + x]) / 3;
  }
  return out;
}

function sobel(L, w, h) {
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h), mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = L[i - w - 1], b = L[i - w], c = L[i - w + 1], d = L[i - 1], f = L[i + 1], g = L[i + w - 1], hh = L[i + w], k = L[i + w + 1];
      const sx = (c + 2 * f + k - a - 2 * d - g) / 4;
      const sy = (g + 2 * hh + k - a - 2 * b - c) / 4;
      gx[i] = sx; gy[i] = sy; mag[i] = Math.hypot(sx, sy);
    }
  }
  return { gx, gy, mag };
}

function percentile(arr, p) {
  const hist = new Uint32Array(512);
  for (let i = 0; i < arr.length; i++) hist[Math.min(511, arr[i] | 0)]++;
  let acc = 0;
  const target = arr.length * p;
  for (let v = 0; v < 512; v++) { acc += hist[v]; if (acc >= target) return v; }
  return 511;
}

function otsuF(L) {
  const hist = new Float64Array(256);
  for (let i = 0; i < L.length; i++) hist[Math.min(255, L[i] | 0)]++;
  const total = L.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, max = 0, th = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > max) { max = between; th = i; }
  }
  return th;
}

// Màu giấy: trung vị các điểm sáng ở vùng giữa ảnh (bỏ chữ). [r,g,b,L]
function paperColor(data, Lb, w, h) {
  const pts = [];
  for (let y = (h * 0.3) | 0; y < h * 0.7; y += 2) {
    for (let x = (w * 0.3) | 0; x < w * 0.7; x += 2) pts.push(y * w + x);
  }
  pts.sort((a, b) => Lb[a] - Lb[b]);
  const top = pts.slice((pts.length * 0.5) | 0);
  const med = (ch) => { const v = top.map((i) => data[i * 4 + ch]).sort((a, b) => a - b); return v[v.length >> 1]; };
  const Ls = top.map((i) => Lb[i]).sort((a, b) => a - b);
  return [med(0), med(1), med(2), Ls[(Ls.length * 0.5) | 0]];
}

// Màu nền: trung vị viền ngoài ảnh
function borderColor(data, w, h) {
  const v = [[], [], []];
  const add = (x, y) => { const i = (y * w + x) * 4; for (let c = 0; c < 3; c++) v[c].push(data[i + c]); };
  for (let x = 0; x < w; x += 2) { add(x, 1); add(x, h - 2); }
  for (let y = 0; y < h; y += 2) { add(1, y); add(w - 2, y); }
  return v.map((a) => a.sort((p, q) => p - q)[a.length >> 1]);
}

// Giãn / co ảnh nhị phân bằng ô vuông bán kính r (tách theo hàng, cột)
function dilate(m, w, h, r) { return morph(m, w, h, r, 1); }
function erode(m, w, h, r) { return morph(m, w, h, r, 0); }
function morph(m, w, h, r, val) {
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  const other = 1 - val;
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let last = -1e9; // vị trí gần nhất có giá trị val
    const prev = new Int32Array(w);
    for (let x = 0; x < w; x++) { if (m[o + x] === val) last = x; prev[x] = last; }
    let next = 1e9;
    for (let x = w - 1; x >= 0; x--) {
      if (m[o + x] === val) next = x;
      tmp[o + x] = (x - prev[x] <= r || next - x <= r) ? val : other;
    }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    const prev = new Int32Array(h);
    for (let y = 0; y < h; y++) { if (tmp[y * w + x] === val) last = y; prev[y] = last; }
    let next = 1e9;
    for (let y = h - 1; y >= 0; y--) {
      if (tmp[y * w + x] === val) next = y;
      out[y * w + x] = (y - prev[y] <= r || next - y <= r) ? val : other;
    }
  }
  return out;
}

// Vùng liên thông: lớn nhất, hoặc vùng phủ giữa ảnh nhiều nhất
function component(m, w, h, pick) {
  const n = w * h;
  const label = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  let id = 0, best = null;
  const cx0 = w * 0.35, cx1 = w * 0.65, cy0 = h * 0.35, cy1 = h * 0.65;
  for (let s = 0; s < n; s++) {
    if (!m[s] || label[s] !== -1) continue;
    let top = 0, size = 0, center = 0;
    stack[top++] = s; label[s] = id;
    while (top) {
      const p = stack[--top];
      size++;
      const x = p % w, y = (p / w) | 0;
      if (x > cx0 && x < cx1 && y > cy0 && y < cy1) center++;
      if (x > 0 && m[p - 1] && label[p - 1] === -1) { label[p - 1] = id; stack[top++] = p - 1; }
      if (x < w - 1 && m[p + 1] && label[p + 1] === -1) { label[p + 1] = id; stack[top++] = p + 1; }
      if (y > 0 && m[p - w] && label[p - w] === -1) { label[p - w] = id; stack[top++] = p - w; }
      if (y < h - 1 && m[p + w] && label[p + w] === -1) { label[p + w] = id; stack[top++] = p + w; }
    }
    const key = pick === 'center' ? center * 1e7 + size : size;
    if (!best || key > best.key) best = { key, id, size };
    id++;
  }
  if (!best) return null;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (label[i] === best.id) out[i] = 1;
  return { label: out, size: best.size };
}

// Bao lồi của vùng -> tứ giác (bỏ dần đỉnh làm mất ít diện tích nhất)
function quadFromComponent(m, w, h) {
  const pts = [];
  for (let y = 0; y < h; y++) {
    let first = -1, last = -1;
    for (let x = 0; x < w; x++) if (m[y * w + x]) { if (first < 0) first = x; last = x; }
    if (first >= 0) { pts.push([first, y]); if (last !== first) pts.push([last, y]); }
  }
  if (pts.length < 4) return null;
  let hull = convexHull(pts);
  if (hull.length < 4) return null;
  while (hull.length > 4) {
    let bi = 0, ba = Infinity;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[(i - 1 + hull.length) % hull.length], b = hull[i], c = hull[(i + 1) % hull.length];
      const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
      if (area < ba) { ba = area; bi = i; }
    }
    hull.splice(bi, 1);
  }
  return orderQuad(hull);
}

function convexHull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  upper.pop(); lower.pop();
  return lower.concat(upper);
}

// Sắp 4 điểm theo TL, TR, BR, BL (chiều kim đồng hồ trên ảnh, y hướng xuống)
export function orderQuad(q) {
  const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
  const sorted = q.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  // atan2 tăng dần với y hướng xuống = chiều kim đồng hồ; bắt đầu từ góc có x+y nhỏ nhất
  let s = 0;
  for (let i = 1; i < 4; i++) if (sorted[i][0] + sorted[i][1] < sorted[s][0] + sorted[s][1]) s = i;
  return [0, 1, 2, 3].map((k) => sorted[(s + k) % 4]);
}

function bilinear(a, w, h, x, y) {
  if (x < 0 || y < 0 || x > w - 1.001 || y > h - 1.001) return 0;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
  const t = a[i] + (a[i + 1] - a[i]) * fx, b = a[i + w] + (a[i + w + 1] - a[i + w]) * fx;
  return t + (b - t) * fy;
}

// Đẩy từng cạnh vào đúng mép thật rồi giao các cạnh
// Độ "bậc" tại điểm (x,y) theo pháp tuyến (nx,ny): chênh sáng hai bên ở hai khoảng cách.
// Mép giấy (bậc sáng-tối) thì cả hai lớn; nét kẻ mảnh, chữ thì hai bên như nhau -> nhỏ.
function stepAt(Lb, w, h, x, y, nx, ny, d) {
  const d1 = bilinear(Lb, w, h, x - nx * d, y - ny * d) - bilinear(Lb, w, h, x + nx * d, y + ny * d);
  const d2 = bilinear(Lb, w, h, x - nx * 2 * d, y - ny * 2 * d) - bilinear(Lb, w, h, x + nx * 2 * d, y + ny * 2 * d);
  if (d1 * d2 <= 0) return 0;
  return Math.sign(d1) * Math.min(Math.abs(d1), Math.abs(d2));
}

function refineQuad(q, { Lb, w, h, diag }) {
  const R = diag * 0.02;
  const lines = [];
  for (let k = 0; k < 4; k++) {
    const a = q[k], b = q[(k + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 4) return q;
    const dx = (b[0] - a[0]) / len, dy = (b[1] - a[1]) / len;
    const nx = dy, ny = -dx;
    const found = [];
    const N = 40;
    for (let s = 1; s < N; s++) {
      const t = 0.08 + 0.84 * (s / N);
      const px = a[0] + (b[0] - a[0]) * t, py = a[1] + (b[1] - a[1]) * t;
      let bestV = 0, bestO = 0, sgn = 0;
      for (let o = -R; o <= R; o += 0.5) {
        const x = px + nx * o, y = py + ny * o;
        const st = stepAt(Lb, w, h, x, y, nx, ny, 2);
        if (Math.abs(st) > bestV) { bestV = Math.abs(st); bestO = o; sgn = Math.sign(st); }
      }
      found.push({ v: bestV, s: sgn, p: [px + nx * bestO, py + ny * bestO] });
    }
    // giữ các điểm cùng chiều sáng-tối với đa số, đủ mạnh
    const major = found.reduce((t, f) => t + f.s * f.v, 0) >= 0 ? 1 : -1;
    const same = found.filter((f) => f.s === major);
    const vs = same.map((f) => f.v).sort((x, y) => x - y);
    const lim = Math.max(3, (vs[vs.length >> 1] || 0) * 0.5);
    const pts = same.filter((f) => f.v >= lim).map((f) => f.p);
    const onBorder = [a, b].every(([x, y]) => x < 2 || y < 2 || x > w - 3 || y > h - 3);
    if (pts.length < 8 || onBorder) { lines.push(lineThrough(a, b)); continue; }
    lines.push(fitLine(pts) || lineThrough(a, b));
  }
  const out = [];
  for (let k = 0; k < 4; k++) {
    const p = intersect(lines[(k + 3) % 4], lines[k]);
    if (!p || Math.hypot(p[0] - q[k][0], p[1] - q[k][1]) > R * 2.5) return q;
    out.push(p);
  }
  return out;
}

function lineThrough(a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
  return { px: a[0], py: a[1], dx: dx / len, dy: dy / len };
}

// Khớp đường thẳng (bình phương tối thiểu toàn phần), bỏ điểm lệch rồi khớp lại
function fitLine(pts) {
  let cur = pts;
  let line = null;
  for (let it = 0; it < 3; it++) {
    if (cur.length < 5) break;
    let mx = 0, my = 0;
    for (const [x, y] of cur) { mx += x; my += y; }
    mx /= cur.length; my /= cur.length;
    let sxx = 0, sxy = 0, syy = 0;
    for (const [x, y] of cur) { sxx += (x - mx) ** 2; sxy += (x - mx) * (y - my); syy += (y - my) ** 2; }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    line = { px: mx, py: my, dx: Math.cos(ang), dy: Math.sin(ang) };
    const res = cur.map(([x, y]) => Math.abs((x - mx) * line.dy - (y - my) * line.dx));
    const sorted = res.slice().sort((a, b) => a - b);
    const lim = Math.max(1.2, sorted[(sorted.length * 0.5) | 0] * 2.5);
    const next = cur.filter((_, i) => res[i] <= lim);
    if (next.length === cur.length) break;
    cur = next;
  }
  return line;
}

function intersect(l1, l2) {
  const det = l1.dx * l2.dy - l1.dy * l2.dx;
  if (Math.abs(det) < 1e-6) return null;
  const t = ((l2.px - l1.px) * l2.dy - (l2.py - l1.py) * l2.dx) / det;
  return [l1.px + l1.dx * t, l1.py + l1.dy * t];
}

function polyArea(q) {
  let a = 0;
  for (let i = 0; i < q.length; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % q.length]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}

// ---------- Tỉ lệ thật của trang ----------
// Tứ giác là ảnh phối cảnh của hình chữ nhật: tính tỉ lệ rộng/cao thật (Zhang & He, 2007),
// không phải tỉ lệ nhìn thấy trên ảnh (chụp nghiêng thì trang bị bóp lại).
// P: 4 góc theo pixel TL,TR,BR,BL; W,H: kích thước ảnh (tâm quang học ở giữa ảnh).
export function rectAspect(P, W, H) {
  const c = [W / 2, H / 2];
  const m = (p) => [p[0] - c[0], p[1] - c[1], 1];
  const m1 = m(P[0]), m2 = m(P[1]), m4 = m(P[2]), m3 = m(P[3]); // m1=TL m2=TR m3=BL m4=BR
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3);
  const k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
  const n2 = m2.map((v, i) => k2 * v - m1[i]);
  const n3 = m3.map((v, i) => k3 * v - m1[i]);
  const L = Math.max(W, H);
  const prior = 0.75 * L; // tiêu cự máy ảnh điện thoại thường (~26 mm quy đổi)
  let f = prior;
  if (Math.abs(n2[2]) > 1e-9 && Math.abs(n3[2]) > 1e-9) {
    const f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
    if (f2 > 0) {
      const fe = Math.sqrt(f2);
      if (fe > 0.45 * L && fe < 1.8 * L) f = fe;
    }
  }
  const len2 = (n) => (n[0] * n[0] + n[1] * n[1]) / (f * f) + n[2] * n[2];
  const r = Math.sqrt(len2(n2) / len2(n3));
  return Number.isFinite(r) && r > 0 ? r : null;
}

// Gần khổ A4 (1 : √2) thì lấy đúng A4: giấy thi, giấy kiểm tra, vở (A4, A3, B5) đều tỉ lệ √2
export function snapPaper(ratio) {
  const A4 = Math.SQRT2;
  const long = ratio >= 1 ? ratio : 1 / ratio;
  if (long >= 1.25 && long <= 1.62) return ratio >= 1 ? A4 : 1 / A4;
  return ratio;
}

// Tỉ lệ rộng/cao dùng để nắn trang: tỉ lệ thật tính theo phối cảnh, gần A4 thì lấy A4;
// tính ra khác xa tỉ lệ nhìn thấy (góc sai, ảnh đã bị cắt) thì dùng tỉ lệ nhìn thấy cho an toàn.
export function pageAspect(P, W, H) {
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const seen = Math.max(d(P[0], P[1]), d(P[3], P[2])) / Math.max(d(P[0], P[3]), d(P[1], P[2]));
  const est = rectAspect(P, W, H);
  if (est) {
    const snapped = snapPaper(est);
    if (snapped !== est) return snapped;
    if (Math.abs(est / seen - 1) < 0.25) return est;
  }
  return snapPaper(seen);
}

export { FULL };
