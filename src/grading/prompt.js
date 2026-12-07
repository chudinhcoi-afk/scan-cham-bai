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
          page: { type: 'integer', description: 'Số trang ghi ở góc ảnh bài làm' },
          box: { type: 'array', items: { type: 'number' }, description: '[ymin,xmin,ymax,xmax] 0-1000, hoặc []' },
          error_box: { type: 'array', items: { type: 'number' }, description: 'Khung sát chỗ BẮT ĐẦU sai, hoặc []' },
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
        required: ['q', 'page', 'box', 'error_box', 'error_text', 'fix', 'verdict', 'points', 'max_points', 'student_answer', 'correct_answer', 'comment', 'needs_review', 'continues'],
        additionalProperties: false,
      },
    },
    summary: { type: 'string' },
  },
  required: ['items', 'summary'],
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
- Bài làm một câu kéo sang trang sau: tạo mục ở trang bắt đầu; nếu trang sau không có trong lần gửi này thì đặt continues true và chấm phần thấy được.

NHẬN XÉT
- "comment": ngắn gọn (tối đa khoảng 20 từ), chỉ đúng chỗ sai và vì sao, vd "Sai dấu khi chuyển vế ở dòng 2". Câu đúng hoàn toàn có thể để trống.
- "error_text": chép nguyên văn đoạn học sinh viết sai ở chỗ khoanh, vd "2x = 6 + 2".
- "fix": SỬA LỖI — viết lại bước đúng thay cho chỗ sai, rồi đi tiếp tới kết quả nếu ngắn, vd "2x = 6 − 2 = 4 ⇒ x = 2". Viết ngắn gọn (tối đa khoảng 25 từ), kí hiệu toán thông thường (√, ², ⇒, ≤), không dùng LaTeX. Câu đúng thì để "".
- Trắc nghiệm / trả lời ngắn chỉ có đáp án, không có trình bày: error_box là chỗ đáp án học sinh chọn, fix là đáp án đúng kèm lý do ngắn nếu cần.
- "student_answer": đáp án/kết quả cuối của học sinh (ngắn).
- "summary": 1–3 câu nhận xét chung về phần bài trong lần gửi này.

ĐẦU RA
Chỉ trả về MỘT đối tượng JSON hợp lệ, không có chữ nào ngoài JSON, đúng cấu trúc:
{"items":[{"q":"1","page":1,"box":[ymin,xmin,ymax,xmax],"error_box":[ymin,xmin,ymax,xmax],"error_text":"","fix":"","verdict":"dung|sai|mot_phan|bo_trong|khong_doc_duoc","points":0.25,"max_points":0.25,"student_answer":"","correct_answer":"","comment":"","needs_review":false,"continues":false}],"summary":""}
Mỗi câu (hoặc mỗi ý nhỏ nếu đề chia điểm theo ý) là một mục. Nếu đề chia nhiều phần và đánh số lại từ 1 ở mỗi phần (vd Phần I, II, III), ghi q kèm số phần: "I.1", "II.3", "III.2". Sắp xếp theo thứ tự câu. Không bỏ sót câu nào có trong các trang được gửi.`;
}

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
  if (exam?.text?.trim()) {
    lines.push('\n=== ĐỀ BÀI ===\n' + exam.text.trim());
  }
  if (exam?.answerKey?.trim()) {
    lines.push('\n=== ĐÁP ÁN / HƯỚNG DẪN CHẤM ===\n' + exam.answerKey.trim());
  }
  if (examImagesCount) {
    lines.push(`\nĐề được gửi kèm ${examImagesCount} ảnh có nhãn "ĐỀ". Các ảnh có nhãn "Trang N" là bài làm.`);
  }
  if (!exam?.text?.trim() && !examImagesCount) {
    lines.push('\nKhông có đề gửi riêng: đề nằm trên tờ bài làm hoặc hãy suy ra từ bài làm.');
  }
  if (exam?.note?.trim()) lines.push('\nGhi chú của giáo viên: ' + exam.note.trim());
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
${batchText(ctx)}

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
