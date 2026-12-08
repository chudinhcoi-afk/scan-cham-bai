import { findDocument, pageAspect } from './detect.js';

// Xử lý ảnh scan: đọc ảnh (đúng chiều EXIF), thu nhỏ, tìm mép giấy,
// nắn phối cảnh 4 góc, lọc ảnh cho rõ chữ.

// Ảnh gốc giữ tới 3264px (≈ 8 MP, trong giới hạn canvas của iPhone) để còn chi tiết khi nắn.
export const CAPTURE_SIDE = 3264;
const MAX_SIDE = 2400;
// Trang sau khi nắn: A4 ở 200 dpi (1654 × 2339) — chữ viết tay rõ nét, file vẫn nhỏ.
export const PAGE_SIDE = 2339;
// Chất lượng JPEG: ảnh gốc (chỉ lưu trên máy, để chỉnh lại góc) và trang đã xử lý
export const ORIGINAL_QUALITY = 0.88;
export const PAGE_QUALITY = 0.82;

// Chạy được cả trong luồng phụ (Worker, không có document): dùng OffscreenCanvas
const HAS_DOM = typeof document !== 'undefined';
export function makeCanvas(w, h) {
  const W = Math.max(1, Math.round(w)), H = Math.max(1, Math.round(h));
  if (!HAS_DOM) return new OffscreenCanvas(W, H);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  return c;
}

async function decode(blob) {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    if (!HAS_DOM) throw new Error('Không đọc được ảnh');
    // Dự phòng cho trình duyệt cũ: <img> cũng tự xoay theo EXIF
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
}

export async function blobToCanvas(blob, maxSide = MAX_SIDE) {
  const bmp = await decode(blob);
  const w = bmp.width, h = bmp.height;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const c = makeCanvas(w * k, h * k);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c;
}

export function canvasToBlob(canvas, type = 'image/jpeg', quality = 0.88) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Không xuất được ảnh'))), type, quality)
  );
}

export function rotateCanvas(src, quarterTurns) {
  const q = ((quarterTurns % 4) + 4) % 4;
  if (q === 0) return src;
  const swap = q % 2 === 1;
  const c = makeCanvas(swap ? src.height : src.width, swap ? src.width : src.height);
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((q * Math.PI) / 2);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

export function scaleCanvas(src, maxSide) {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  if (k === 1) return src;
  const tw = Math.max(1, Math.round(src.width * k)), th = Math.max(1, Math.round(src.height * k));
  // Thu nhỏ nhiều lần, mỗi lần tối đa một nửa: tránh răng cưa / mất nét chữ mảnh
  let cur = src;
  while (cur.width / 2 > tw * 1.05) {
    const half = makeCanvas(cur.width / 2, cur.height / 2);
    const hctx = half.getContext('2d');
    hctx.imageSmoothingQuality = 'high';
    hctx.drawImage(cur, 0, 0, half.width, half.height);
    if (cur !== src) cur.width = cur.height = 1;
    cur = half;
  }
  const c = makeCanvas(tw, th);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cur, 0, 0, tw, th);
  if (cur !== src) cur.width = cur.height = 1;
  return c;
}

// ---------- Tìm mép tờ giấy ----------
// Trả về 4 góc chuẩn hoá [0..1] theo thứ tự: trên-trái, trên-phải, dưới-phải, dưới-trái.
// Không thấy tờ giấy thì trả về nguyên khung ảnh.
export const DETECT_SIDE = 400;
export function detectPaper(canvas) {
  const res = detectPaperQuad(canvas);
  return res ? res.quad : [[0, 0], [1, 0], [1, 1], [0, 1]];
}

