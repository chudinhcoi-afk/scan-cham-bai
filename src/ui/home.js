import { h, mount, header, fmtDate } from './dom.js';
import { all, put, uid, deleteProject, del } from '../db.js';
import { totals, fmt, mergeBatches } from '../grading/parse.js';
import { loadSettings } from './settings.js';

export async function newProject(name, examId = null) {
  const p = { id: uid(), name: name || 'Bài mới', examId, createdAt: Date.now(), updatedAt: Date.now(), batches: [] };
  await put('projects', p);
  return p;
}

export async function renderHome() {
  const [projects, exams, settings] = await Promise.all([all('projects'), all('exams'), loadSettings()]);
  projects.sort((a, b) => b.updatedAt - a.updatedAt);
  exams.sort((a, b) => b.createdAt - a.createdAt);
  const examName = Object.fromEntries(exams.map((e) => [e.id, e.name]));

  const create = async () => {
    const name = prompt('Tên bài (vd: Nguyễn Văn A – 10A1 – KT giữa kỳ):', '');
    if (name === null) return;
    const p = await newProject(name.trim() || `Bài ${projects.length + 1}`);
    location.hash = `#/p/${p.id}/pages`;
  };
  const createExam = async () => {
    const name = prompt('Tên đề (vd: Bài tập tháng 12 – Toán 10):', '');
    if (name === null) return;
    const e = { id: uid(), name: name.trim() || 'Đề mới', text: '', answerKey: '', note: '', pages: [], transcript: '', createdAt: Date.now() };
    await put('exams', e);
    location.hash = `#/e/${e.id}`;
  };

  const projectCard = (p) => {
    const items = mergeBatches(p.batches || []);
    const t = items.length ? totals(items, settings.scale) : null;
    const done = p.batches?.length && p.batches.every((b) => b.status === 'done');
    return h('li', { class: 'list-item', onclick: () => (location.hash = `#/p/${p.id}/${done ? 'review' : 'pages'}`) },
      h('div', { class: 'li-main' },
        h('strong', {}, p.name),
        h('small', {}, [p.examId ? `Đề: ${examName[p.examId] || '(đã xoá)'}` : 'Đề trong bài làm', ' · ', fmtDate(p.updatedAt)])
      ),
      t?.onScale != null ? h('span', { class: 'score-chip' + (done ? '' : ' partial') }, fmt(t.onScale)) : h('span', { class: 'chip' }, p.pageCount ? `${p.pageCount} trang` : 'Mới'),
      h('button', { class: 'icon-btn danger', 'aria-label': 'Xoá', onclick: async (e) => {
        e.stopPropagation();
        if (confirm(`Xoá "${p.name}" cùng toàn bộ trang scan và kết quả chấm?`)) { await deleteProject(p.id); renderHome(); }
      } }, '🗑')
    );
  };

  mount(h('div', { class: 'page' },
    header('Scan & Chấm bài', { actions: [h('button', { class: 'icon-btn', 'aria-label': 'Cài đặt', onclick: () => (location.hash = '#/settings') }, '⚙')] }),
    h('main', { class: 'content' },
      settings.provider === 'mock' ? h('div', { class: 'banner' }, 'Đang ở chế độ chạy thử (kết quả giả lập). Vào ', h('a', { href: '#/settings' }, 'Cài đặt'), ' để chọn AI chấm thật, hoặc dùng "Gửi thủ công" khi chấm.') : null,
      h('div', { class: 'hero-actions' },
        h('button', { class: 'btn primary big', onclick: create }, '📷  Quét bài mới'),
        h('button', { class: 'btn big', onclick: createExam }, '📄  Thêm đề / đáp án')
      ),
      h('section', {},
        h('h2', {}, 'Bài đã quét'),
        projects.length ? h('ul', { class: 'list' }, projects.map(projectCard)) : h('p', { class: 'muted' }, 'Chưa có bài nào. Bấm "Quét bài mới" để bắt đầu.')
      ),
      h('section', {},
        h('h2', {}, 'Kho đề'),
        exams.length
          ? h('ul', { class: 'list' }, exams.map((e) => h('li', { class: 'list-item', onclick: () => (location.hash = `#/e/${e.id}`) },
              h('div', { class: 'li-main' }, h('strong', {}, e.name), h('small', {}, [
                e.pages?.length ? `${e.pages.length} trang ảnh` : '', e.text || e.transcript ? ' · có chữ' : '', e.answerKey ? ' · có đáp án' : '',
              ].join(''))),
              h('button', { class: 'icon-btn danger', onclick: async (ev) => {
                ev.stopPropagation();
                if (confirm(`Xoá đề "${e.name}"?`)) { await del('exams', e.id); renderHome(); }
              } }, '🗑'))))
          : h('p', { class: 'muted' }, 'Đề dùng chung cho cả lớp: thêm một lần, chọn lại cho từng bài. Không bắt buộc nếu học sinh làm ngay trên đề.')
      ),
      h('p', { class: 'muted small' }, 'Dữ liệu và khoá API chỉ lưu trên máy này. Ảnh bài làm chỉ được gửi tới AI mà thầy/cô chọn khi bấm chấm.')
    )
  ));
}
