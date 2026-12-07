// Gom mọi thứ cần để vẽ bài đã chấm của một học sinh, và xuất PDF (từng em / cả lớp).
import { projectPages } from '../db.js';
import { blobToCanvas, PAGE_SIDE } from '../scan/image.js';
import { mergeBatches, totals, fmt } from '../grading/parse.js';
import { sectionTotals } from '../exam/variants.js';
import { renderGradedPage, renderSummaryPages } from './annotate.js';
import { createPdf, safeFileName } from './pdf.js';

export function paperView(project, pages, settings) {
  const items = mergeBatches(project.batches || []);
  const t = totals(items, settings.scale);
  const paper = project.paper || {};
  const summary = paper.summary || (project.batches || []).map((b) => b.summary).filter(Boolean).join(' ');
  return {
    items, t, summary,
    sections: sectionTotals(items),
    code: project.variantCode || '',
    scoreText: t.onScale != null ? `${fmt(t.onScale)}/${t.scale}` : null,
    scorePageId: paper.scoreBox ? paper.scorePageId : null,
    scoreBox: paper.scoreBox || null,
    pages,
  };
}

export function pageOptions(view, i, extra = {}) {
  const pg = view.pages[i];
  const onScore = view.scoreBox && view.scorePageId === pg.id;
  return {
    pageNum: i + 1,
    totalPages: view.pages.length,
    code: view.code,
    sections: view.sections,
    summary: i === 0 ? view.summary : '',
    scoreText: view.scoreText,
    scoreBox: onScore ? view.scoreBox : null,
    showTotal: i === 0 && !view.scoreBox,
    ...extra,
  };
}

export const itemsOnPage = (view, pg) => view.items.filter((it) => it.pageId === pg.id);

// Thêm các trang đã chấm của một học sinh vào PDF (từng trang một, vẽ xong là giải phóng)
export async function addProjectToPdf(pdf, project, settings, { withSummary = true, onPage, examName } = {}) {
  const pages = await projectPages(project);
  const view = paperView(project, pages, settings);
  for (let i = 0; i < pages.length; i++) {
    onPage?.(i, pages.length);
    const base = await blobToCanvas(pages[i].processed || pages[i].original, PAGE_SIDE);
    pdf.add(renderGradedPage(base, itemsOnPage(view, pages[i]), pageOptions(view, i)), true);
    base.width = base.height = 1;
  }
  if (withSummary && view.items.length) {
    for (const c of renderSummaryPages(view.items, view.t, {
      student: project.name, exam: [examName, view.code ? `mã đề ${view.code}` : ''].filter(Boolean).join(' – '),
      summary: view.summary, sections: view.sections, date: new Date().toLocaleDateString('vi-VN'),
    })) pdf.add(c, true);
  }
  return view;
}

export async function projectPdfFile(project, settings, opts = {}) {
  const pdf = createPdf();
  await addProjectToPdf(pdf, project, settings, opts);
  const blob = pdf.blob(project.name + ' - đã chấm');
  return new File([blob], safeFileName(project.name) + ' - da cham.pdf', { type: 'application/pdf' });
}
