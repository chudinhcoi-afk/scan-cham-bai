import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segmentsEven, segmentsFromHeaders, segmentPages, segmentProblems } from '../src/exam/split.js';

const exam = {
  variants: [{ code: '101' }, { code: '102' }, { code: '103' }],
  roster: [
    { name: 'Trần Văn Bình', code: '101', sbd: '01' },
    { name: 'Lê Thị Cúc', code: '102', sbd: '02' },
    { name: 'Phạm Minh Dũng', code: '103', sbd: '03' },
  ],
};

test('chia đều theo số trang, điền tên theo danh sách', () => {
  const s = segmentsEven(6, 2, exam.roster);
  assert.deepEqual(s.map((x) => [x.start, x.code]), [[0, '101'], [2, '102'], [4, '103']]);
});

test('tách theo thông tin đầu trang: bài 1 trang, 2 trang, 3 trang', () => {
  const headers = [
    { page: 1, student_name: 'Tran Van Binh', exam_code: '101', page_of: '1/1', first_page: true },
    { page: 2, student_name: 'Lê Thị Cúc', exam_code: 'Mã đề 102', page_of: '1/2', first_page: true },
    { page: 3, student_name: '', exam_code: '', page_of: '2/2', first_page: false },
    { page: 4, student_name: 'Dũng', exam_code: '', page_of: '', first_page: false }, // AI quên báo trang đầu
    { page: 5, student_name: '', exam_code: '', page_of: '2/3', first_page: false },
    { page: 6, student_name: '', exam_code: '', page_of: '3/3', first_page: false },
  ];
  const s = segmentsFromHeaders(headers, 6, exam);
  assert.deepEqual(s.map((x) => [x.start, x.name, x.code]), [
    [0, 'Trần Văn Bình', '101'], [1, 'Lê Thị Cúc', '102'], [3, 'Phạm Minh Dũng', '103'],
  ]);
  assert.deepEqual(segmentPages(s, ['a', 'b', 'c', 'd', 'e', 'f']), [['a'], ['b', 'c'], ['d', 'e', 'f']]);
  assert.deepEqual(segmentProblems(s, exam), [[], [], []]);
});

test('báo lỗi: thiếu mã đề, mã lạ, trùng tên', () => {
  const p = segmentProblems([
    { start: 0, name: 'A', code: '' }, { start: 1, name: 'B', code: '999' }, { start: 2, name: 'b', code: '101' },
  ], exam);
  assert.deepEqual(p, [['chưa có mã đề'], ['mã đề 999 không có trong đề'], ['trùng tên với bài khác']]);
});
