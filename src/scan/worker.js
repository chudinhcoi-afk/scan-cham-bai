// Luồng phụ xử lý trang (nén ảnh gốc, tìm mép, nắn, lọc, nén trang): camera và màn hình
// không bị khựng trong lúc xử lý.
import { buildPage, toWorkCanvas } from './image.js';

self.onmessage = async ({ data }) => {
  const { id, src, hintCorners, filter } = data;
  try {
    if (typeof OffscreenCanvas === 'undefined' || !new OffscreenCanvas(1, 1).getContext('2d')) throw new Error('no-offscreen');
    const c = await toWorkCanvas(src);
    self.postMessage({ id, page: await buildPage(c, { hintCorners, filter }) });
  } catch (e) {
    self.postMessage({ id, error: String(e?.message || e) });
  }
};
