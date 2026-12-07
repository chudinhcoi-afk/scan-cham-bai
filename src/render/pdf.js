// Ghép các canvas thành một file PDF (mỗi canvas một trang, giữ đúng tỉ lệ).
import { jsPDF } from 'jspdf';

// PDF thêm từng trang một: file cả lớp hàng trăm trang không phải giữ mọi ảnh trong bộ nhớ.
export function createPdf({ quality = 0.82 } = {}) {
  let doc = null, count = 0;
  return {
    // free: xoá ảnh của canvas sau khi thêm (chỉ dùng cho canvas tạm, không phải ảnh đang lưu đệm)
    add(c, free = false) {
      const w = 595.28; // bề ngang A4 (pt)
      const h = (c.height / c.width) * w;
      const orient = h >= w ? 'portrait' : 'landscape';
      if (!doc) doc = new jsPDF({ unit: 'pt', format: [w, h], orientation: orient, compress: true });
      else doc.addPage([w, h], orient);
      doc.addImage(c.toDataURL('image/jpeg', quality), 'JPEG', 0, 0, w, h, undefined, 'FAST');
      count++;
      if (free) c.width = c.height = 1;
    },
    get count() { return count; },
    blob(title) {
      if (!doc) throw new Error('Không có trang nào để xuất');
      if (title) doc.setProperties({ title });
      return doc.output('blob');
    },
  };
}

// Kích thước ảnh JPEG đọc từ phần đầu file (khung SOF), không cần giải nén ảnh
export function jpegSize(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) { i++; continue; }
    const m = bytes[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8] };
    }
    i += 2 + len;
  }
  return null;
}

// PDF từ các trang đã scan: nhúng thẳng ảnh JPEG đã lưu (không giải nén, không nén lại),
// nên hàng trăm trang vẫn nhanh, nhẹ bộ nhớ, giữ nguyên độ nét.
export async function pagesToPdf(pages, { title, onPage, toCanvas } = {}) {
  const A4W = 595.28;
  let doc = null;
  for (let i = 0; i < pages.length; i++) {
    onPage?.(i, pages.length);
    const pg = pages[i];
    let img = null, size = null;
    if (pg.processed && /jpe?g/.test(pg.processed.type || 'image/jpeg')) {
      img = new Uint8Array(await pg.processed.arrayBuffer());
      size = jpegSize(img);
    }
    if (!size) {
      // Không đọc được ảnh JPEG đã xử lý: vẽ lại từ ảnh (chậm hơn)
      const c = await toCanvas(pg);
      size = { width: c.width, height: c.height };
      img = c.toDataURL('image/jpeg', 0.82);
      c.width = c.height = 1;
    }
    const w = A4W, hgt = (size.height / size.width) * A4W;
    const orient = hgt >= w ? 'portrait' : 'landscape';
    if (!doc) doc = new jsPDF({ unit: 'pt', format: [w, hgt], orientation: orient, compress: true });
    else doc.addPage([w, hgt], orient);
    doc.addImage(img, 'JPEG', 0, 0, w, hgt, 'p' + i, 'NONE');
    img = null;
  }
  if (!doc) throw new Error('Không có trang nào để xuất');
  if (title) doc.setProperties({ title });
  return doc.output('blob');
}

export function canvasesToPdf(canvases, { quality = 0.82, title } = {}) {
  const pdf = createPdf({ quality });
  for (const c of canvases) pdf.add(c);
  return pdf.blob(title);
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

// Điện thoại chỉ cho mở bảng chia sẻ ngay trong một lần chạm. Tạo file xong (mất vài giây)
// thì hiện nút "Chia sẻ" để thầy/cô chạm lần nữa, kèm nút "Tải về" dự phòng.
export function offerFile(file, { title = 'File đã sẵn sàng', hint } = {}) {
  const canShare = !!navigator.canShare?.({ files: [file] });
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  const box = document.createElement('div');
  box.className = 'modal';
  box.innerHTML = `<div class="modal-head"><strong></strong><button class="icon-btn" aria-label="Đóng">×</button></div>
    <div class="modal-body"><p class="small muted file-name"></p><p class="small muted hint"></p><div class="row wrap"></div></div>`;
  box.querySelector('strong').textContent = title;
  box.querySelector('.file-name').textContent = `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB`;
  box.querySelector('.hint').textContent = hint || (canShare ? 'Chọn Zalo, Messenger, ChatGPT, Gemini, Claude, Drive... trong bảng chia sẻ.' : 'Trình duyệt này không mở được bảng chia sẻ (cần HTTPS) — hãy tải file về.');
  const close = () => bg.remove();
  box.querySelector('.icon-btn').onclick = close;
  bg.onclick = (e) => e.target === bg && close();
  const row = box.querySelector('.row');
  if (canShare) {
    const b = document.createElement('button');
    b.className = 'btn primary';
    b.textContent = '📤 Chia sẻ';
    b.onclick = () => navigator.share({ files: [file] }).then(close).catch(() => {});
    row.append(b);
  }
  const d = document.createElement('button');
  d.className = 'btn';
  d.textContent = '⬇ Tải về';
  d.onclick = () => { download(file, file.name); close(); };
  row.append(d);
  bg.append(box);
  document.body.append(bg);
}
