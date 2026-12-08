// Ảnh giả lập: tờ A4 có chữ chụp nghiêng trên nhiều loại nền, biết trước 4 góc thật.
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// Chiếu hình chữ nhật A4 qua máy ảnh (tiêu cự f, xoay quanh trục x, y, z) -> 4 góc trên ảnh
export function projectA4({ W, H, tiltX = 0, tiltY = 0, rotZ = 0, fill = 0.7, shiftX = 0, shiftY = 0, fRatio = 0.75 }) {
  const f = fRatio * Math.max(W, H);
  const pw = 210, ph = 297;
  const pts = [[-pw / 2, -ph / 2], [pw / 2, -ph / 2], [pw / 2, ph / 2], [-pw / 2, ph / 2]];
  const cz = Math.cos(rotZ), sz = Math.sin(rotZ), cx = Math.cos(tiltX), sx = Math.sin(tiltX), cy = Math.cos(tiltY), sy = Math.sin(tiltY);
  // khoảng cách để tờ giấy chiếm khoảng "fill" chiều cao ảnh
  const dist = (f * ph) / (H * fill);
  return pts.map(([x, y]) => {
    let X = x * cz - y * sz, Y = x * sz + y * cz, Z = 0;
    [Y, Z] = [Y * cx - Z * sx, Y * sx + Z * cx];
    [X, Z] = [X * cy + Z * sy, -X * sy + Z * cy];
    Z += dist;
    return [W / 2 + (f * X) / Z + shiftX * W, H / 2 + (f * Y) / Z + shiftY * H];
  });
}

function homography(dst, src) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = dst[i], [x, y] = src[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y);
  }
  const n = 8, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c];
    for (let k = c; k <= n; k++) M[c][k] /= d;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return [...M.map((r) => r[n]), 1];
}

const BG = {
  darkwood: (x, y, r) => { const s = 0.85 + 0.15 * Math.sin(x * 0.09 + Math.sin(y * 0.01) * 3); return [95 * s, 62 * s, 40 * s]; },
  gray: () => [128, 128, 134],
  lightdesk: (x, y) => [206 - y * 0.02, 199 - y * 0.02, 186 - y * 0.02],
  whitedesk: (x, y) => [226 - x * 0.01, 224 - x * 0.01, 219 - x * 0.01],
  cloth: (x, y) => ((Math.floor(x / 22) + Math.floor(y / 22)) % 2 ? [190, 50, 50] : [235, 225, 220]),
  blue: (x, y) => [60, 90, 150 + 20 * Math.sin(y * 0.02)],
};

// Nội dung tờ giấy tại toạ độ trang (u,v) trong [0,1]
function paperAt(u, v, marks, notebook = false, spineW = 1) {
  let L = 246;
  if (notebook) {
    // vở: dòng kẻ ngang đều, đường lề dọc, gáy vở tối dần ở mép trái trang
    if (((v * 40) % 1) < 0.06 && u > 0.02) L = 205;
    if (Math.abs(u - 0.09) < 0.003) L = 190;
    L *= 1 - 0.16 * +notebook * Math.exp(-u / (0.012 * spineW));
    if (u < 0.0025) L *= 1 - 0.28 * +notebook;
  }
  if (v > 0.04 && v < 0.12 && u > 0.08 && u < 0.92 && (Math.abs(v - 0.04) < 0.002 || Math.abs(v - 0.12) < 0.002)) L = 40;
  const row = (v - 0.15) / 0.034;
  if (v > 0.15 && v < 0.95 && u > 0.08 && u < 0.92) {
    const fr = row - Math.floor(row);
    if (fr > 0.94 && Math.floor(u * 160) % 2 === 0) L = 150; // dòng chấm
    if (fr > 0.35 && fr < 0.75 && marks[Math.floor(row)]?.(u)) L = 55; // chữ
  }
  return L;
}

export function renderScene({ W = 300, H = 400, bg = 'darkwood', seed = 1, shadow = false, finger = false, light = 0.25, noise = 6, notebook = false, spineW = 1, leftL = 244, ...cam }) {
  const R = rng(seed);
  const SS = 2, w2 = W * SS, h2 = H * SS;
  const quad = projectA4({ W, H, ...cam });
  const Hm = homography(quad.map(([x, y]) => [x * SS, y * SS]), [[0, 0], [1, 0], [1, 1], [0, 1]]);
  const marks = Array.from({ length: 30 }, () => {
    const segs = Array.from({ length: 3 + ((R() * 5) | 0) }, () => { const a = 0.1 + R() * 0.7; return [a, a + 0.02 + R() * 0.12]; });
    return (u) => segs.some(([a, b]) => u > a && u < b && Math.sin(u * 300) > -0.2);
  });
  const big = new Float32Array(w2 * h2 * 3);
  const bgf = BG[bg];
  const [a, b, c, d, e, f, g, hh] = Hm;
  for (let y = 0; y < h2; y++) {
    for (let x = 0; x < w2; x++) {
      const z = g * x + hh * y + 1;
      const u = (a * x + b * y + c) / z, v = (d * x + e * y + f) / z;
      let col;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        const L = paperAt(u, v, marks, notebook, spineW);
        col = [L, L * 0.97, L * 0.97];
        if (notebook && Math.abs(u - 0.09) < 0.003) col = [L * 1.24, L * 0.74, L * 0.82]; // đường lề đỏ hồng
      }
      else if (notebook && u >= -1 && u < 0 && v >= 0 && v <= 1) {
        // trang trái của vở (trống, có dòng kẻ), tối dần về phía gáy
        let L = leftL;
        if (((v * 40) % 1) < 0.06) L = leftL - 39;
        L *= 1 - 0.2 * +notebook * Math.exp(u / (0.015 * spineW));
        if (u > -0.0025) L *= 1 - 0.28 * +notebook;
        col = [L, L * 0.97, L * 0.97];
      }
      else {
        col = bgf(x / SS, y / SS);
        // bóng mờ của tờ giấy trên mặt bàn (mép ngoài hơi tối)
        const du = Math.max(-u, u - 1, 0), dv = Math.max(-v, v - 1, 0);
        const dd = Math.max(du, dv);
        if (dd < 0.012) col = col.map((k) => k * (0.88 + 10 * dd));
      }
      const o = (y * w2 + x) * 3;
      big[o] = col[0]; big[o + 1] = col[1]; big[o + 2] = col[2];
    }
  }
  const data = new Uint8ClampedArray(W * H * 4);
  const fx = R() * W, fy = R() * H;
  const fingerAt = quad[(R() * 4) | 0];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let s = [0, 0, 0];
      for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) { const o = ((y * SS + j) * w2 + x * SS + i) * 3; s[0] += big[o]; s[1] += big[o + 1]; s[2] += big[o + 2]; }
      s = s.map((k) => k / (SS * SS));
      // ánh sáng không đều
      let lit = 1 - light * (x / W * 0.6 + y / H * 0.4);
      if (shadow) { const dd = Math.hypot(x - fx, y - fy) / (W * 0.35); if (dd < 1) lit *= 0.72 + 0.28 * dd; }
      s = s.map((k) => k * lit);
      if (finger && Math.hypot(x - fingerAt[0] - W * 0.03, y - fingerAt[1] - H * 0.02) < W * 0.06) s = [200, 150, 120];
      const o = (y * W + x) * 4;
      for (let ch = 0; ch < 3; ch++) data[o + ch] = s[ch] + (R() - 0.5) * noise * 2;
      data[o + 3] = 255;
    }
  }
  return { data, width: W, height: H, quad };
}
