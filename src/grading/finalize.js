// Sau khi AI chấm xong (tự động hay dán thủ công): áp đáp án của đúng mã đề để tự tính
// phần trắc nghiệm, thêm câu AI bỏ sót, gom thông tin bài (tên, mã đề, ô Điểm, nhận xét).
// Gọi lại bao nhiêu lần cũng được (mục giáo viên đã sửa được giữ nguyên).
import { get } from '../db.js';
import { mergeBatches } from './parse.js';
import { variantFor, examForVariant, applyKey, matchCode } from '../exam/variants.js';

export async function loadExam(project) {
  return project.examId ? get('exams', project.examId) : null;
}

export function projectVariant(project, exam) {
  return variantFor(exam, project.variantCode || '');
}

// Đề gửi cho AI khi chấm bài này (đúng mã đề), kèm ghi chú riêng
export async function projectExam(project, exam) {
  exam = exam === undefined ? await loadExam(project) : exam;
  if (!exam && !project.note) return null;
  return examForVariant(exam, exam ? projectVariant(project, exam) : null, project.note || '');
}

export function realBatches(project) {
  return (project.batches || []).filter((b) => !b.virtual);
}

export function finalizeProject(project, exam) {
  const batches = realBatches(project);
  const done = batches.filter((b) => b.status === 'done');
  // Thông tin bài: lấy từ lô có trang đầu
  if (!project.paper?.edited) {
    const papers = done.flatMap((b) => b.papers || []);
    const first = papers[0];
    const withScore = papers.find((p) => p.scoreBox);
    project.paper = first || withScore ? {
      studentName: first?.studentName || '',
      examCode: first?.examCode || '',
      scorePageId: withScore?.scorePageId || null,
      scoreBox: withScore?.scoreBox || null,
      summary: papers.map((p) => p.summary).filter(Boolean).join(' '),
    } : project.paper || null;
  }
  project.warning = '';
  const v = exam ? projectVariant(project, exam) : null;
  if (exam?.variants?.length && project.paper?.examCode) {
    const read = matchCode(exam, project.paper.examCode) || project.paper.examCode;
    if (project.variantCode && read !== String(project.variantCode)) {
      project.warning = `Trên bài ghi mã đề ${project.paper.examCode} nhưng đang chấm theo mã ${project.variantCode}. Kiểm tra lại mã đề của em này.`;
    }
  }
  if (!v?.questions?.length) { project.batches = batches; return project; }
  const items = mergeBatches(batches);
  const { missing } = applyKey(items, v, { dsMode: exam?.dsMode || 'linear' });
  const old = (project.batches || []).find((b) => b.virtual);
  project.batches = batches;
  const allDone = batches.length && batches.every((b) => b.status === 'done');
  if (allDone && missing.length) {
    const firstPage = batches[0]?.pageIds?.[0] || null;
    const keepEdited = new Map((old?.items || []).filter((it) => it.edited).map((it) => [it.q, it]));
    project.batches.push({
      id: 'key-missing', virtual: true, supplement: true, status: 'done', index: batches.length,
      pageIds: [], pageNums: [], error: '', summary: '',
      items: missing.map((m) => keepEdited.get(m.q) || { ...m, id: 'k-' + m.q, page: 1, pageId: firstPage, batch: 'key-missing' }),
    });
  }
  return project;
}