// Như trên nhưng trả cả điểm tin cậy, hoặc null (dùng cho khung xem trước trong camera)
export function detectPaperQuad(source, side = DETECT_SIDE) {
  const sw = source.videoWidth || source.width, sh = source.videoHeight || source.height;
  if (!sw || !sh) return null;
  const k = Math.min(1, side / Math.max(sw, sh));
  const isCanvas = (HAS_DOM && source instanceof HTMLCanvasElement) || (typeof OffscreenCanvas !== 'undefined' && source instanceof OffscreenCanvas);
  const small = isCanvas && k < 1 ? scaleCanvas(source, side) : (() => {
    const c = makeCanvas(sw * k, sh * k);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, c.width, c.height);
    return c;
  })();
  const img = small.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, small.width, small.height);
  return findDocument(img);
}

// ---------- Nắn phối cảnh ----------
// Ma trận đồng nhất H biến điểm đích (u,v) -> điểm nguồn (x,y).
export function homography(dst, src) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = dst[i], [x, y] = src[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y);
  }
  const h = solve(A, b);
  return [...h, 1];
}

function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c] || 1e-12;
    for (let k = c; k <= n; k++) M[c][k] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c];
      if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row) => row[n]);
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// corners: chuẩn hoá [0..1] trên ảnh nguồn
// Nắn ở đúng độ phân giải tờ giấy trong ảnh (không thu nhỏ khi lấy mẫu -> không răng cưa),
// rồi thu nhỏ chất lượng cao về maxSide.
// Nắn bằng card đồ hoạ: chia trang thành lưới ô nhỏ, mỗi ô vẽ ảnh nguồn bằng một phép biến đổi
// affine (trong ô nhỏ phối cảnh gần như affine, sai < 0,5px). Nhanh hơn nhiều lần so với tính từng điểm.
function warpMesh(src, Hm, ow, oh) {
  const [a, b, c, d, e, f, g, h] = Hm;
  const map = (u, v) => { const z = g * u + h * v + 1; return [(a * u + b * v + c) / z, (d * u + e * v + f) / z]; };
  const out = makeCanvas(ow, oh);
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, ow, oh);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const cell = 48;
  const nx = Math.ceil(ow / cell), ny = Math.ceil(oh / cell);
  for (let j = 0; j < ny; j++) {
    const v0 = j * cell, v1 = Math.min(oh, v0 + cell);
    for (let i = 0; i < nx; i++) {
      const u0 = i * cell, u1 = Math.min(ow, u0 + cell);
      // affine khớp 4 góc ô (bình phương nhỏ nhất ~ trung bình): đích (u,v) -> nguồn (x,y)
      const p00 = map(u0, v0), p10 = map(u1, v0), p01 = map(u0, v1), p11 = map(u1, v1);
      const du = u1 - u0, dv = v1 - v0;
      const ax = ((p10[0] - p00[0]) + (p11[0] - p01[0])) / (2 * du), ay = ((p10[1] - p00[1]) + (p11[1] - p01[1])) / (2 * du);
      const bx = ((p01[0] - p00[0]) + (p11[0] - p10[0])) / (2 * dv), by = ((p01[1] - p00[1]) + (p11[1] - p10[1])) / (2 * dv);
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, pc = map(cu, cv);
      // nguồn = A·(đích - tâm) + pc; cần đích = A⁻¹·(nguồn - pc) + tâm
      const det = ax * by - bx * ay;
      if (Math.abs(det) < 1e-12) continue;
      const ia = by / det, ib = -bx / det, ic = -ay / det, id = ax / det;
      ctx.save();
      ctx.beginPath();
      ctx.rect(u0, v0, du, dv);
      ctx.clip();
      ctx.setTransform(ia, ic, ib, id, cu - ia * pc[0] - ib * pc[1], cv - ic * pc[0] - id * pc[1]);
      ctx.drawImage(src, 0, 0);
      ctx.restore();
    }
  }
  return out;
}

