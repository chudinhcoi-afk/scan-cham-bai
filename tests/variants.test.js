import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMathBank, examVariants, variantFor, applyKey, parseChoice, parseTrueFalse,
  sameShortAnswer, scoreTrueFalse, matchRoster, matchCode, essayParts, sectionTotals,
} from '../src/exam/variants.js';

// Dữ liệu bịa (không dùng tên học sinh thật)
const tn = (dapan) => ({ cauhoi: 'Chọn <b>đúng</b>', A: '1', B: '2', C: '3', D: '4', dapan });
const fixture = (codes) => ({
  format: 'MBP-DE-DINH-KY', v: 1, title: 'Kiểm tra thử — Toán 10',
  data: {
    info: { truong: 'Trường Thử', monHoc: 'Toán' },
    diemMoiCau: { TN: 0.25, DSy: 0.25, TLN: 0.5, TL: '' },
    students: [
      { name: 'Học Sinh Một', made: codes[0], lop: '10X', sbd: '001' },
      { name: 'Học Sinh Hai', made: codes[1], lop: '10X', sbd: '002' },
    ],
    variants: codes.map((code, k) => ({
      code,
      TN: Array.from({ length: 12 }, (_, i) => tn('ABCD'[(i + k) % 4])),
      DS: [0, 1].map(() => ({ dannhap: 'Cho x', menhde: ['a', 'b', 'c', 'd'].map((label, i) => ({ label, text: 'mệnh đề', dung: (i + k) % 2 === 0 })) })),
      TLN: [{ cauhoi: 'Tính', dapan: '1,5' }, { cauhoi: 'Tính', dapan: '3' }, { cauhoi: 'Tính', dapan: '-2' }, { cauhoi: 'Tính', dapan: '0,1' }],
      TL: [{ cauhoi: 'Bài toán<br>a) ý một<br>b) ý hai<br>c) ý ba', loigiai: 'a) ...<br>b) ...' }],
    })),
  },
});

test('parseMathBank: đủ câu, điểm tổng 10, tự luận chia theo ý', () => {
  const e = parseMathBank(fixture([1001, 1002]));
  assert.equal(e.variants.length, 2);
  const v = e.variants[0];
  assert.equal(v.code, '1001');
  assert.equal(v.questions.length, 12 + 2 + 4 + 3);
  const total = v.questions.reduce((s, q) => s + q.max, 0);
  assert.equal(Math.round(total * 100) / 100, 10);
  assert.deepEqual(v.questions.filter((q) => q.kind === 'TL').map((q) => [q.q, q.max]), [['TL.a', 1], ['TL.b', 1], ['TL.c', 1]]);
  assert.match(v.text, /Câu 1\. Chọn đúng/);
  assert.match(v.text, /A\. 1 {3}B\. 2/);
  assert.match(v.answerKey, /Phần I: 1A 2B/);
  assert.equal(e.roster[1].code, '1002');
});

test('essayParts', () => {
  assert.deepEqual(essayParts('Đề<br>a) x<br>b) y'), ['a', 'b']);
  assert.deepEqual(essayParts('Không chia ý'), []);
});

test('đọc đáp án học sinh', () => {
  assert.equal(parseChoice('B'), 'B');
  assert.equal(parseChoice('Chọn C'), 'C');
  assert.equal(parseChoice('A, C'), 'AC');
  assert.equal(parseChoice(''), '');
  assert.equal(parseTrueFalse('a Đ, b S, c Đ, d S'), 'ĐSĐS');
  assert.equal(parseTrueFalse('a) Đúng b) Sai c) Sai d) Đúng'), 'ĐSSĐ');
  assert.equal(parseTrueFalse('ĐSĐ'), 'ĐSĐ?');
  assert.equal(parseTrueFalse('DSSD'), 'ĐSSĐ');
  assert.ok(sameShortAnswer('1.5', '1,5'));
  assert.ok(sameShortAnswer('x = 3', '3'));
  assert.ok(sameShortAnswer('1/2', '0,5'));
  assert.ok(!sameShortAnswer('2', '3'));
});

