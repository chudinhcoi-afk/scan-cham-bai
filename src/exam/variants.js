// Đề nhiều mã đề: mỗi mã đề có chữ đề (học sinh không chép đề nên AI cần đọc đề),
// đáp án, và (nếu biết) danh sách câu kèm điểm tối đa để ứng dụng tự tính điểm phần
// trắc nghiệm / đúng-sai / trả lời ngắn. Hàm thuần, không phụ thuộc trình duyệt (có test).
//
// Đề nào cũng dùng được: đề soạn tay (dán chữ / ảnh / PDF, AI chép) hoặc nạp nhanh
// từ file MathBank (.mbpde.json) đã có sẵn nội dung câu hỏi, đáp án, lời giải, danh sách lớp.

export const KIND_LABEL = { TN: 'Trắc nghiệm', DS: 'Đúng/Sai', TLN: 'Trả lời ngắn', TL: 'Tự luận' };
export const SECTION_OF = {
  TN: 'Phần I. Trắc nghiệm',
  DS: 'Phần II. Đúng/Sai',
  TLN: 'Phần III. Trả lời ngắn',
  TL: 'Tự luận',
};

const r2 = (x) => Math.round(x * 100) / 100;
const fmtN = (n) => String(r2(n)).replace('.', ',');

// HTML của MathBank -> chữ thường, giữ công thức $...$
export function htmlToText(s) {
  return String(s ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Các ý a), b), c) của câu tự luận
export function essayParts(cauhoi) {
  const lines = htmlToText(cauhoi).split('\n');
  const parts = [];
  for (const ln of lines) {
    const m = ln.trim().match(/^([a-h])\s*\)/i);
    if (m) parts.push(m[1].toLowerCase());
  }
  return parts;
}

// Chia điểm tự luận: tổng còn lại chia đều cho các ý, làm tròn 0,25, ý cuối nhận phần dư.
function splitPoints(total, n) {
  if (n <= 0) return [];
  const each = Math.floor((total / n) * 4) / 4;
  const out = Array(n).fill(each);
  out[n - 1] = r2(total - each * (n - 1));
  return out;
}

export function isMathBank(json) {
  return json && json.format === 'MBP-DE-DINH-KY' && Array.isArray(json.data?.variants);
}

// File MathBank -> các trường của đề trong Kho đề
export function parseMathBank(json, { scale = 10 } = {}) {
  if (!isMathBank(json)) throw new Error('Không phải file đề MathBank (.mbpde.json)');
  const D = json.data;
  const p = D.diemMoiCau || {};
  const pTN = Number(p.TN) || 0.25, pDSy = Number(p.DSy) || 0.25, pTLN = Number(p.TLN) || 0.5;
  const info = D.info || {};
  const variants = D.variants.map((v) => buildVariant(v, { pTN, pDSy, pTLN, scale, tlPoints: Number(p.TL) || 0 }));
  const roster = (D.students || []).map((s, i) => ({
    stt: i + 1, name: String(s.name || '').trim(), code: s.made != null ? String(s.made) : '',
    sbd: s.sbd != null ? String(s.sbd) : '', lop: s.lop || '',
  })).filter((s) => s.name);
  return {
    name: json.title || D._mbpTitle || 'Đề MathBank',
    source: 'mathbank',
    info: { truong: info.truong || '', monHoc: info.monHoc || '', thoiGian: info.thoiGian || '', namHoc: info.namHoc || '' },
    points: { TN: pTN, DSy: pDSy, TLN: pTLN },
    dsMode: 'linear',
    variants,
    roster,
  };
}

