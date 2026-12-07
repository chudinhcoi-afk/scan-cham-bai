// Màn hình một bài: các tab Trang / Đề / Chấm. (Tab Kết quả ở review.js)
import { h, mount, header, toast, busy, pickFiles, copyText, modal, append } from './dom.js';
import { get, put, all, uid, pagesOf, del } from '../db.js';
import { blobToCanvas, detectPaper, processPage, canvasToBlob, scaleCanvas } from '../scan/image.js';
import { pdfToImageBlobs } from '../scan/pdfimport.js';
import { loadSettings, aiConfig } from './settings.js';
import { planBatches, runGrading, transcribeExam, examText, preparePageImage, prepareExamImage, itemsFromResponse, MAX_EXAM_IMAGES_PER_BATCH } from '../grading/runner.js';
import { manualPrompt } from '../grading/prompt.js';
import { extractJson } from '../grading/parse.js';
import { canvasesToPdf, download, offerFile, safeFileName } from '../render/pdf.js';
import { PROVIDERS } from '../grading/providers.js';
import { renderReview } from './review.js';

const TABS = [
  ['pages', '1. Trang'],
  ['exam', '2. Đề'],
  ['grade', '3. Chấm'],
  ['review', '4. Kết quả'],
];

let running = null; // { projectId, controller }
const logs = {}; // nhật ký chấm theo bài, giữ khi vẽ lại màn hình

export async function renderProject(id, tab = 'pages') {
  const project = await get('projects', id);
  if (!project) { location.hash = '#/'; return; }
  const rename = async () => {
    const n = prompt('Đổi tên bài:', project.name);
    if (n && n.trim()) { project.name = n.trim(); await put('projects', project); renderProject(id, tab); }
  };
  const body = h('main', { class: 'content' });
  mount(h('div', { class: 'page' },
    header(project.name, { back: '#/', actions: [h('button', { class: 'icon-btn', 'aria-label': 'Đổi tên', onclick: rename }, '✎')] }),
    h('nav', { class: 'tabs' }, TABS.map(([k, label]) => h('a', { href: `#/p/${id}/${k}`, class: k === tab ? 'active' : '' }, label))),
    body
  ));
  if (tab === 'pages') return pagesTab(project, body);
  if (tab === 'exam') return examTab(project, body);
  if (tab === 'grade') return gradeTab(project, body);
  if (tab === 'review') return renderReview(project, body);
}

// ---------------- Tab Trang ----------------
export async function addFilesToProject(project, files, onProgress) {
  let pages = await pagesOf(project.id);
  let order = pages.length ? pages[pages.length - 1].order + 1 : 0;
  let added = 0;
  for (const f of files) {
    const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
    const sources = isPdf
      ? (await pdfToImageBlobs(f, { onProgress: (i, n) => onProgress?.(`Đọc PDF trang ${i}/${n}`) })).map((b) => ({ blob: b, fromPdf: true }))
      : [{ blob: f, fromPdf: false }];
    for (const s of sources) {
      onProgress?.(`Xử lý trang ${added + 1}...`);
      const c = await blobToCanvas(s.blob);
      const original = await canvasToBlob(c, 'image/jpeg', 0.9);
      const pg = {
        id: uid(), projectId: project.id, order: order++,
        original, rotation: 0,
        corners: s.fromPdf ? [[0, 0], [1, 0], [1, 1], [0, 1]] : detectPaper(c),
        filter: s.fromPdf ? 'color' : 'magic',
        createdAt: Date.now(),
      };
      const pc = await processPage(pg);
      pg.processed = await canvasToBlob(pc, 'image/jpeg', 0.88);
      pg.thumb = await canvasToBlob(scaleCanvas(pc, 360), 'image/jpeg', 0.7);
      pg.updatedAt = Date.now();
      await put('pages', pg);
      added++;
    }
  }
  project.pageCount = (await pagesOf(project.id)).length;
  project.updatedAt = Date.now();
  await put('projects', project);
  return added;
}

