// Chấm cả lớp từ một file dài: đọc đầu trang để tách bài, chấm từng em theo đúng mã đề,
// và chế độ thủ công gửi nhiều em trong một file (đỡ phải dán 40 lần).
import { get, put, del, all, uid, pagesOf, projectPages } from '../db.js';
import { callAI } from './providers.js';
import { HEADER_SCHEMA, headerPrompt, findMissingPages } from './prompt.js';
import { extractJson } from './parse.js';
import { preparePageImage, itemsFromResponse, papersFromResponse, planBatches, runGrading } from './runner.js';
import { finalizeProject, projectExam } from './finalize.js';
import { blobToCanvas, makeCanvas, stampForAI, canvasToBase64 } from '../scan/image.js';
import { examForVariant, variantFor } from '../exam/variants.js';
import { segmentPages } from '../exam/split.js';

// ---------- Trang của kỳ kiểm tra + bài từng em ----------
export async function sessionPages(session) {
  return pagesOf(session.id);
}

export async function sessionProjects(session) {
  const list = (await all('projects')).filter((p) => p.sessionId === session.id);
  return list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

// Đồng bộ danh sách bài (segments) -> mỗi em một "bài" (project) dùng lại màn chấm / kết quả sẵn có
export async function syncProjects(session, pages) {
  const ids = pages.map((p) => p.id);
  session.segments = (session.segments || []).filter((s) => s.start < ids.length).sort((a, b) => a.start - b.start);
  if (session.segments.length && session.segments[0].start !== 0) session.segments[0].start = 0;
  const groups = segmentPages(session.segments, ids);
  const existing = await sessionProjects(session);
  const byId = new Map(existing.map((p) => [p.id, p]));
  const keep = new Set();
  for (let i = 0; i < session.segments.length; i++) {
    const seg = session.segments[i];
    let p = seg.projectId && byId.get(seg.projectId);
    if (!p) {
      p = { id: uid(), createdAt: Date.now(), batches: [] };
      seg.projectId = p.id;
    }
    keep.add(p.id);
    const name = seg.name || `Bài ${i + 1}`;
    const changed = p.name !== name || p.variantCode !== (seg.code || '') || (p.pageIds || []).join() !== groups[i].join() || p.examId !== session.examId;
    Object.assign(p, {
      name, sessionId: session.id, order: i, examId: session.examId || null,
      variantCode: seg.code || '', sbd: seg.sbd || '', pageIds: groups[i], pageCount: groups[i].length,
    });
    if (changed) { p.updatedAt = Date.now(); await put('projects', p); }
  }
  for (const p of existing) if (!keep.has(p.id)) await del('projects', p.id);
  session.updatedAt = Date.now();
  await put('sessions', session);
}

// ---------- Đọc đầu trang (tên, SBD, mã đề) ----------
// Phần đầu trang (khoảng 1/3 trên), thu nhỏ, có nhãn "Trang N"
export async function headerImage(page, num) {
  const c = await blobToCanvas(page.processed || page.original, 1400);
  const hgt = Math.round(c.height * 0.32);
  const crop = makeCanvas(c.width, hgt);
  crop.getContext('2d').drawImage(c, 0, 0, c.width, hgt, 0, 0, c.width, hgt);
  const { canvas } = stampForAI(crop, `Trang ${num}`, 1100);
  return canvas;
}

export const HEADER_CHUNK = 20;

export async function readHeaders({ pages, exam, cfg, signal, onProgress }) {
  const out = [];
  const roster = exam?.roster || [];
  for (let i = 0; i < pages.length; i += HEADER_CHUNK) {
    const chunk = pages.slice(i, i + HEADER_CHUNK);
    const nums = chunk.map((_, k) => i + k + 1);
    onProgress?.(i, pages.length);
    const parts = [{ type: 'text', text: headerPrompt({ pageNums: nums, totalPages: pages.length, roster }) }];
    for (let k = 0; k < chunk.length; k++) {
      const c = await headerImage(chunk[k], nums[k]);
      parts.push({ type: 'image', base64: await canvasToBase64(c, 0.8), mime: 'image/jpeg' });
    }
    const res = await callAI(cfg, { system: 'Bạn đọc chính xác chữ viết tay tiếng Việt trên đầu bài kiểm tra.', parts, json: true, maxTokens: 8000, signal, schema: HEADER_SCHEMA });
    const raw = extractJson(res.text);
    for (const h of raw.pages || []) if (nums.includes(Number(h.page))) out.push(h);
  }
  return out;
}

// ---------- Chấm tự động cả lớp ----------
export function gradable(project, exam) {
  if (!project.pageIds?.length) return false;
  if (exam?.variants?.length && !variantFor(exam, project.variantCode)) return false;
  return true;
}

export async function gradeClassAPI({ session, exam, settings, cfg, signal, onStudent, onLog }) {
  const projects = (await sessionProjects(session)).filter((p) => gradable(p, exam));
  let k = 0;
  for (const p of projects) {
    k++;
    if (signal?.aborted) break;
    const pages = await projectPages(p);
    const real = (p.batches || []).filter((b) => !b.virtual);
    const matches = real.filter((b) => !b.supplement).flatMap((b) => b.pageIds).join() === pages.map((x) => x.id).join();
    if (real.length && matches && real.every((b) => b.status === 'done')) continue;
    if (!real.length || !matches) p.batches = planBatches(pages, settings.batchSize);
    else p.batches = real;
    for (const b of p.batches) if (b.status === 'error') b.status = 'pending';
    onStudent?.(p, k, projects.length);
    const ex = await projectExam(p, exam);
    await runGrading({
      batches: p.batches, pages, exam: ex, settings, cfg, signal,
      onUpdate: async (batches) => { p.batches = batches; p.updatedAt = Date.now(); await put('projects', p); onStudent?.(p, k, projects.length); },
      onLog: (m) => onLog?.(`${p.name}: ${m}`),
    });
    finalizeProject(p, exam);
    p.mode = 'api';
    await put('projects', p);
    onStudent?.(p, k, projects.length);
  }
}

// ---------- Thủ công: nhiều em trong một file ----------
// Nhóm: { id, projectIds, pageIds, pageNums(1..n), status, error, supplement, parentId }
export function planGroups(projects, size) {
  const n = Math.max(1, Math.floor(size) || 1);
  const groups = [];
  for (let i = 0; i < projects.length; i += n) {
    const ps = projects.slice(i, i + n);
    const pageIds = ps.flatMap((p) => p.pageIds || []);
    groups.push({ id: uid(), projectIds: ps.map((p) => p.id), pageIds, pageNums: pageIds.map((_, k) => k + 1), status: 'pending', error: '' });
  }
  return groups;
}

export function groupsMatch(groups, projects) {
  const main = (groups || []).filter((g) => !g.supplement);
  const a = main.flatMap((g) => g.pageIds).join();
  const b = projects.flatMap((p) => p.pageIds || []).join();
  return !!main.length && a === b;
}

// Học sinh trong nhóm, kèm số trang trong file của nhóm và đề đúng mã
export function groupStudents(group, projects, exam, note = '') {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const out = [];
  for (const pid of group.projectIds) {
    const p = byId.get(pid);
    if (!p) continue;
    const nums = group.pageIds.map((id, k) => ((p.pageIds || []).includes(id) ? group.pageNums[k] : null)).filter(Boolean);
    if (!nums.length) continue;
    out.push({ project: p, name: p.name, code: p.variantCode || '', pageNums: nums, exam: examForVariant(exam, variantFor(exam, p.variantCode || ''), note) });
  }
  return out;
}

// Dán kết quả của một nhóm: chia mục về từng em, tạo nhóm "gửi bổ sung" cho trang AI bỏ sót
export async function ingestGroup({ session, group, raw, exam, projects }) {
  const pages = new Map((await pagesOf(session.id)).map((p) => [p.id, p]));
  const bandFracs = {};
  for (let i = 0; i < group.pageIds.length; i++) {
    bandFracs[group.pageNums[i]] = (await preparePageImage(pages.get(group.pageIds[i]), group.pageNums[i])).bandFrac;
  }
  const items = itemsFromResponse(raw, group, bandFracs);
  const papers = papersFromResponse(raw, group, bandFracs);
  const summary = String(raw.summary || '');
  const { missing, keep } = findMissingPages(items, group.pageNums, { truncated: !!raw.truncated, summary });

  // nhóm bổ sung cũ sinh ra từ nhóm này (kể cả bổ sung của bổ sung) bị thay
  const drop = new Set([group.id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of session.groups) if (g.supplement && drop.has(g.parentId) && !drop.has(g.id)) { drop.add(g.id); grew = true; }
  }
  const byId = new Map(projects.map((p) => [p.id, p]));
  let received = 0;
  for (const pid of group.projectIds) {
    const p = byId.get(pid);
    if (!p) continue;
    const own = new Set(p.pageIds || []);
    const local = (id) => (p.pageIds || []).indexOf(id) + 1;
    const pItems = keep.filter((it) => own.has(it.pageId)).map((it) => ({ ...it, page: local(it.pageId), batch: group.id }));
    const pPapers = papers.filter((x) => own.has(x.pageId)).map((x) => ({ ...x, page: local(x.pageId), scorePage: x.scorePageId ? local(x.scorePageId) : 0 }));
    const myPages = group.pageIds.filter((id) => own.has(id));
    const batch = {
      id: group.id, supplement: !!group.supplement, index: 0,
      pageIds: myPages, pageNums: myPages.map(local),
      status: 'done', error: '', items: pItems, papers: pPapers, summary: '',
    };
    if (!group.supplement) p.batches = [batch];
    else p.batches = (p.batches || []).filter((b) => !b.virtual && !drop.has(b.id)).concat(batch);
    p.batches.forEach((b, i) => (b.index = i));
    p.mode = 'manual';
    p.updatedAt = Date.now();
    finalizeProject(p, exam);
    await put('projects', p);
    received += pItems.length;
  }
  drop.delete(group.id);
  session.groups = session.groups.filter((g) => !drop.has(g.id));
  group.status = 'done';
  group.error = '';
  if (missing.length) {
    const ids = missing.map((n) => group.pageIds[group.pageNums.indexOf(n)]);
    const sup = {
      id: uid(), supplement: true, parentId: group.id,
      projectIds: group.projectIds.filter((pid) => ids.some((id) => byId.get(pid)?.pageIds?.includes(id))),
      pageIds: ids, pageNums: ids.map((_, k) => k + 1), status: 'pending', error: '',
    };
    session.groups.splice(session.groups.indexOf(group) + 1, 0, sup);
  }
  session.updatedAt = Date.now();
  await put('sessions', session);
  return { received, missing: missing.length };
}

export async function loadSession(id) {
  return get('sessions', id);
}
