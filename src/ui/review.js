// Tab Kết quả: giáo viên duyệt lại (AI đọc chữ viết tay có thể nhầm), sửa điểm, lời phê,
// đặt lại vị trí dấu, rồi xuất PDF đã chấm.
import { h, toast, busy, append } from './dom.js';
import { put, get, pagesOf } from '../db.js';
import { blobToCanvas, scaleCanvas } from '../scan/image.js';
import { mergeBatches, totals, fmt } from '../grading/parse.js';
import { VERDICTS } from '../grading/prompt.js';
import { renderGradedPage, renderSummaryPages } from '../render/annotate.js';
import { canvasesToPdf, download, offerFile, safeFileName } from '../render/pdf.js';
import { loadSettings } from './settings.js';

const FILTERS = {
  all: 'Tất cả',
  review: 'Cần xem lại',
  wrong: 'Sai / một phần',
};

export async function renderReview(project, body) {
  const settings = await loadSettings();
  const pages = await pagesOf(project.id);
  const done = (project.batches || []).filter((b) => b.status === 'done');
  if (!done.length) {
    append(body, h('p', { class: 'empty' }, 'Chưa có kết quả. Sang bước 3 để chấm.'));
    return;
  }
  const exam = project.examId ? await get('exams', project.examId) : null;
  const pending = project.batches.length - done.length;
  const pageIndex = new Map(pages.map((p, i) => [p.id, i]));
  const baseCache = new Map();
  const baseOf = async (pg) => {
    if (!baseCache.has(pg.id)) baseCache.set(pg.id, await blobToCanvas(pg.processed || pg.original, 1800));
    return baseCache.get(pg.id);
  };

  let items = mergeBatches(project.batches);
  let filter = 'all';
  let cur = 0;
  let focusId = null;
  let placing = null; // mục đang chờ chạm để đặt vị trí
  let placingKind = 'box'; // 'box': dấu chấm, 'error': vòng khoanh chỗ sai

  const save = async () => {
    project.updatedAt = Date.now();
    await put('projects', project);
  };
  const itemsOnPage = (pg) => items.filter((it) => it.pageId === pg.id);

  // ----- tổng điểm -----
  const scoreBox = h('div', { class: 'score-box' });
  const drawScore = () => {
    const t = totals(items, settings.scale);
    scoreBox.replaceChildren(
      h('div', { class: 'score-big' }, t.onScale != null ? fmt(t.onScale) : '?', h('small', {}, ` / ${settings.scale}`)),
      h('div', { class: 'score-meta' },
        h('div', {}, `${t.count} câu · ${fmt(t.points)}${t.max ? ' / ' + fmt(t.max) : ''} điểm thô`),
        h('div', {}, Object.entries(VERDICTS).map(([k, v]) => {
          const n = items.filter((it) => it.verdict === k).length;
          return n ? `${v}: ${n}` : null;
        }).filter(Boolean).join(' · ')),
        t.review ? h('div', { class: 'warn' }, `⚠ ${t.review} câu cần xem lại`) : null,
        t.unknownMax && t.unknownMax < t.count ? h('div', { class: 'warn' }, `${t.unknownMax} câu chưa có điểm tối đa — nhập để tính tổng đúng`) : null,
        pending ? h('div', { class: 'warn' }, `Còn ${pending} lô chưa chấm`) : null
      )
    );
  };

  // ----- trang có dấu -----
  const pageImg = h('canvas', { class: 'graded-canvas' });
  const pageNav = h('div', { class: 'row space' });
  const drawPage = async () => {
    const pg = pages[cur];
    if (!pg) return;
    const base = await baseOf(pg);
    const t = totals(items, settings.scale);
    const c = renderGradedPage(base, itemsOnPage(pg), {
      pageNum: cur + 1, focusId, scale: settings.scale,
      scoreBig: cur === 0 && t.onScale != null ? fmt(t.onScale) : null,
    });
    const shown = scaleCanvas(c, 1400);
    pageImg.width = shown.width;
    pageImg.height = shown.height;
    pageImg.getContext('2d').drawImage(shown, 0, 0);
    pageImg.dataset.baseW = base.width;
    pageImg.dataset.fullW = c.width;
    pageNav.replaceChildren(
      h('button', { class: 'btn', disabled: cur === 0, onclick: () => { cur--; focusId = null; drawPage(); } }, '‹ Trước'),
      h('span', {}, `Trang ${cur + 1}/${pages.length}`),
      h('button', { class: 'btn', disabled: cur >= pages.length - 1, onclick: () => { cur++; focusId = null; drawPage(); } }, 'Sau ›')
    );
  };
  const placeHint = h('div', { class: 'banner', style: { display: 'none' } });
  pageImg.addEventListener('click', async (ev) => {
    const rect = pageImg.getBoundingClientRect();
    const fx = ((ev.clientX - rect.left) / rect.width) * (pageImg.dataset.fullW / pageImg.dataset.baseW);
    const fy = (ev.clientY - rect.top) / rect.height;
    if (fx > 1) return; // chạm vào lề
    const X = fx * 1000, Y = fy * 1000;
    if (placing) {
      const it = placing;
      if (placingKind === 'error') {
        // Chạm vào giữa chỗ sai -> khoanh vòng quanh điểm chạm
        const hgt = it.errorBox ? it.errorBox[2] - it.errorBox[0] : 45, wid = it.errorBox ? it.errorBox[3] - it.errorBox[1] : 160;
        it.errorBox = [Math.max(0, Y - hgt / 2), Math.max(0, X - wid / 2), Math.min(1000, Y + hgt / 2), Math.min(1000, X + wid / 2)];
      } else {
        const hgt = it.box ? it.box[2] - it.box[0] : 80, wid = it.box ? it.box[3] - it.box[1] : 300;
        it.box = [Math.max(0, Y - hgt / 2), Math.max(0, X - wid), Math.min(1000, Y + hgt / 2), Math.min(1000, X)];
      }
      it.pageId = pages[cur].id;
      it.page = cur + 1;
      it.edited = true;
      placing = null;
      placeHint.style.display = 'none';
      await save();
      focusId = it.id;
      drawPage(); drawList();
      return;
    }
    // Chạm gần dấu nào thì mở câu đó trong danh sách
    let best = null, bd = Infinity;
    for (const it of itemsOnPage(pages[cur])) {
      if (!it.box) continue;
      const cx = it.box[3], cy = (it.box[0] + it.box[2]) / 2;
      const d = Math.hypot(cx - X, (cy - Y) * 1.4);
      if (d < bd) { bd = d; best = it; }
    }
    if (best && bd < 160) {
      focusId = best.id;
      drawPage();
      if (!document.getElementById('it-' + best.id) && filter !== 'all') { filter = 'all'; drawFilter(); drawList(); }
      const el = document.getElementById('it-' + best.id);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.classList.add('flash');
      setTimeout(() => el?.classList.remove('flash'), 1200);
    }
  });

  // ----- danh sách câu để sửa -----
  const list = h('div', { class: 'item-list' });
  const filterBar = h('div', { class: 'chips' });
  const drawFilter = () => filterBar.replaceChildren(...Object.entries(FILTERS).map(([k, v]) =>
    h('button', { class: 'chip-btn' + (filter === k ? ' active' : ''), onclick: () => { filter = k; drawFilter(); drawList(); } }, v)));

  const changed = async (it, redrawList = false) => {
    it.edited = true;
    await save();
    drawScore();
    if ((pageIndex.get(it.pageId) ?? -1) === cur) drawPage();
    if (redrawList) drawList();
  };

  const row = (it) => {
    const pts = h('input', { type: 'number', step: '0.05', min: 0, value: it.points, class: 'num', onchange: (e) => { it.points = Math.max(0, Number(e.target.value) || 0); changed(it); } });
    const verdict = h('select', { onchange: (e) => {
      it.verdict = e.target.value;
      if (it.max > 0) {
        if (it.verdict === 'dung') it.points = it.max;
        if (['sai', 'bo_trong', 'khong_doc_duoc'].includes(it.verdict)) it.points = 0;
      }
      pts.value = it.points;
      changed(it);
    } }, Object.entries(VERDICTS).map(([k, v]) => h('option', { value: k, selected: it.verdict === k }, v)));
    const max = h('input', { type: 'number', step: '0.05', min: 0, value: it.max || '', placeholder: '?', class: 'num', onchange: (e) => { it.max = Math.max(0, Number(e.target.value) || 0); changed(it); } });
    const comment = h('textarea', { rows: 2, placeholder: 'Lời phê', onchange: (e) => { it.comment = e.target.value.trim(); changed(it); } });
    comment.value = it.comment;
    const fix = h('textarea', { rows: 2, class: 'fix', placeholder: 'Cách sửa (viết lại bước đúng)', onchange: (e) => { it.fix = e.target.value.trim(); changed(it); } });
    fix.value = it.fix || '';
    const pIdx = pageIndex.get(it.pageId) ?? 0;
    return h('div', { class: 'item' + (it.needsReview ? ' review' : '') + ' v-' + it.verdict, id: 'it-' + it.id },
      h('div', { class: 'row space' },
        h('strong', {}, `Câu ${it.q}`),
        h('button', { class: 'link', onclick: () => { cur = pIdx; focusId = it.id; drawPage(); pageImg.scrollIntoView({ behavior: 'smooth' }); } }, `Trang ${pIdx + 1}${it.box ? '' : ' (chưa có vị trí)'}`)
      ),
      h('div', { class: 'row wrap' }, verdict, h('span', { class: 'pts' }, pts, ' / ', max)),
      it.studentAnswer || it.correctAnswer ? h('div', { class: 'small muted' }, it.studentAnswer ? `HS: ${it.studentAnswer}` : '', it.studentAnswer && it.correctAnswer ? '  ·  ' : '', it.correctAnswer ? `Đáp án: ${it.correctAnswer}` : '') : null,
      it.errorText ? h('div', { class: 'small err-text' }, `Chỗ sai: ${it.errorText}`) : null,
      comment,
      it.verdict !== 'dung' || it.fix ? fix : null,
      h('div', { class: 'row wrap' },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: it.needsReview, onchange: (e) => { it.needsReview = e.target.checked; changed(it, true); } }), ' Cần xem lại'),
        h('button', { class: 'btn small', onclick: () => {
          placing = it;
          placingKind = 'box';
          cur = pIdx;
          drawPage();
          placeHint.textContent = `Chạm lên trang vào mép phải phần bài làm của Câu ${it.q} để đặt dấu.`;
          placeHint.style.display = '';
          pageImg.scrollIntoView({ behavior: 'smooth' });
        } }, '📍 Đặt dấu'),
        it.verdict !== 'dung' ? h('button', { class: 'btn small', onclick: () => {
          placing = it;
          placingKind = 'error';
          cur = pIdx;
          drawPage();
          placeHint.textContent = `Chạm vào chỗ bắt đầu sai của Câu ${it.q} để khoanh tròn.`;
          placeHint.style.display = '';
          pageImg.scrollIntoView({ behavior: 'smooth' });
        } }, it.errorBox ? '⭕ Khoanh lại' : '⭕ Khoanh chỗ sai') : null,
        it.errorBox ? h('button', { class: 'btn small', onclick: async () => { it.errorBox = null; await changed(it, true); } }, 'Bỏ khoanh') : null,
        h('button', { class: 'btn small danger', onclick: async () => {
          if (!confirm(`Xoá Câu ${it.q}?`)) return;
          for (const b of project.batches) b.items = b.items.filter((x) => x !== it);
          items = mergeBatches(project.batches);
          await save();
          drawScore(); drawPage(); drawList();
        } }, 'Xoá')
      )
    );
  };

  const drawList = () => {
    const shown = items.filter((it) => filter === 'all' || (filter === 'review' ? it.needsReview : ['sai', 'mot_phan', 'khong_doc_duoc'].includes(it.verdict)));
    list.replaceChildren(...(shown.length ? shown.map(row) : [h('p', { class: 'muted' }, 'Không có câu nào.')]));
  };

  const addItem = async () => {
    const q = prompt('Số câu (vd 12, 3b, II.2):', '');
    if (!q) return;
    const pg = pages[cur];
    const b = project.batches.find((x) => x.pageIds.includes(pg.id)) || project.batches[0];
    const it = {
      id: 'm' + Date.now().toString(36), q: q.trim(), page: cur + 1, pageId: pg.id, box: null, errorBox: null,
      verdict: 'sai', points: 0, max: 0, studentAnswer: '', correctAnswer: '', comment: '', fix: '', errorText: '', needsReview: false, continues: false, batch: b.id ?? b.index, edited: true,
    };
    b.items.push(it);
    if (b.status !== 'done') b.status = 'done';
    items = mergeBatches(project.batches);
    await save();
    drawScore(); drawList();
    placing = it;
    placingKind = 'box';
    placeHint.textContent = `Chạm lên trang để đặt dấu cho Câu ${it.q}.`;
    placeHint.style.display = '';
    pageImg.scrollIntoView({ behavior: 'smooth' });
  };

  // ----- xuất file -----
  const buildPdf = async (b) => {
    const t = totals(items, settings.scale);
    const canvases = [];
    for (let i = 0; i < pages.length; i++) {
      b.set(`Vẽ trang ${i + 1}/${pages.length}...`);
      const base = await blobToCanvas(pages[i].processed || pages[i].original, 2000);
      canvases.push(renderGradedPage(base, itemsOnPage(pages[i]), {
        pageNum: i + 1, scale: settings.scale,
        scoreBig: i === 0 && t.onScale != null ? fmt(t.onScale) : null,
        totalLine: i === 0 ? `${t.count} câu${t.review ? ` · ${t.review} câu GV cần xem lại` : ''}` : null,
      }));
    }
    b.set('Tạo bảng điểm...');
    const summary = project.batches.map((x) => x.summary).filter(Boolean).join(' ');
    canvases.push(...renderSummaryPages(items, t, {
      student: project.name, exam: exam?.name, summary,
      date: new Date().toLocaleDateString('vi-VN'),
    }));
    b.set('Ghép PDF...');
    const blob = canvasesToPdf(canvases, { title: project.name + ' - đã chấm' });
    return new File([blob], safeFileName(project.name) + ' - da cham.pdf', { type: 'application/pdf' });
  };

  const exportPdf = async () => {
    const b = busy('Đang tạo file đã chấm...');
    try {
      const f = await buildPdf(b);
      b.done();
      offerFile(f, { title: 'PDF đã chấm' });
    } catch (e) {
      toast('Lỗi xuất file: ' + e.message, 'error');
    } finally { b.done(); }
  };

  const exportCsv = () => {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Câu', 'Trang', 'Kết quả', 'Điểm', 'Tối đa', 'HS trả lời', 'Đáp án', 'Chỗ sai', 'Cách sửa', 'Nhận xét', 'Cần xem lại'];
    const lines = [head.map(esc).join(',')].concat(items.map((it) => [
      it.q, (pageIndex.get(it.pageId) ?? 0) + 1, VERDICTS[it.verdict], it.points, it.max || '', it.studentAnswer, it.correctAnswer, it.errorText, it.fix, it.comment, it.needsReview ? 'x' : '',
    ].map(esc).join(',')));
    const t = totals(items, settings.scale);
    lines.push('', [esc('Tổng'), '', '', t.points, t.max || '', '', '', '', '', esc(t.onScale != null ? `Quy về thang ${t.scale}: ${t.onScale}` : ''), ''].join(','));
    download(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }), safeFileName(project.name) + ' - diem.csv');
  };

  append(body, 
    scoreBox,
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn primary', onclick: exportPdf }, '📄 Xuất PDF đã chấm'),
      h('button', { class: 'btn', onclick: exportCsv }, 'Bảng điểm CSV')
    ),
    h('p', { class: 'muted small' }, 'AI có thể đọc nhầm chữ viết tay: hãy lướt các câu "Cần xem lại" trước khi gửi. Chạm vào dấu trên trang để tới câu đó.'),
    placeHint,
    pageNav,
    h('div', { class: 'graded-wrap' }, pageImg),
    h('div', { class: 'row space' }, h('h2', {}, 'Từng câu'), h('button', { class: 'btn small', onclick: addItem }, '+ Thêm câu')),
    filterBar,
    list
  );
  drawScore();
  drawFilter();
  drawList();
  await drawPage();
}