async function pagesTab(project, body) {
  const pages = await pagesOf(project.id);
  const add = async (opts) => {
    const files = await pickFiles(opts);
    if (!files.length) return;
    const b = busy('Đang xử lý ảnh...');
    try {
      const n = await addFilesToProject(project, files, (m) => b.set(m));
      toast(`Đã thêm ${n} trang`);
    } catch (e) {
      toast('Lỗi: ' + e.message, 'error');
    } finally { b.done(); }
    renderProject(project.id, 'pages');
  };
  const move = async (i, d) => {
    const j = i + d;
    if (j < 0 || j >= pages.length) return;
    [pages[i].order, pages[j].order] = [pages[j].order, pages[i].order];
    await put('pages', pages[i]);
    await put('pages', pages[j]);
    renderProject(project.id, 'pages');
  };

  const grid = h('div', { class: 'thumb-grid' }, pages.map((p, i) => {
    const url = URL.createObjectURL(p.thumb || p.processed || p.original);
    return h('div', { class: 'thumb' },
      h('img', { src: url, alt: `Trang ${i + 1}`, onclick: () => (location.hash = `#/p/${project.id}/page/${p.id}`) }),
      h('div', { class: 'thumb-bar' },
        h('button', { class: 'mini', onclick: () => move(i, -1), disabled: i === 0 }, '‹'),
        h('span', {}, `Trang ${i + 1}`),
        h('button', { class: 'mini', onclick: () => move(i, 1), disabled: i === pages.length - 1 }, '›'))
    );
  }));

  append(body, 
    h('div', { class: 'hero-actions' },
      h('button', { class: 'btn primary big', onclick: () => add({ accept: 'image/*', multiple: false, capture: 'environment' }) }, '📷  Chụp trang'),
      h('button', { class: 'btn big', onclick: () => add({ accept: 'image/*,application/pdf', multiple: true }) }, '🖼  Chọn ảnh / PDF')
    ),
    h('p', { class: 'muted small' }, 'Mỗi lần chụp một trang, theo đúng thứ tự. Đặt giấy trên nền tối, đủ sáng, chụp thẳng. Bấm vào trang để chỉnh góc, xoay, bộ lọc. Đã có PDF scan từ app khác thì chọn file PDF.'),
    pages.length ? grid : h('p', { class: 'empty' }, 'Chưa có trang nào.'),
    pages.length ? h('div', { class: 'sticky-actions' },
      h('button', { class: 'btn', onclick: async () => {
        const b = busy('Đang tạo PDF...');
        try {
          const cs = [];
          for (const p of pages) cs.push(await blobToCanvas(p.processed || p.original));
          const f = new File([canvasesToPdf(cs)], safeFileName(project.name) + ' - scan.pdf', { type: 'application/pdf' });
          b.done();
          offerFile(f, { title: 'PDF scan' });
        } finally { b.done(); }
      } }, 'PDF scan'),
      h('button', { class: 'btn primary', onclick: () => (location.hash = `#/p/${project.id}/exam`) }, 'Tiếp: chọn đề ›')
    ) : null
  );
}

// ---------------- Tab Đề ----------------
async function examTab(project, body) {
  const exams = (await all('exams')).sort((a, b) => b.createdAt - a.createdAt);
  const choose = async (examId) => {
    project.examId = examId;
    project.updatedAt = Date.now();
    await put('projects', project);
    renderProject(project.id, 'exam');
  };
  const note = h('textarea', { rows: 3, placeholder: 'Vd: Bài này chỉ làm phần Tự luận. Câu 5 đề sai nên cho điểm cả lớp.' });
  note.value = project.note || '';
  note.addEventListener('change', async () => { project.note = note.value; await put('projects', project); toast('Đã lưu ghi chú'); });

  const option = (id, title, sub) => h('label', { class: 'radio-card' + (project.examId === id ? ' checked' : '') },
    h('input', { type: 'radio', name: 'exam', checked: project.examId === id, onchange: () => choose(id) }),
    h('div', {}, h('strong', {}, title), sub ? h('small', {}, sub) : null));

  append(body, 
    h('p', { class: 'muted' }, 'Học sinh làm ngay trên đề thì không cần đề riêng. Đề dài (bài tập tháng hàng trăm câu) nên thêm vào Kho đề một lần, kèm đáp án nếu có, rồi chọn lại cho cả lớp.'),
    h('div', { class: 'radio-list' },
      option(null, 'Không có đề riêng', 'Đề nằm trên bài làm, AI tự đọc đề và tự giải'),
      exams.map((e) => option(e.id, e.name, [e.pages?.length ? `${e.pages.length} trang ảnh` : '', e.text || e.transcript ? 'có chữ' : '', e.answerKey ? 'có đáp án' : ''].filter(Boolean).join(' · ')))
    ),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: async () => {
        const name = prompt('Tên đề:', '');
        if (name === null) return;
        const e = { id: uid(), name: name.trim() || 'Đề mới', text: '', answerKey: '', note: '', pages: [], transcript: '', createdAt: Date.now() };
        await put('exams', e);
        project.examId = e.id;
        await put('projects', project);
        location.hash = `#/e/${e.id}?back=${encodeURIComponent(`#/p/${project.id}/exam`)}`;
      } }, '+ Đề mới'),
      project.examId ? h('button', { class: 'btn', onclick: () => (location.hash = `#/e/${project.examId}?back=${encodeURIComponent(`#/p/${project.id}/exam`)}`) }, 'Sửa đề đang chọn') : null
    ),
    h('label', { class: 'field' }, h('span', {}, 'Ghi chú riêng cho bài này (gửi kèm cho AI)'), note),
    h('div', { class: 'sticky-actions' }, h('button', { class: 'btn primary', onclick: () => (location.hash = `#/p/${project.id}/grade`) }, 'Tiếp: chấm bài ›'))
  );
}

