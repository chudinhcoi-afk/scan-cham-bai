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

// page: canvas của trang đã xử lý. items: các mục thuộc trang này.
// opts: { pageNum, totalLine?, scoreBig?, scale, comments: true }
export function renderGradedPage(page, items, opts = {}) {
  const W = page.width, H = page.height;
  const M = Math.round(W * 0.34);
  const c = makeCanvas(W + M, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(page, 0, 0);
  ctx.strokeStyle = '#f2b8b5';
  ctx.lineWidth = Math.max(1, W * 0.002);
  ctx.beginPath(); ctx.moveTo(W + 2, 0); ctx.lineTo(W + 2, H); ctx.stroke();

  const s = Math.round(W * 0.045);
  const fs = Math.round(W * 0.023);
  const pad = Math.round(M * 0.06);
  let top = pad;

  // Tổng điểm ở trang đầu
  if (opts.scoreBig != null) {
    const r = M * 0.2;
    const cx = W + M / 2, cy = top + r;
    ctx.save();
    ctx.strokeStyle = RED; ctx.fillStyle = RED;
    ctx.lineWidth = Math.max(3, r * 0.08);
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `bold ${Math.round(r * 0.75)}px system-ui, sans-serif`;
    ctx.fillText(opts.scoreBig, cx, cy - r * 0.12);
    ctx.font = `${Math.round(r * 0.3)}px system-ui, sans-serif`;
    ctx.fillText(`/ ${opts.scale ?? 10}`, cx, cy + r * 0.48);
    ctx.restore();
    top = cy + r + pad;
    if (opts.totalLine) {
      ctx.font = `${fs}px system-ui, sans-serif`;
      ctx.fillStyle = RED;
      ctx.textAlign = 'center';
      for (const ln of wrapText(ctx, opts.totalLine, M - pad * 2)) {
        ctx.fillText(ln, W + M / 2, top + fs);
        top += fs * 1.3;
      }
      ctx.textAlign = 'left';
      top += pad;
    }
  }

  // Dấu tại chỗ làm bài
  const notes = [];
  for (const it of items) {
    const col = markColor(it.verdict);
    let anchorY;
    let errorAnchor = null;
    if (!it.box && it.errorBox) errorAnchor = circleError(ctx, it.errorBox, W, H);
    if (it.box) {
      const [y0, x0, y1, x1] = it.box.map((v, i) => (v / 1000) * (i % 2 === 0 ? H : W));
      const mx = Math.min(W - s * 0.7, x1 + s * 0.6);
      const my = (y0 + y1) / 2;
      drawMark(ctx, it.verdict, mx, my, s);
      ctx.save();
      ctx.fillStyle = col;
      ctx.font = `bold ${Math.round(fs * 1.1)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(pointsLabel(it), mx, my + s * 0.95);
      ctx.restore();
      anchorY = my;
      if (it.errorBox) errorAnchor = circleError(ctx, it.errorBox, W, H);
      if (opts.focusId === it.id) {
        ctx.save();
        ctx.strokeStyle = BLUE; ctx.setLineDash([8, 6]); ctx.lineWidth = 3;
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        ctx.restore();
      }
    }
    // Lời sửa ở lề nối với vòng khoanh chỗ sai (nếu có), không thì nối với dấu chấm
    if (errorAnchor) notes.push({ it, anchorY: errorAnchor.y, anchorX: errorAnchor.x, fromError: true });
    else notes.push({ it, anchorY, anchorX: it.box ? Math.min(W - s * 0.7, (it.box[3] / 1000) * W + s * 0.6) : null });
  }

  // Lời phê ở lề, xếp theo vị trí, không chồng lên nhau
  if (opts.comments !== false) {
    const lineH = fs * 1.3;
    const maxW = M - pad * 2;
    const placed = notes
      .map((n, i) => ({ ...n, order: n.anchorY ?? -1, i }))
      .sort((a, b) => a.order - b.order || a.i - b.i);
    let cursor = top;
    for (const n of placed) {
      const it = n.it;
      ctx.font = `bold ${fs}px system-ui, sans-serif`;
      const head = `Câu ${it.q}: ${pointsLabel(it)}${it.needsReview ? '  (xem lại)' : ''}`;
      ctx.font = `${fs}px system-ui, sans-serif`;
      const body = [];
      if (it.comment) body.push(...wrapText(ctx, it.comment, maxW));
      const fixLines = it.fix && it.verdict !== 'dung' ? wrapText(ctx, 'Sửa: ' + it.fix, maxW) : [];
      body.push(...fixLines.map((t) => ({ t, fix: true })));
      if (it.verdict !== 'dung' && it.correctAnswer && !it.fix) body.push(...wrapText(ctx, 'Đáp án: ' + it.correctAnswer, maxW));
      const showBody = body.length > 0;
      // Câu đúng không có lời phê thì không cần ghi ở lề (đã có dấu tại chỗ)
      if (!showBody && it.box && it.verdict === 'dung' && !it.needsReview) continue;
      const blockH = lineH * (1 + body.length) + pad * 0.4;
      let y = Math.max(cursor, (n.anchorY ?? cursor) - lineH * 0.6);
      if (y + blockH > H - pad) y = Math.max(cursor, H - pad - blockH);
      const col = markColor(it.verdict);
      if (n.anchorY != null) {
        ctx.save();
        ctx.strokeStyle = col; ctx.globalAlpha = 0.35; ctx.lineWidth = Math.max(1, W * 0.0012);
        ctx.setLineDash([6, 5]);
        ctx.beginPath(); ctx.moveTo(n.anchorX + (n.fromError ? 0 : s * 0.5), n.anchorY); ctx.lineTo(W + pad * 0.6, y + lineH * 0.6); ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = col;
      ctx.font = `bold ${fs}px system-ui, sans-serif`;
      ctx.fillText(head, W + pad, y + fs);
      ctx.font = `${fs}px system-ui, sans-serif`;
      body.forEach((ln, k) => {
        const isFix = typeof ln === 'object';
        ctx.font = `${isFix ? 'bold ' : ''}${fs}px system-ui, sans-serif`;
        ctx.fillStyle = isFix ? BLUE : col;
        ctx.fillText(isFix ? ln.t : ln, W + pad, y + fs + lineH * (k + 1));
      });
      cursor = y + blockH;
    }
  }

  if (opts.pageNum) {
    ctx.fillStyle = '#9e9e9e';
    ctx.font = `${Math.round(fs * 0.8)}px system-ui, sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillText(`Trang ${opts.pageNum}`, W + M - pad, H - pad * 0.5);
    ctx.textAlign = 'left';
  }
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
