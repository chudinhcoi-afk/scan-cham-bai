import { questionListText } from '../exam/variants.js';

// Prompt chấm bài. Viết bằng tiếng Việt, yêu cầu AI trả về JSON để ứng dụng tự vẽ
// dấu chấm lên đúng chỗ trên file scan (không AI nào trả PDF đã chấm một cách tin cậy).

export const VERDICTS = {
  dung: 'Đúng',
  sai: 'Sai',
  mot_phan: 'Đúng một phần',
  bo_trong: 'Bỏ trống',
  khong_doc_duoc: 'Không đọc được',
};

export const RESULT_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          q: { type: 'string', description: 'Số câu/ý theo đề, vd "1", "2a", "Câu 3b"' },
          section: { type: 'string', description: 'Tên phần của đề chứa câu này, vd "Đại số", "Phần I", hoặc ""' },
          page: { type: 'integer', description: 'Số trang ghi ở góc ảnh bài làm' },
          box: { type: 'array', items: { type: 'number' }, description: '[ymin,xmin,ymax,xmax] 0-1000, hoặc []' },
          error_box: { type: 'array', items: { type: 'number' }, description: 'Khung sát chỗ BẮT ĐẦU sai, hoặc []' },
          strike_boxes: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'Khung các dòng/bước làm sai cần gạch, mỗi khung [ymin,xmin,ymax,xmax]' },
          error_text: { type: 'string', description: 'Đoạn học sinh viết sai, chép nguyên văn' },
          fix: { type: 'string', description: 'Cách sửa: viết lại bước đúng thay cho chỗ sai' },
          verdict: { type: 'string', enum: Object.keys(VERDICTS) },
          points: { type: 'number' },
          max_points: { type: 'number' },
          student_answer: { type: 'string' },
          correct_answer: { type: 'string' },
          comment: { type: 'string' },
          needs_review: { type: 'boolean' },
          continues: { type: 'boolean' },
        },
        required: ['q', 'section', 'page', 'box', 'error_box', 'strike_boxes', 'error_text', 'fix', 'verdict', 'points', 'max_points', 'student_answer', 'correct_answer', 'comment', 'needs_review', 'continues'],
        additionalProperties: false,
      },
    },
    papers: {
      type: 'array',
      description: 'Mỗi bài làm (mỗi học sinh) một mục',
      items: {
        type: 'object',
        properties: {
          page: { type: 'integer', description: 'Trang đầu tiên của bài' },
          student_name: { type: 'string' },
          exam_code: { type: 'string', description: 'Mã đề học sinh ghi trên bài, hoặc ""' },
          score_page: { type: 'integer', description: 'Trang có ô "Điểm", 0 nếu không có' },
          score_box: { type: 'array', items: { type: 'number' }, description: 'Khung chỗ trống để ghi điểm trong ô "Điểm", hoặc []' },
          summary: { type: 'string', description: 'Nhận xét chung 1–3 câu cho bài này' },
        },
        required: ['page', 'student_name', 'exam_code', 'score_page', 'score_box', 'summary'],
        additionalProperties: false,
      },
    },
    summary: { type: 'string' },
  },
  required: ['items', 'papers', 'summary'],
  additionalProperties: false,
};

export const DEFAULT_RULES = `- Trắc nghiệm nhiều lựa chọn: đúng đáp án được đủ điểm, sai hoặc chọn nhiều đáp án được 0.
- Trắc nghiệm đúng/sai (mỗi câu 4 ý a, b, c, d): nếu đề không nói khác thì đúng 1 ý được 0,1 điểm; 2 ý 0,25; 3 ý 0,5; cả 4 ý 1 điểm. Ghi kết quả từng ý trong student_answer, vd "a Đ, b S, c Đ, d Đ".
- Trả lời ngắn: so sánh giá trị cuối; kết quả tương đương (phân số rút gọn, số thập phân làm tròn đúng yêu cầu) vẫn được điểm.
- Tự luận: chấm theo từng bước. Đúng hướng nhưng sai tính toán ở bước cuối vẫn được điểm các bước trước. Kết quả đúng nhưng lập luận sai hoặc thiếu thì trừ điểm phần lập luận. Cách giải khác đáp án nhưng đúng thì vẫn cho đủ điểm.
- Làm tròn điểm từng câu đến 0,25 (trừ ý đúng/sai theo quy tắc trên).`;

