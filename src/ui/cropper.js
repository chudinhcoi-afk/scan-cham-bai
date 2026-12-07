// Màn hình chỉnh một trang: kéo 4 góc, xoay, chọn bộ lọc.
import { h, mount, header, toast, busy } from './dom.js';
import { offerFile } from '../render/pdf.js';
import { get, put, del, pagesOf } from '../db.js';
import { blobToCanvas, rotateCanvas, detectPaper, processPage, canvasToBlob, FILTERS, scaleCanvas, PAGE_QUALITY } from '../scan/image.js';

const FULL = [[0, 0], [1, 0], [1, 1], [0, 1]];

// prefix: '#/p/<id>' (bài lẻ) hoặc '#/s/<id>' (trang trong file cả lớp)
export async function renderCropper(projectId, pageId, prefix = `#/p/${projectId}`, backTab = 'pages') {
  const page = await get('pages', pageId);
  if (!page) { location.hash = `${prefix}/${backTab}`; return; }
  const all = await pagesOf(projectId);
  const idx = all.findIndex((p) => p.id === pageId);

  const base = await blobToCanvas(page.original, 1600);
  let rotation = page.rotation || 0;
  let corners = (page.corners || FULL).map((c) => [...c]);
  let filter = page.filter || 'magic';
  let view = rotateCanvas(base, rotation);

  const stage = h('div', { class: 'crop-stage' });
  const canvas = h('canvas', { class: 'crop-canvas' });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'crop-svg');
  stage.append(canvas, svg);
  const preview = h('img', { class: 'crop-preview', alt: 'Xem trước' });
  let showPreview = false;

  const draw = () => {
    const shown = scaleCanvas(view, 1400);
    canvas.width = shown.width;
    canvas.height = shown.height;
    canvas.getContext('2d').drawImage(shown, 0, 0);
    svg.setAttribute('viewBox', `0 0 ${canvas.width} ${canvas.height}`);
    drawHandles();
  };
  const drawHandles = () => {
    const W = canvas.width, H = canvas.height;
    const pts = corners.map(([x, y]) => [x * W, y * H]);
    const r = Math.max(W, H) * 0.028;
    svg.innerHTML = `<polygon points="${pts.map((p) => p.join(',')).join(' ')}" fill="rgba(179,38,30,0.12)" stroke="#b3261e" stroke-width="${r * 0.18}"/>` +
      pts.map(([x, y], i) => `<circle data-i="${i}" cx="${x}" cy="${y}" r="${r}" fill="rgba(255,255,255,0.85)" stroke="#b3261e" stroke-width="${r * 0.2}"/>`).join('');
  };

  // Kéo góc bằng ngón tay hoặc chuột
  let dragging = -1;
  const toNorm = (ev) => {
    const rect = svg.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width)), Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height))];
  };
  svg.addEventListener('pointerdown', (ev) => {
    const p = toNorm(ev);
    let best = -1, bd = Infinity;
    corners.forEach(([x, y], i) => {
      const d = Math.hypot(x - p[0], y - p[1]);
      if (d < bd) { bd = d; best = i; }
    });
    if (bd < 0.15) {
      dragging = best;
      svg.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    }
  });
  svg.addEventListener('pointermove', (ev) => {
    if (dragging < 0) return;
    corners[dragging] = toNorm(ev);
    drawHandles();
  });
  const end = () => { if (dragging >= 0) { dragging = -1; if (showPreview) updatePreview(); } };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);

  const rotate = (d) => {
    rotation = (rotation + d + 4) % 4;
    view = rotateCanvas(base, rotation);
    // Xoay luôn các góc cho khớp ảnh mới
    corners = corners.map(([x, y]) => (d > 0 ? [1 - y, x] : [y, 1 - x]));
    corners = d > 0 ? [corners[3], corners[0], corners[1], corners[2]] : [corners[1], corners[2], corners[3], corners[0]];
    draw();
    if (showPreview) updatePreview();
  };

  const current = () => ({ ...page, rotation, corners, filter });
  const updatePreview = async () => {
    const c = await processPage(current());
    preview.src = scaleCanvas(c, 1200).toDataURL('image/jpeg', 0.8);
  };

  const filterSel = h('select', { onchange: (e) => { filter = e.target.value; if (showPreview) updatePreview(); } },
    Object.entries(FILTERS).map(([k, v]) => h('option', { value: k, selected: k === filter }, v)));

  const previewBtn = h('button', { class: 'btn', onclick: async () => {
    showPreview = !showPreview;
    stage.style.display = showPreview ? 'none' : '';
    preview.style.display = showPreview ? '' : 'none';
    previewBtn.textContent = showPreview ? 'Chỉnh góc' : 'Xem kết quả';
    if (showPreview) await updatePreview();
  } }, 'Xem kết quả');
  preview.style.display = 'none';

  const save = async (goNext) => {
    const b = busy('Đang xử lý trang...');
    try {
      const pg = current();
      const c = await processPage(pg);
      pg.processed = await canvasToBlob(c, 'image/jpeg', PAGE_QUALITY);
      pg.thumb = await canvasToBlob(scaleCanvas(c, 360), 'image/jpeg', 0.7);
      pg.updatedAt = Date.now();
      await put('pages', pg);
    } finally { b.done(); }
    const next = all[idx + 1];
    location.hash = goNext && next ? `${prefix}/page/${next.id}` : `${prefix}/${backTab}`;
  };

  mount(h('div', { class: 'page' },
    header(`Trang ${idx + 1}/${all.length}`, {
      back: `${prefix}/${backTab}`,
      actions: [h('button', { class: 'icon-btn danger', 'aria-label': 'Xoá trang', onclick: async () => {
        if (!confirm('Xoá trang này?')) return;
        await del('pages', pageId);
        toast('Đã xoá trang');
        location.hash = `${prefix}/${backTab}`;
      } }, '🗑')],
    }),
    h('main', { class: 'content crop' },
      h('p', { class: 'muted small' }, 'Kéo 4 chấm tròn vào 4 góc tờ giấy. Ứng dụng sẽ nắn thẳng trang.'),
      stage, preview,
      h('div', { class: 'toolbar' },
        h('button', { class: 'btn', onclick: () => rotate(-1) }, '⟲ Xoay'),
        h('button', { class: 'btn', onclick: () => rotate(1) }, 'Xoay ⟳'),
        h('button', { class: 'btn', onclick: () => { corners = detectPaper(view); drawHandles(); if (showPreview) updatePreview(); } }, 'Tự tìm mép'),
        h('button', { class: 'btn', onclick: () => { corners = FULL.map((c) => [...c]); drawHandles(); if (showPreview) updatePreview(); } }, 'Cả ảnh'),
        h('button', { class: 'btn', onclick: () => offerFile(new File([page.original], `anh-goc-trang-${idx + 1}.jpg`, { type: 'image/jpeg' }), { title: 'Ảnh gốc (chưa nắn)' }) }, '⬇ Ảnh gốc'),
      ),
      h('label', { class: 'field inline' }, h('span', {}, 'Bộ lọc'), filterSel),
      h('div', { class: 'sticky-actions' },
        previewBtn,
        h('button', { class: 'btn primary', onclick: () => save(false) }, 'Lưu'),
        all[idx + 1] ? h('button', { class: 'btn primary', onclick: () => save(true) }, 'Lưu & trang sau ›') : null
      )
    )
  ));
  draw();
}
