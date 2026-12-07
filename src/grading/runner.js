// Điều phối chấm bài dài: chia trang thành nhiều lô nhỏ (tránh AI bị cắt câu trả lời
// khi đề có hàng trăm câu), chạy song song có giới hạn, tự thử lại, lưu sau mỗi lô
// để mất mạng / tải lại trang vẫn chấm tiếp được.
import { callAI, ProviderError } from './providers.js';
import { systemPrompt, batchText, TRANSCRIBE_PROMPT } from './prompt.js';
import { extractJson, normalizeItems, normalizePapers } from './parse.js';
import { blobToCanvas, stampForAI, canvasToBase64, AI_SIDE } from '../scan/image.js';
import { uid } from '../db.js';

export const MAX_EXAM_IMAGES_PER_BATCH = 6;

export function planBatches(pages, size) {
  const n = Math.max(1, Math.floor(size) || 1);
  const batches = [];
  for (let i = 0; i < pages.length; i += n) {
    const chunk = pages.slice(i, i + n);
    batches.push({
      id: uid(),
      index: batches.length,
      pageIds: chunk.map((p) => p.id),
      pageNums: chunk.map((_, k) => i + k + 1),
      status: 'pending',
      error: '',
      items: [],
      summary: '',
    });
  }
  return batches;
}

export function examText(exam) {
  return (exam?.text?.trim() || exam?.transcript?.trim() || '');
}

// Ảnh gửi đi: thu nhỏ + nhãn "Trang N". Ghi lại tỉ lệ dải nhãn để đổi toạ độ về trang gốc.
const imageCache = new Map();
export async function preparePageImage(page, num) {
  const key = `${page.id}:${num}:${page.updatedAt || 0}:${AI_SIDE.value}`;
  if (imageCache.has(key)) return imageCache.get(key);
  const c = await blobToCanvas(page.processed || page.original);
  const { canvas, offsetY } = stampForAI(c, `Trang ${num}`);
  const v = { base64: await canvasToBase64(canvas), bandFrac: offsetY / canvas.height, canvas };
  imageCache.set(key, v);
  if (imageCache.size > 60) imageCache.delete(imageCache.keys().next().value);
  return v;
}

export async function prepareExamImage(blob, k) {
  const c = await blobToCanvas(blob);
  const { canvas } = stampForAI(c, `ĐỀ – trang ${k}`);
  return { base64: await canvasToBase64(canvas), canvas };
}

function toPageBox(box, bandFrac) {
  if (!box) return null;
  const y = (v) => Math.min(1000, Math.max(0, ((v / 1000 - bandFrac) / (1 - bandFrac)) * 1000));
  return [y(box[0]), box[1], y(box[2]), box[3]];
}

// Từ JSON thô của AI -> danh sách mục đã chuẩn hoá, gắn id trang thật
export function itemsFromResponse(raw, batch, bandFracs) {
  const items = normalizeItems(raw, { validPages: batch.pageNums, batchIndex: batch.index });
  const stamp = uid();
  items.forEach((it, i) => {
    it.id = `${stamp}-${i}`;
    it.batch = batch.id ?? batch.index;
  });
  for (const it of items) {
    const k = batch.pageNums.indexOf(it.page);
    it.pageId = batch.pageIds[k >= 0 ? k : 0];
    const bf = bandFracs?.[it.page] ?? 0;
    it.box = toPageBox(it.box, bf);
    it.errorBox = toPageBox(it.errorBox, bf);
    it.strikeBoxes = (it.strikeBoxes || []).map((b) => toPageBox(b, bf));
  }
  return items;
}

// Thông tin bài làm (tên, mã đề, ô Điểm) -> gắn id trang thật, đổi toạ độ về trang gốc
export function papersFromResponse(raw, batch, bandFracs) {
  const papers = normalizePapers(raw, { validPages: batch.pageNums });
  const idOf = (n) => batch.pageIds[batch.pageNums.indexOf(n)];
  for (const p of papers) {
    p.pageId = idOf(p.page);
    p.scorePageId = p.scorePage ? idOf(p.scorePage) : null;
    p.scoreBox = p.scorePageId ? toPageBox(p.scoreBox, bandFracs?.[p.scorePage] ?? 0) : null;
  }
  return papers;
}

export async function transcribeExam(exam, cfg, signal) {
  const parts = [{ type: 'text', text: TRANSCRIBE_PROMPT }];
  let k = 1;
  for (const b of exam.pages || []) {
    const img = await prepareExamImage(b, k++);
    parts.push({ type: 'image', base64: img.base64, mime: 'image/jpeg' });
  }
  const res = await callAI(cfg, {
    system: 'Bạn chép đề thi chính xác từng chữ, từng công thức.',
    parts, json: false, maxTokens: 64000, signal,
  });
  return res.text.trim();
}