export function systemPrompt(settings) {
  const scale = settings.scale || 10;
  return `Bạn là giáo viên ${settings.subject || 'Toán'} giàu kinh nghiệm, chấm bài viết tay của học sinh Việt Nam một cách công bằng, cẩn thận và nhất quán.

NHIỆM VỤ
Chấm bài làm trên các ảnh scan được gửi kèm. Mỗi ảnh bài làm có nhãn "Trang N" ở góc trên bên trái: dùng đúng số N đó cho trường "page".

ĐỀ BÀI
- Đề có thể được gửi dạng chữ, dạng ảnh có nhãn "ĐỀ", hoặc nằm ngay trên tờ bài làm (học sinh làm trực tiếp vào đề). Hãy tìm đề ở cả ba nơi.
- Nếu có đáp án/hướng dẫn chấm thì chấm theo đó. Nếu không có, tự giải cẩn thận từng câu trước khi chấm, ghi đáp án đúng vào "correct_answer".
- Điểm tối đa của mỗi câu lấy theo đề hoặc hướng dẫn chấm. Nếu không có, ghi max_points = 0 (ứng dụng sẽ tự quy đổi về thang ${scale}).

QUY TẮC CHẤM
${settings.rules?.trim() || DEFAULT_RULES}
${settings.extraRules?.trim() ? `\nYÊU CẦU RIÊNG CỦA GIÁO VIÊN (ưu tiên cao nhất)\n${settings.extraRules.trim()}\n` : ''}
TRUNG THỰC KHI KHÔNG CHẮC
- Chữ không đọc được, ảnh mờ, bị che: KHÔNG đoán. Đặt verdict "khong_doc_duoc", points 0, needs_review true, ghi lý do vào comment.
- Khi phân vân giữa hai mức điểm, chọn mức hợp lý nhất và đặt needs_review true.
- Câu học sinh không làm: verdict "bo_trong", points 0.

VỊ TRÍ ĐỂ ĐÁNH DẤU
- "box": khung bao phần bài làm của câu đó trên trang, dạng [ymin, xmin, ymax, xmax], toạ độ chuẩn hoá 0–1000 theo toàn bộ ảnh. Câu trắc nghiệm thì khung bao ô/chữ cái học sinh chọn. Không xác định được thì để [].
- "error_box": khung bao SÁT chỗ BẮT ĐẦU SAI — biểu thức, con số hay kí hiệu sai đầu tiên mà từ đó bài làm đi sai (không bao cả dòng dài hay cả bài). Ứng dụng sẽ khoanh tròn đỏ đúng chỗ này. Bắt buộc với mọi câu "sai" hoặc "mot_phan" có trình bày; câu đúng hoặc bỏ trống thì [].
- "strike_boxes": các khung bao những dòng/bước làm SAI (từ chỗ bắt đầu sai trở đi, các bước sai kéo theo) để ứng dụng gạch ngang, mỗi dòng một khung sát chữ. Câu đúng hoặc chỉ sai một chỗ nhỏ thì [] hoặc một khung.
- "section": tên phần của đề chứa câu (vd "Đại số", "Hình học", "Phần I. Trắc nghiệm"); đề không chia phần thì "".
- Bài làm một câu kéo sang trang sau: tạo mục ở trang bắt đầu; nếu trang sau không có trong lần gửi này thì đặt continues true và chấm phần thấy được.

NHẬN XÉT
- "comment": ngắn gọn (tối đa khoảng 20 từ), chỉ đúng chỗ sai và vì sao, vd "Sai dấu khi chuyển vế ở dòng 2". Câu đúng hoàn toàn có thể để trống.
- "error_text": chép nguyên văn đoạn học sinh viết sai ở chỗ khoanh, vd "2x = 6 + 2".
- "fix": SỬA LỖI — viết lại bước đúng thay cho chỗ sai, rồi đi tiếp tới kết quả nếu ngắn, vd "2x = 6 − 2 = 4 ⇒ x = 2". Viết ngắn gọn (tối đa khoảng 25 từ), kí hiệu toán thông thường (√, ², ⇒, ≤), không dùng LaTeX. Câu đúng thì để "".
- Trắc nghiệm / trả lời ngắn chỉ có đáp án, không có trình bày: error_box là chỗ đáp án học sinh chọn, fix là đáp án đúng kèm lý do ngắn nếu cần.
- "student_answer": đáp án/kết quả cuối của học sinh (ngắn).
- "summary": 1–3 câu nhận xét chung về phần bài trong lần gửi này.

THÔNG TIN BÀI LÀM ("papers")
- Mỗi bài làm (mỗi học sinh) một mục, "page" là trang đầu của bài đó. Chỉ tạo mục cho bài có trang đầu nằm trong lần gửi này.
- "student_name": họ tên học sinh ghi trên bài (không đọc được thì ""). "exam_code": mã đề học sinh ghi (chỉ số, vd "1003"; không có thì "").
- "score_page" và "score_box": nếu tờ bài có ô/dòng "Điểm" để giáo viên ghi điểm, cho số trang và khung chỗ TRỐNG ngay sau chữ "Điểm" (không bao chữ "Điểm"); không có thì 0 và [].
- "summary": nhận xét chung 1–3 câu cho cả bài: điểm mạnh, lỗi hay gặp, lời khuyên.

ĐẦU RA
Chỉ trả về MỘT đối tượng JSON hợp lệ, không có chữ nào ngoài JSON, đúng cấu trúc:
{"items":[{"q":"1","section":"","page":1,"box":[ymin,xmin,ymax,xmax],"error_box":[ymin,xmin,ymax,xmax],"strike_boxes":[[ymin,xmin,ymax,xmax]],"error_text":"","fix":"","verdict":"dung|sai|mot_phan|bo_trong|khong_doc_duoc","points":0.25,"max_points":0.25,"student_answer":"","correct_answer":"","comment":"","needs_review":false,"continues":false}],"papers":[{"page":1,"student_name":"","exam_code":"","score_page":1,"score_box":[ymin,xmin,ymax,xmax],"summary":""}],"summary":""}
Mỗi câu (hoặc mỗi ý nhỏ nếu đề chia điểm theo ý) là một mục. Nếu đề chia nhiều phần và đánh số lại từ 1 ở mỗi phần (vd Phần I, II, III), ghi q kèm số phần: "I.1", "II.3", "III.2". Sắp xếp theo thứ tự câu. Không bỏ sót câu nào có trong các trang được gửi.`;
}