export function warp(src, corners, maxSide = PAGE_SIDE, scaled = false) {
  const W = src.width, H = src.height;
  const P = corners.map(([x, y]) => [x * (W - 1), y * (H - 1)]);
  const isFull = corners.every(([x, y], i) => {
    const f = [[0, 0], [1, 0], [1, 1], [0, 1]][i];
    return Math.abs(x - f[0]) < 1e-3 && Math.abs(y - f[1]) < 1e-3;
  });
  if (isFull) return scaleCanvas(src, maxSide);
  let ow = Math.max(dist(P[0], P[1]), dist(P[3], P[2]));
  let oh = Math.max(dist(P[0], P[3]), dist(P[1], P[2]));
  // Tỉ lệ thật của trang (chụp nghiêng thì cạnh xa bị ngắn lại -> trang bị bóp, méo).
  // Gần A4 thì lấy đúng A4.
  const ratio = pageAspect(P, W, H);
  const side = Math.max(ow, oh * ratio);
  ow = side; oh = side / ratio;
  // Nắn thẳng ra đúng cỡ trang cuối cùng (khỏi nắn cỡ lớn rồi thu nhỏ lại)
  const k = Math.min(1, maxSide / Math.max(ow, oh));
  if (k < 0.6) {
    // thu nhỏ rất nhiều: thu ảnh nguồn trước cho mịn (lấy mẫu trực tiếp sẽ bị răng cưa)
    const s2 = scaleCanvas(src, Math.max(W, H) * k * 1.3);
    return warp(s2, corners, maxSide, s2 !== src);
  }
  ow = Math.round(ow * k); oh = Math.round(oh * k);
  const Hm = homography([[0, 0], [ow - 1, 0], [ow - 1, oh - 1], [0, oh - 1]], P);
  if (!warp.cpu) {
    const out = warpMesh(src, Hm, ow, oh);
    if (scaled) src.width = src.height = 1;
    return out;
  }
  const sd = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const out = makeCanvas(ow, oh);
  const octx = out.getContext('2d');
  const img = octx.createImageData(ow, oh);
  const od = img.data;
  const [a, b, c, d, e, f, g, h] = Hm;
  for (let v = 0; v < oh; v++) {
    for (let u = 0; u < ow; u++) {
      const z = g * u + h * v + 1;
      let x = (a * u + b * v + c) / z;
      let y = (d * u + e * v + f) / z;
      if (x < 0) x = 0; else if (x > W - 1.001) x = W - 1.001;
      if (y < 0) y = 0; else if (y > H - 1.001) y = H - 1.001;
      const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
      const i00 = (y0 * W + x0) * 4, i10 = i00 + 4, i01 = i00 + W * 4, i11 = i01 + 4;
      const o = (v * ow + u) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const top = sd[i00 + ch] + (sd[i10 + ch] - sd[i00 + ch]) * fx;
        const bot = sd[i01 + ch] + (sd[i11 + ch] - sd[i01 + ch]) * fx;
        od[o + ch] = top + (bot - top) * fy;
      }
      od[o + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  if (scaled) src.width = src.height = 1;
  return out;
}

// ---------- Bộ lọc ----------
export const FILTERS = {
  magic: 'Làm sạch (khuyên dùng)',
  color: 'Màu gốc',
  gray: 'Xám',
  bw: 'Đen trắng',
};

// Chế độ màu chọn trên màn hình chụp, áp cho mọi trang chụp/thêm sau đó (nhớ cho lần sau)
const FILTER_KEY = 'scan.filter';
export function getScanFilter() {
  try { const v = localStorage.getItem(FILTER_KEY); if (v in FILTERS) return v; } catch {}
  return 'magic';
}
export function setScanFilter(v) {
  try { localStorage.setItem(FILTER_KEY, v); } catch {}
}

export function applyFilter(src, mode) {
  if (mode === 'color' || !mode) return src;
  const w = src.width, h = src.height;
  const out = makeCanvas(w, h);
  const ctx = out.getContext('2d');
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  if (mode === 'magic' || mode === 'gray') {
    cleanDocument(d, background(src), mode === 'gray');
    sharpen(d, w, h, 0.8);
    clearBorder(d, w, h);
  } else if (mode === 'bw') {
    adaptiveThreshold(d, w, h);
    clearBorder(d, w, h);
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

// Làm sạch kiểu máy scan: chia cho nền (khử bóng, ánh sáng không đều) -> giấy trắng tinh,
// mực đậm hơn, giữ màu mực (xanh, đỏ, tím) nhưng bỏ ám màu của giấy / đèn.
// Điểm đen lấy theo độ đậm thật của nét mực trên trang: bút bi nhạt, bút chì cũng thành nét đậm, rõ.
// Nền trắng tuyệt đối còn giúp file JPEG nhỏ đi nhiều.
function cleanDocument(d, bg, gray) {
  const WP = 240; // sáng hơn mức này (sau khi chia nền) là giấy
  const lum = (i) => Math.min(255, (d[i] / Math.max(bg[i], 1)) * 255) * 0.299
    + Math.min(255, (d[i + 1] / Math.max(bg[i + 1], 1)) * 255) * 0.587
    + Math.min(255, (d[i + 2] / Math.max(bg[i + 2], 1)) * 255) * 0.114;
  // Lượt 1: độ sáng của các điểm mực -> điểm đen = mức đậm của 15% điểm mực tối nhất
  const hist = new Uint32Array(256);
  let inkCount = 0;
  for (let i = 0; i < d.length; i += 16) { // lấy mẫu 1/4 số điểm là đủ
    const L = lum(i);
    if (L < WP - 15) { hist[L | 0]++; inkCount++; }
  }
  let BP = 60;
  if (inkCount > d.length / 16 * 0.002) {
    let acc = 0, k = 0;
    while (k < 255 && (acc += hist[k]) < inkCount * 0.15) k++;
    BP = Math.min(140, Math.max(30, k));
  }
  const curve = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    const t = Math.min(1, Math.max(0, (v - BP) / (WP - BP)));
    curve[v] = Math.round(255 * Math.pow(t, 1.8)); // gamma > 1: nét mảnh, bút nhạt đậm lên
  }
  for (let i = 0; i < d.length; i += 4) {
    const r = Math.min(255, (d[i] / Math.max(bg[i], 1)) * 255);
    const g = Math.min(255, (d[i + 1] / Math.max(bg[i + 1], 1)) * 255);
    const b = Math.min(255, (d[i + 2] / Math.max(bg[i + 2], 1)) * 255);
    const L = r * 0.299 + g * 0.587 + b * 0.114;
    const L2 = curve[L | 0];
    if (L2 >= 250) { d[i] = d[i + 1] = d[i + 2] = 255; continue; }
    const sat = Math.max(Math.abs(r - L), Math.abs(g - L), Math.abs(b - L));
    if (gray || sat < 16) { d[i] = d[i + 1] = d[i + 2] = L2; continue; }
    // Mực màu: giữ sắc, tăng nhẹ độ đậm màu
    const k = 1.25 * Math.min(1, (sat - 16) / 24);
    d[i] = L2 + (r - L) * k;
    d[i + 1] = L2 + (g - L) * k;
    d[i + 2] = L2 + (b - L) * k;
  }
}

// Dải tối dính mép trang (mặt bàn, bóng, mép giấy lệch vài px) -> trắng.
// Chỉ xoá vùng tối nối liền với mép ảnh và nằm trong dải sát mép (4%): chữ trong trang không bị đụng.
function clearBorder(d, w, h) {
  const B = Math.max(4, Math.round(Math.min(w, h) * 0.04));
  const inBand = (x, y) => x < B || y < B || x >= w - B || y >= h - B;
  const dark = (p) => d[p * 4] * 0.299 + d[p * 4 + 1] * 0.587 + d[p * 4 + 2] * 0.114 < 170;
  const seen = new Uint8Array(w * h);
  const stack = [];
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h || !inBand(x, y)) return;
    const p = y * w + x;
    if (seen[p] || !dark(p)) return;
    seen[p] = 1;
    stack.push(p);
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (stack.length) {
    const p = stack.pop();
    const i = p * 4;
    d[i] = d[i + 1] = d[i + 2] = 255;
    const x = p % w, y = (p - x) / w;
    push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1);
  }
}

// Làm nét (unsharp mask bán kính 1px trên độ sáng): viền chữ sắc hơn, nền trắng giữ nguyên.
function sharpen(d, w, h, amount) {
  const L = new Float32Array(w * h);
  for (let p = 0, i = 0; p < w * h; p++, i += 4) L[p] = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) tmp[row + x] = (L[row + Math.max(0, x - 1)] + L[row + x] * 2 + L[row + Math.min(w - 1, x + 1)]) / 4;
  }
  for (let y = 0; y < h; y++) {
    const up = Math.max(0, y - 1) * w, row = y * w, dn = Math.min(h - 1, y + 1) * w;
    for (let x = 0; x < w; x++) {
      const p = row + x;
      const blur = (tmp[up + x] + tmp[p] * 2 + tmp[dn + x]) / 4;
      const delta = (L[p] - blur) * amount;
      if (delta > -1 && delta < 1) continue;
      const i = p * 4;
      if (d[i] === 255 && d[i + 1] === 255 && d[i + 2] === 255 && delta > 0) continue;
      d[i] += delta; d[i + 1] += delta; d[i + 2] += delta;
    }
  }
}

