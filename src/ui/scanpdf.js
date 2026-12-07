// Xuất các trang đã scan thành một file PDF (giữ nguyên ảnh đã lưu, không nén lại).
import { busy, toast } from './dom.js';
import { pagesToPdf, offerFile, safeFileName } from '../render/pdf.js';
import { processPage } from '../scan/image.js';

export async function exportScanPdf(pages, name) {
  if (!pages.length) return;
  const b = busy('Đang tạo PDF...');
  try {
    const blob = await pagesToPdf(pages, {
      title: name,
      onPage: (i, n) => b.set(`Đang tạo PDF: trang ${i + 1}/${n}`),
      toCanvas: (pg) => processPage(pg),
    });
    b.done();
    offerFile(new File([blob], safeFileName(name) + ' - scan.pdf', { type: 'application/pdf' }), { title: `PDF scan · ${pages.length} trang` });
  } catch (e) {
    toast('Lỗi tạo PDF: ' + e.message, 'error');
  } finally { b.done(); }
}
