// Một bản scan: các trang (chụp thêm, thêm ảnh, đổi thứ tự, chỉnh), tải PDF về hoặc gửi đi.
import { h, mount, header, toast, busy, pickFiles } from './dom.js';
import { get, put, uid, pagesOf } from '../db.js';
import { getScanFilter, processPage } from '../scan/image.js';
import { captureMany, cameraRequest } from './camera.js';
import { makePage } from '../scan/pipeline.js';
import { pagesToPdf, download, safeFileName, offerFile } from '../render/pdf.js';

const pad = (n) => String(n).padStart(2, '0');

// Bản scan mới: tạo rồi mở camera ngay
export async function newScan() {
  const d = new Date();
  const doc = {
    id: uid(), name: `Scan ${pad(d.getDate())}-${pad(d.getMonth() + 1)} ${pad(d.getHours())}h${pad(d.getMinutes())}`,
    createdAt: Date.now(), updatedAt: Date.now(), pageCount: 0,
  };
  await put('projects', doc);
  cameraRequest.id = doc.id;
  location.hash = `#/p/${doc.id}`;
}

// Thêm ảnh thành trang cuối. seq: giữ thứ tự/số trang suốt một lượt chụp (khỏi đọc lại mọi trang).
// hint.corners: góc tờ giấy camera thấy lúc chụp (dùng khi dò trên ảnh không ra).
export async function addFiles(doc, files, onProgress, seq = null, hint = null) {
  if (!seq || seq.next == null) {
    const pages = await pagesOf(doc.id);
    seq ||= {};
    seq.next = pages.length ? pages[pages.length - 1].order + 1 : 0;
    seq.count = pages.length;
  }
  let added = 0;
  for (const f of files) {
    onProgress?.(`Xử lý trang ${added + 1}/${files.length}...`);
    // f: ảnh (File) hoặc canvas camera vừa chụp (khỏi nén JPEG rồi giải nén lại)
    const made = await makePage(f, { hintCorners: hint?.corners, filter: getScanFilter() });
    const pg = {
      id: uid(), projectId: doc.id, order: seq.next++, rotation: 0,
      original: made.original, corners: made.corners, filter: getScanFilter(), createdAt: Date.now(),
      processed: made.processed, thumb: made.thumb,
    };
    pg.updatedAt = Date.now();
    await put('pages', pg);
    added++;
    seq.count++;
  }
  doc.pageCount = seq.count;
  doc.updatedAt = Date.now();
  await put('projects', doc);
  return added;
}

export function openCamera(doc, startCount) {
  const seq = {};
  return captureMany({
    title: doc.name, startCount,
    onCapture: (f, hint) => addFiles(doc, [f], null, seq, hint),
    onDone: () => renderDoc(doc.id),
  });
}