function background(src) {
  const w = src.width, h = src.height;
  const k = 24;
  const small = makeCanvas(Math.max(4, w / k), Math.max(4, h / k));
  const sctx = small.getContext('2d');
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(src, 0, 0, small.width, small.height);
  // "Phình" vùng sáng để nét mực không kéo nền tối đi (lọc max 3x3, 2 lượt)
  for (let pass = 0; pass < 2; pass++) {
    const id = sctx.getImageData(0, 0, small.width, small.height);
    const s = id.data, o = new Uint8ClampedArray(s);
    const sw = small.width, sh = small.height;
    for (let y = 0; y < sh; y++)
      for (let x = 0; x < sw; x++)
        for (let ch = 0; ch < 3; ch++) {
          let m = 0;
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const xx = Math.min(sw - 1, Math.max(0, x + dx));
              const yy = Math.min(sh - 1, Math.max(0, y + dy));
              m = Math.max(m, s[(yy * sw + xx) * 4 + ch]);
            }
          o[(y * sw + x) * 4 + ch] = m;
        }
    id.data.set(o);
    sctx.putImageData(id, 0, 0);
  }
  const big = makeCanvas(w, h);
  const bctx = big.getContext('2d');
  bctx.imageSmoothingQuality = 'high';
  bctx.drawImage(small, 0, 0, w, h);
  return bctx.getImageData(0, 0, w, h).data;
}