const sleep = (ms, signal) => new Promise((r, j) => {
  const t = setTimeout(r, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); j(new ProviderError('Đã dừng')); });
});

async function gradeOne({ batch, totalBatches, pages, exam, settings, cfg, signal }) {
  const totalPages = pages.length;
  const byId = new Map(pages.map((p) => [p.id, p]));
  const text = examText(exam);
  const examImgs = !text && exam?.pages?.length ? exam.pages.slice(0, MAX_EXAM_IMAGES_PER_BATCH) : [];
  const parts = [{
    type: 'text',
    text: batchText({
      batch: batch.index + 1, totalBatches, pageNums: batch.pageNums, totalPages,
      exam: exam ? { ...exam, text } : null, examImagesCount: examImgs.length,
    }),
  }];
  let k = 1;
  for (const b of examImgs) {
    const img = await prepareExamImage(b, k++);
    parts.push({ type: 'image', base64: img.base64, mime: 'image/jpeg' });
  }
  const bandFracs = {};
  for (let i = 0; i < batch.pageIds.length; i++) {
    const num = batch.pageNums[i];
    const img = await preparePageImage(byId.get(batch.pageIds[i]), num);
    bandFracs[num] = img.bandFrac;
    parts.push({ type: 'text', text: `Trang ${num}:` });
    parts.push({ type: 'image', base64: img.base64, mime: 'image/jpeg' });
  }
  const res = await callAI(cfg, { system: systemPrompt(settings), parts, json: true, maxTokens: 32000, signal });
  // Bị cắt mà lô còn nhiều trang: báo để tách lô, không cố đọc JSON dở dang
  if (res.truncated && batch.pageIds.length > 1) return { items: [], summary: '', truncated: true };
  const raw = extractJson(res.text);
  const items = itemsFromResponse(raw, batch, bandFracs);
  const papers = papersFromResponse(raw, batch, bandFracs);
  return { items, papers, summary: String(raw.summary || ''), truncated: res.truncated || raw.truncated };
}

// Chạy tất cả lô chưa xong. onUpdate(batches) được gọi mỗi khi có thay đổi (để lưu + vẽ lại).
export async function runGrading({ batches, pages, exam, settings, cfg, onUpdate, onLog, signal }) {
  const queue = batches.filter((b) => b.status !== 'done');
  const concurrency = Math.max(1, Math.min(6, settings.concurrency || 2));
  let changed = false;

  async function worker() {
    while (queue.length) {
      if (signal?.aborted) return;
      const batch = queue.shift();
      batch.status = 'running';
      batch.error = '';
      await onUpdate(batches);
      let attempt = 0;
      for (;;) {
        try {
          const r = await gradeOne({ batch, totalBatches: batches.length, pages, exam, settings, cfg, signal });
          if (r.truncated && batch.pageIds.length > 1) {
            // Câu trả lời bị cắt: tách lô thành từng trang rồi chấm lại
            onLog?.(`Lô ${batch.index + 1} quá dài, tự tách thành từng trang.`);
            splitBatch(batches, batch, queue);
            changed = true;
            break;
          }
          batch.items = r.items;
          batch.papers = r.papers;
          batch.summary = r.summary;
          batch.status = 'done';
          batch.error = r.truncated ? 'Câu trả lời bị cắt, có thể thiếu câu cuối trang — hãy kiểm tra.' : '';
          break;
        } catch (e) {
          if (signal?.aborted) { batch.status = 'pending'; batch.error = ''; break; }
          attempt++;
          const retryable = e instanceof ProviderError ? e.retryable : /JSON/.test(e.message);
          if (retryable && attempt < 4) {
            onLog?.(`Lô ${batch.index + 1}: ${e.message} — thử lại lần ${attempt}`);
            await sleep(1500 * 2 ** attempt, signal).catch(() => {});
            continue;
          }
          batch.status = 'error';
          batch.error = e.message || String(e);
          break;
        }
      }
      await onUpdate(batches);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return changed;
}

function splitBatch(batches, batch, queue) {
  const at = batches.indexOf(batch);
  const singles = batch.pageIds.map((id, k) => ({
    id: uid(),
    index: 0, pageIds: [id], pageNums: [batch.pageNums[k]],
    status: 'pending', error: '', items: [], summary: '',
  }));
  batches.splice(at, 1, ...singles);
  batches.forEach((b, i) => (b.index = i));
  queue.unshift(...singles);
}
