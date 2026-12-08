import { h, mount, header, fmtDate } from './dom.js';
import { all, deleteProject } from '../db.js';
import { newScan } from './doc.js';

export async function renderHome() {
  // Bản scan (bài trong kỳ kiểm tra cũ thuộc về kỳ đó, không liệt kê)
  const docs = (await all('projects')).filter((p) => !p.sessionId).sort((a, b) => b.updatedAt - a.updatedAt);

  mount(h('div', { class: 'page' },
    header('Scan'),
    h('main', { class: 'content' },
      h('div', { class: 'hero-actions' },
        h('button', { class: 'btn primary big wide', onclick: newScan }, '📷  Scan mới')),
      docs.length
        ? h('ul', { class: 'list' }, docs.map((d) => h('li', { class: 'list-item', onclick: () => (location.hash = `#/p/${d.id}`) },
            h('div', { class: 'li-main' }, h('strong', {}, d.name), h('small', {}, `${d.pageCount || 0} trang · ${fmtDate(d.updatedAt)}`)),
            h('button', { class: 'icon-btn danger', 'aria-label': 'Xoá', onclick: async (e) => {
              e.stopPropagation();
              if (confirm(`Xoá "${d.name}" (${d.pageCount || 0} trang)?`)) { await deleteProject(d.id); renderHome(); }
            } }, '🗑'))))
        : h('p', { class: 'empty' }, 'Bấm "Scan mới", chụp lần lượt từng trang, rồi Tải PDF về hoặc Gửi đi (Zalo, Messenger, email...).'),
      h('p', { class: 'muted small center' }, `Ảnh chỉ lưu trên máy này · Phiên bản ${__BUILD__}`),
    )));
}
