// Kỳ kiểm tra: nạp một file dài cả lớp -> tách theo học sinh (tên, mã đề) -> chấm từng em
// theo đúng mã đề -> xuất PDF cả lớp, PDF từng em, bảng điểm lớp.
import { h, mount, header, toast, busy, pickFiles, copyText, modal, append } from './dom.js';
import { get, put, all, uid, deleteSession } from '../db.js';
import { loadSettings, aiConfig } from './settings.js';
import { addFilesToProject, STATUS } from './project.js';
import { importMathBank, examSubtitle } from './exam.js';
import { lock } from '../grading/lock.js';
import { finalizeProject } from '../grading/finalize.js';
import { captureMany } from './camera.js';
import { PROVIDERS, mockResponse } from '../grading/providers.js';
import { manualPrompt, headerPrompt } from '../grading/prompt.js';
import { extractJson, mergeBatches, totals, fmt } from '../grading/parse.js';
import { preparePageImage } from '../grading/runner.js';
import {
  sessionPages, sessionProjects, syncProjects, readHeaders, headerImage, gradeClassAPI, gradable,
  planGroups, groupsMatch, groupStudents, ingestGroup, HEADER_CHUNK,
} from '../grading/classrun.js';
import { segmentsEven, segmentsFromHeaders, segmentProblems } from '../exam/split.js';
import { matchRoster, examVariants } from '../exam/variants.js';
import { createPdf, canvasesToPdf, offerFile, download, safeFileName } from '../render/pdf.js';
import { exportScanPdf } from './scanpdf.js';
import { addProjectToPdf, projectPdfFile } from '../render/report.js';
import { zipSync } from 'fflate';

const TABS = [
  ['split', '1. Tách bài'],
  ['grade', '2. Chấm'],
  ['results', '3. Kết quả'],
];
const logs = {};

export async function newSession() {
  const name = prompt('Tên kỳ kiểm tra (vd: 10A1 – Giữa kỳ I):', '');
  if (name === null) return;
  const s = { id: uid(), name: name.trim() || 'Kỳ kiểm tra', examId: null, segments: [], groups: [], groupSize: 4, createdAt: Date.now(), updatedAt: Date.now() };
  await put('sessions', s);
  location.hash = `#/s/${s.id}/split`;
}

export async function renderSession(id, tab = 'split', { keepScroll = false } = {}) {
  const session = await get('sessions', id);
  if (!session) { location.hash = '#/'; return; }
  session.segments ||= [];
  session.groups ||= [];
  const y = window.scrollY;
  const rename = async () => {
    const n = prompt('Đổi tên kỳ kiểm tra:', session.name);
    if (n && n.trim()) { session.name = n.trim(); await put('sessions', session); renderSession(id, tab); }
  };
  const remove = async () => {
    if (!confirm(`Xoá "${session.name}" cùng toàn bộ trang scan, bài từng em và kết quả chấm?`)) return;
    await deleteSession(id);
    location.hash = '#/';
  };
  const body = h('main', { class: 'content' });
  mount(h('div', { class: 'page' },
    header(session.name, { back: '#/', actions: [
      h('button', { class: 'icon-btn', 'aria-label': 'Đổi tên', onclick: rename }, '✎'),
      h('button', { class: 'icon-btn', 'aria-label': 'Xoá', onclick: remove }, '🗑'),
    ] }),
    h('nav', { class: 'tabs' }, TABS.map(([k, label]) => h('a', { href: `#/s/${id}/${k}`, class: k === tab ? 'active' : '' }, label))),
    body
  ));
  const exam = session.examId ? await get('exams', session.examId) : null;
  if (tab !== 'split') {
    // Áp lại đáp án (đề có thể vừa sửa, đổi cách tính câu Đúng/Sai...)
    for (const p of await sessionProjects(session)) {
      if (!(p.batches || []).some((b) => b.status === 'done')) continue;
      const before = JSON.stringify(p.batches);
      finalizeProject(p, exam);
      if (JSON.stringify(p.batches) !== before) await put('projects', p);
    }
  }
  if (tab === 'split') await splitTab(session, exam, body);
  else if (tab === 'grade') await gradeTab(session, exam, body);
  else await resultsTab(session, exam, body);
  if (keepScroll) window.scrollTo(0, y);
}

const rerender = (session, tab) => renderSession(session.id, tab, { keepScroll: true });

