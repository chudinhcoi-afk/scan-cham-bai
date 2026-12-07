// Tách file bài làm cả lớp thành từng học sinh. Hàm thuần (có test).
// Một "đoạn" (segment) = một bài: { start (chỉ số trang 0-based), name, code, sbd }.
import { matchRoster, matchCode } from './variants.js';

export function segmentsEven(nPages, per, roster = []) {
  const n = Math.max(1, Math.floor(per) || 1);
  const out = [];
  for (let s = 0, k = 0; s < nPages; s += n, k++) {
    const r = roster[k];
    out.push({ start: s, name: r?.name || '', code: r?.code || '', sbd: r?.sbd || '' });
  }
  return out;
}

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();

// Kết quả AI đọc đầu trang -> các bài. Trang mới bắt đầu bài khi: AI báo first_page,
// hoặc ghi "1/…", hoặc tên / mã đề / SBD khác trang trước.
export function segmentsFromHeaders(headers, nPages, exam) {
  const byPage = new Map((headers || []).map((h) => [Number(h.page), h]));
  const segs = [];
  let cur = null;
  for (let i = 0; i < nPages; i++) {
    const h = byPage.get(i + 1) || {};
    const name = String(h.student_name || '').trim();
    const sbd = String(h.sbd || '').trim();
    const code = exam ? matchCode(exam, h.exam_code) || '' : String(h.exam_code || '').trim();
    const pageOf = String(h.page_of || '');
    const firstByNumber = /^\s*(trang\s*)?1\s*(\/|$)/i.test(pageOf);
    const differs = cur && ((name && cur.name && fold(name) !== fold(cur.name)) || (code && cur.code && code !== cur.code) || (sbd && cur.sbd && sbd !== cur.sbd));
    if (!cur || h.first_page || firstByNumber || differs) {
      cur = { start: i, name, code, sbd };
      segs.push(cur);
    } else {
      cur.name ||= name; cur.code ||= code; cur.sbd ||= sbd;
    }
  }
  // Đối chiếu danh sách lớp: chuẩn hoá tên, lấy mã đề / SBD theo danh sách nếu thiếu
  if (exam?.roster?.length) {
    for (const s of segs) {
      const r = matchRoster(exam.roster, s);
      if (r) {
        s.readName = s.name;
        s.name = r.name;
        s.sbd ||= r.sbd;
        if (!s.code) s.code = r.code;
        else if (r.code && r.code !== s.code) s.codeConflict = r.code; // bài ghi khác danh sách
      }
    }
  }
  return segs;
}

// Trang thuộc từng đoạn
export function segmentPages(segs, pageIds) {
  const sorted = [...segs].sort((a, b) => a.start - b.start);
  return sorted.map((s, i) => pageIds.slice(s.start, i + 1 < sorted.length ? sorted[i + 1].start : pageIds.length));
}

// Kiểm tra trước khi chấm: thiếu mã đề, trùng tên, mã đề không có trong đề
export function segmentProblems(segs, exam) {
  const multi = (exam?.variants?.length || 0) > 0;
  const codes = new Set((exam?.variants || []).map((v) => String(v.code)));
  const seen = new Map();
  return segs.map((s) => {
    const p = [];
    if (multi && !s.code) p.push('chưa có mã đề');
    else if (multi && !codes.has(String(s.code))) p.push(`mã đề ${s.code} không có trong đề`);
    if (s.codeConflict) p.push(`danh sách lớp ghi mã ${s.codeConflict}`);
    const k = fold(s.name);
    if (k) {
      if (seen.has(k)) p.push('trùng tên với bài khác');
      seen.set(k, true);
    } else p.push('chưa có tên');
    return p;
  });
}
