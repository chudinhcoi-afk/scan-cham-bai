import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jpegSize } from '../src/render/pdf.js';

test('jpegSize đọc kích thước từ khung SOF', () => {
  const app0 = [0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0)];
  const sof0 = [0xff, 0xc0, 0x00, 0x11, 0x08, 0x09, 0x23, 0x07, 0x0d, 0x03, ...new Array(9).fill(0)];
  const bytes = new Uint8Array([0xff, 0xd8, ...app0, ...sof0, 0xff, 0xd9]);
  assert.deepEqual(jpegSize(bytes), { width: 1805, height: 2339 });
  assert.equal(jpegSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), null);
});