// Đề + đáp án + danh sách câu của một mã đề (học sinh không chép đề nên phải gửi đề)
function examLines(exam, { examImagesCount = 0, heading = 'ĐỀ BÀI' } = {}) {
  const lines = [];
  const text = exam?.text?.trim() || exam?.transcript?.trim() || '';
  if (text) lines.push(`\n=== ${heading}${exam.code ? ` – MÃ ĐỀ ${exam.code}` : ''} ===\n` + text);
  if (exam?.answerKey?.trim()) lines.push(`\n=== ĐÁP ÁN / HƯỚNG DẪN CHẤM${exam.code ? ` – MÃ ĐỀ ${exam.code}` : ''} ===\n` + exam.answerKey.trim());
  const qs = exam?.questions || [];
  if (qs.length) {
    lines.push(`\n=== DANH SÁCH CÂU CẦN CHẤM${exam.code ? ` – MÃ ĐỀ ${exam.code}` : ''} (ghi đúng nhãn này vào "q", điểm tối đa trong ngoặc) ===`);
    lines.push(questionListText(exam));
    lines.push('Danh sách câu: ' + qs.map((q) => q.q).join(', '));
  }
  if (examImagesCount) lines.push(`\nĐề được gửi kèm ${examImagesCount} ảnh có nhãn "ĐỀ". Các ảnh có nhãn "Trang N" là bài làm.`);
  return lines;
}

const ANSWER_FORMAT = `\nCÁCH GHI "student_answer" KHI CÓ DANH SÁCH CÂU (ứng dụng tự so đáp án):
- Trắc nghiệm nhiều lựa chọn: đúng MỘT chữ cái học sinh chọn (A/B/C/D); chọn nhiều thì ghi tất cả, vd "A,C"; không chọn thì "".
- Đúng/sai: ghi từng ý, vd "a Đ, b S, c Đ, d S"; ý không đọc được ghi "?".
- Trả lời ngắn: chỉ ghi kết quả cuối học sinh viết, vd "2,5".
- Phần I/II/III đánh số lại từ Câu 1: Phần I Câu 3 -> "I.3", Phần II Câu 1 -> "II.1", Phần III Câu 2 -> "III.2". Tự luận theo nhãn trong danh sách (vd "TL.a").`;