// ---------------- Tab Chấm ----------------
function batchesMatch(batches, pages) {
  const ids = batches.flatMap((b) => b.pageIds);
  return ids.length === pages.length && ids.every((id, i) => id === pages[i].id);
}

function replan(project, pages, size) {
  const fresh = planBatches(pages, size);
  // Giữ kết quả các lô không đổi
  for (const b of fresh) {
    const old = (project.batches || []).find((o) => o.status === 'done' && o.pageIds.join() === b.pageIds.join());
    if (old) Object.assign(b, { status: 'done', items: old.items, summary: old.summary, error: old.error });
  }
  project.batches = fresh;
}

async function projectExam(project) {
  const exam = project.examId ? await get('exams', project.examId) : null;
  if (!exam && !project.note) return null;
  return { ...(exam || {}), note: project.note || '' };
}

async function gradeTab(project, body) {
  const settings = await loadSettings();
  const pages = await pagesOf(project.id);
  if (!pages.length) {
    append(body, h('p', { class: 'empty' }, 'Chưa có trang nào. Quay lại bước 1 để quét bài.'));
    return;
  }
  if (!project.batches?.length || !batchesMatch(project.batches, pages)) {
    if (project.batches?.length) toast('Các trang đã thay đổi — đã chia lô lại, giữ kết quả các lô không đổi.');
    replan(project, pages, settings.batchSize);
    await put('projects', project);
  }
  const mode = project.mode || (settings.provider === 'mock' ? 'api' : 'api');
  const setMode = async (m) => { project.mode = m; await put('projects', project); renderProject(project.id, 'grade'); };

  append(body, 
    h('div', { class: 'segmented' },
      h('button', { class: mode === 'api' ? 'active' : '', onclick: () => setMode('api') }, 'Chấm tự động (API)'),
      h('button', { class: mode === 'manual' ? 'active' : '', onclick: () => setMode('manual') }, 'Gửi thủ công cho AI bất kỳ')
    )
  );
  if (mode === 'api') return apiMode(project, pages, settings, body);
  return manualMode(project, pages, settings, body);
}

const STATUS = { pending: 'Chờ', running: 'Đang chấm…', done: 'Xong', error: 'Lỗi' };

function batchList(project) {
  return h('ul', { class: 'batch-list' }, project.batches.map((b) => h('li', { class: 'batch ' + b.status },
    h('span', {}, `Lô ${b.index + 1}: trang ${b.pageNums[0]}${b.pageNums.length > 1 ? '–' + b.pageNums[b.pageNums.length - 1] : ''}`),
    h('span', { class: 'status' }, STATUS[b.status] + (b.status === 'done' ? ` · ${b.items.length} câu` : '')),
    b.error ? h('small', { class: 'err' }, b.error) : null
  )));
}