// ================= 1. Tách bài =================
async function splitTab(session, exam, body) {
  const settings = await loadSettings();
  const pages = await sessionPages(session);
  const projects = await sessionProjects(session);
  const exams = (await all('exams')).sort((a, b) => b.createdAt - a.createdAt);
  const roster = exam?.roster || [];
  const variants = exam?.variants?.length ? examVariants(exam) : [];

  const commit = async (msg) => {
    await syncProjects(session, pages);
    if (msg) toast(msg);
    rerender(session, 'split');
  };

  // ---- Đề ----
  const examSel = h('select', { onchange: async (e) => {
    session.examId = e.target.value || null;
    await commit('Đã chọn đề');
  } }, h('option', { value: '' }, '— chưa chọn đề —'), exams.map((e) => h('option', { value: e.id, selected: e.id === session.examId }, `${e.name}${examSubtitle(e) ? ' · ' + examSubtitle(e) : ''}`)));

  // ---- Thêm trang ----
  const add = async (opts) => {
    const files = await pickFiles(opts);
    if (!files.length) return;
    const b = busy('Đang đọc file...');
    try {
      const n = await addFilesToProject(session, files, (m) => b.set(m), 'sessions');
      toast(`Đã thêm ${n} trang`);
    } catch (e) {
      toast('Lỗi: ' + e.message, 'error');
    } finally { b.done(); }
    const all2 = await sessionPages(session);
    if (!session.segments.length && all2.length) session.segments = segmentsEven(all2.length, all2.length, roster).slice(0, 1);
    await syncProjects(session, all2);
    rerender(session, 'split');
  };

  // ---- Công cụ tách ----
  const perInput = h('input', { type: 'number', min: 1, max: 20, value: session.pagesPerPaper || 2, class: 'num' });
  const splitEven = async () => {
    const per = Number(perInput.value) || 1;
    if (session.segments.length > 1 && !confirm(`Chia lại thành các bài ${per} trang? Tên và mã đề đang có sẽ được điền lại theo danh sách lớp.`)) return;
    session.pagesPerPaper = per;
    const old = session.segments;
    session.segments = segmentsEven(pages.length, per, roster);
    session.segments.forEach((s, i) => (s.projectId = old[i]?.projectId));
    await commit(`Đã chia ${session.segments.length} bài`);
  };

  const applyHeaders = async (headers) => {
    const old = session.segments;
    session.segments = segmentsFromHeaders(headers, pages.length, exam);
    session.segments.forEach((s, i) => (s.projectId = old[i]?.projectId));
    session.headers = headers;
    await commit(`AI tách được ${session.segments.length} bài — kiểm tra lại tên và mã đề`);
  };

  const cfg = aiConfig(settings);
  const hasApi = cfg.provider === 'mock' || !!cfg.apiKey;
  const readByApi = async () => {
    if (lock.running) { toast('Đang chấm, đợi xong đã'); return; }
    const b = busy('AI đang đọc tên, mã đề...');
    try {
      const headers = await readHeaders({ pages, exam, cfg, onProgress: (i, n) => b.set(`AI đang đọc tên, mã đề: trang ${i + 1}/${n}...`) });
      b.done();
      await applyHeaders(headers);
    } catch (e) {
      toast('Lỗi: ' + e.message, 'error');
    } finally { b.done(); }
  };

  // Thủ công: PDF các phần đầu trang + prompt -> dán JSON
  const headerChunks = [];
  for (let i = 0; i < pages.length; i += HEADER_CHUNK * 2) headerChunks.push([i, Math.min(pages.length, i + HEADER_CHUNK * 2)]);
  const manualHeaderCard = () => {
    const ta = h('textarea', { rows: 3, placeholder: 'Dán câu trả lời của AI (JSON) vào đây...' });
    const pasted = (session.headerPaste ||= {});
    return h('details', { class: 'card' },
      h('summary', {}, h('strong', {}, 'Không có khoá API: nhờ ô chat (ChatGPT, Gemini...) đọc tên')),
      h('p', { class: 'small muted' }, `Mỗi lần gửi một file ảnh đầu trang (tối đa ${HEADER_CHUNK * 2} trang) kèm prompt, rồi dán câu trả lời vào đây.`),
      headerChunks.map(([a, z], k) => {
        const nums = Array.from({ length: z - a }, (_, i) => a + i + 1);
        const promptText = headerPrompt({ pageNums: nums, totalPages: pages.length, roster });
        return h('div', { class: 'row wrap' },
          h('span', { class: 'small' }, `Trang ${a + 1}–${z}${pasted[k] ? ' ✓' : ''}:`),
          h('button', { class: 'btn small', onclick: async () => {
            const bz = busy('Đang tạo PDF...');
            try {
              const cs = [];
              for (let i = a; i < z; i++) cs.push(await headerImage(pages[i], i + 1));
              const f = new File([canvasesToPdf(cs, { quality: 0.75 })], safeFileName(`${session.name} - dau trang ${a + 1}-${z}.pdf`), { type: 'application/pdf' });
              bz.done();
              offerFile(f, { title: `Đầu trang ${a + 1}–${z}`, hint: 'Gửi sang app AI, rồi quay lại chép prompt.' });
            } finally { bz.done(); }
          } }, '① Gửi PDF'),
          h('button', { class: 'btn small', onclick: async () => { await copyText(promptText); toast('Đã chép prompt'); } }, '② Chép prompt'));
      }),
      ta,
      h('button', { class: 'btn primary', onclick: async () => {
        try {
          const raw = extractJson(ta.value);
          const got = (raw.pages || []).filter((x) => Number(x.page) >= 1 && Number(x.page) <= pages.length);
          if (!got.length) throw new Error('Không thấy danh sách trang trong câu trả lời');
          const merged = new Map((session.headers || []).map((x) => [Number(x.page), x]));
          for (const x of got) merged.set(Number(x.page), x);
          headerChunks.forEach(([a, z], k) => { if (got.some((x) => x.page > a && x.page <= z)) pasted[k] = true; });
          await applyHeaders([...merged.values()]);
        } catch (e) { toast(e.message, 'error'); }
      } }, '③ Nhận kết quả'));
  };

  // ---- Danh sách bài ----
  const problems = segmentProblems(session.segments, exam);
  const pageIndex = new Map(pages.map((p, i) => [p.id, i]));
  const datalist = h('datalist', { id: 'roster-names' }, roster.map((r) => h('option', { value: r.name })));
  const segCard = (seg, k) => {
    const next = session.segments[k + 1]?.start ?? pages.length;
    const segPages = pages.slice(seg.start, next);
    const nameIn = h('input', { value: seg.name || '', placeholder: 'Họ tên', list: 'roster-names', onchange: async (e) => {
      seg.name = e.target.value.trim();
      const r = matchRoster(roster, { name: seg.name });
      if (r) { seg.name = r.name; seg.sbd = r.sbd; if (r.code) seg.code = r.code; delete seg.codeConflict; }
      await commit();
    } });
    const codeSel = variants.length ? h('select', { onchange: async (e) => { seg.code = e.target.value; delete seg.codeConflict; await commit(); } },
      h('option', { value: '' }, '— mã đề —'), variants.map((v) => h('option', { value: v.code, selected: String(seg.code) === String(v.code) }, `Mã ${v.code}`))) : null;
    const proj = projects.find((p) => p.id === seg.projectId);
    const done = proj && (proj.batches || []).some((b) => b.status === 'done');
    return h('section', { class: 'card seg-card' + (problems[k].length ? ' warn-card' : '') },
      h('div', { class: 'row space' },
        h('strong', {}, `Bài ${k + 1} · ${segPages.length > 1 ? `trang ${seg.start + 1}–${next}` : `trang ${seg.start + 1}`}`),
        done ? h('span', { class: 'chip' }, 'đã chấm') : null),
      seg.readName && seg.readName !== seg.name ? h('div', { class: 'small muted' }, `AI đọc: "${seg.readName}"`) : null,
      problems[k].length ? h('div', { class: 'small warn' }, '⚠ ' + problems[k].join(' · ')) : null,
      h('div', { class: 'row' }, nameIn, codeSel),
      h('div', { class: 'seg-thumbs' }, segPages.map((p, j) => h('div', { class: 'seg-thumb' },
        h('img', { src: URL.createObjectURL(p.thumb || p.processed || p.original), alt: `Trang ${seg.start + j + 1}`, onclick: async () => {
          if (j === 0) { location.hash = `#/s/${session.id}/page/${p.id}`; return; }
          if (!confirm(`Tách từ trang ${seg.start + j + 1} thành bài mới?`)) return;
          session.segments.splice(k + 1, 0, { start: seg.start + j, name: '', code: '', sbd: '' });
          await commit('Đã tách bài');
        } }),
        h('span', {}, `${seg.start + j + 1}`)))),
      h('div', { class: 'row wrap' },
        k > 0 ? h('button', { class: 'btn small', onclick: async () => {
          if (!confirm(`Gộp Bài ${k + 1} vào Bài ${k}?`)) return;
          session.segments.splice(k, 1);
          await commit('Đã gộp');
        } }, '⤒ Gộp vào bài trên') : null,
        h('small', { class: 'muted' }, 'Chạm ảnh trang (từ trang 2) để tách thành bài mới; chạm trang đầu để chỉnh ảnh.')));
  };

  const missingRoster = roster.filter((r) => !session.segments.some((s) => s.name === r.name));
  const nProblems = problems.filter((p) => p.length).length;

  append(body,
    h('section', { class: 'card' },
      h('h2', {}, 'Đề'),
      examSel,
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn small', onclick: async () => { const e = await importMathBank(); if (e) { session.examId = e.id; await commit(); } } }, 'Nạp file MathBank'),
        session.examId ? h('button', { class: 'btn small', onclick: () => (location.hash = `#/e/${session.examId}?back=${encodeURIComponent(`#/s/${session.id}/split`)}`) }, 'Xem / sửa đề') : null,
        h('button', { class: 'btn small', onclick: async () => {
          const name = prompt('Tên đề:', '');
          if (name === null) return;
          const e = { id: uid(), name: name.trim() || 'Đề mới', text: '', answerKey: '', note: '', pages: [], transcript: '', createdAt: Date.now() };
          await put('exams', e);
          session.examId = e.id;
          await syncProjects(session, pages);
          location.hash = `#/e/${e.id}?back=${encodeURIComponent(`#/s/${session.id}/split`)}`;
        } }, '+ Đề mới')),
      h('small', { class: 'muted' }, 'Học sinh làm trên giấy riêng thì đề phải có chữ (hoặc ảnh) và đáp án của từng mã đề. File MathBank có sẵn cả đề, đáp án và danh sách lớp.')),
    h('div', { class: 'hero-actions' },
      h('button', { class: 'btn primary big', onclick: () => add({ accept: 'application/pdf,image/*', multiple: true }) }, '📄  Chọn PDF / ảnh cả lớp'),
      h('button', { class: 'btn big', onclick: () => { const seq = {}; captureMany({
        title: session.name, startCount: pages.length,
        onCapture: (f, hint) => addFilesToProject(session, [f], null, 'sessions', seq, hint),
        onDone: async () => {
          const all2 = await sessionPages(session);
          if (!session.segments.length && all2.length) session.segments = segmentsEven(all2.length, all2.length, roster).slice(0, 1);
          await syncProjects(session, all2);
          rerender(session, 'split');
        },
      }); } }, pages.length ? '📷  Chụp thêm trang (liên tục)' : '📷  Chụp liên tục nhiều trang')),
    pages.length ? h('div', { class: 'row wrap' },
      h('span', { class: 'muted small' }, `${pages.length} trang · ${session.segments.length} bài${roster.length ? ` · danh sách lớp ${roster.length} em` : ''}`),
      h('button', { class: 'btn small', onclick: () => exportScanPdf(pages, session.name) }, `📄 PDF scan cả ${pages.length} trang`)) : h('p', { class: 'empty' }, 'Chưa có trang nào. Chọn file PDF scan bài cả lớp (mỗi em một hoặc vài trang, nối liền nhau).'),
    pages.length ? h('section', { class: 'card' },
      h('h2', {}, 'Tách theo học sinh'),
      h('div', { class: 'row wrap' }, h('span', {}, 'Mỗi bài'), perInput, h('span', {}, 'trang'), h('button', { class: 'btn', onclick: splitEven }, 'Chia đều')),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn', disabled: !hasApi, onclick: readByApi }, '🤖 AI đọc tên & mã đề'),
        !hasApi ? h('small', { class: 'muted' }, 'cần khoá API, hoặc dùng ô chat bên dưới') : null),
      h('small', { class: 'muted' }, 'Bài nhiều trang không đều nhau: để AI đọc tên, mã đề, số trang ghi trên tờ rồi tự tách. Có danh sách lớp thì tên được đối chiếu theo danh sách.')) : null,
    pages.length ? manualHeaderCard() : null,
    datalist,
    nProblems ? h('div', { class: 'banner' }, `⚠ ${nProblems} bài cần sửa (thiếu tên, mã đề...). Bài thiếu mã đề sẽ không được chấm.`) : null,
    session.segments.map(segCard),
    missingRoster.length && session.segments.length ? h('p', { class: 'small muted' }, `Chưa có bài (vắng / chưa quét): ${missingRoster.map((r) => r.name).join(', ')}`) : null,
    session.segments.length ? h('div', { class: 'sticky-actions' }, h('button', { class: 'btn primary', onclick: () => (location.hash = `#/s/${session.id}/grade`) }, 'Tiếp: chấm ›')) : null,
  );
}

// ================= 2. Chấm =================
function studentStatus(p, exam) {
  if (!gradable(p, exam)) return { text: 'Thiếu mã đề', cls: 'error' };
  const real = (p.batches || []).filter((b) => !b.virtual);
  if (!real.length) return { text: 'Chưa chấm', cls: 'pending' };
  if (real.some((b) => b.status === 'running')) return { text: 'Đang chấm…', cls: 'running' };
  if (real.some((b) => b.status === 'error')) return { text: 'Lỗi', cls: 'error' };
  if (real.every((b) => b.status === 'done')) {
    const t = totals(mergeBatches(p.batches), 10);
    return { text: t.onScale != null ? `${fmt(t.onScale)} điểm` : 'Xong', cls: 'done' };
  }
  return { text: `${real.filter((b) => b.status === 'done').length}/${real.length} phần`, cls: 'pending' };
}

async function gradeTab(session, exam, body) {
  const settings = await loadSettings();
  const projects = await sessionProjects(session);
  if (!projects.length) {
    append(body, h('p', { class: 'empty' }, 'Chưa có bài nào. Sang bước 1 để nạp file và tách bài.'));
    return;
  }
  if (!exam) append(body, h('div', { class: 'banner' }, 'Chưa chọn đề: AI sẽ tự đọc đề trên bài làm (nếu có). Học sinh làm giấy riêng thì chọn đề ở ', h('a', { href: `#/s/${session.id}/split` }, 'bước 1'), '.'));
  const hasKey = settings.provider !== 'mock' && !!settings.keys?.[settings.provider];
  const mode = session.mode || (hasKey ? 'api' : 'manual');
  const setMode = async (m) => { session.mode = m; await put('sessions', session); renderSession(session.id, 'grade'); };
  append(body, h('div', { class: 'segmented' },
    h('button', { class: mode === 'api' ? 'active' : '', onclick: () => setMode('api') }, 'Chấm tự động (API)'),
    h('button', { class: mode === 'manual' ? 'active' : '', onclick: () => setMode('manual') }, 'Gửi thủ công cho AI bất kỳ')));
  const skipped = projects.filter((p) => !gradable(p, exam));
  if (skipped.length) append(body, h('div', { class: 'banner' }, `${skipped.length} bài chưa có mã đề, sẽ không được chấm: ${skipped.map((p) => p.name).join(', ')}. Sửa ở `, h('a', { href: `#/s/${session.id}/split` }, 'bước 1'), '.'));
  if (mode === 'api') return classApi(session, exam, projects, settings, body);
  return classManual(session, exam, projects.filter((p) => gradable(p, exam)), settings, body);
}

function studentList(session, exam, projects) {
  return h('ul', { class: 'batch-list', id: 'class-list' }, projects.map((p) => {
    const st = studentStatus(p, exam);
    return h('li', { class: 'batch ' + st.cls, onclick: () => (location.hash = `#/p/${p.id}/${st.cls === 'done' ? 'review' : 'grade'}`) },
      h('span', {}, `${p.name}${p.variantCode ? ` · mã ${p.variantCode}` : ''}`),
      h('span', { class: 'status' }, st.text),
      p.warning ? h('small', { class: 'err' }, p.warning) : null);
  }));
}

async function classApi(session, exam, projects, settings, body) {
  const cfg = aiConfig(settings);
  const ready = cfg.provider === 'mock' || !!cfg.apiKey;
  const isRunning = lock.running?.sessionId === session.id;
  const history = (logs[session.id] ||= []);
  const log = h('div', { class: 'log', id: 'class-log' }, history.map((m) => h('div', {}, m)));
  const addLog = (m) => {
    const line = `${new Date().toLocaleTimeString('vi-VN')}  ${m}`;
    history.unshift(line);
    if (history.length > 300) history.pop();
    document.getElementById('class-log')?.prepend(h('div', {}, line));
  };
  const refresh = async () => {
    const list = await sessionProjects(session);
    document.getElementById('class-list')?.replaceWith(studentList(session, exam, list));
  };
  const start = async () => {
    if (lock.running) { toast('Đang chấm việc khác, đợi xong đã'); return; }
    const controller = new AbortController();
    lock.running = { sessionId: session.id, controller };
    renderSession(session.id, 'grade', { keepScroll: true });
    addLog(`Bắt đầu chấm cả lớp bằng ${PROVIDERS[cfg.provider].label}`);
    try {
      await gradeClassAPI({
        session, exam, settings, cfg, signal: controller.signal,
        onStudent: (p, k, n) => { refresh(); },
        onLog: addLog,
      });
      addLog(controller.signal.aborted ? 'Đã dừng. Bấm "Chấm tiếp" để tiếp tục.' : 'Đã chấm xong cả lớp.');
      if (!controller.signal.aborted) toast('Chấm xong cả lớp!');
    } catch (e) {
      addLog('Lỗi: ' + e.message);
      toast(e.message, 'error');
    } finally {
      lock.running = null;
      if (location.hash.startsWith(`#/s/${session.id}/grade`)) renderSession(session.id, 'grade', { keepScroll: true });
    }
  };
  const doneAll = projects.filter((p) => gradable(p, exam)).every((p) => studentStatus(p, exam).cls === 'done');
  append(body,
    h('p', { class: 'muted small' }, `${projects.length} bài · AI: ${PROVIDERS[cfg.provider]?.label}${cfg.provider === 'mock' ? '' : ' · ' + (cfg.model || '?')}. Mỗi em được gửi đề và đáp án đúng mã đề của em. `, h('a', { href: '#/settings' }, 'Đổi')),
    !ready ? h('div', { class: 'banner' }, 'Chưa có khoá API. Vào ', h('a', { href: '#/settings' }, 'Cài đặt'), ', hoặc chọn "Gửi thủ công".') : null,
    studentList(session, exam, projects),
    h('div', { class: 'sticky-actions' },
      isRunning
        ? h('button', { class: 'btn danger', onclick: () => lock.running?.controller.abort() }, 'Dừng')
        : h('button', { class: 'btn primary', disabled: !ready || doneAll, onclick: start }, doneAll ? 'Đã chấm xong' : projects.some((p) => (p.batches || []).length) ? 'Chấm tiếp' : 'Chấm cả lớp'),
      h('button', { class: 'btn', onclick: () => (location.hash = `#/s/${session.id}/results`) }, 'Kết quả ›')),
    log);
}

async function classManual(session, exam, projects, settings, body) {
  const size = Math.max(1, session.groupSize || 4);
  if (!groupsMatch(session.groups, projects) || session.groups.length === 0) {
    session.groups = planGroups(projects, size);
    await put('sessions', session);
  }
  const allPages = new Map((await sessionPages(session)).map((p) => [p.id, p]));
  const byId = new Map(projects.map((p) => [p.id, p]));
  const sizeIn = h('input', { type: 'number', min: 1, max: 40, value: size, class: 'num', onchange: async (e) => {
    const n = Math.max(1, Number(e.target.value) || 1);
    if (session.groups.some((g) => g.status === 'done') && !confirm('Chia nhóm lại? Kết quả đã nhận của từng em vẫn giữ.')) { e.target.value = size; return; }
    session.groupSize = n;
    session.groups = planGroups(projects, n);
    await put('sessions', session);
    rerender(session, 'grade');
  } });

  const mainCount = session.groups.filter((g) => !g.supplement).length;
  const card = (g, gi) => {
    const students = groupStudents(g, projects, exam, session.note || '');
    const title = g.supplement
      ? `Gửi bổ sung: ${students.map((s) => s.name).join(', ')} (${g.pageIds.length} trang)`
      : `Nhóm ${session.groups.filter((x) => !x.supplement).indexOf(g) + 1}/${mainCount}: ${students.length} em, ${g.pageIds.length} trang`;
    const ctx = { students, totalPages: g.pageIds.length, part: gi + 1, totalParts: session.groups.length, note: session.note || '' };
    const promptText = manualPrompt(settings, ctx);
    const ta = h('textarea', { rows: 4, placeholder: 'Dán toàn bộ câu trả lời của AI vào đây...' });
    const makePdf = async (bz) => {
      const cs = [];
      for (let i = 0; i < g.pageIds.length; i++) {
        bz?.set(`Tạo PDF: trang ${i + 1}/${g.pageIds.length}`);
        cs.push((await preparePageImage(allPages.get(g.pageIds[i]), g.pageNums[i])).canvas);
      }
      return new File([canvasesToPdf(cs, { quality: 0.8 })], safeFileName(`${session.name} - ${g.supplement ? 'bo sung' : 'nhom ' + (gi + 1)}.pdf`), { type: 'application/pdf' });
    };
    return h('section', { class: 'card batch-card ' + g.status + (g.supplement ? ' supplement' : '') },
      h('div', { class: 'row space' }, h('strong', {}, title), h('span', { class: 'status' }, g.status === 'done' ? '✓ đã nhận' : STATUS[g.status] || '')),
      h('div', { class: 'small muted' }, students.map((s) => `${s.name}${s.code ? ` (mã ${s.code})` : ''}: trang ${s.pageNums[0]}${s.pageNums.length > 1 ? '–' + s.pageNums[s.pageNums.length - 1] : ''}`).join(' · ')),
      g.supplement && g.status !== 'done' ? h('p', { class: 'small muted' }, 'AI chưa chấm các trang này (bỏ sót hoặc dừng giữa chừng). Gửi tiếp vào cùng đoạn chat cũng được, hoặc "Bỏ qua" nếu là trang trống.') : null,
      g.error ? h('p', { class: 'small err' }, g.error) : null,
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn', onclick: async () => {
          const bz = busy('Đang tạo PDF...');
          try { const f = await makePdf(bz); bz.done(); offerFile(f, { title, hint: 'Chia sẻ sang app AI (ChatGPT, Gemini, Claude...), rồi quay lại bấm "Chép prompt".' }); }
          catch (e) { toast('Lỗi: ' + e.message, 'error'); }
          finally { bz.done(); }
        } }, '① Gửi PDF'),
        h('button', { class: 'btn', onclick: async () => { await copyText(promptText); toast('Đã chép prompt — dán vào ô chat cùng file PDF'); } }, '② Chép prompt'),
        h('button', { class: 'btn ghost', onclick: () => modal(h('pre', { class: 'prompt-view' }, promptText), { title: 'Prompt – ' + title }) }, 'Xem'),
        settings.provider === 'mock' ? h('button', { class: 'btn ghost', onclick: () => { ta.value = JSON.stringify(mockResponse(promptText)); } }, 'Điền thử') : null),
      ta,
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn primary', onclick: async () => {
          try {
            const raw = extractJson(ta.value);
            const r = await ingestGroup({ session, group: g, raw, exam, projects });
            toast(r.missing ? `Đã nhận ${r.received} câu. Còn ${r.missing} trang AI chưa chấm — gửi bổ sung.` : `Đã nhận ${r.received} câu`);
            rerender(session, 'grade');
          } catch (e) { toast(e.message, 'error'); }
        } }, '③ Nhận kết quả'),
        g.supplement && g.status !== 'done' ? h('button', { class: 'btn ghost', onclick: async () => {
          session.groups = session.groups.filter((x) => x !== g);
          await put('sessions', session);
          rerender(session, 'grade');
        } }, 'Bỏ qua') : null));
  };

  append(body,
    h('ol', { class: 'steps muted small' },
      h('li', {}, 'Mỗi nhóm là một file PDF gồm bài của vài em (trang đánh số liên tục). Bấm "Gửi PDF" → chọn app ChatGPT / Gemini / Claude...'),
      h('li', {}, 'Bấm "Chép prompt" → dán vào cùng ô chat. Prompt có sẵn đề và đáp án đúng mã đề của từng em trong nhóm.'),
      h('li', {}, 'Dán câu trả lời của AI vào ô bên dưới, bấm "Nhận kết quả": ứng dụng tự chia kết quả về từng em.')),
    h('div', { class: 'row wrap' }, h('span', {}, 'Mỗi file'), sizeIn, h('span', {}, 'em'),
      h('small', { class: 'muted' }, 'Nhiều em một file thì ít lần gửi hơn, nhưng AI dễ bỏ sót hơn. 3–5 em là vừa.')),
    session.groups.map(card),
    h('h2', {}, 'Từng em'),
    studentList(session, exam, projects),
    h('div', { class: 'sticky-actions' }, h('button', { class: 'btn primary', onclick: () => (location.hash = `#/s/${session.id}/results`) }, 'Kết quả ›')));
}