// Phần chữ đi kèm từng lô (lần gửi)
export function batchText({ batch, totalBatches, pageNums, totalPages, exam, examImagesCount }) {
  const lines = [];
  const contiguous = pageNums.every((n, i) => i === 0 || n === pageNums[i - 1] + 1);
  const which = contiguous
    ? `Trang ${pageNums[0]}${pageNums.length > 1 ? '–' + pageNums[pageNums.length - 1] : ''}`
    : 'các Trang ' + pageNums.join(', ');
  lines.push(`Lần gửi ${batch}/${totalBatches}: bài làm gồm ${pageNums.length} trang (${which}) trong tổng số ${totalPages} trang của bài.`);
  if (totalBatches > 1) {
    lines.push('Chỉ chấm những câu có bài làm nằm trong các trang này. Các trang khác được chấm ở lần gửi khác.');
  }
  if (exam?.code) lines.push(`Học sinh làm MÃ ĐỀ ${exam.code}: chấm theo đúng đề và đáp án của mã đề này.`);
  lines.push(...examLines(exam, { examImagesCount }));
  if (exam?.questions?.length) lines.push(ANSWER_FORMAT);
  const hasText = !!(exam?.text?.trim() || exam?.transcript?.trim());
  if (!hasText && !examImagesCount) {
    lines.push('\nKhông có đề gửi riêng: đề nằm trên tờ bài làm hoặc hãy suy ra từ bài làm.');
  }
  if (exam?.note?.trim()) lines.push('\nGhi chú của giáo viên: ' + exam.note.trim());
  lines.push('\nTrả về JSON theo đúng cấu trúc đã nêu.');
  return lines.join('\n');
}

// Một file gồm bài của nhiều học sinh (chấm cả lớp bằng ô chat): trang đánh số liên tục,
// mỗi em kèm mã đề; đề + đáp án gửi một lần cho mỗi mã đề có mặt.
// students: [{ name, code, pageNums, exam }]
export function groupText({ students, totalPages, part, totalParts, note }) {
  const lines = [];
  lines.push(`File đính kèm gồm bài làm của ${students.length} học sinh, tổng ${totalPages} trang (nhãn "Trang N" đánh số liên tục cả file)${totalParts > 1 ? `, phần ${part}/${totalParts} của lớp` : ''}.`);
  lines.push('Chấm TỪNG bài theo đúng đề và đáp án của mã đề em đó làm:');
  const range = (ns) => (ns.length > 1 ? `Trang ${ns[0]}–${ns[ns.length - 1]}` : `Trang ${ns[0]}`);
  for (const s of students) lines.push(`- ${range(s.pageNums)}: ${s.name || 'học sinh chưa rõ tên'}${s.code ? ` – mã đề ${s.code}` : ''}`);
  lines.push('Mỗi mục trong "items" ghi "page" là số trang trong file này. "papers": mỗi học sinh một mục.');
  const seen = new Set();
  let anyQs = false;
  for (const s of students) {
    const key = s.exam?.code || '';
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(...examLines(s.exam));
    if (s.exam?.questions?.length) anyQs = true;
  }
  if (anyQs) lines.push(ANSWER_FORMAT);
  if (note?.trim()) lines.push('\nGhi chú của giáo viên: ' + note.trim());
  lines.push('\nTrả về JSON theo đúng cấu trúc đã nêu.');
  return lines.join('\n');
}

// Chép đề dài (ảnh/PDF scan) thành chữ một lần, dùng lại cho mọi lô và mọi học sinh.
export const TRANSCRIBE_PROMPT = `Chép lại đề bài trong các ảnh sau thành văn bản để dùng khi chấm bài.
Yêu cầu:
- Giữ nguyên số thứ tự câu, ý (a, b, c...), điểm của từng câu nếu đề có ghi.
- Công thức viết gọn kiểu LaTeX (vd x^2, \\frac{1}{2}, \\sqrt{3}).
- Trắc nghiệm: ghi đủ các phương án A, B, C, D.
- Nếu đề có hình vẽ/đồ thị/bảng: mô tả ngắn các thông tin cần để giải (số liệu, kí hiệu), ghi "[có hình]".
- Nếu trong ảnh có đáp án hoặc hướng dẫn chấm, chép riêng ở cuối dưới tiêu đề "ĐÁP ÁN".
- Không giải, không bình luận. Chỉ trả về văn bản đề.`;