function adaptiveThreshold(d, w, h) {
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) gray[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
  const integ = new Float64Array((w + 1) * (h + 1));
  for (let y = 1; y <= h; y++) {
    let row = 0;
    for (let x = 1; x <= w; x++) {
      row += gray[(y - 1) * w + (x - 1)];
      integ[y * (w + 1) + x] = integ[(y - 1) * (w + 1) + x] + row;
    }
  }
  const r = Math.max(8, Math.round(Math.min(w, h) / 24));
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const area = (x1 - x0) * (y1 - y0);
      const sum = integ[y1 * (w + 1) + x1] - integ[y0 * (w + 1) + x1] - integ[y1 * (w + 1) + x0] + integ[y0 * (w + 1) + x0];
      const v = gray[y * w + x] < (sum / area) * 0.88 ? 0 : 255;
      const i = (y * w + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
  }
}

export async function processPage(page) {
  return processCanvas(await blobToCanvas(page.original, CAPTURE_SIDE), page);
}

// Như processPage nhưng dùng ảnh gốc đã có sẵn trên canvas (khỏi giải mã lại JPEG)
export function processCanvas(src, page) {
  let c = rotateCanvas(src, page.rotation || 0);
  c = warp(c, page.corners || [[0, 0], [1, 0], [1, 1], [0, 1]]);
  c = applyFilter(c, page.filter || 'magic');
  return c;
}