test('điểm đúng/sai: theo ý hoặc thang Bộ', () => {
  assert.equal(scoreTrueFalse('ĐSSS', 'ĐSĐĐ', 1, 'linear').points, 0.5);
  assert.equal(scoreTrueFalse('ĐSSS', 'ĐSĐĐ', 1, 'ladder').points, 0.25);
  assert.equal(scoreTrueFalse('ĐSĐĐ', 'ĐSĐĐ', 1, 'ladder').points, 1);
});

test('cùng bài làm, khác mã đề -> khác điểm; câu sót được thêm', () => {
  const e = parseMathBank(fixture([1001, 1002]));
  const answers = () => [
    { q: 'I.1', studentAnswer: 'A', verdict: 'dung', points: 0.25, max: 0.25, comment: '' },
    { q: 'I.2', studentAnswer: 'B', verdict: 'dung', points: 0.25, max: 0.25, comment: '' },
    { q: 'II.1', studentAnswer: 'a Đ, b S, c Đ, d S', verdict: 'dung', points: 1, max: 1, comment: '' },
    { q: 'III.1', studentAnswer: '1.5', verdict: 'sai', points: 0, max: 0.5, comment: '' },
    { q: 'TL.a', studentAnswer: '', verdict: 'dung', points: 5, max: 1, comment: '' },
  ];
  const r1 = applyKey(answers(), variantFor(e, '1001'));
  const r2 = applyKey(answers(), variantFor(e, '1002'));
  const sum = (r) => r.items.reduce((s, it) => s + it.points, 0);
  assert.equal(sum(r1), 0.25 + 0.25 + 1 + 0.5 + 1);
  assert.equal(sum(r2), 0 + 0 + 0 + 0.5 + 1);
  assert.equal(r1.items[3].verdict, 'dung');
  assert.equal(r1.items[4].points, 1); // chặn trên bằng điểm tối đa
  assert.equal(r1.missing.length, 21 - 5);
  assert.ok(r1.missing.every((m) => m.verdict === 'bo_trong' && m.needsReview));
  assert.equal(sectionTotals(r1.items)[0].name, 'Phần I. Trắc nghiệm');
});

test('trả lời ngắn: số khác đáp án là sai dù AI cho đúng', () => {
  const e = parseMathBank(fixture([1001, 1002]));
  const items = [
    { q: 'III.1', studentAnswer: '3', verdict: 'dung', points: 0.5, max: 0.5, comment: '' },
    { q: 'III.2', studentAnswer: '√9', verdict: 'dung', points: 0.5, max: 0.5, comment: '' },
  ];
  applyKey(items, variantFor(e, '1001'));
  assert.equal(items[0].points, 0);
  assert.equal(items[0].verdict, 'sai');
  assert.equal(items[1].points, 0.5);
  assert.ok(items[1].needsReview);
});

test('mục giáo viên đã sửa không bị ghi đè', () => {
  const e = parseMathBank(fixture([1001, 1002]));
  const items = [{ q: 'I.1', studentAnswer: 'D', verdict: 'dung', points: 0.25, max: 0.25, comment: '', edited: true }];
  applyKey(items, variantFor(e, '1001'));
  assert.equal(items[0].points, 0.25);
});

test('đề thường (một mã) vẫn chạy', () => {
  const exam = { text: 'Đề', answerKey: '1A' };
  assert.equal(examVariants(exam).length, 1);
  assert.equal(variantFor(exam, '').text, 'Đề');
  const r = applyKey([{ q: '1', points: 1, max: 1 }], variantFor(exam, ''));
  assert.equal(r.missing.length, 0);
});

test('khớp danh sách lớp và mã đề', () => {
  const e = parseMathBank(fixture([1001, 1002]));
  assert.equal(matchRoster(e.roster, { sbd: '002' }).name, 'Học Sinh Hai');
  assert.equal(matchRoster(e.roster, { name: 'hoc sinh mot' }).code, '1001');
  assert.equal(matchRoster(e.roster, { name: 'Sinh Hai' }).code, '1002');
  assert.equal(matchRoster(e.roster, { code: '1002' }).name, 'Học Sinh Hai');
  assert.equal(matchRoster(e.roster, { name: 'Người Lạ' }), null);
  assert.equal(matchCode(e, 'Mã đề: 1002'), '1002');
  assert.equal(matchCode(e, '9999'), '');
});