function buildVariant(v, { pTN, pDSy, pTLN, scale, tlPoints }) {
  const TN = v.TN || [], DS = v.DS || [], TLN = v.TLN || [], TL = v.TL || [];
  const questions = [];
  const text = [];
  const key = [];

  if (TN.length) {
    text.push(`PHẦN I. TRẮC NGHIỆM NHIỀU LỰA CHỌN (mỗi câu ${fmtN(pTN)} điểm)`);
    TN.forEach((c, i) => {
      text.push(`Câu ${i + 1}. ${htmlToText(c.cauhoi)}`);
      text.push(['A', 'B', 'C', 'D'].filter((k) => c[k] != null).map((k) => `${k}. ${htmlToText(c[k])}`).join('   '));
      questions.push({ q: `I.${i + 1}`, kind: 'TN', section: SECTION_OF.TN, max: pTN, answer: String(c.dapan || '').trim().toUpperCase() });
    });
    key.push('Phần I: ' + TN.map((c, i) => `${i + 1}${String(c.dapan || '?').trim().toUpperCase()}`).join(' '));
  }
  if (DS.length) {
    text.push('', `PHẦN II. ĐÚNG/SAI (mỗi ý đúng ${fmtN(pDSy)} điểm)`);
    key.push('Phần II:');
    DS.forEach((c, i) => {
      text.push(`Câu ${i + 1}. ${htmlToText(c.dannhap)}`);
      const items = c.menhde || [];
      for (const m of items) text.push(`${m.label}) ${htmlToText(m.text)}`);
      const ans = items.map((m) => (m.dung ? 'Đ' : 'S')).join('');
      questions.push({ q: `II.${i + 1}`, kind: 'DS', section: SECTION_OF.DS, max: r2(pDSy * items.length), answer: ans, labels: items.map((m) => m.label) });
      key.push(`  Câu ${i + 1}: ` + items.map((m) => `${m.label} ${m.dung ? 'Đ' : 'S'}`).join(', '));
    });
  }
  if (TLN.length) {
    text.push('', `PHẦN III. TRẢ LỜI NGẮN (mỗi câu ${fmtN(pTLN)} điểm)`);
    key.push('Phần III:');
    TLN.forEach((c, i) => {
      text.push(`Câu ${i + 1}. ${htmlToText(c.cauhoi)}`);
      questions.push({ q: `III.${i + 1}`, kind: 'TLN', section: SECTION_OF.TLN, max: pTLN, answer: String(c.dapan ?? '').trim() });
      key.push(`  Câu ${i + 1}: ${String(c.dapan ?? '').trim()}${c.loigiai ? ` (Lời giải: ${htmlToText(c.loigiai).replace(/\n+/g, ' ')})` : ''}`);
    });
  }
  if (TL.length) {
    const used = questions.reduce((s, q) => s + q.max, 0);
    const remain = tlPoints > 0 ? tlPoints * TL.length : Math.max(0, r2(scale - used));
    text.push('', `PHẦN IV. TỰ LUẬN (${fmtN(remain)} điểm)`);
    key.push('Tự luận (hướng dẫn chấm):');
    const partsOf = TL.map((c) => essayParts(c.cauhoi));
    const slots = partsOf.reduce((s, ps) => s + Math.max(1, ps.length), 0);
    const pts = splitPoints(remain, slots);
    let k = 0;
    TL.forEach((c, i) => {
      text.push(`Câu ${i + 1}. ${htmlToText(c.cauhoi)}${c.hinhVe ? '\n[Đề có hình vẽ]' : ''}`);
      key.push(`  Câu ${i + 1}: ${htmlToText(c.loigiai)}`);
      const ps = partsOf[i];
      const base = TL.length === 1 ? 'TL' : `TL${i + 1}`;
      if (ps.length) for (const part of ps) questions.push({ q: `${base}.${part}`, kind: 'TL', section: SECTION_OF.TL, max: pts[k++] });
      else questions.push({ q: TL.length === 1 ? 'TL.1' : base, kind: 'TL', section: SECTION_OF.TL, max: pts[k++] });
    });
  }
  return {
    code: String(v.code ?? ''),
    text: text.join('\n'),
    answerKey: key.join('\n'),
    questions: questions.map((q) => ({ ...q, max: r2(q.max) })),
  };
}

// ---------------- Dùng chung cho mọi đề ----------------

// Đề cũ (một mã) cũng coi như một mã đề không tên.
export function examVariants(exam) {
  if (!exam) return [];
  if (Array.isArray(exam.variants) && exam.variants.length) return exam.variants;
  return [{ code: '', text: exam.text || '', answerKey: exam.answerKey || '', pages: exam.pages || [], transcript: exam.transcript || '', questions: exam.questions || [] }];
}

export function variantFor(exam, code) {
  const vs = examVariants(exam);
  if (!vs.length) return null;
  if (vs.length === 1 && !code) return vs[0];
  return vs.find((v) => String(v.code) === String(code ?? '')) || null;
}

