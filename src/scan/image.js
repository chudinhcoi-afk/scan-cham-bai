// Xử lý ảnh scan: đọc ảnh (đúng chiều EXIF), thu nhỏ, tìm mép giấy,
// nắn phối cảnh 4 góc, lọc ảnh cho rõ chữ.

const MAX_SIDE = 2400; // iOS giới hạn kích thước canvas, thu nhỏ trước khi xử lý

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

async function decode(blob) {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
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
  const c = makeCanvas(src.width * k, src.height * k);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

// ---------- Tìm mép tờ giấy (heuristic nhẹ, không cần OpenCV) ----------
// Trả về 4 góc chuẩn hoá [0..1] theo thứ tự: trên-trái, trên-phải, dưới-phải, dưới-trái.
export function detectPaper(canvas) {
  const S = 320;
  const small = scaleCanvas(canvas, S);
  const w = small.width, h = small.height;
  const data = small.getContext('2d').getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  const hist = new Uint32Array(256);
  for (let i = 0; i < w * h; i++) {
    const v = (data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114) | 0;
    gray[i] = v;
    hist[v]++;
  }
  const t = otsu(hist, w * h);
  // Vùng sáng liên thông lớn nhất = tờ giấy
  const label = new Int32Array(w * h).fill(-1);
  let best = { size: 0, id: -1 };
  const stack = new Int32Array(w * h);
  let id = 0;
  for (let s = 0; s < w * h; s++) {
    if (label[s] !== -1 || gray[s] <= t) continue;
    let top = 0, size = 0;
    stack[top++] = s;
    label[s] = id;
    while (top) {
      const p = stack[--top];
      size++;
      const x = p % w, y = (p / w) | 0;
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of nb) {
        if (q >= 0 && label[q] === -1 && gray[q] > t) {
          label[q] = id;
          stack[top++] = q;
        }
      }
    }
    if (size > best.size) best = { size, id };
    id++;
  }
  const full = [[0, 0], [1, 0], [1, 1], [0, 1]];
  if (best.size < w * h * 0.2 || best.size > w * h * 0.97) return full;
  let tl, tr, br, bl;
  let mTL = Infinity, mTR = -Infinity, mBR = -Infinity, mBL = Infinity;
  for (let p = 0; p < w * h; p++) {
    if (label[p] !== best.id) continue;
    const x = p % w, y = (p / w) | 0;
    if (x + y < mTL) { mTL = x + y; tl = [x, y]; }
    if (x - y > mTR) { mTR = x - y; tr = [x, y]; }
    if (x + y > mBR) { mBR = x + y; br = [x, y]; }
    if (x - y < mBL) { mBL = x - y; bl = [x, y]; }
  }
  const quad = [tl, tr, br, bl].map(([x, y]) => [x / (w - 1), y / (h - 1)]);
  // Tứ giác quá méo -> không tin, dùng nguyên ảnh
  if (quadArea(quad) < 0.2) return full;
  return quad;
}

function otsu(hist, total) {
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

function quadArea(q) {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % 4];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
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
export function warp(src, corners, maxSide = 2000) {
  const W = src.width, H = src.height;
  const P = corners.map(([x, y]) => [x * (W - 1), y * (H - 1)]);
  const isFull = corners.every(([x, y], i) => {
    const f = [[0, 0], [1, 0], [1, 1], [0, 1]][i];
    return Math.abs(x - f[0]) < 1e-3 && Math.abs(y - f[1]) < 1e-3;
  });
  if (isFull) return scaleCanvas(src, maxSide);
  let ow = Math.max(dist(P[0], P[1]), dist(P[3], P[2]));
  let oh = Math.max(dist(P[0], P[3]), dist(P[1], P[2]));
  const k = Math.min(1, maxSide / Math.max(ow, oh));
  ow = Math.round(ow * k); oh = Math.round(oh * k);
  const Hm = homography([[0, 0], [ow - 1, 0], [ow - 1, oh - 1], [0, oh - 1]], P);
  const sd = src.getContext('2d').getImageData(0, 0, W, H).data;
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
  return out;
}

// ---------- Bộ lọc ----------
export const FILTERS = {
  magic: 'Làm sạch (khuyên dùng)',
  color: 'Màu gốc',
  gray: 'Xám',
  bw: 'Đen trắng',
};

export function applyFilter(src, mode) {
  if (mode === 'color' || !mode) return src;
  const w = src.width, h = src.height;
  const out = makeCanvas(w, h);
  const ctx = out.getContext('2d');
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  if (mode === 'gray') {
    for (let i = 0; i < d.length; i += 4) {
      const v = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      d[i] = d[i + 1] = d[i + 2] = stretch(v, 40, 225);
    }
  } else if (mode === 'magic') {
    // Chia cho nền (ảnh mờ) -> giấy trắng đều, mực giữ màu (bút đỏ, xanh vẫn thấy)
    const bg = background(src);
    for (let i = 0; i < d.length; i += 4) {
      for (let ch = 0; ch < 3; ch++) {
        const v = (d[i + ch] / Math.max(bg[i + ch], 1)) * 255;
        d[i + ch] = stretch(v, 60, 235);
      }
    }
  } else if (mode === 'bw') {
    adaptiveThreshold(d, w, h);
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

function stretch(v, lo, hi) {
  const t = ((v - lo) / (hi - lo)) * 255;
  return t < 0 ? 0 : t > 255 ? 255 : t;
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

// Ảnh gửi cho AI: thu nhỏ + đóng dấu số trang ở góc để AI báo đúng trang.
export function stampForAI(canvas, label, maxSide = 1568) {
  const c0 = scaleCanvas(canvas, maxSide);
  const band = Math.round(Math.max(28, c0.width * 0.035));
  const c = makeCanvas(c0.width, c0.height + band);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(c0, 0, band);
  ctx.fillStyle = '#1565c0';
  ctx.font = `bold ${Math.round(band * 0.7)}px system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillText(label, band * 0.3, band / 2);
  return { canvas: c, offsetY: band };
}

export async function canvasToBase64(canvas, quality = 0.85) {
  const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
  return blobToBase64(blob);
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// Xử lý đầy đủ một trang theo thông số đã lưu
export async function processPage(page) {
  let c = await blobToCanvas(page.original);
  c = rotateCanvas(c, page.rotation || 0);
  c = warp(c, page.corners || [[0, 0], [1, 0], [1, 1], [0, 1]]);
  c = applyFilter(c, page.filter || 'magic');
  return c;
}
