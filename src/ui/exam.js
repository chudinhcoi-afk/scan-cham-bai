// Kho đề: nhập đề bằng chữ, ảnh chụp hoặc PDF; đáp án; chép đề bằng AI một lần dùng cho cả lớp.
import { h, mount, header, toast, busy, pickFiles } from './dom.js';
import { get, put } from '../db.js';
import { blobToCanvas, canvasToBlob, detectPaper, processPage, scaleCanvas } from '../scan/image.js';
import { pdfToImageBlobs, pdfToText } from '../scan/pdfimport.js';
import { loadSettings, aiConfig } from './settings.js';
import { transcribeExam } from '../grading/runner.js';

export async function renderExam(id, back = '#/') {
  const exam = await get('exams', id);
  if (!exam) { location.hash = back; return; }
  exam.pages ||= [];
  const save = async (msg) => { await put('exams', exam); if (msg) toast(msg); };

  const name = h('input', { value: exam.name, onchange: async (e) => { exam.name = e.target.value.trim() || exam.name; await save('Đã lưu'); } });
  const text = h('textarea', { rows: 10, placeholder: 'Dán chữ của đề vào đây (chép từ Word, hoặc nhập tay). Có thể để trống nếu chỉ có ảnh/PDF.' });
  text.value = exam.text || '';
  text.addEventListener('change', () => { exam.text = text.value; save('Đã lưu đề'); });
  const key = h('textarea', { rows: 6, placeholder: 'Vd:\nPhần I: 1A 2C 3B 4D ...\nPhần II: 1) a Đ b S c Đ d S ...\nPhần III: 1) 2,5  2) -3 ...\nTự luận: Câu 1 (1 điểm) ... hướng dẫn chấm từng bước' });
  key.value = exam.answerKey || '';
  key.addEventListener('change', () => { exam.answerKey = key.value; save('Đã lưu đáp án'); });
  const transcript = h('textarea', { rows: 8, placeholder: 'Chữ của đề do AI chép từ ảnh sẽ hiện ở đây (sửa được).' });
  transcript.value = exam.transcript || '';
  transcript.addEventListener('change', () => { exam.transcript = transcript.value; save('Đã lưu'); });

  const gallery = h('div', { class: 'thumb-grid' });
  const drawGallery = () => gallery.replaceChildren(...exam.pages.map((b, i) => h('div', { class: 'thumb' },
    h('img', { src: URL.createObjectURL(b), alt: `Đề trang ${i + 1}` }),
    h('div', { class: 'thumb-bar' }, h('span', {}, `Đề ${i + 1}`), h('button', { class: 'mini', onclick: async () => {
      if (!confirm('Xoá trang đề này?')) return;
      exam.pages.splice(i, 1); await save(); drawGallery();
    } }, '×')))));
  drawGallery();

  const addPages = async (opts) => {
    const files = await pickFiles(opts);
    if (!files.length) return;
    const b = busy('Đang đọc đề...');
    try {
      for (const f of files) {
        if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
          // PDF soạn bằng Word thường có sẵn chữ: lấy luôn, khỏi tốn AI
          const t = await pdfToText(f).catch(() => '');
          if (t.replace(/--- Trang đề \d+ ---/g, '').trim().length > 80 && !exam.text) {
            exam.text = t;
            text.value = t;
            toast('Đã lấy chữ có sẵn trong PDF. Kiểm tra công thức, vì PDF có thể mất kí hiệu toán.');
          }
          for (const pb of await pdfToImageBlobs(f, { onProgress: (i, n) => b.set(`PDF trang ${i}/${n}`) })) exam.pages.push(pb);
        } else {
          const c = await blobToCanvas(f);
          const pg = { original: await canvasToBlob(c), corners: detectPaper(c), filter: 'magic', rotation: 0 };
          exam.pages.push(await canvasToBlob(scaleCanvas(await processPage(pg), 2000), 'image/jpeg', 0.88));
        }
      }
      await save(`Đề có ${exam.pages.length} trang`);
    } catch (e) {
      toast('Lỗi: ' + e.message, 'error');
    } finally { b.done(); }
    drawGallery();
  };

  const transcribe = async () => {
    if (!exam.pages.length) { toast('Chưa có ảnh đề'); return; }
    const settings = await loadSettings();
    const cfg = aiConfig(settings);
    if (cfg.provider !== 'mock' && !cfg.apiKey) { toast('Cần khoá API trong Cài đặt', 'error'); return; }
    const b = busy(`Đang nhờ AI chép ${exam.pages.length} trang đề...`);
    try {
      exam.transcript = await transcribeExam(exam, cfg);
      transcript.value = exam.transcript;
      await save('Đã chép đề — kiểm tra lại chữ và công thức');
    } catch (e) {
      toast('Lỗi: ' + e.message, 'error');
    } finally { b.done(); }
  };

  const field = (label, el, hint) => h('label', { class: 'field' }, h('span', {}, label), el, hint ? h('small', {}, hint) : null);

  mount(h('div', { class: 'page' },
    header('Đề / đáp án', { back }),
    h('main', { class: 'content' },
      field('Tên đề', name),
      h('section', { class: 'card' },
        h('h2', {}, 'Ảnh hoặc PDF đề'),
        h('div', { class: 'row wrap' },
          h('button', { class: 'btn', onclick: () => addPages({ accept: 'image/*', multiple: false, capture: 'environment' }) }, '📷 Chụp đề'),
          h('button', { class: 'btn', onclick: () => addPages({ accept: 'image/*,application/pdf', multiple: true }) }, '🖼 Chọn ảnh / PDF')),
        gallery,
        h('small', { class: 'muted' }, `Đề ngắn (≤ 6 trang) được gửi kèm ảnh mỗi lần chấm. Đề dài sẽ được AI chép thành chữ một lần rồi dùng lại cho mọi lô và mọi học sinh.`)
      ),
      field('Chữ của đề (nếu có)', text),
      h('section', { class: 'card' },
        h('div', { class: 'row space' }, h('h2', {}, 'Đề do AI chép'), h('button', { class: 'btn small', onclick: transcribe }, 'Chép đề bằng AI')),
        transcript
      ),
      field('Đáp án / hướng dẫn chấm (không bắt buộc)', key, 'Có đáp án thì AI chấm chính xác và rẻ hơn nhiều, nhất là bài tập tháng hàng trăm câu trắc nghiệm.'),
    )
  ));
}