async function apiMode(project, pages, settings, body) {
  const cfg = aiConfig(settings);
  const listBox = h('div', { id: 'batch-box' }, batchList(project));
  const log = h('div', { class: 'log', id: 'grade-log' });
  const history = (logs[project.id] ||= []);
  for (const m of history) log.append(h('div', {}, m));
  const addLog = (m) => {
    const line = `${new Date().toLocaleTimeString('vi-VN')}  ${m}`;
    history.unshift(line);
    if (history.length > 200) history.pop();
    document.getElementById('grade-log')?.prepend(h('div', {}, line));
  };
  const isRunning = running?.projectId === project.id;
  const doneCount = project.batches.filter((b) => b.status === 'done').length;
  const errCount = project.batches.filter((b) => b.status === 'error').length;

  const start = async (resetAll) => {
    if (running) { toast('Đang chấm một bài khác, đợi xong đã'); return; }
    if (resetAll) {
      if (!confirm('Chấm lại toàn bộ? Kết quả và chỉnh sửa hiện tại sẽ bị thay.')) return;
      project.batches = planBatches(pages, settings.batchSize);
    }
    for (const b of project.batches) if (b.status === 'error') b.status = 'pending';
    const controller = new AbortController();
    running = { projectId: project.id, controller };
    await put('projects', project);
    renderProject(project.id, 'grade');
    const save = async (batches) => {
      project.batches = batches;
      project.updatedAt = Date.now();
      await put('projects', project);
      document.getElementById('batch-box')?.replaceChildren(batchList(project));
    };
    try {
      let exam = await projectExam(project);
      if (exam?.pages?.length && !examText(exam) && exam.pages.length > MAX_EXAM_IMAGES_PER_BATCH) {
        addLog(`Đề có ${exam.pages.length} trang ảnh — chép đề thành chữ một lần để dùng cho mọi lô...`);
        const t = await transcribeExam(exam, cfg, controller.signal);
        const stored = await get('exams', project.examId);
        stored.transcript = t;
        await put('exams', stored);
        exam = { ...exam, transcript: t };
        addLog('Đã chép đề (xem/sửa trong Kho đề).');
      }
      addLog(`Bắt đầu chấm bằng ${PROVIDERS[cfg.provider].label}${cfg.model && cfg.provider !== 'mock' ? ' · ' + cfg.model : ''}`);
      await runGrading({ batches: project.batches, pages, exam, settings, cfg, onUpdate: save, onLog: addLog, signal: controller.signal });
      const err = project.batches.filter((b) => b.status === 'error').length;
      if (controller.signal.aborted) addLog('Đã dừng. Bấm "Chấm tiếp" để tiếp tục.');
      else if (err) addLog(`Xong, còn ${err} lô lỗi. Bấm nút "Chấm lại lô lỗi" để thử lại.`);
      else { addLog('Đã chấm xong tất cả.'); toast('Chấm xong! Xem kết quả.'); }
    } catch (e) {
      addLog('Lỗi: ' + e.message);
      toast(e.message, 'error');
    } finally {
      running = null;
      if (location.hash.startsWith(`#/p/${project.id}/grade`)) {
        const allDone = project.batches.every((b) => b.status === 'done');
        if (allDone) location.hash = `#/p/${project.id}/review`;
        else renderProject(project.id, 'grade');
      }
    }
  };

  const ready = cfg.provider === 'mock' || cfg.apiKey;
  append(body, 
    h('p', { class: 'muted small' }, `${pages.length} trang · ${project.batches.length} lần gửi (${settings.batchSize} trang/lần) · AI: ${PROVIDERS[cfg.provider]?.label}${cfg.provider === 'mock' ? '' : ' · ' + (cfg.model || 'chưa nhập model')}. `, h('a', { href: '#/settings' }, 'Đổi')),
    !ready ? h('div', { class: 'banner' }, 'Chưa có khoá API. Vào ', h('a', { href: '#/settings' }, 'Cài đặt'), ' để nhập, hoặc chọn "Gửi thủ công".') : null,
    listBox,
    h('div', { class: 'sticky-actions' },
      isRunning
        ? h('button', { class: 'btn danger', onclick: () => running?.controller.abort() }, 'Dừng')
        : h('button', { class: 'btn primary', disabled: !ready || (doneCount === project.batches.length), onclick: () => start(false) }, errCount ? `Chấm lại ${errCount} lô lỗi` : doneCount === 0 ? 'Bắt đầu chấm' : doneCount === project.batches.length ? 'Đã xong' : 'Chấm tiếp'),
      !isRunning && doneCount > 0 ? h('button', { class: 'btn', onclick: () => start(true) }, 'Chấm lại hết') : null,
      doneCount > 0 ? h('button', { class: 'btn', onclick: () => (location.hash = `#/p/${project.id}/review`) }, 'Xem kết quả ›') : null
    ),
    log
  );
}

