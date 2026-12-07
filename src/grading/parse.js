// Đọc JSON kết quả từ AI một cách "dễ tính": AI có thể bọc trong ```json, thêm chữ thừa,
// hoặc bị cắt giữa chừng khi bài quá dài. Hàm thuần, không phụ thuộc trình duyệt (có test).

const VERDICT_SET = new Set(['dung', 'sai', 'mot_phan', 'bo_trong', 'khong_doc_duoc']);
const VERDICT_ALIASES = {
  'đúng': 'dung', correct: 'dung', true: 'dung',
  'sai': 'sai', wrong: 'sai', incorrect: 'sai', false: 'sai',
  'một phần': 'mot_phan', 'mot phan': 'mot_phan', partial: 'mot_phan',
  'bỏ trống': 'bo_trong', blank: 'bo_trong', empty: 'bo_trong',
  'không đọc được': 'khong_doc_duoc', unreadable: 'khong_doc_duoc',
};

export function extractJson(text) {
  if (text == null) throw new Error('AI không trả về nội dung');
  let s = String(text).trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const start = s.search(/[{[]/);
  if (start < 0) throw new Error('Không tìm thấy JSON trong câu trả lời');
  s = s.slice(start);
  try {
    return JSON.parse(s);
  } catch {}
  // Cắt phần thừa sau JSON
  const end = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
  if (end > 0) {
    try {
      return JSON.parse(s.slice(0, end + 1));
    } catch {}
  }
  // Bị cắt giữa chừng: giữ lại các mục hoàn chỉnh trong "items"
  const repaired = repairTruncated(s);
  if (repaired) return repaired;
  throw new Error('JSON không hợp lệ (có thể câu trả lời bị cắt). Hãy giảm số trang mỗi lần gửi.');
}

function repairTruncated(s) {
  const at = s.indexOf('"items"');
  if (at < 0) return null;
  const arrStart = s.indexOf('[', at);
  if (arrStart < 0) return null;
  const items = [];
  let depth = 0, inStr = false, esc = false, objStart = -1;
  for (let i = arrStart + 1; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') { if (depth === 0) objStart = i; depth++; }
    else if (ch === '}') {
      depth--;
      if (depth === 0 && objStart >= 0) {
        try { items.push(JSON.parse(s.slice(objStart, i + 1))); } catch {}
        objStart = -1;
      }
    } else if (ch === ']' && depth === 0) break;
  }
  if (!items.length) return null;
  return { items, summary: '', truncated: true };
}

const num = (v, d = 0) => {
  if (typeof v === 'string') v = v.replace(',', '.');
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

function normBox(b) {
  if (!Array.isArray(b) || b.length !== 4) return null;
  const v = b.map((x) => num(x, NaN));
  if (v.some((x) => !Number.isFinite(x))) return null;
  // Một số AI trả 0..1 thay vì 0..1000
  const scale = v.every((x) => x <= 1.0001) ? 1000 : 1;
  let [y0, x0, y1, x1] = v.map((x) => Math.min(1000, Math.max(0, x * scale)));
  if (y1 < y0) [y0, y1] = [y1, y0];
  if (x1 < x0) [x0, x1] = [x1, x0];
  if (y1 - y0 < 2 && x1 - x0 < 2) return null;
  return [y0, x0, y1, x1];
}

function normVerdict(v, points, max) {
  const key = String(v ?? '').trim().toLowerCase();
  if (VERDICT_SET.has(key)) return key;
  if (VERDICT_ALIASES[key]) return VERDICT_ALIASES[key];
  if (max > 0) return points >= max ? 'dung' : points > 0 ? 'mot_phan' : 'sai';
  return 'sai';
}

// pageMap: số trang AI thấy -> id trang thật; validPages: các số trang hợp lệ của lô
export function normalizeItems(raw, { validPages, batchIndex }) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [];
  const fallbackPage = validPages?.[0] ?? 1;
  return list
    .filter((it) => it && typeof it === 'object')
    .map((it, i) => {
      const points = Math.max(0, num(it.points ?? it.score));
      const max = Math.max(0, num(it.max_points ?? it.max ?? it.maxPoints));
      let page = Math.round(num(it.page, fallbackPage));
      let needsReview = !!it.needs_review;
      if (validPages && !validPages.includes(page)) {
        page = fallbackPage;
        needsReview = true;
      }
      return {
        id: `b${batchIndex}-${i}`,
        q: String(it.q ?? it.question ?? i + 1).trim(),
        section: String(it.section ?? '').trim(),
        page,
        box: normBox(it.box),
        errorBox: normBox(it.error_box),
        strikeBoxes: (Array.isArray(it.strike_boxes) ? it.strike_boxes : []).map(normBox).filter(Boolean).slice(0, 12),
        errorText: String(it.error_text ?? '').trim(),
        fix: String(it.fix ?? it.correction ?? '').trim(),
        verdict: normVerdict(it.verdict, points, max),
        points: max > 0 ? Math.min(points, max) : points,
        max,
        studentAnswer: String(it.student_answer ?? '').trim(),
        correctAnswer: String(it.correct_answer ?? '').trim(),
        comment: String(it.comment ?? '').trim(),
        needsReview,
        continues: !!it.continues,
        batch: batchIndex,
      };
    });
}

// Thông tin từng bài làm: tên, mã đề, ô "Điểm", nhận xét chung
export function normalizePapers(raw, { validPages } = {}) {
  const list = Array.isArray(raw?.papers) ? raw.papers : [];
  return list
    .filter((p) => p && typeof p === 'object')
    .map((p) => {
      const page = Math.round(num(p.page, validPages?.[0] ?? 1));
      const scorePage = Math.round(num(p.score_page, 0));
      return {
        page,
        studentName: String(p.student_name ?? '').trim(),
        examCode: String(p.exam_code ?? '').replace(/m[ãa]\s*đ[ềe]\s*:?/i, '').trim(),
        scorePage: validPages && !validPages.includes(scorePage) ? 0 : scorePage,
        scoreBox: normBox(p.score_box),
        summary: String(p.summary ?? '').trim(),
      };
    })
    .filter((p) => !validPages || validPages.includes(p.page));
}

// Sắp xếp số câu "tự nhiên": 2 < 10, "3a" < "3b" < "4"
export function compareQ(a, b) {
  const pa = String(a).match(/\d+|\D+/g) || [];
  const pb = String(b).match(/\d+|\D+/g) || [];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i], y = pb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny && +x !== +y) return +x - +y;
    if (x !== y) return x.localeCompare(y, 'vi');
  }
  return 0;
}

