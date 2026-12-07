// Kho đề: một đề có thể có nhiều mã đề. Mỗi mã đề: ảnh/PDF đề, chữ đề (dán hoặc AI chép),
// đáp án, danh sách câu kèm điểm (để ứng dụng tự tính TN/ĐS/TLN). Học sinh thường không
// chép lại đề nên AI luôn được gửi kèm đề của đúng mã đề em làm.
// Nạp nhanh: file MathBank (.mbpde.json) có sẵn đề, đáp án, lời giải, danh sách lớp.
import { h, mount, header, toast, busy, pickFiles } from './dom.js';
import { captureMany } from './camera.js';
import { get, put, uid } from '../db.js';
import { blobToCanvas, canvasToBlob, detectPaper, processPage, CAPTURE_SIDE, ORIGINAL_QUALITY, PAGE_QUALITY } from '../scan/image.js';
import { pdfToImageBlobs, pdfToText } from '../scan/pdfimport.js';
import { loadSettings, aiConfig } from './settings.js';
import { transcribeExam } from '../grading/runner.js';
import {
  parseMathBank, isMathBank, questionListText, parseQuestionLines, questionsToLines,
  parseRosterLines, rosterToLines,
} from '../exam/variants.js';

const fmtN = (n) => String(Math.round(n * 100) / 100).replace('.', ',');

// Chọn file .mbpde.json -> đề mới trong Kho đề
export async function importMathBank() {
  const [f] = await pickFiles({ accept: '.json,.mbpde,application/json', multiple: false });
  if (!f) return null;
  let json;
  try { json = JSON.parse(await f.text()); } catch { toast('File không đọc được (không phải JSON)', 'error'); return null; }
  if (!isMathBank(json)) { toast('Không phải file đề MathBank (.mbpde.json)', 'error'); return null; }
  const settings = await loadSettings();
  const parsed = parseMathBank(json, { scale: settings.scale });
  const e = { id: uid(), ...parsed, text: '', answerKey: '', note: '', pages: [], transcript: '', createdAt: Date.now() };
  await put('exams', e);
  toast(`Đã nạp ${e.variants.length} mã đề${e.roster.length ? `, danh sách ${e.roster.length} học sinh` : ''}`);
  return e;
}

export function examSubtitle(e) {
  if (e.variants?.length) {
    return [`${e.variants.length} mã đề`, e.roster?.length ? `${e.roster.length} HS` : '', e.source === 'mathbank' ? 'MathBank' : ''].filter(Boolean).join(' · ');
  }
  return [e.pages?.length ? `${e.pages.length} trang ảnh` : '', e.text || e.transcript ? 'có chữ' : '', e.answerKey ? 'có đáp án' : ''].filter(Boolean).join(' · ');
}

export async function renderExam(id, back = '#/', code = null) {
  const exam = await get('exams', id);
  if (!exam) { location.hash = back; return; }
  exam.pages ||= [];
  const save = async (msg) => { await put('exams', exam); if (msg) toast(msg); };
  const self = `#/e/${id}?back=${encodeURIComponent(back)}`;

  // Đang sửa một mã đề cụ thể
  if (code != null && exam.variants?.length) {
    const v = exam.variants.find((x) => String(x.code) === String(code));
    if (!v) { location.hash = self; return; }
    return renderEditor(exam, v, save, `Mã đề ${v.code}`, self, true);
  }
  if (!exam.variants?.length) return renderEditor(exam, exam, save, 'Đề / đáp án', back, false, self);
  return renderVariantList(exam, save, back, self);
}

function field(label, el, hint) {
  return h('label', { class: 'field' }, h('span', {}, label), el, hint ? h('small', {}, hint) : null);
}

function rosterCard(exam, save) {
  const ta = h('textarea', { rows: 5, placeholder: 'Mỗi dòng: Họ tên | mã đề | SBD\nVd: Nguyễn Văn A | 101 | 001' });
  ta.value = rosterToLines(exam.roster);
  ta.addEventListener('change', async () => { exam.roster = parseRosterLines(ta.value); await save(`Danh sách lớp: ${exam.roster.length} em`); });
  return h('details', { class: 'card' },
    h('summary', {}, h('strong', {}, `Danh sách lớp${exam.roster?.length ? ` (${exam.roster.length} em)` : ' (không bắt buộc)'}`)),
    h('p', { class: 'small muted' }, 'Có danh sách thì khi tách file cả lớp, ứng dụng tự nhận tên và mã đề của từng em.'),
    ta);
}