// Đề + đáp án của một học sinh, dạng dùng cho prompt
export function examForVariant(exam, v, note = '') {
  if (!exam && !note) return null;
  if (!v) return { name: exam?.name, text: '', answerKey: '', pages: [], transcript: '', note, questions: [], code: '' };
  return {
    name: exam?.name || '',
    code: v.code || '',
    text: v.text || '',
    transcript: v.transcript || '',
    answerKey: v.answerKey || '',
    pages: v.pages || [],
    questions: v.questions || [],
    dsMode: exam?.dsMode || 'linear',
    note,
  };
}

// "Mã đề" HS ghi trên bài -> đúng mã có trong đề (bỏ khoảng trắng, chữ "Mã đề", số 0 đầu)
export function matchCode(exam, raw) {
  const s = String(raw ?? '').replace(/m[ãa]\s*đ[ềe]/i, '').replace(/[^0-9a-z]/gi, '').toLowerCase();
  if (!s) return '';
  const codes = examVariants(exam).map((v) => String(v.code));
  return codes.find((c) => c.toLowerCase() === s) || codes.find((c) => c.replace(/^0+/, '').toLowerCase() === s.replace(/^0+/, '')) || '';
}

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

// Tìm học sinh trong danh sách lớp: ưu tiên SBD, rồi tên (bỏ dấu), rồi mã đề nếu chỉ một em có mã đó.
export function matchRoster(roster, { name, sbd, code } = {}) {
  if (!roster?.length) return null;
  const sb = String(sbd ?? '').replace(/\D/g, '');
  if (sb) {
    const r = roster.find((s) => s.sbd && s.sbd.replace(/\D/g, '') === sb);
    if (r) return r;
  }
  const n = fold(name);
  if (n) {
    const exact = roster.filter((s) => fold(s.name) === n);
    if (exact.length === 1) return exact[0];
    if (exact.length > 1 && code) return exact.find((s) => s.code === String(code)) || exact[0];
    // Tên viết tắt / thiếu họ: khớp phần cuối của tên
    const tail = roster.filter((s) => fold(s.name).endsWith(n) || n.endsWith(fold(s.name).split(' ').slice(-2).join(' ')));
    if (tail.length === 1) return tail[0];
  }
  if (code) {
    const byCode = roster.filter((s) => s.code === String(code));
    if (byCode.length === 1) return byCode[0];
  }
  return null;
}

// ---------------- Tự tính điểm theo đáp án ----------------

export function parseChoice(s) {
  const t = String(s ?? '').toUpperCase().replace(/ĐÁP ÁN|CHỌN|PHƯƠNG ÁN/g, '');
  const m = t.match(/\b([A-D])\b/g) || t.match(/[A-D]/g);
  if (!m) return '';
  const set = [...new Set(m)];
  return set.length === 1 ? set[0] : set.join(''); // chọn nhiều đáp án -> sai
}

// "a Đ, b S, c Đ, d S" | "ĐSĐS" | "a) Đúng b) Sai ..." -> "ĐSĐS" ('?' cho ý không đọc được)
export function parseTrueFalse(s, labels = ['a', 'b', 'c', 'd']) {
  const t = String(s ?? '');
  const out = Array(labels.length).fill('?');
  const re = /([a-h])\s*[).:\-]?\s*(đúng|sai|đ|s|d|true|false|t|f)(?![a-zà-ỹ])/gi;
  let m, found = 0;
  while ((m = re.exec(t))) {
    const k = labels.indexOf(m[1].toLowerCase());
    if (k < 0) continue;
    const w = m[2].toLowerCase();
    out[k] = /^(đúng|đ|d|true|t)$/.test(w) ? 'Đ' : 'S';
    found++;
  }
  if (!found) {
    const seq = t.toUpperCase().replace(/ĐÚNG/g, 'Đ').replace(/SAI/g, 'S').replace(/[^ĐDS]/g, '').replace(/D/g, 'Đ');
    for (let i = 0; i < Math.min(seq.length, labels.length); i++) out[i] = seq[i];
  }
  return out.join('');
}

