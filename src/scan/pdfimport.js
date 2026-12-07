// Đọc file PDF (đề, hoặc bài đã scan bằng app khác) thành danh sách ảnh trang.
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { makeCanvas, canvasToBlob, PAGE_SIDE } from './image.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

// PDF scan sẵn (từ máy scan / app khác): vẽ trang ở cỡ A4 200 dpi như trang chụp
export async function pdfToImageBlobs(file, { maxSide = PAGE_SIDE, onProgress } = {}) {
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  const out = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const vp1 = page.getViewport({ scale: 1 });
    const scale = maxSide / Math.max(vp1.width, vp1.height);
    const vp = page.getViewport({ scale });
    const c = makeCanvas(vp.width, vp.height);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, canvas: c, viewport: vp }).promise;
    out.push(await canvasToBlob(c, 'image/jpeg', 0.9));
    onProgress?.(i, pdf.numPages);
  }
  return out;
}

// Lấy chữ có sẵn trong PDF (đề soạn bằng Word xuất PDF) — rẻ và chính xác hơn bắt AI đọc ảnh.
export async function pdfToText(file) {
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  const parts = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const tc = await page.getTextContent();
    let last = null, line = '';
    const lines = [];
    for (const it of tc.items) {
      const y = Math.round(it.transform[5]);
      if (last !== null && Math.abs(y - last) > 3) { lines.push(line); line = ''; }
      line += it.str;
      last = y;
    }
    if (line) lines.push(line);
    parts.push(`--- Trang đề ${i} ---\n` + lines.join('\n'));
  }
  return parts.join('\n\n').trim();
}