const qKey = (q) => String(q).toLowerCase().replace(/^(câu|cau|bài|bai)\s*/i, '').replace(/[\s.:)]/g, '');

// Gộp kết quả các lô. Một câu xuất hiện ở hai lô liền nhau trên hai trang kề nhau
// (bài làm vắt qua ranh giới lô) chỉ giữ một mục, điểm cao hơn, và đánh dấu để xem lại.
// Câu trùng số nhưng ở xa nhau (đề đánh số lại theo phần) được giữ cả hai.
export function mergeBatches(batches) {
  const all = [];
  for (const b of batches) if (b.status === 'done' && Array.isArray(b.items)) all.push(...b.items);
  const kept = [];
  const lastByKey = new Map();
  for (const it of all) {
    const k = qKey(it.q);
    const prev = lastByKey.get(k);
    if (prev && prev.batch !== it.batch && Math.abs(prev.page - it.page) <= 1) {
      const keep = it.points > prev.points || (it.points === prev.points && it.max > prev.max) ? it : prev;
      const drop = keep === it ? prev : it;
      keep.needsReview = true;
      if (!keep.comment.includes('(trùng')) {
        keep.comment = `${keep.comment} (trùng ở trang ${drop.page}: ${fmt(drop.points)}đ)`.trim();
      }
      if (keep === it) kept[kept.indexOf(prev)] = it;
      lastByKey.set(k, keep);
      continue;
    }
    kept.push(it);
    lastByKey.set(k, it);
  }
  // Giữ thứ tự theo trang rồi theo vị trí trên trang: đúng thứ tự học sinh làm,
  // kể cả khi đề đánh số lại ở mỗi phần.
  return kept
    .map((it, i) => ({ it, i }))
    .sort((a, b) => a.it.page - b.it.page || (a.it.box && b.it.box ? a.it.box[0] - b.it.box[0] : 0) || a.i - b.i)
    .map((x) => x.it);
}

export function totals(items, scale = 10) {
  let points = 0, max = 0, unknownMax = 0, review = 0;
  for (const it of items) {
    points += it.points;
    if (it.max > 0) max += it.max; else unknownMax++;
    if (it.needsReview) review++;
  }
  points = Math.round(points * 100) / 100;
  max = Math.round(max * 100) / 100;
  let onScale = null;
  if (max > 0 && !unknownMax) {
    onScale = Math.abs(max - scale) < 0.01 ? points : Math.round((points / max) * scale * 100) / 100;
  } else if (items.length && unknownMax === items.length) {
    // Không biết điểm tối đa: coi mỗi câu ngang nhau
    const ok = items.reduce((s, it) => s + (it.verdict === 'dung' ? 1 : it.verdict === 'mot_phan' ? 0.5 : 0), 0);
    onScale = Math.round((ok / items.length) * scale * 100) / 100;
  }
  return { points, max, onScale, scale, count: items.length, unknownMax, review };
}

export function fmt(n) {
  if (n == null) return '?';
  return String(Math.round(n * 100) / 100).replace('.', ',');
}