const numOf = (s) => {
  const t = String(s ?? '').trim().replace(/\s/g, '').replace(/^[a-z]+=/i, '').replace(',', '.');
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  const f = t.match(/^(-?\d+)\/(\d+)$/);
  if (f && +f[2]) return +f[1] / +f[2];
  return NaN;
};

export function sameShortAnswer(a, b) {
  const x = numOf(a), y = numOf(b);
  if (Number.isFinite(x) && Number.isFinite(y)) return Math.abs(x - y) < 1e-9;
  const n = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, '').replace(',', '.');
  return !!n(a) && n(a) === n(b);
}

const LADDER = [0, 0.1, 0.25, 0.5, 1];

// Điểm câu đúng/sai: "linear" mỗi ý đúng được max/số ý; "ladder" thang 0,1/0,25/0,5/1 (4 ý).
export function scoreTrueFalse(given, answer, max, mode = 'linear') {
  const n = answer.length;
  let k = 0;
  for (let i = 0; i < n; i++) if (given[i] === answer[i]) k++;
  if (mode === 'ladder' && n === 4) return { k, points: r2(LADDER[k] * max) };
  return { k, points: r2((k / n) * max) };
}

export const qKey = (q) => String(q).toLowerCase().replace(/^(câu|cau|bài|bai)\s*/i, '').replace(/[\s.:)]/g, '');

// Áp đáp án lên kết quả AI: phần TN/ĐS/TLN do ứng dụng tự tính từ "student_answer"
// (AI chỉ đọc bài), tự luận giữ điểm AI nhưng chặn trên bằng điểm tối đa.
// Câu có trong đề mà AI bỏ sót -> thêm mục "bỏ trống" cần xem lại (không thì tổng điểm sai).
// Mục giáo viên đã sửa tay (edited) được giữ nguyên.
// Trả về { items, missing } — missing là các mục mới thêm.
export function applyKey(items, variant, { dsMode = 'linear' } = {}) {
  const qs = variant?.questions || [];
  if (!qs.length) return { items, missing: [] };
  const byKey = new Map(qs.map((q) => [qKey(q.q), q]));
  const seen = new Set();
  for (const it of items) {
    const q = byKey.get(qKey(it.q));
    if (!q) {
      if (!it.edited) {
        it.needsReview = true;
        if (!/không có trong đề/.test(it.comment)) it.comment = `${it.comment} (câu không có trong đề — kiểm tra số câu)`.trim();
      }
      continue;
    }
    seen.add(qKey(q.q));
    it.section = q.section;
    it.kind = q.kind;
    if (it.edited) continue;
    it.max = q.max;
    if (q.kind === 'TN') {
      const g = parseChoice(it.studentAnswer);
      it.correctAnswer = q.answer;
      if (!g) { it.verdict = it.verdict === 'khong_doc_duoc' ? 'khong_doc_duoc' : 'bo_trong'; it.points = 0; }
      else { it.verdict = g === q.answer ? 'dung' : 'sai'; it.points = g === q.answer ? q.max : 0; }
    } else if (q.kind === 'DS') {
      const labels = q.labels || ['a', 'b', 'c', 'd'].slice(0, q.answer.length);
      const g = parseTrueFalse(it.studentAnswer, labels);
      const { k, points } = scoreTrueFalse(g, q.answer, q.max, dsMode);
      it.correctAnswer = labels.map((l, i) => `${l} ${q.answer[i]}`).join(', ');
      it.points = points;
      if (g.includes('?')) it.needsReview = true;
      it.verdict = g.replace(/\?/g, '') === '' ? 'bo_trong' : k === q.answer.length ? 'dung' : k === 0 ? 'sai' : 'mot_phan';
      if (k < q.answer.length && k > 0 && !it.fix) {
        it.fix = 'Ý sai: ' + labels.map((l, i) => (g[i] !== q.answer[i] ? `${l} phải là ${q.answer[i] === 'Đ' ? 'Đúng' : 'Sai'}` : null)).filter(Boolean).join('; ');
      }
    } else if (q.kind === 'TLN') {
      it.correctAnswer = q.answer;
      const blank = !String(it.studentAnswer || '').trim();
      if (blank) { it.verdict = it.verdict === 'khong_doc_duoc' ? 'khong_doc_duoc' : 'bo_trong'; it.points = 0; }
      else if (sameShortAnswer(it.studentAnswer, q.answer)) { it.verdict = 'dung'; it.points = q.max; }
      else if (Number.isFinite(numOf(it.studentAnswer)) && Number.isFinite(numOf(q.answer))) {
        // Hai con số khác nhau: sai, dù AI có cho đúng
        it.verdict = 'sai'; it.points = 0;
      } else {
        // Không so được bằng số (biểu thức, phân số viết kiểu khác...): giữ nhận định của AI, nhờ GV xem
        if (it.verdict === 'dung') { it.needsReview = true; it.points = q.max; }
        else { it.verdict = 'sai'; it.points = 0; }
      }
    } else {
      it.points = Math.min(it.points, q.max);
      if (it.points >= q.max && q.max > 0 && it.verdict === 'mot_phan') it.verdict = 'dung';
    }
  }
  const missing = qs.filter((q) => !seen.has(qKey(q.q))).map((q) => ({
    q: q.q, section: q.section, kind: q.kind, verdict: 'bo_trong', points: 0, max: q.max,
    studentAnswer: '', correctAnswer: q.kind === 'DS' ? (q.labels || ['a', 'b', 'c', 'd']).map((l, i) => `${l} ${q.answer[i]}`).join(', ') : (q.answer || ''),
    comment: 'AI không thấy bài làm câu này — kiểm tra lại', fix: '', errorText: '', needsReview: true, continues: false,
    box: null, errorBox: null, strikeBoxes: [], keyMissing: true,
  }));
  return { items, missing };
}

