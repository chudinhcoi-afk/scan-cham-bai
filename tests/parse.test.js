import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractJson, normalizeItems, mergeBatches, totals, compareQ } from '../src/grading/parse.js';

test('đọc JSON bọc trong ```json và có chữ thừa', () => {
  const r = extractJson('Đây là kết quả:\n```json\n{"items":[{"q":"1"}],"summary":"ok"}\n```\nHết.');
  assert.equal(r.items[0].q, '1');
});

test('cứu các mục hoàn chỉnh khi JSON bị cắt giữa chừng', () => {
  const r = extractJson('{"items":[{"q":"1","points":1},{"q":"2","points":0.5},{"q":"3","comm');
  assert.equal(r.truncated, true);
  assert.deepEqual(r.items.map((i) => i.q), ['1', '2']);
});

test('chuẩn hoá: toạ độ 0..1, dấu phẩy thập phân, trang lạ, verdict tiếng Việt', () => {
  const [a, b] = normalizeItems({ items: [
    { q: 1, page: 9, box: [0.1, 0.2, 0.3, 0.9], verdict: 'Đúng', points: '0,5', max_points: 0.5 },
    { q: '2', page: 2, box: [], verdict: 'xyz', points: 0.25, max_points: 1 },
  ] }, { validPages: [1, 2], batchIndex: 0 });
  assert.deepEqual(a.box, [100, 200, 300, 900]);
  assert.equal(a.points, 0.5);
  assert.equal(a.verdict, 'dung');
  assert.equal(a.page, 1);
  assert.equal(a.needsReview, true);
  assert.equal(b.box, null);
  assert.equal(b.verdict, 'mot_phan');
});

test('gộp lô: câu vắt qua ranh giới lô giữ 1 mục, câu đánh số lại theo phần giữ cả hai', () => {
  const mk = (q, page, batch, points) => ({ id: `${batch}-${q}-${page}`, q, page, batch, points, max: 1, box: [100, 0, 200, 500], verdict: 'dung', comment: '', needsReview: false });
  const batches = [
    { status: 'done', items: [mk('1', 1, 0, 1), mk('5', 2, 0, 0.5)] },
    { status: 'done', items: [mk('5', 3, 1, 0.75), mk('6', 3, 1, 1)] },
    { status: 'done', items: [mk('1', 7, 2, 0)] }, // Phần II câu 1: xa, giữ lại
  ];
  const out = mergeBatches(batches);
  assert.deepEqual(out.map((i) => `${i.q}@${i.page}`), ['1@1', '5@3', '6@3', '1@7']);
  const five = out.find((i) => i.q === '5');
  assert.equal(five.points, 0.75);
  assert.equal(five.needsReview, true);
});

test('tổng điểm và quy đổi thang 10', () => {
  const items = [
    { points: 1, max: 2, verdict: 'mot_phan' },
    { points: 2, max: 2, verdict: 'dung' },
  ];
  assert.deepEqual(totals(items, 10).onScale, 7.5);
  const exact = [{ points: 6, max: 10, verdict: 'mot_phan' }];
  assert.equal(totals(exact, 10).onScale, 6);
});

test('300 câu: bài tập tháng', () => {
  const batches = [];
  for (let b = 0; b < 30; b++) {
    const items = [];
    for (let k = 0; k < 10; k++) {
      const q = b * 10 + k + 1;
      items.push({ id: `x${q}`, q: String(q), page: b + 1, batch: b, points: q % 3 ? 1 : 0, max: 1, box: [k * 90, 0, k * 90 + 50, 500], verdict: q % 3 ? 'dung' : 'sai', comment: '', needsReview: false });
    }
    batches.push({ status: 'done', items });
  }
  const out = mergeBatches(batches);
  assert.equal(out.length, 300);
  assert.equal(out[299].q, '300');
  const t = totals(out, 10);
  assert.equal(t.max, 300);
  assert.equal(t.points, 200);
  assert.equal(t.onScale, 6.67);
});

test('sắp xếp số câu tự nhiên', () => {
  assert.deepEqual(['10', '2', '3b', '3a', '1'].sort(compareQ), ['1', '2', '3a', '3b', '10']);
});
