// Vẽ dấu chấm lên trang scan: dấu đúng/sai tại chỗ làm bài, gạch chân dòng sai,
// điểm từng câu, lời phê ở lề phải, tổng điểm ở trang đầu. Thêm trang bảng điểm cuối file.
// Vẽ bằng canvas nên tiếng Việt có dấu hiển thị đúng, PDF chỉ việc nhúng ảnh.
import { makeCanvas } from '../scan/image.js';
import { VERDICTS } from '../grading/prompt.js';
import { fmt } from '../grading/parse.js';

const RED = '#d32f2f';
const ORANGE = '#ef6c00';
const BLUE = '#1565c0';

export function markColor(v) {
  return v === 'khong_doc_duoc' ? ORANGE : RED;
}

function drawCheck(ctx, x, y, s) {
  ctx.beginPath();
  ctx.moveTo(x - s * 0.5, y);
  ctx.lineTo(x - s * 0.12, y + s * 0.4);
  ctx.lineTo(x + s * 0.55, y - s * 0.5);
  ctx.stroke();
}
function drawCross(ctx, x, y, s) {
  ctx.beginPath();
  ctx.moveTo(x - s * 0.42, y - s * 0.42); ctx.lineTo(x + s * 0.42, y + s * 0.42);
  ctx.moveTo(x + s * 0.42, y - s * 0.42); ctx.lineTo(x - s * 0.42, y + s * 0.42);
  ctx.stroke();
}