// Prompt dùng cho chế độ thủ công: dán vào ChatGPT / Gemini / Claude / Copilot... kèm file PDF.
export function manualPrompt(settings, ctx) {
  return `${systemPrompt(settings)}

------------------------------
${ctx.students ? groupText(ctx) : batchText(ctx)}

(Ảnh bài làm nằm trong file PDF đính kèm, mỗi trang có nhãn "Trang N" ở góc trên.)

NẾU BÀI QUÁ DÀI, KHÔNG TRẢ LỜI HẾT TRONG MỘT LẦN: chấm trọn vẹn đến hết một trang rồi dừng (không bỏ dở giữa trang), đóng JSON cho hợp lệ và ghi vào "summary": "CHƯA XONG – còn từ Trang N". Ứng dụng sẽ tự gửi tiếp các trang còn lại.`;
}

// Trang nào trong lần gửi chưa có kết quả (AI bỏ sót hoặc dừng giữa chừng)?
// Trả về số trang cần gửi bổ sung và các mục nên bỏ (trang chấm dở).
export function findMissingPages(items, pageNums, { truncated = false, summary = '' } = {}) {
  const has = new Set(items.map((it) => it.page));
  let from = Infinity;
  const m = String(summary).match(/CHƯA XONG[^0-9]*?(\d+)/i);
  if (m) from = Number(m[1]);
  if (truncated && has.size) {
    // Bị cắt: trang cuối có kết quả có thể mới chấm dở -> chấm lại cả trang đó
    const last = Math.max(...pageNums.filter((p) => has.has(p)));
    from = Math.min(from, last);
  }
  const missing = pageNums.filter((p) => p >= from || !has.has(p));
  const keep = items.filter((it) => it.page < from);
  return { missing, keep };
}

// ---------------- Tách file cả lớp theo học sinh ----------------
export const HEADER_SCHEMA = {
  type: 'object',
  properties: {
    pages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          page: { type: 'integer' },
          student_name: { type: 'string' },
          sbd: { type: 'string' },
          exam_code: { type: 'string' },
          page_of: { type: 'string', description: 'Số trang ghi trên tờ, vd "1/2", hoặc ""' },
          first_page: { type: 'boolean', description: 'Trang đầu của một bài làm mới' },
        },
        required: ['page', 'student_name', 'sbd', 'exam_code', 'page_of', 'first_page'],
        additionalProperties: false,
      },
    },
  },
  required: ['pages'],
  additionalProperties: false,
};

// roster: [{name, code, sbd}] — giúp AI đọc tên viết tay
export function headerPrompt({ pageNums, totalPages, roster = [] }) {
  const lines = [
    'ĐỌC THÔNG TIN ĐẦU BÀI',
    `Các ảnh là phần đầu của từng trang trong file bài làm cả lớp (file gồm ${totalPages} trang; lần này gửi các Trang ${pageNums[0]}–${pageNums[pageNums.length - 1]}). Mỗi ảnh có nhãn "Trang N".`,
    'Với MỖI trang, đọc: họ tên học sinh, số báo danh (SBD), mã đề, số trang ghi trên tờ (vd "1/2" hay "Trang 2"), và cho biết đó có phải trang đầu của một bài làm mới không.',
    '- Trang không ghi tên (trang 2 của bài trước) thì student_name "" và first_page false.',
    '- Không đọc được thì để "". Không đoán.',
    '- Mã đề chỉ ghi số, vd "1003".',
  ];
  if (roster.length) {
    lines.push('', 'DANH SÁCH LỚP (tên viết tay khó đọc thì chọn tên gần nhất trong danh sách; đối chiếu SBD, mã đề):');
    for (const s of roster) lines.push(`- ${s.name} | mã đề ${s.code || '?'}${s.sbd ? ` | SBD ${s.sbd}` : ''}`);
  }
  lines.push('', 'Chỉ trả về JSON: {"pages":[{"page":1,"student_name":"","sbd":"","exam_code":"","page_of":"","first_page":true}]}');
  return lines.join('\n');
}