// ================= 3. Kết quả + xuất file =================
function rowsOf(session, exam, projects, settings) {
  const rows = projects.map((p) => {
    const items = mergeBatches(p.batches || []);
    const t = totals(items, settings.scale);
    const st = studentStatus(p, exam);
    return { p, name: p.name, code: p.variantCode || '', sbd: p.sbd || '', items, t, st, absent: false };
  });
  // Học sinh có trong danh sách lớp mà chưa có bài
  for (const r of exam?.roster || []) {
    if (!rows.some((x) => x.name === r.name)) rows.push({ p: null, name: r.name, code: r.code || '', sbd: r.sbd || '', items: [], t: null, st: { text: 'Chưa có bài', cls: 'pending' }, absent: true });
  }
  const order = new Map((exam?.roster || []).map((r, i) => [r.name, i]));
  rows.sort((a, b) => (order.get(a.name) ?? 1e6 + (a.p?.order ?? 0)) - (order.get(b.name) ?? 1e6 + (b.p?.order ?? 0)));
  return rows;
}

async function resultsTab(session, exam, body) {
  const settings = await loadSettings();
  const projects = await sessionProjects(session);
  const rows = rowsOf(session, exam, projects, settings);
  const graded = rows.filter((r) => r.st.cls === 'done');
  const scores = graded.map((r) => r.t.onScale).filter((x) => x != null);
  const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;

  const exportClassPdf = async () => {
    if (!graded.length) { toast('Chưa có bài nào chấm xong'); return; }
    const b = busy('Đang tạo PDF cả lớp...');
    try {
      const pdf = createPdf();
      let k = 0;
      for (const r of graded) {
        k++;
        await addProjectToPdf(pdf, r.p, settings, { withSummary: false, onPage: (i, n) => b.set(`${k}/${graded.length} ${r.name}: trang ${i + 1}/${n}`) });
      }
      const blob = pdf.blob(`${session.name} - đã chấm`);
      b.done();
      offerFile(new File([blob], safeFileName(session.name) + ' - ca lop da cham.pdf', { type: 'application/pdf' }), { title: 'PDF cả lớp đã chấm' });
    } catch (e) { toast('Lỗi: ' + e.message, 'error'); } finally { b.done(); }
  };

  const exportEach = async () => {
    if (!graded.length) { toast('Chưa có bài nào chấm xong'); return; }
    const b = busy('Đang tạo PDF từng em...');
    try {
      const files = {};
      let k = 0;
      for (const r of graded) {
        k++;
        b.set(`${k}/${graded.length}: ${r.name}`);
        const f = await projectPdfFile(r.p, settings, { examName: exam?.name });
        let name = `${String(k).padStart(2, '0')} ${safeFileName(r.name)}.pdf`;
        files[name] = [new Uint8Array(await f.arrayBuffer()), { level: 0 }];
      }
      b.set('Nén file...');
      const zip = zipSync(files);
      b.done();
      offerFile(new File([zip], safeFileName(session.name) + ' - tung em.zip', { type: 'application/zip' }), { title: `PDF từng em (${graded.length} file)`, hint: 'File .zip chứa PDF đã chấm của từng em.' });
    } catch (e) { toast('Lỗi: ' + e.message, 'error'); } finally { b.done(); }
  };

  const exportCsv = () => {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    // Cột câu: theo danh sách câu của đề (mã đầu tiên) hoặc gộp từ kết quả
    let qs = examVariants(exam).find((v) => v.questions?.length)?.questions.map((q) => q.q) || [];
    if (!qs.length) {
      const seen = new Set();
      for (const r of rows) for (const it of r.items) if (!seen.has(it.q)) { seen.add(it.q); qs.push(it.q); }
    }
    const head = ['STT', 'Họ và tên', 'SBD', 'Mã đề', ...qs.map((q) => `Câu ${q}`), `Tổng (thang ${settings.scale})`, 'Ghi chú'];
    const lines = [head.map(esc).join(',')];
    rows.forEach((r, i) => {
      const byQ = new Map(r.items.map((it) => [it.q, it]));
      const note = r.absent ? 'Chưa có bài' : r.st.cls !== 'done' ? r.st.text : [r.t.review ? `${r.t.review} câu cần xem lại` : '', r.p?.warning || ''].filter(Boolean).join('; ');
      lines.push([i + 1, r.name, r.sbd, r.code, ...qs.map((q) => (byQ.has(q) ? String(byQ.get(q).points).replace('.', ',') : '')),
        r.t?.onScale != null && r.st.cls === 'done' ? String(r.t.onScale).replace('.', ',') : '', note].map(esc).join(','));
    });
    download(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }), safeFileName(session.name) + ' - bang diem.csv');
  };

  append(body,
    h('div', { class: 'score-box' },
      h('div', { class: 'score-big' }, avg != null ? fmt(Math.round(avg * 100) / 100) : '–', h('small', {}, ' TB')),
      h('div', { class: 'score-meta' },
        h('div', {}, `${graded.length}/${rows.length} bài đã chấm`),
        scores.length ? h('div', {}, `Cao nhất ${fmt(Math.max(...scores))} · thấp nhất ${fmt(Math.min(...scores))}`) : null,
        graded.some((r) => r.t.review) ? h('div', { class: 'warn' }, `⚠ ${graded.filter((r) => r.t.review).length} bài có câu cần xem lại`) : null)),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn primary', onclick: exportClassPdf }, '📄 PDF cả lớp'),
      h('button', { class: 'btn', onclick: exportEach }, '🗂 PDF từng em (.zip)'),
      h('button', { class: 'btn', onclick: exportCsv }, '📊 Bảng điểm lớp')),
    h('p', { class: 'muted small' }, 'Chạm vào tên để xem, sửa điểm, khoanh lại chỗ sai của từng em. Lướt các bài "cần xem lại" trước khi trả bài.'),
    h('table', { class: 'class-table' },
      h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'Họ tên'), h('th', {}, 'Mã'), h('th', {}, 'Điểm'), h('th', {}, ''))),
      h('tbody', {}, rows.map((r, i) => h('tr', { class: r.absent ? 'absent' : '', onclick: r.p ? () => (location.hash = `#/p/${r.p.id}/${r.st.cls === 'done' ? 'review' : 'grade'}`) : null },
        h('td', {}, String(i + 1)),
        h('td', {}, r.name, r.p?.warning ? h('div', { class: 'small warn' }, '⚠ mã đề trên bài khác') : null),
        h('td', {}, r.code),
        h('td', { class: 'num-cell' }, r.st.cls === 'done' && r.t.onScale != null ? fmt(r.t.onScale) : ''),
        h('td', { class: 'small ' + (r.st.cls === 'done' ? (r.t.review ? 'warn' : 'muted') : 'muted') }, r.st.cls === 'done' ? (r.t.review ? `${r.t.review} xem lại` : '✓') : r.st.text))))));
}
