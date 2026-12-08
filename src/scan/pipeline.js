// Xử lý một trang mới ở luồng phụ (nếu máy hỗ trợ), không thì ở luồng chính.
import { buildPage, toWorkCanvas } from './image.js';

let worker = null, broken = false, seq = 0;
const waiting = new Map();

function getWorker() {
  if (broken || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
  if (!worker) {
    try {
      worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => { const w = waiting.get(data.id); if (w) { waiting.delete(data.id); w(data); } };
      worker.onerror = () => { broken = true; for (const w of waiting.values()) w({ error: 'worker' }); waiting.clear(); worker = null; };
    } catch { broken = true; return null; }
  }
  return worker;
}

// src: File/Blob ảnh, hoặc canvas camera vừa chụp. Trả về { original, corners, processed, thumb }.
export async function makePage(src, { hintCorners = null, filter = 'magic' } = {}) {
  const w = getWorker();
  if (w) {
    let msg;
    try {
      // canvas -> ImageBitmap chuyển sang luồng phụ không phải chép
      const payload = src instanceof Blob ? src : await createImageBitmap(src);
      msg = await new Promise((resolve) => {
        const id = ++seq;
        waiting.set(id, resolve);
        w.postMessage({ id, src: payload, hintCorners, filter }, payload instanceof Blob ? [] : [payload]);
      });
    } catch (e) { msg = { error: String(e) }; }
    if (!msg.error) {
      if (!(src instanceof Blob)) src.width = src.height = 1;
      return msg.page;
    }
    // luồng phụ không chạy được trên máy này: làm ở luồng chính từ nay
    if (msg.error === 'no-offscreen' || msg.error === 'worker') broken = true;
    console.warn('Xử lý ở luồng phụ lỗi, chuyển về luồng chính:', msg.error);
  }
  return buildPage(await toWorkCanvas(src), { hintCorners, filter });
}