function renderVariantList(exam, save, back, self) {
  const name = h('input', { value: exam.name, onchange: async (e) => { exam.name = e.target.value.trim() || exam.name; await save('Đã lưu'); } });
  const ds = h('select', { onchange: async (e) => { exam.dsMode = e.target.value; await save('Đã lưu cách tính câu Đúng/Sai'); } },
    h('option', { value: 'linear', selected: exam.dsMode !== 'ladder' }, `Mỗi ý đúng ${fmtN(exam.points?.DSy || 0.25)} điểm`),
    h('option', { value: 'ladder', selected: exam.dsMode === 'ladder' }, 'Thang Bộ: 1 ý 0,1 · 2 ý 0,25 · 3 ý 0,5 · 4 ý 1'));
  const addVariant = async () => {
    const c = prompt('Mã đề mới:', '');
    if (!c?.trim()) return;
    if (exam.variants.some((v) => String(v.code) === c.trim())) { toast('Mã đề đã có'); return; }
    exam.variants.push({ code: c.trim(), text: '', answerKey: '', pages: [], transcript: '', questions: [] });
    await save();
    location.hash = `${self}&v=${encodeURIComponent(c.trim())}`;
  };
  const sample = exam.variants[0];
  const total = (v) => (v.questions || []).reduce((s, q) => s + q.max, 0);
  mount(h('div', { class: 'page' },
    header('Đề nhiều mã', { back }),
    h('main', { class: 'content' },
      field('Tên đề', name),
      exam.source === 'mathbank' ? h('div', { class: 'card small' },
        h('div', {}, `Nạp từ MathBank${exam.info?.truong ? ' · ' + exam.info.truong : ''}${exam.info?.thoiGian ? ' · ' + exam.info.thoiGian : ''}`),
        h('div', { class: 'muted' }, `Mỗi mã đề ${sample.questions.length} câu/ý, tổng ${fmtN(total(sample))} điểm. Học sinh làm trên giấy riêng: ứng dụng gửi kèm đề và đáp án đúng mã đề của từng em.`)) : null,
      exam.variants.some((v) => v.questions?.some((q) => q.kind === 'DS')) ? field('Câu Đúng/Sai tính điểm', ds) : null,
      h('div', { class: 'row space' }, h('h2', {}, `${exam.variants.length} mã đề`), h('button', { class: 'btn small', onclick: addVariant }, '+ Thêm mã đề')),
      h('ul', { class: 'list' }, exam.variants.map((v) => h('li', { class: 'list-item', onclick: () => (location.hash = `${self}&v=${encodeURIComponent(v.code)}`) },
        h('div', { class: 'li-main' },
          h('strong', {}, `Mã đề ${v.code}`),
          h('small', {}, [
            v.text || v.transcript ? 'có chữ đề' : v.pages?.length ? `${v.pages.length} trang ảnh` : 'chưa có đề',
            v.answerKey ? 'có đáp án' : 'chưa có đáp án',
            v.questions?.length ? `${v.questions.length} câu · ${fmtN(total(v))}đ` : '',
          ].filter(Boolean).join(' · '))),
        h('span', { class: 'chip' }, '›')))),
      rosterCard(exam, save),
    )
  ));
}