// ---------- Ảnh chụp độ phân giải cao khớp đúng hình xem trước ----------
// Ảnh takePhoto() trên một số máy Android bị xoay so với hình xem trước, hoặc rộng hơn
// (khung 4:3 của cảm biến, còn hình xem trước là 16:9 cắt giữa). Tìm cách xoay 0/90/180/270°
// và cắt giữa sao cho giống khung hình xem trước nhất. Không giống (máy đổi góc nhìn) -> null.
export function alignToFrame(photo, frame) {
  const fa = frame.width / frame.height;
  const T = 48;
  const thumb = (src, crop) => {
    const tw = fa >= 1 ? T : Math.round(T * fa), th = fa >= 1 ? Math.round(T / fa) : T;
    const c = makeCanvas(tw, th);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, crop.x, crop.y, crop.w, crop.h, 0, 0, tw, th);
    const d = ctx.getImageData(0, 0, tw, th).data;
    const g = new Float32Array(tw * th);
    for (let i = 0; i < g.length; i++) g[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
    return g;
  };
  const centerCrop = (w, h) => {
    if (w / h > fa) { const cw = h * fa; return { x: (w - cw) / 2, y: 0, w: cw, h }; }
    const ch = w / fa; return { x: 0, y: (h - ch) / 2, w, h: ch };
  };
  const ncc = (a, b) => {
    let ma = 0, mb = 0;
    for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; }
    ma /= a.length; mb /= b.length;
    let sab = 0, saa = 0, sbb = 0;
    for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
    return sab / Math.sqrt(saa * sbb || 1);
  };
  const ref = thumb(frame, { x: 0, y: 0, w: frame.width, h: frame.height });
  const small = scaleCanvas(photo, 320);
  let best = { score: -1, q: 0 };
  for (let q = 0; q < 4; q++) {
    const r = rotateCanvas(small, q);
    const s = ncc(ref, thumb(r, centerCrop(r.width, r.height)));
    if (s > best.score) best = { score: s, q };
  }
  if (best.score < 0.55) return null;
  const rot = rotateCanvas(photo, best.q);
  const cr = centerCrop(rot.width, rot.height);
  if (cr.w === rot.width && cr.h === rot.height) return rot;
  const out = makeCanvas(cr.w, cr.h);
  out.getContext('2d').drawImage(rot, cr.x, cr.y, cr.w, cr.h, 0, 0, out.width, out.height);
  if (rot !== photo) rot.width = rot.height = 1;
  return out;
}

// ---------- Một trang mới: ảnh gốc, góc tờ giấy, trang đã xử lý, ảnh nhỏ ----------
// Dùng chung cho luồng chính và luồng phụ (worker). c: canvas ảnh gốc (sẽ bị giải phóng).
export async function buildPage(c, { hintCorners = null, filter = 'magic' } = {}) {
  const original = await canvasToBlob(c, 'image/jpeg', ORIGINAL_QUALITY);
  const corners = detectPaperQuad(c)?.quad || hintCorners || [[0, 0], [1, 0], [1, 1], [0, 1]];
  const pc = processCanvas(c, { rotation: 0, corners, filter });
  if (pc !== c) c.width = c.height = 1;
  const processed = await canvasToBlob(pc, 'image/jpeg', PAGE_QUALITY);
  const thumb = await canvasToBlob(scaleCanvas(pc, 360), 'image/jpeg', 0.7);
  pc.width = pc.height = 1;
  return { original, corners, processed, thumb };
}

// Ảnh (Blob) hoặc ảnh đã giải mã (ImageBitmap / canvas) -> canvas cạnh dài tối đa CAPTURE_SIDE
export async function toWorkCanvas(src) {
  if (src instanceof Blob) return blobToCanvas(src, CAPTURE_SIDE);
  const w = src.width, h = src.height, k = Math.min(1, CAPTURE_SIDE / Math.max(w, h));
  const c = makeCanvas(w * k, h * k);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  if (src.close) src.close(); else src.width = src.height = 1;
  return c;
}