export async function renderDoc(id) {
  const doc = await get('projects', id);
  if (!doc) { location.hash = '#/'; return; }
  const pages = await pagesOf(id);
  if (doc.pageCount !== pages.length) { doc.pageCount = pages.length; await put('projects', doc); }
  const fileName = () => safeFileName(doc.name) + '.pdf';

  // PDF dựng sẵn ngay khi mở (100 trang ~0,2 giây): bấm "Gửi" là mở bảng chia sẻ ngay trong
  // lần chạm (điện thoại không cho mở bảng chia sẻ nếu phải chờ lâu sau khi chạm).
  let ready = null;
  const build = async () => {
    const blob = await pagesToPdf(pages, { title: doc.name, toCanvas: (pg) => processPage(pg) });
    return new File([blob], fileName(), { type: 'application/pdf' });
  };
  const pdf = pages.length ? build().then((f) => (ready = f)) : null;
  const getPdf = async () => {
    if (ready) return ready;
    const b = busy(`Đang tạo PDF ${pages.length} trang...`);
    try { return await pdf; } finally { b.done(); }
  };

  const send = async () => {
    const f = ready;
    if (f && navigator.canShare?.({ files: [f] })) {
      try { await navigator.share({ files: [f], title: doc.name }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    // Chưa dựng xong / máy chặn: hiện hộp có nút Chia sẻ (chạm thêm một lần) và Tải về
    const file = await getPdf();
    offerFile(file, { title: `${doc.name} · ${pages.length} trang` });
  };
  const save = async () => download(await getPdf(), fileName());
  // Ảnh gốc chưa cắt của mọi trang trong một file PDF: gửi cho người làm app khi trang bị cắt sai
  const saveOriginals = async () => {
    const b = busy('Đang gom ảnh gốc...');
    try {
      const blob = await pagesToPdf(pages.map((p) => ({ ...p, processed: p.original })), { title: doc.name + ' (ảnh gốc)' });
      download(new File([blob], safeFileName(doc.name) + ' - anh goc.pdf', { type: 'application/pdf' }), safeFileName(doc.name) + ' - anh goc.pdf');
    } finally { b.done(); }
  };

  const addImages = async () => {
    const files = await pickFiles({ accept: 'image/*', multiple: true });
    if (!files.length) return;
    const b = busy('Đang xử lý ảnh...');
    try { toast(`Đã thêm ${await addFiles(doc, files, (m) => b.set(m))} trang`); }
    catch (e) { toast('Lỗi: ' + e.message, 'error'); }
    finally { b.done(); }
    renderDoc(id);
  };
  const move = async (i, d) => {
    const j = i + d;
    if (j < 0 || j >= pages.length) return;
    [pages[i].order, pages[j].order] = [pages[j].order, pages[i].order];
    await put('pages', pages[i]);
    await put('pages', pages[j]);
    renderDoc(id);
  };
  const rename = async () => {
    const name = prompt('Tên file:', doc.name);
    if (!name?.trim()) return;
    doc.name = name.trim();
    doc.updatedAt = Date.now();
    await put('projects', doc);
    renderDoc(id);
  };

  const urls = new Map();
  const urlOf = (p) => urls.get(p.id) || urls.set(p.id, URL.createObjectURL(p.processed || p.thumb || p.original)).get(p.id);

  mount(h('div', { class: 'page' },
    header(doc.name, { back: '#/', actions: [h('button', { class: 'icon-btn', 'aria-label': 'Đổi tên', onclick: rename }, '✎')] }),
    h('main', { class: 'content' },
      h('div', { class: 'hero-actions' },
        h('button', { class: 'btn primary big', onclick: () => openCamera(doc, pages.length) }, pages.length ? '📷  Chụp thêm' : '📷  Chụp'),
        h('button', { class: 'btn big', onclick: addImages }, '🖼  Thêm ảnh')),
      pages.length
        ? h('p', { class: 'muted small' }, `${pages.length} trang — xem lại kết quả bên dưới. Trang nào cắt sai hoặc chưa rõ thì bấm "✎ Sửa".`)
        : h('p', { class: 'empty' }, 'Chưa có trang nào. Bấm "Chụp": mỗi lần bấm nút tròn là thêm một trang, xong bấm "Xong".'),
      // Kết quả từng trang, cỡ lớn (đúng như trong PDF)
      h('div', { class: 'result-list' }, pages.map((p, i) => {
        const edit = () => (location.hash = `#/p/${id}/page/${p.id}`);
        return h('figure', { class: 'result' },
          h('img', { src: urlOf(p), loading: 'lazy', decoding: 'async', alt: `Trang ${i + 1}`, onclick: () => openViewer(pages, i, urlOf, id) }),
          h('figcaption', {},
            h('button', { class: 'mini', 'aria-label': 'Lên trước', onclick: () => move(i, -1), disabled: i === 0 }, '‹'),
            h('span', {}, `Trang ${i + 1}/${pages.length}`),
            h('button', { class: 'mini', 'aria-label': 'Xuống sau', onclick: () => move(i, 1), disabled: i === pages.length - 1 }, '›'),
            h('button', { class: 'btn small', onclick: edit }, '✎ Sửa')));
      })),
      pages.length ? h('p', { class: 'center' }, h('button', { class: 'btn small', onclick: saveOriginals }, '⬇ Tải ảnh gốc (chưa cắt) để báo lỗi')) : null,
      pages.length ? h('div', { class: 'sticky-actions' },
        h('button', { class: 'btn big', onclick: save }, '⬇  Tải PDF'),
        h('button', { class: 'btn primary big', onclick: send }, '📤  Gửi')) : null,
    )));

  if (cameraRequest.id === id) {
    cameraRequest.id = null;
    openCamera(doc, pages.length);
  }
}

// Xem kết quả cỡ lớn (chỉ ảnh đã xử lý) để kiểm tra chất lượng: hai ngón để phóng to/thu nhỏ,
// chạm hai lần để phóng to nhanh, kéo để di chuyển; chưa phóng to thì vuốt ngang hoặc ‹ › để sang trang.
// Nút "Quay lại" của điện thoại đóng trình xem, không rời màn hình bản scan.
function openViewer(pages, start, urlOf, docId) {
  let i = start;
  let s = 1, tx = 0, ty = 0; // phóng to, dịch (px, tính từ tâm khung xem)
  const img = h('img', { class: 'viewer-img', alt: '', draggable: false });
  const stage = h('div', { class: 'viewer-stage' }, img);
  const label = h('span', {});
  const zoomLabel = h('small', { class: 'viewer-zoom' });
  const prev = h('button', { class: 'viewer-nav', 'aria-label': 'Trang trước', onclick: () => go(-1) }, '‹');
  const next = h('button', { class: 'viewer-nav', 'aria-label': 'Trang sau', onclick: () => go(1) }, '›');
  const ui = h('div', { class: 'viewer' },
    h('div', { class: 'viewer-top' },
      h('button', { class: 'cam-icon', 'aria-label': 'Đóng', onclick: () => history.back() }, '×'),
      h('div', { class: 'viewer-title' }, label, zoomLabel),
      h('button', { class: 'viewer-edit', onclick: () => { cleanup(); location.replace(`#/p/${docId}/page/${pages[i].id}`); } }, '✎ Sửa')),
    stage,
    h('div', { class: 'viewer-bottom' },
      prev,
      h('button', { class: 'viewer-nav wide', onclick: () => zoomAt(s > 1.05 ? 1 : 3, 0, 0) }, '🔍'),
      next));

  const apply = () => {
    // giữ ảnh phủ khung xem, không kéo ra ngoài
    const r = stage.getBoundingClientRect();
    const iw = img.offsetWidth * s, ih = img.offsetHeight * s;
    const mx = Math.max(0, (iw - r.width) / 2), my = Math.max(0, (ih - r.height) / 2);
    tx = Math.min(mx, Math.max(-mx, tx));
    ty = Math.min(my, Math.max(-my, ty));
    img.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    zoomLabel.textContent = s > 1.05 ? `${Math.round(s * 100)}%` : '';
    ui.classList.toggle('zoomed', s > 1.05);
  };
  // phóng to đến mức ns, giữ yên điểm (fx, fy) (tính từ tâm khung xem)
  const zoomAt = (ns, fx, fy) => {
    ns = Math.min(8, Math.max(1, ns));
    tx = fx - (ns / s) * (fx - tx);
    ty = fy - (ns / s) * (fy - ty);
    s = ns;
    if (s === 1) tx = ty = 0;
    apply();
  };
  const show = () => {
    img.src = urlOf(pages[i]);
    label.textContent = `Trang ${i + 1}/${pages.length}`;
    prev.disabled = i === 0;
    next.disabled = i === pages.length - 1;
    s = 1; tx = ty = 0; apply();
  };
  const go = (d) => { const j = i + d; if (j >= 0 && j < pages.length) { i = j; show(); } };

  // Cảm ứng: 1 ngón kéo/vuốt, 2 ngón phóng to, chạm 2 lần phóng to nhanh
  const pts = new Map();
  let gesture = null, lastTap = 0, lastTapPos = null;
  const center = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]; };
  const startGesture = () => {
    const p = [...pts.values()];
    if (p.length >= 2) {
      const [a, b] = p;
      gesture = { pinch: true, d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, m0: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], s0: s, t0: [tx, ty] };
    } else if (p.length === 1) {
      gesture = { pinch: false, p0: p[0], t0: [tx, ty], moved: 0, time: Date.now() };
    } else gesture = null;
  };
  stage.addEventListener('pointerdown', (e) => {
    try { stage.setPointerCapture(e.pointerId); } catch {}
    pts.set(e.pointerId, center(e));
    startGesture();
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !gesture) return;
    pts.set(e.pointerId, center(e));
    const p = [...pts.values()];
    if (gesture.pinch && p.length >= 2) {
      const [a, b] = p;
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const ns = Math.min(8, Math.max(1, gesture.s0 * d / gesture.d0));
      // điểm ảnh nằm dưới tâm hai ngón lúc đầu đi theo tâm hai ngón
      tx = m[0] - (ns / gesture.s0) * (gesture.m0[0] - gesture.t0[0]);
      ty = m[1] - (ns / gesture.s0) * (gesture.m0[1] - gesture.t0[1]);
      s = ns;
      apply();
    } else if (!gesture.pinch) {
      const dx = p[0][0] - gesture.p0[0], dy = p[0][1] - gesture.p0[1];
      gesture.moved = Math.max(gesture.moved, Math.hypot(dx, dy));
      if (s > 1.05) { tx = gesture.t0[0] + dx; ty = gesture.t0[1] + dy; apply(); }
    }
  });
  const end = (e) => {
    if (!pts.has(e.pointerId)) return;
    const pos = pts.get(e.pointerId);
    const g = gesture;
    pts.delete(e.pointerId);
    if (g && !g.pinch && pts.size === 0) {
      const dx = pos[0] - g.p0[0], dy = pos[1] - g.p0[1];
      if (s <= 1.05 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
      else if (g.moved < 10 && Date.now() - g.time < 300) {
        // chạm hai lần: phóng to 3 lần tại chỗ chạm / thu về
        if (Date.now() - lastTap < 350 && lastTapPos && Math.hypot(pos[0] - lastTapPos[0], pos[1] - lastTapPos[1]) < 40) {
          zoomAt(s > 1.05 ? 1 : 3, pos[0], pos[1]);
          lastTap = 0;
        } else { lastTap = Date.now(); lastTapPos = pos; }
      }
    }
    if (s < 1.02) { s = 1; tx = ty = 0; apply(); }
    startGesture();
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  // máy tính: lăn chuột để phóng to
  stage.addEventListener('wheel', (e) => { e.preventDefault(); const [fx, fy] = center(e); zoomAt(s * Math.exp(-e.deltaY * 0.002), fx, fy); }, { passive: false });
  img.addEventListener('load', apply);

  const onKey = (e) => { if (e.key === 'ArrowLeft') go(-1); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'Escape') history.back(); };
  const onPop = () => cleanup();
  const cleanup = () => {
    ui.remove();
    document.body.classList.remove('no-scroll');
    removeEventListener('popstate', onPop);
    removeEventListener('keydown', onKey);
    removeEventListener('resize', apply);
  };
  history.pushState({ viewer: true }, '');
  addEventListener('popstate', onPop);
  addEventListener('keydown', onKey);
  addEventListener('resize', apply);
  document.body.append(ui);
  document.body.classList.add('no-scroll');
  show();
}
