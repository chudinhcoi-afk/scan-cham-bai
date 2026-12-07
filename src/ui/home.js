import { h, mount, header, fmtDate } from './dom.js';
import { all, put, uid, deleteProject, del } from '../db.js';
import { totals, fmt, mergeBatches } from '../grading/parse.js';
import { loadSettings } from './settings.js';
import { newSession } from './session.js';
import { importMathBank, examSubtitle } from './exam.js';
import { cameraRequest } from './camera.js';

export async function newProject(name, examId = null) {
  const p = { id: uid(), name: name || 'Bài mới', examId, createdAt: Date.now(), updatedAt: Date.now(), batches: [] };
  await put('projects', p);
  return p;
}

export async function renderHome() {
  const [allProjects, exams, settings, sessions] = await Promise.all([all('projects'), all('exams'), loadSettings(), all('sessions')]);
  // Bài của từng em trong kỳ kiểm tra nằm trong kỳ đó, không liệt kê ở đây
  const projects = allProjects.filter((p) => !p.sessionId);
  projects.sort((a, b) => b.updatedAt - a.updatedAt);
  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  const perSession = {};
  for (const p of allProjects) if (p.sessionId) (perSession[p.sessionId] ||= []).push(p);
  exams.sort((a, b) => b.createdAt - a.createdAt);
  const examName = Object.fromEntries(exams.map((e) => [e.id, e.name]));

  const create = async () => {
    const name = prompt('Tên bài (vd: Nguyễn Văn A – 10A1 – KT giữa kỳ):', '');
    if (name === null) return;
    const p = await newProject(name.trim() || `Bài ${projects.length + 1}`);
    location.hash = `#/p/${p.id}/pages`;
  };
  // Scan nhiều trang thành một file: tạo bài, mở camera ngay, tên sửa sau được
  const scan = async () => {
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const p = await newProject(`Scan ${p2(d.getHours())}:${p2(d.getMinutes())} ${p2(d.getDate())}/${p2(d.getMonth() + 1)}`);
    cameraRequest.id = p.id;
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
    header('Chấm bài', { actions: [h('button', { class: 'icon-btn', 'aria-label': 'Cài đặt', onclick: () => (location.hash = '#/settings') }, '⚙')] }),
    h('main', { class: 'content' },
      settings.provider === 'mock' ? h('div', { class: 'banner' }, 'Đang ở chế độ chạy thử (kết quả giả lập). Vào ', h('a', { href: '#/settings' }, 'Cài đặt'), ' để chọn AI chấm thật, hoặc dùng "Gửi thủ công" khi chấm.') : null,
      h('div', { class: 'hero-actions' },
        h('button', { class: 'btn primary big', onclick: newSession }, '📚  Chấm cả lớp'),
        h('button', { class: 'btn big', onclick: create }, '📝  Chấm một bài'),
        h('button', { class: 'btn big wide', onclick: scan }, '📷  Scan liên tục nhiều trang → 1 file PDF')
      ),
      h('section', {},
        h('h2', {}, 'Kỳ kiểm tra'),
        sessions.length ? h('ul', { class: 'list' }, sessions.map((s) => {
          const ps = perSession[s.id] || [];
          const done = ps.filter((p) => (p.batches || []).length && p.batches.every((b) => b.status === 'done')).length;
          return h('li', { class: 'list-item', onclick: () => (location.hash = `#/s/${s.id}/${ps.length ? (done ? 'results' : 'grade') : 'split'}`) },
            h('div', { class: 'li-main' }, h('strong', {}, s.name), h('small', {}, [`${s.pageCount || 0} trang`, `${ps.length} bài`, `${done} đã chấm`, fmtDate(s.updatedAt)].join(' · '))),
            h('span', { class: 'chip' }, '›'));
        })) : h('p', { class: 'muted' }, 'Nạp một file PDF scan bài cả lớp: ứng dụng tách theo từng em (tên, mã đề), chấm theo đúng mã đề, xuất PDF cả lớp và bảng điểm.')
      ),
      h('section', {},
        h('h2', {}, 'Bài lẻ'),
        projects.length ? h('ul', { class: 'list' }, projects.map(projectCard)) : h('p', { class: 'muted' }, 'Chưa có bài nào. Bấm "Chấm một bài" để chụp và chấm riêng một bài.')
      ),
      h('section', {},
        h('div', { class: 'row space' }, h('h2', {}, 'Kho đề'), h('div', { class: 'row' },
          h('button', { class: 'btn small', onclick: async () => { const e = await importMathBank(); if (e) location.hash = `#/e/${e.id}`; } }, 'Nạp MathBank'),
          h('button', { class: 'btn small', onclick: createExam }, '+ Đề'))),
        exams.length
          ? h('ul', { class: 'list' }, exams.map((e) => h('li', { class: 'list-item', onclick: () => (location.hash = `#/e/${e.id}`) },
              h('div', { class: 'li-main' }, h('strong', {}, e.name), h('small', {}, examSubtitle(e))),
              h('button', { class: 'icon-btn danger', onclick: async (ev) => {
                ev.stopPropagation();
                if (confirm(`Xoá đề "${e.name}"?`)) { await del('exams', e.id); renderHome(); }
              } }, '🗑'))))
          : h('p', { class: 'muted' }, 'Đề dùng chung cho cả lớp, có thể nhiều mã đề: dán chữ / chụp / PDF đề kèm đáp án, hoặc nạp file MathBank. Học sinh làm trên giấy riêng thì bắt buộc có đề.')
      ),
      h('p', { class: 'muted small' }, 'Dữ liệu và khoá API chỉ lưu trên máy này. Ảnh bài làm chỉ được gửi tới AI mà thầy/cô chọn khi bấm chấm.'),
      h('p', { class: 'muted small center' }, `Phiên bản ${__BUILD__}`)
    )
  ));
}