// ---------------- Chế độ thủ công ----------------
// Dùng được với MỌI AI có ô chat nhận file (ChatGPT, Gemini, Claude, Copilot, Grok, DeepSeek...):
// 1) tải/chia sẻ PDF lô  2) dán prompt  3) dán JSON AI trả về vào đây.
async function manualMode(project, pages, settings, body) {
  const exam = await projectExam(project);
  const byId = new Map(pages.map((p) => [p.id, p]));
  const text = examText(exam);
  const examImgs = !text && exam?.pages?.length ? exam.pages : [];

  const ctxFor = (b) => ({
    batch: b.index + 1, totalBatches: project.batches.length, pageNums: b.pageNums, totalPages: pages.length,
    exam: exam ? { ...exam, text } : null, examImagesCount: examImgs.length,
  });

  const makePdf = async (b) => {
    const cs = [];
    let k = 1;
    for (const eb of examImgs) cs.push((await prepareExamImage(eb, k++)).canvas);
    for (let i = 0; i < b.pageIds.length; i++) cs.push((await preparePageImage(byId.get(b.pageIds[i]), b.pageNums[i])).canvas);
    return new File([canvasesToPdf(cs, { quality: 0.8 })], safeFileName(`${project.name} - lo ${b.index + 1}.pdf`), { type: 'application/pdf' });
  };

  const card = (b) => {
    const ta = h('textarea', { rows: 4, placeholder: 'Dán toàn bộ câu trả lời JSON của AI vào đây...' });
    const promptText = manualPrompt(settings, ctxFor(b));
    return h('section', { class: 'card batch-card ' + b.status },
      h('div', { class: 'row space' },
        h('strong', {}, `Lô ${b.index + 1}/${project.batches.length}: trang ${b.pageNums.join(', ')}`),
        h('span', { class: 'status' }, b.status === 'done' ? `✓ ${b.items.length} câu` : STATUS[b.status])),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn', onclick: async () => {
          const bz = busy('Đang tạo PDF...');
          try {
            const f = await makePdf(b);
            bz.done();
            offerFile(f, { title: `PDF lô ${b.index + 1}`, hint: 'Chia sẻ sang app AI (ChatGPT, Gemini, Claude...), rồi quay lại bấm "Chép prompt".' });
          } finally { bz.done(); }
        } }, '① Gửi PDF'),
        h('button', { class: 'btn', onclick: async () => { await copyText(promptText); toast('Đã chép prompt — dán vào ô chat cùng file PDF'); } }, '② Chép prompt'),
        h('button', { class: 'btn ghost', onclick: () => modal(h('pre', { class: 'prompt-view' }, promptText), { title: 'Prompt lô ' + (b.index + 1) }) }, 'Xem')
      ),
      ta,
      h('button', { class: 'btn primary', onclick: async () => {
        try {
          const raw = extractJson(ta.value);
          const bandFracs = {};
          for (let i = 0; i < b.pageIds.length; i++) bandFracs[b.pageNums[i]] = (await preparePageImage(byId.get(b.pageIds[i]), b.pageNums[i])).bandFrac;
          b.items = itemsFromResponse(raw, b, bandFracs);
          b.summary = String(raw.summary || '');
          b.status = 'done';
          b.error = raw.truncated ? 'Câu trả lời bị cắt, có thể thiếu câu.' : '';
          await put('projects', project);
          toast(`Đã nhận ${b.items.length} câu`);
          renderProject(project.id, project.batches.every((x) => x.status === 'done') ? 'review' : 'grade');
        } catch (e) {
          toast(e.message, 'error');
        }
      } }, '③ Nhận kết quả')
    );
  };

  append(body, 
    h('ol', { class: 'steps muted small' },
      h('li', {}, 'Bấm "Gửi PDF" → chọn app ChatGPT / Gemini / Claude... (hoặc tải về rồi đính kèm vào ô chat).'),
      h('li', {}, 'Bấm "Chép prompt" → dán vào cùng ô chat, gửi đi.'),
      h('li', {}, 'Chép toàn bộ câu trả lời của AI, dán vào ô bên dưới, bấm "Nhận kết quả".')
    ),
    examImgs.length > MAX_EXAM_IMAGES_PER_BATCH ? h('div', { class: 'banner' }, `Đề có ${examImgs.length} trang ảnh, mỗi PDF sẽ kèm cả đề. Nên vào Kho đề bấm "Chép đề bằng AI" (hoặc dán chữ đề) để file gửi đi nhẹ hơn.`) : null,
    project.batches.map(card),
    project.batches.some((b) => b.status === 'done') ? h('div', { class: 'sticky-actions' }, h('button', { class: 'btn primary', onclick: () => (location.hash = `#/p/${project.id}/review`) }, 'Xem kết quả ›')) : null
  );
}
