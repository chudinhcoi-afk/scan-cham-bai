import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findDocument, rectAspect, snapPaper, pageAspect, orderQuad } from '../src/scan/detect.js';
import { renderScene, projectA4, rng } from './helpers/scene.js';

const errOf = (res, sc) => Math.max(...res.quad.map(([x, y], i) =>
  Math.hypot(x * (sc.width - 1) - sc.quad[i][0], y * (sc.height - 1) - sc.quad[i][1]))) / Math.hypot(sc.width, sc.height);

test('tìm đúng 4 góc tờ giấy trên nhiều loại nền, chụp nghiêng', () => {
  const R = rng(42);
  let n = 0;
  for (const bg of ['darkwood', 'gray', 'lightdesk', 'whitedesk', 'blue']) {
    for (let k = 0; k < 3; k++) {
      const cam = { tiltX: (R() - 0.5) * 0.6, tiltY: (R() - 0.5) * 0.3, rotZ: (R() - 0.5) * 0.5, fill: 0.55 + R() * 0.25 };
      const sc = renderScene({ bg, seed: 50 + n, shadow: k === 1, finger: k === 2, ...cam });
      n++;
      const res = findDocument(sc);
      assert.ok(res, `${bg} #${k}: không tìm thấy`);
      assert.ok(errOf(res, sc) < 0.015, `${bg} #${k}: lệch ${(errOf(res, sc) * 100).toFixed(1)}%`);
    }
  }
});

test('vở mở đôi: lấy gáy vở làm mép, không lấy cả trang bên kia ra tới viền ảnh', () => {
  const R = rng(99);
  let n = 0, ok = 0;
  for (let k = 0; k < 16; k++) {
    const cam = { tiltX: (R() - 0.5) * 0.5, tiltY: (R() - 0.5) * 0.3, rotZ: (R() - 0.5) * 0.5, fill: 0.5 + R() * 0.2, shiftX: 0.08 + R() * 0.08 };
    const sc = renderScene({ bg: k % 2 ? 'lightdesk' : 'darkwood', seed: 300 + k, notebook: true, shadow: R() < 0.3, ...cam });
    if (sc.quad.some(([x, y]) => x < 0 || y < 0 || x > sc.width - 1 || y > sc.height - 1)) continue;
    const res = findDocument(sc);
    assert.ok(res, `#${k}: không tìm thấy`);
    n++;
    if (errOf(res, sc) < 0.015) ok++;
    // lỗi thầy gặp: mép trái dính viền ảnh (lấy luôn trang bên trái)
    assert.ok(Math.min(res.quad[0][0], res.quad[3][0]) > 0.05, `#${k}: mép trái dính viền ảnh`);
  }
  assert.ok(ok >= n - 1, `chỉ ${ok}/${n} trang cắt đúng`);
});

test('vở mở đôi, gáy không có vệt tối (chỉ trang này sáng hơn trang kia): giữ trang có chữ', () => {
  const R = rng(123);
  let n = 0, ok = 0;
  for (let k = 0; k < 40 && n < 20; k++) {
    const cam = { tiltX: (R() - 0.5) * 0.4, tiltY: (R() - 0.5) * 0.3, rotZ: (R() - 0.5) * 0.4, fill: 0.38 + R() * 0.12, shiftX: 0.18 + R() * 0.08 };
    const sc = renderScene({ bg: ['darkwood', 'lightdesk', 'gray'][k % 3], seed: 700 + k, notebook: 0.0001, leftL: 218, ...cam });
    if (sc.quad.some(([x, y]) => x < 0 || y < 0 || x > sc.width - 1 || y > sc.height - 1)) continue;
    n++;
    const res = findDocument(sc);
    if (res && errOf(res, sc) < 0.015) ok++;
  }
  assert.ok(ok >= n - 1, `chỉ ${ok}/${n} lấy đúng trang có chữ`);
});

test('ảnh không có tờ giấy (nền trơn) -> không đoán bừa', () => {
  const W = 300, H = 400, data = new Uint8ClampedArray(W * H * 4);
  const R = rng(3);
  for (let i = 0; i < W * H; i++) { const v = 120 + (R() - 0.5) * 10; data.set([v, v, v, 255], i * 4); }
  assert.equal(findDocument({ data, width: W, height: H }), null);
});

test('tỉ lệ thật của trang A4 chụp nghiêng (không bị bóp)', () => {
  for (const cam of [{ tiltX: 0.5 }, { tiltX: -0.4, rotZ: 0.3 }, { tiltY: 0.35, tiltX: 0.2 }, {}]) {
    const q = projectA4({ W: 3000, H: 4000, fill: 0.7, ...cam });
    const r = rectAspect(q, 3000, 4000);
    assert.ok(Math.abs(r - 1 / Math.SQRT2) < 0.03, `tỉ lệ ${r.toFixed(3)} với ${JSON.stringify(cam)}`);
    // tỉ lệ nhìn thấy trên ảnh khác xa khi nghiêng nhiều, tỉ lệ tính ra thì gần A4 -> lấy đúng A4
    assert.equal(snapPaper(r), 1 / Math.SQRT2);
  }
  assert.equal(snapPaper(1), 1); // giấy vuông không bị ép thành A4
  // góc vô lý (không phải phối cảnh thật): dùng tỉ lệ nhìn thấy, không kéo méo
  const odd = [[430, 330], [1130, 360], [1370, 1780], [170, 1730]];
  const r = pageAspect(odd, 1512, 2016);
  assert.ok(r > 0.75 && r < 0.9, `tỉ lệ ${r}`);
});

test('sắp góc TL, TR, BR, BL', () => {
  assert.deepEqual(orderQuad([[10, 90], [90, 85], [5, 5], [95, 10]]), [[5, 5], [95, 10], [90, 85], [10, 90]]);
});