export function drawMark(ctx, verdict, x, y, s) {
  ctx.save();
  ctx.strokeStyle = markColor(verdict);
  ctx.fillStyle = markColor(verdict);
  ctx.lineWidth = Math.max(2, s * 0.13);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (verdict === 'dung') drawCheck(ctx, x, y, s);
  else if (verdict === 'sai') drawCross(ctx, x, y, s);
  else if (verdict === 'mot_phan') {
    drawCheck(ctx, x, y, s);
    ctx.beginPath();
    ctx.moveTo(x - s * 0.15, y + s * 0.05); ctx.lineTo(x + s * 0.35, y - s * 0.25);
    ctx.stroke();
  } else if (verdict === 'bo_trong') {
    ctx.beginPath(); ctx.moveTo(x - s * 0.45, y); ctx.lineTo(x + s * 0.45, y); ctx.stroke();
  } else {
    ctx.font = `bold ${s}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', x, y);
  }
  ctx.restore();
}

// Khoanh tròn đỏ (hình bầu dục, nét tay) quanh chỗ bắt đầu sai. Trả về điểm mép phải để nối sang lề.
export function circleError(ctx, box, W, H) {
  const [y0, x0, y1, x1] = box.map((v, i) => (v / 1000) * (i % 2 === 0 ? H : W));
  const pad = Math.max(6, W * 0.008);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const rx = Math.max((x1 - x0) / 2 + pad, W * 0.02), ry = Math.max((y1 - y0) / 2 + pad, W * 0.015);
  ctx.save();
  ctx.strokeStyle = RED;
  ctx.lineWidth = Math.max(2.5, W * 0.0028);
  ctx.lineCap = 'round';
  ctx.beginPath();
  // vòng hơi chéo và vẽ quá một chút như bút giáo viên
  ctx.ellipse(cx, cy, rx, ry, -0.04, -0.35, Math.PI * 2 + 0.25);
  ctx.stroke();
  ctx.restore();
  return { x: Math.min(W, cx + rx), y: cy };
}

export function wrapText(ctx, text, maxW) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width <= maxW || !line) line = t;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  return lines;
}

export const pointsLabel = (it) => (it.max > 0 ? `${fmt(it.points)}/${fmt(it.max)}` : fmt(it.points));

const PANEL_BG = '#fbf5f4';
const PANEL_LINE = '#ead7d4';
const DARK_RED = '#8e1f1a';

// Gạch ngang bước làm sai (nét hơi chéo như bút giáo viên)
export function strikeOut(ctx, box, W, H) {
  const [y0, x0, y1, x1] = box.map((v, i) => (v / 1000) * (i % 2 === 0 ? H : W));
  const my = (y0 + y1) / 2;
  ctx.save();
  ctx.strokeStyle = RED;
  ctx.lineWidth = Math.max(2, W * 0.0024);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, my + (y1 - y0) * 0.12);
  ctx.lineTo(x1, my - (y1 - y0) * 0.12);
  ctx.stroke();
  ctx.restore();
}

// Ghi điểm vào ô "Điểm" trên tờ bài
function writeScore(ctx, box, text, W, H, fs) {
  const [y0, x0, y1] = box.map((v, i) => (v / 1000) * (i % 2 === 0 ? H : W));
  const size = Math.max(fs * 1.4, Math.min((y1 - y0) * 0.95, fs * 2.4));
  ctx.save();
  ctx.fillStyle = RED;
  ctx.font = `bold ${Math.round(size)}px system-ui, sans-serif`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, x0 + size * 0.15, Math.min(H - 2, (y0 + y1) / 2 + size * 0.36));
  ctx.restore();
}

const anchorOf = (it, H) => {
  const b = it.box || it.errorBox;
  return b ? (b[0] / 1000) * H : null;
};

// Trang đã chấm kiểu bút đỏ của giáo viên:
//  - lề trái: điểm từng câu (✓ khi đủ điểm)
//  - trên bài: khoanh chỗ bắt đầu sai, gạch các bước sai, ghi điểm vào ô "Điểm"
//  - khung phải: "ĐỀ x · TRANG i/n", điểm từng phần, nhận xét chung, thẻ từng câu ngang hàng câu đó
// page: canvas trang đã xử lý; items: các mục thuộc trang này.
// opts: { pageNum, totalPages, code, sections:[{name,points,max}], summary, scoreText, scoreBox, focusId }
export function renderGradedPage(page, items, opts = {}) {
  const W = page.width, H = page.height;
  const L = Math.round(W * 0.085);
  const R = Math.round(W * 0.5);
  const c = makeCanvas(L + W + R, H);
  c.layout = { L, W, H, R };
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(page, L, 0);
  const fs0 = Math.max(12, Math.round(W * 0.021));

  // ---- trên bài làm ----
  ctx.save();
  ctx.translate(L, 0);
  for (const it of items) {
    for (const sb of it.strikeBoxes || []) strikeOut(ctx, sb, W, H);
    if (it.errorBox) circleError(ctx, it.errorBox, W, H);
    if (it.box && it.verdict === 'sai' && !it.errorBox) {
      const [y0, , y1, x1] = it.box.map((v, i) => (v / 1000) * (i % 2 === 0 ? H : W));
      const s = Math.min(W * 0.03, (y1 - y0) * 0.8);
      drawMark(ctx, 'sai', Math.min(W - s, x1 + s * 0.6), (y0 + y1) / 2, s);
    }
    if (it.box && it.verdict === 'khong_doc_duoc') {
      const [y0, , y1, x1] = it.box.map((v, i) => (v / 1000) * (i % 2 === 0 ? H : W));
      drawMark(ctx, 'khong_doc_duoc', Math.min(W - fs0, x1 + fs0), (y0 + y1) / 2, fs0 * 1.4);
    }
    if (opts.focusId === it.id && (it.box || it.errorBox)) {
      const [y0, x0, y1, x1] = (it.box || it.errorBox).map((v, i) => (v / 1000) * (i % 2 === 0 ? H : W));
      ctx.save();
      ctx.strokeStyle = BLUE; ctx.setLineDash([8, 6]); ctx.lineWidth = 3;
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      ctx.restore();
    }
  }
  if (opts.scoreBox && opts.scoreText) writeScore(ctx, opts.scoreBox, opts.scoreText, W, H, fs0);
  ctx.restore();

  // ---- lề trái: điểm từng câu ----
  {
    const f = Math.round(fs0 * 1.05);
    let last = -Infinity;
    const list = items.filter((it) => anchorOf(it, H) != null).sort((a, b) => anchorOf(a, H) - anchorOf(b, H));
    for (const it of list) {
      let y = Math.max(anchorOf(it, H) + f, last + f * 1.25);
      last = y;
      const full = it.max > 0 && it.points >= it.max;
      if (full) {
        drawMark(ctx, 'dung', L * 0.55, y - f * 0.35, f * 1.1);
      } else {
        ctx.fillStyle = markColor(it.verdict);
        ctx.font = `bold ${f}px system-ui, sans-serif`;
        ctx.textAlign = 'right';
        ctx.fillText(fmt(it.points), L - f * 0.35, y);
        ctx.textAlign = 'left';
      }
    }
  }

  // ---- khung phải ----
  const X = L + W;
  ctx.fillStyle = PANEL_BG;
  ctx.fillRect(X, 0, R, H);
  ctx.strokeStyle = PANEL_LINE;
  ctx.lineWidth = Math.max(1, W * 0.002);
  ctx.beginPath(); ctx.moveTo(X + 1, 0); ctx.lineTo(X + 1, H); ctx.stroke();
  const pad = Math.round(R * 0.07);
  const maxW = R - pad * 2;

  const layout = (fs) => {
    const lineH = fs * 1.32;
    const ops = []; // các lệnh vẽ: {t, x, y, font, color, align}
    let y = pad;
    const text = (t, x, yy, font, color, align = 'left') => ops.push({ t, x, y: yy, font, color, align });
    // Dòng đầu: ĐỀ x · TRANG i/n
    const headF = `bold ${Math.round(fs * 0.78)}px system-ui, sans-serif`;
    const head = [opts.code ? `ĐỀ ${opts.code}` : null, opts.totalPages ? `TRANG ${opts.pageNum}/${opts.totalPages}` : opts.pageNum ? `TRANG ${opts.pageNum}` : null].filter(Boolean).join('  ·  ');
    if (head) { y += fs * 0.9; text(head, X + pad, y, headF, '#a5534d'); y += fs * 0.5; }
    // Phần có câu trên trang này + điểm phần (tính trên cả bài)
    const onPage = [...new Set(items.map((it) => it.section).filter(Boolean))];
    const secs = (opts.sections || []).filter((s) => onPage.includes(s.name));
    if (secs.length === 1) {
      const big = Math.round(fs * 1.55);
      y += big * 1.1;
      ctx.font = `bold ${big}px system-ui, sans-serif`;
      const name = secs[0].name;
      text(name, X + pad, y, `bold ${big}px system-ui, sans-serif`, RED);
      text(`${fmt(secs[0].points)}/${fmt(secs[0].max)}`, X + R - pad, y, `bold ${Math.round(fs * 1.25)}px system-ui, sans-serif`, RED, 'right');
      y += fs * 0.6;
    } else if (secs.length > 1) {
      for (const sct of secs) {
        y += lineH * 1.05;
        text(sct.name, X + pad, y, `bold ${Math.round(fs * 1.08)}px system-ui, sans-serif`, RED);
        text(`${fmt(sct.points)}/${fmt(sct.max)}`, X + R - pad, y, `bold ${Math.round(fs * 1.08)}px system-ui, sans-serif`, RED, 'right');
      }
      y += fs * 0.5;
    }
    // Tổng điểm: trang đầu, khi tờ bài không có ô "Điểm"
    if (opts.scoreText && opts.showTotal) {
      const big = Math.round(fs * 1.9);
      y += big * 1.1;
      text('Điểm', X + pad, y, `bold ${Math.round(fs * 1.1)}px system-ui, sans-serif`, RED);
      text(opts.scoreText, X + R - pad, y, `bold ${big}px system-ui, sans-serif`, RED, 'right');
      y += fs * 0.5;
    }
    // Nhận xét chung
    if (opts.summary) {
      y += lineH * 1.2;
      text('Nhận xét', X + pad, y, `bold ${fs}px system-ui, sans-serif`, RED);
      ctx.font = `${Math.round(fs * 0.92)}px system-ui, sans-serif`;
      for (const ln of wrapText(ctx, opts.summary, maxW).slice(0, 8)) {
        y += lineH * 0.95;
        text(ln, X + pad, y, `${Math.round(fs * 0.92)}px system-ui, sans-serif`, DARK_RED);
      }
      y += fs * 0.4;
    }
    const lines = [];
    const sepY = [];
    // Thẻ từng câu, ngang hàng với câu trên bài
    const sorted = items.map((it, i) => ({ it, a: anchorOf(it, H), i }))
      .sort((p, q) => (p.a ?? 1e9) - (q.a ?? 1e9) || p.i - q.i);
    for (const { it, a } of sorted) {
      const body = [];
      ctx.font = `${Math.round(fs * 0.92)}px system-ui, sans-serif`;
      if (it.comment) body.push(...wrapText(ctx, it.comment, maxW).map((t) => ({ t, c: DARK_RED })));
      if (it.fix && it.verdict !== 'dung') body.push(...wrapText(ctx, 'Sửa: ' + it.fix, maxW).map((t) => ({ t, c: BLUE, b: true })));
      else if (it.verdict !== 'dung' && it.correctAnswer && !it.fix) body.push(...wrapText(ctx, 'Đáp án: ' + it.correctAnswer, maxW).map((t) => ({ t, c: DARK_RED })));
      const blockH = lineH * (1 + body.length * 0.95) + fs * 0.7;
      const top = Math.max(y + fs * 0.4, (a ?? 0) - fs * 0.2);
      sepY.push(top);
      let yy = top + lineH;
      const col = it.verdict === 'khong_doc_duoc' ? ORANGE : RED;
      text(`Câu ${it.q}${it.needsReview ? '  (xem lại)' : ''}`, X + pad, yy, `bold ${fs}px system-ui, sans-serif`, col);
      text(pointsLabel(it), X + R - pad, yy, `bold ${fs}px system-ui, sans-serif`, col, 'right');
      for (const ln of body) {
        yy += lineH * 0.95;
        text(ln.t, X + pad, yy, `${ln.b ? 'bold ' : ''}${Math.round(fs * 0.92)}px system-ui, sans-serif`, ln.c);
      }
      y = top + blockH;
      lines.push(top);
    }
    return { ops, sepY, bottom: y };
  };

  const footH = fs0 * 2.2;
  let fs = fs0, res = layout(fs);
  for (let k = 0; k < 5 && res.bottom > H - footH; k++) { fs *= 0.86; res = layout(fs); }
  ctx.strokeStyle = PANEL_LINE;
  ctx.lineWidth = Math.max(1, W * 0.0015);
  for (const sy of res.sepY) { ctx.beginPath(); ctx.moveTo(X + pad, sy); ctx.lineTo(X + R - pad, sy); ctx.stroke(); }
  for (const o of res.ops) {
    if (o.y > H - footH * 0.6) continue;
    ctx.font = o.font;
    ctx.fillStyle = o.color;
    ctx.textAlign = o.align;
    ctx.fillText(o.t, o.align === 'right' ? o.x : o.x, o.y);
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = '#a08f8c';
  ctx.font = `${Math.round(fs0 * 0.75)}px system-ui, sans-serif`;
  ctx.fillText('Khoanh chỗ bắt đầu sai · Gạch bước làm sai', X + pad, H - fs0 * 0.9);
  return c;
}

// Bảng điểm chi tiết (khổ A4), tự sang trang khi đề có hàng trăm câu.
export function renderSummaryPages(items, t, meta = {}) {
  const W = 1240, H = 1754, P = 70;
  const pages = [];
  let c, ctx, y;
  const cols = [
    { key: 'q', label: 'Câu', w: 80 },
    { key: 'v', label: 'Kết quả', w: 150 },
    { key: 'p', label: 'Điểm', w: 120 },
    { key: 'sa', label: 'HS trả lời', w: 200 },
    { key: 'ca', label: 'Đáp án', w: 200 },
    { key: 'cm', label: 'Nhận xét', w: W - 2 * P - 750 },
  ];
  const fs = 22, lineH = 30;
  const newPage = (first) => {
    c = makeCanvas(W, H);
    ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    y = P;
    if (first) {
      ctx.fillStyle = '#111';
      ctx.font = 'bold 40px system-ui, sans-serif';
      ctx.fillText('BẢNG ĐIỂM CHI TIẾT', P, y + 40); y += 70;
      ctx.font = '24px system-ui, sans-serif';
      const info = [
        meta.student ? `Học sinh / bài: ${meta.student}` : null,
        meta.exam ? `Đề: ${meta.exam}` : null,
        `Tổng: ${fmt(t.points)}${t.max ? ' / ' + fmt(t.max) : ''} điểm${t.onScale != null ? `  →  ${fmt(t.onScale)} / ${t.scale}` : ''}`,
        meta.sections?.length ? 'Theo phần: ' + meta.sections.map((x) => `${x.name} ${fmt(x.points)}/${fmt(x.max)}`).join('  ·  ') : null,
        `Số câu: ${t.count}  ·  ` + Object.entries(countVerdicts(items)).map(([k, n]) => `${VERDICTS[k]}: ${n}`).join('  ·  '),
        t.review ? `Có ${t.review} câu cần giáo viên xem lại.` : null,
        meta.date ? `Ngày chấm: ${meta.date}` : null,
      ].filter(Boolean);
      for (const ln of info) { ctx.fillText(ln, P, y + 26); y += 36; }
      if (meta.summary) {
        ctx.font = 'italic 22px system-ui, sans-serif';
        for (const ln of wrapText(ctx, 'Nhận xét chung: ' + meta.summary, W - 2 * P).slice(0, 6)) { ctx.fillText(ln, P, y + 24); y += 30; }
      }
      y += 20;
    }
    // tiêu đề bảng
    ctx.fillStyle = '#f5e3e2';
    ctx.fillRect(P, y, W - 2 * P, 44);
    ctx.fillStyle = '#111';
    ctx.font = 'bold 22px system-ui, sans-serif';
    let x = P + 10;
    for (const col of cols) { ctx.fillText(col.label, x, y + 30); x += col.w; }
    y += 50;
    pages.push(c);
  };
  newPage(true);
  for (const it of items) {
    ctx.font = `${fs}px system-ui, sans-serif`;
    const cells = {
      q: [String(it.q)],
      v: wrapText(ctx, VERDICTS[it.verdict] + (it.needsReview ? ' *' : ''), cols[1].w - 14),
      p: [pointsLabel(it)],
      sa: wrapText(ctx, it.studentAnswer, cols[3].w - 14).slice(0, 4),
      ca: wrapText(ctx, it.correctAnswer, cols[4].w - 14).slice(0, 4),
      cm: wrapText(ctx, [it.comment, it.fix && it.verdict !== 'dung' ? 'Sửa: ' + it.fix : ''].filter(Boolean).join(' · '), cols[5].w - 14).slice(0, 6),
    };
    const rows = Math.max(1, ...Object.values(cells).map((a) => a.length));
    const h = rows * lineH + 14;
    if (y + h > H - P) newPage(false);
    ctx.strokeStyle = '#e0e0e0';
    ctx.beginPath(); ctx.moveTo(P, y + h); ctx.lineTo(W - P, y + h); ctx.stroke();
    let x = P + 10;
    for (const col of cols) {
      ctx.fillStyle = col.key === 'v' || col.key === 'p' ? (it.verdict === 'dung' ? '#2e7d32' : markColor(it.verdict)) : '#222';
      cells[col.key].forEach((ln, k) => ctx.fillText(ln, x, y + 28 + k * lineH));
      x += col.w;
    }
    y += h;
  }
  pages.forEach((pc, i) => {
    const g = pc.getContext('2d');
    g.fillStyle = '#9e9e9e';
    g.font = '20px system-ui, sans-serif';
    g.textAlign = 'right';
    g.fillText(`Bảng điểm ${i + 1}/${pages.length}  ·  * cần xem lại`, W - P, H - 30);
  });
  return pages;
}

function countVerdicts(items) {
  const out = {};
  for (const it of items) out[it.verdict] = (out[it.verdict] || 0) + 1;
  return out;
}
