import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findMissingPages, batchText } from '../src/grading/prompt.js';

const it = (q, page) => ({ q, page });

test('AI chấm đủ: không có trang thiếu', () => {
  const r = findMissingPages([it('1', 1), it('2', 2)], [1, 2]);
  assert.deepEqual(r.missing, []);
  assert.equal(r.keep.length, 2);
});

test('AI bỏ sót trang giữa', () => {
  const r = findMissingPages([it('1', 1), it('9', 3)], [1, 2, 3]);
  assert.deepEqual(r.missing, [2]);
});

test('AI tự báo CHƯA XONG – còn từ Trang 4', () => {
  const r = findMissingPages([it('1', 1), it('5', 3), it('6', 4)], [1, 2, 3, 4, 5, 6], { summary: 'Tốt. CHƯA XONG – còn từ Trang 4' });
  assert.deepEqual(r.missing, [2, 4, 5, 6]);
  assert.deepEqual(r.keep.map((x) => x.q), ['1', '5']);
});

test('Câu trả lời bị cắt: chấm lại cả trang cuối đang dở', () => {
  const r = findMissingPages([it('1', 1), it('5', 2), it('6', 2)], [1, 2, 3], { truncated: true });
  assert.deepEqual(r.missing, [2, 3]);
  assert.deepEqual(r.keep.map((x) => x.q), ['1']);
});

test('Gửi bổ sung trang không liền nhau: liệt kê đúng trang', () => {
  const t = batchText({ batch: 2, totalBatches: 2, pageNums: [3, 9], totalPages: 10, exam: null, examImagesCount: 0 });
  assert.match(t, /các Trang 3, 9/);
});
