// Ghép các canvas thành một file PDF (mỗi canvas một trang, giữ đúng tỉ lệ).
import { jsPDF } from 'jspdf';

export function canvasesToPdf(canvases, { quality = 0.82, title } = {}) {
  let doc;
  for (const c of canvases) {
    const w = 595.28; // bề ngang A4 (pt)
    const h = (c.height / c.width) * w;
    const orient = h >= w ? 'portrait' : 'landscape';
    if (!doc) doc = new jsPDF({ unit: 'pt', format: [w, h], orientation: orient, compress: true });
    else doc.addPage([w, h], orient);
    doc.addImage(c.toDataURL('image/jpeg', quality), 'JPEG', 0, 0, w, h, undefined, 'FAST');
  }
  if (!doc) throw new Error('Không có trang nào để xuất');
  if (title) doc.setProperties({ title });
  return doc.output('blob');
}

export function safeFileName(s) {
  return String(s || 'bai')
    .normalize('NFC')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// Chia sẻ qua bảng chia sẻ của điện thoại (Zalo, Messenger, ChatGPT, Gemini, Claude app...)
export async function shareFiles(files, text) {
  const data = { files };
  if (text) data.text = text;
  if (navigator.canShare?.(data)) {
    await navigator.share(data);
    return true;
  }
  return false;
}
