// Một bản scan: các trang (chụp thêm, thêm ảnh, đổi thứ tự, chỉnh), tải PDF về hoặc gửi đi.
import { h, mount, header, toast, busy, pickFiles } from './dom.js';
import { get, put, uid, pagesOf } from '../db.js';
import { blobToCanvas, detectPaperQuad, getScanFilter, processPage, canvasToBlob, scaleCanvas, CAPTURE_SIDE, ORIGINAL_QUALITY, PAGE_QUALITY } from '../scan/image.js';
import { captureMany, cameraRequest } from './camera.js';
import { pagesToPdf, download, safeFileName, offerFile } from '../render/pdf.js';

const FULL = [[0, 0], [1, 0], [1, 1], [0, 1]];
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
    const c = await blobToCanvas(f, CAPTURE_SIDE);
    const pg = {
      id: uid(), projectId: doc.id, order: seq.next++,
      original: await canvasToBlob(c, 'image/jpeg', ORIGINAL_QUALITY), rotation: 0,
      corners: detectPaperQuad(c)?.quad || hint?.corners || FULL,
      filter: getScanFilter(), createdAt: Date.now(),
    };
    c.width = c.height = 1;
    const pc = await processPage(pg);
    pg.processed = await canvasToBlob(pc, 'image/jpeg', PAGE_QUALITY);
    pg.thumb = await canvasToBlob(scaleCanvas(pc, 360), 'image/jpeg', 0.7);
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
      pages.length ? h('div', { class: 'sticky-actions' },
        h('button', { class: 'btn big', onclick: save }, '⬇  Tải PDF'),
        h('button', { class: 'btn primary big', onclick: send }, '📤  Gửi')) : null,
    )));

  if (cameraRequest.id === id) {
    cameraRequest.id = null;
    openCamera(doc, pages.length);
  }
}

// Xem kết quả cỡ lớn (chỉ ảnh đã xử lý): chạm để phóng to/thu nhỏ, vuốt ngang hoặc ‹ › để sang trang.
// Nút "Quay lại" của điện thoại đóng trình xem, không rời màn hình bản scan.
function openViewer(pages, start, urlOf, docId) {
  let i = start, zoom = false;
  const img = h('img', { class: 'viewer-img', alt: '' });
  const stage = h('div', { class: 'viewer-stage' }, img);
  const label = h('span', {});
  const prev = h('button', { class: 'viewer-nav', 'aria-label': 'Trang trước', onclick: () => go(-1) }, '‹');
  const next = h('button', { class: 'viewer-nav', 'aria-label': 'Trang sau', onclick: () => go(1) }, '›');
  const ui = h('div', { class: 'viewer' },
    h('div', { class: 'viewer-top' },
      h('button', { class: 'cam-icon', 'aria-label': 'Đóng', onclick: () => history.back() }, '×'),
      label,
      h('button', { class: 'viewer-edit', onclick: () => { cleanup(); location.replace(`#/p/${docId}/page/${pages[i].id}`); } }, '✎ Sửa')),
    stage,
    h('div', { class: 'viewer-bottom' }, prev, next));
  const show = () => {
    img.src = urlOf(pages[i]);
    label.textContent = `Trang ${i + 1}/${pages.length}`;
    prev.disabled = i === 0;
    next.disabled = i === pages.length - 1;
    setZoom(false);
  };
  const go = (d) => { const j = i + d; if (j >= 0 && j < pages.length) { i = j; show(); } };
  const setZoom = (z, x = 0.5, y = 0.5) => {
    zoom = z;
    ui.classList.toggle('zoom', z);
    if (z) requestAnimationFrame(() => {
      stage.scrollLeft = x * stage.scrollWidth - stage.clientWidth / 2;
      stage.scrollTop = y * stage.scrollHeight - stage.clientHeight / 2;
    });
  };
  img.onclick = (e) => {
    const r = img.getBoundingClientRect();
    setZoom(!zoom, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  };
  let sx = 0, sy = 0;
  stage.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (zoom) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  });
  const onKey = (e) => { if (e.key === 'ArrowLeft') go(-1); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'Escape') history.back(); };
  const onPop = () => cleanup();
  const cleanup = () => {
    ui.remove();
    document.body.classList.remove('no-scroll');
    removeEventListener('popstate', onPop);
    removeEventListener('keydown', onKey);
  };
  history.pushState({ viewer: true }, '');
  addEventListener('popstate', onPop);
  addEventListener('keydown', onKey);
  document.body.append(ui);
  document.body.classList.add('no-scroll');
  show();
}