// Danh sách câu (để gửi AI): "I.1 (0,25đ) · I.2 (0,25đ) ..."
export function questionListText(v) {
  const qs = v?.questions || [];
  if (!qs.length) return '';
  const bySec = [];
  for (const q of qs) {
    let g = bySec.find((x) => x.section === q.section);
    if (!g) bySec.push((g = { section: q.section, list: [] }));
    g.list.push(`${q.q} (${fmtN(q.max)}đ)`);
  }
  return bySec.map((g) => `${g.section}: ${g.list.join(', ')}`).join('\n');
}

// Tổng điểm theo phần (Đại số 3/5, Hình học 2,25/5...)
export function sectionTotals(items) {
  const out = [];
  for (const it of items) {
    const name = it.section || '';
    if (!name) continue;
    let s = out.find((x) => x.name === name);
    if (!s) out.push((s = { name, points: 0, max: 0 }));
    s.points = r2(s.points + (it.points || 0));
    s.max = r2(s.max + (it.max || 0));
  }
  return out;
}

// ---------------- Nhập tay (đề không phải MathBank) ----------------

// Mỗi dòng: "câu | điểm | đáp án | phần" — đáp án A–D: trắc nghiệm; ĐSĐS: đúng/sai;
// đáp án khác: trả lời ngắn; bỏ trống: tự luận (AI chấm theo bước).
export function parseQuestionLines(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    const [q, pts, ans = '', sec = ''] = line.split('|').map((x) => x.trim());
    if (!q) continue;
    const max = Number(String(pts || '').replace(',', '.')) || 0;
    const a = ans.toUpperCase();
    let kind = 'TL', answer = ans;
    if (/^[A-D]$/.test(a)) { kind = 'TN'; answer = a; }
    else if (/^[ĐDS]{2,8}$/.test(a)) { kind = 'DS'; answer = a.replace(/D/g, 'Đ'); }
    else if (ans) kind = 'TLN';
    out.push({ q, kind, max, answer, section: sec || SECTION_OF[kind] });
  }
  return out;
}

export function questionsToLines(qs) {
  return (qs || []).map((q) => [q.q, fmtN(q.max), q.answer || '', q.section || ''].join(' | ')).join('\n');
}

// Danh sách lớp nhập tay: "Họ tên | mã đề | SBD" mỗi dòng
export function parseRosterLines(text) {
  return String(text || '').split('\n').map((l) => l.split(/[|\t;]/).map((x) => x.trim())).filter((a) => a[0])
    .map(([name, code = '', sbd = ''], i) => ({ stt: i + 1, name, code, sbd, lop: '' }));
}

export function rosterToLines(roster) {
  return (roster || []).map((s) => [s.name, s.code || '', s.sbd || ''].join(' | ')).join('\n');
}