// target: chính đề (đề một mã) hoặc một mã đề trong exam.variants
function renderEditor(exam, target, save, title, back, isVariant, self) {
  target.pages ||= [];
  const name = h('input', { value: exam.name, onchange: async (e) => { exam.name = e.target.value.trim() || exam.name; await save('Đã lưu'); } });
  const text = h('textarea', { rows: 10, placeholder: 'Dán chữ của đề vào đây (chép từ Word, hoặc nhập tay). Có thể để trống nếu đã có ảnh/PDF — khi đó bấm "Chép đề bằng AI".' });
  text.value = target.text || '';
  text.addEventListener('change', () => { target.text = text.value; save('Đã lưu đề'); });
  const key = h('textarea', { rows: 6, placeholder: 'Vd:\nPhần I: 1A 2C 3B 4D ...\nPhần II: 1) a Đ b S c Đ d S ...\nPhần III: 1) 2,5  2) -3 ...\nTự luận: Câu 1 (1 điểm) ... hướng dẫn chấm từng bước' });
  key.value = target.answerKey || '';
  key.addEventListener('change', () => { target.answerKey = key.value; save('Đã lưu đáp án'); });
  const transcript = h('textarea', { rows: 8, placeholder: 'Chữ của đề do AI chép từ ảnh sẽ hiện ở đây (sửa được).' });
  transcript.value = target.transcript || '';
  transcript.addEventListener('change', () => { target.transcript = transcript.value; save('Đã lưu'); });
  const qs = h('textarea', { rows: 6, placeholder: 'Mỗi dòng: câu | điểm | đáp án | phần (không bắt buộc)\nI.1 | 0,25 | B\nII.1 | 1 | ĐSSĐ\nIII.1 | 0,5 | 2,5\nBài 1a | 1 |\nBài 1b | 1,5 | | Hình học' });
  qs.value = questionsToLines(target.questions);
  const qsInfo = h('small', { class: 'muted' });
  const drawQsInfo = () => {
    const list = target.questions || [];
    qsInfo.textContent = list.length ? `${list.length} câu · tổng ${fmtN(list.reduce((s, q) => s + q.max, 0))} điểm` : '';
  };
  drawQsInfo();
  qs.addEventListener('change', async () => { target.questions = parseQuestionLines(qs.value); drawQsInfo(); await save('Đã lưu danh sách câu'); });

  const gallery = h('div', { class: 'thumb-grid' });
  const drawGallery = () => gallery.replaceChildren(...target.pages.map((b, i) => h('div', { class: 'thumb' },
    h('img', { src: URL.createObjectURL(b), alt: `Đề trang ${i + 1}` }),
    h('div', { class: 'thumb-bar' }, h('span', {}, `Đề ${i + 1}`), h('button', { class: 'mini', onclick: async () => {
      if (!confirm('Xoá trang đề này?')) return;
      target.pages.splice(i, 1); await save(); drawGallery();
    } }, '×')))));
  drawGallery();

  const addPages = async (opts, given) => {
    const files = given || await pickFiles(opts);
    if (!files.length) return;
    const b = busy('Đang đọc đề...');
    try {
      for (const f of files) {
        if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
          // PDF soạn bằng Word thường có sẵn chữ: lấy luôn, khỏi tốn AI
          const t = await pdfToText(f).catch(() => '');
          if (t.replace(/--- Trang đề \d+ ---/g, '').trim().length > 80 && !target.text) {
            target.text = t;
            text.value = t;
            toast('Đã lấy chữ có sẵn trong PDF. Kiểm tra công thức, vì PDF có thể mất kí hiệu toán.');
          }
          for (const pb of await pdfToImageBlobs(f, { onProgress: (i, n) => b.set(`PDF trang ${i}/${n}`) })) target.pages.push(pb);
        } else {
          const c = await blobToCanvas(f, CAPTURE_SIDE);
          const pg = { original: await canvasToBlob(c, 'image/jpeg', ORIGINAL_QUALITY), corners: detectPaper(c), filter: 'magic', rotation: 0 };
          target.pages.push(await canvasToBlob(await processPage(pg), 'image/jpeg', PAGE_QUALITY));
        }
      }
      await save(`Đề có ${target.pages.length} trang`);
    } catch (e) {
      toast('Lỗi: ' + e.message, 'error');
    } finally { b.done(); }
    drawGallery();
  };

  const transcribe = async () => {
    if (!target.pages.length) { toast('Chưa có ảnh đề'); return; }
    const settings = await loadSettings();
    const cfg = aiConfig(settings);
    if (cfg.provider !== 'mock' && !cfg.apiKey) { toast('Cần khoá API trong Cài đặt. Không có khoá thì dán chữ đề vào ô "Chữ của đề".', 'error'); return; }
    const b = busy(`Đang nhờ AI chép ${target.pages.length} trang đề...`);
    try {
      target.transcript = await transcribeExam(target, cfg);
      transcript.value = target.transcript;
      await save('Đã chép đề — kiểm tra lại chữ và công thức');
    } catch (e) {
      toast('Lỗi: ' + e.message, 'error');
    } finally { b.done(); }
  };

  // Đề một mã -> chuyển thành đề nhiều mã (đề hiện có thành mã đầu tiên)
  const toMulti = async () => {
    const c1 = prompt('Mã của đề đang nhập (vd 101):', '');
    if (!c1?.trim()) return;
    const c2 = prompt('Mã đề thêm mới (vd 102):', '');
    if (!c2?.trim() || c2.trim() === c1.trim()) return;
    exam.variants = [
      { code: c1.trim(), text: exam.text || '', answerKey: exam.answerKey || '', pages: exam.pages || [], transcript: exam.transcript || '', questions: exam.questions || [] },
      { code: c2.trim(), text: '', answerKey: '', pages: [], transcript: '', questions: [] },
    ];
    exam.text = ''; exam.answerKey = ''; exam.pages = []; exam.transcript = ''; exam.questions = [];
    await save('Đã chuyển thành đề nhiều mã');
    location.hash = `${self}&v=${encodeURIComponent(c2.trim())}`;
  };

  const delVariant = async () => {
    if (!confirm(`Xoá mã đề ${target.code}?`)) return;
    exam.variants = exam.variants.filter((v) => v !== target);
    await save('Đã xoá mã đề');
    location.hash = back;
  };

  const auto = target.questions?.length ? questionListText(target) : '';
  mount(h('div', { class: 'page' },
    header(title, { back }),
    h('main', { class: 'content' },
      isVariant ? null : field('Tên đề', name),
      isVariant ? null : h('p', { class: 'small muted' }, 'Học sinh làm trên giấy riêng (không chép đề) thì bắt buộc có đề ở đây — dán chữ, hoặc chụp/chọn PDF đề. Đề có nhiều mã: bấm "Đề có nhiều mã đề".'),
      h('section', { class: 'card' },
        h('h2', {}, 'Ảnh hoặc PDF đề'),
        h('div', { class: 'row wrap' },
          h('button', { class: 'btn', onclick: () => captureMany({
            title: 'Chụp đề', startCount: target.pages.length,
            onCapture: (f) => addPages(null, [f]),
            onDone: () => drawGallery(),
          }) }, '📷 Chụp đề'),
          h('button', { class: 'btn', onclick: () => addPages({ accept: 'image/*,application/pdf', multiple: true }) }, '🖼 Chọn ảnh / PDF')),
        gallery,
        h('small', { class: 'muted' }, 'Đề ngắn (≤ 6 trang) được gửi kèm ảnh mỗi lần chấm. Đề dài nên chép thành chữ một lần ("Chép đề bằng AI") rồi dùng lại cho mọi học sinh.')
      ),
      field('Chữ của đề', text),
      h('section', { class: 'card' },
        h('div', { class: 'row space' }, h('h2', {}, 'Đề do AI chép'), h('button', { class: 'btn small', onclick: transcribe }, 'Chép đề bằng AI')),
        transcript
      ),
      field('Đáp án / hướng dẫn chấm', key, 'Có đáp án thì AI chấm chính xác và rẻ hơn nhiều. Nhớ là đáp án KHÔNG thay được đề: AI vẫn cần chữ hoặc ảnh đề.'),
      h('details', { class: 'card', open: !!target.questions?.length },
        h('summary', {}, h('strong', {}, 'Danh sách câu và điểm (không bắt buộc)')),
        h('p', { class: 'small muted' }, 'Có danh sách này thì ứng dụng tự tính điểm trắc nghiệm, đúng/sai, trả lời ngắn theo đáp án, ghi đúng điểm tối đa từng câu tự luận, và báo câu AI bỏ sót.'),
        qs, qsInfo,
        auto ? h('pre', { class: 'prompt-view small' }, auto) : null),
      isVariant ? null : rosterCard(exam, save),
      h('div', { class: 'row wrap' },
        isVariant ? h('button', { class: 'btn danger', onclick: delVariant }, 'Xoá mã đề này') : h('button', { class: 'btn', onclick: toMulti }, 'Đề có nhiều mã đề')),
    )
  ));
}
