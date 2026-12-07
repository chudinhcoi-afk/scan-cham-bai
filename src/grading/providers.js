// Kết nối các AI. Nội dung gửi đi là danh sách phần chung:
//   { type: 'text', text } | { type: 'image', base64, mime }
// Mỗi nhà cung cấp chuyển sang định dạng riêng. Khoá API chỉ lưu trên máy (IndexedDB).
import Anthropic from '@anthropic-ai/sdk';
import { RESULT_SCHEMA } from './prompt.js';

export const PROVIDERS = {
  claude: {
    label: 'Claude (Anthropic)',
    defaultModel: 'claude-opus-5-5',
    keyHint: 'sk-ant-...',
    keyUrl: 'https://console.anthropic.com/settings/keys',
  },
  openai: {
    label: 'OpenAI / tương thích OpenAI',
    defaultModel: '',
    keyHint: 'sk-...',
    keyUrl: 'https://platform.openai.com/api-keys',
    needsBaseUrl: true,
    defaultBaseUrl: 'https://api.openai.com/v1',
  },
  gemini: {
    label: 'Google Gemini',
    defaultModel: '',
    keyHint: 'AIza...',
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  mock: {
    label: 'Chạy thử (giả lập, không gọi AI)',
    defaultModel: 'mock',
  },
};

export class ProviderError extends Error {
  constructor(message, { retryable = false, status } = {}) {
    super(message);
    this.retryable = retryable;
    this.status = status;
  }
}

// schema: cấu trúc JSON bắt buộc (Claude); mặc định là kết quả chấm
export async function callAI(cfg, { system, parts, json = true, maxTokens = 32000, signal, schema = RESULT_SCHEMA }) {
  switch (cfg.provider) {
    case 'claude': return callClaude(cfg, { system, parts, json, maxTokens, signal, schema });
    case 'openai': return callOpenAI(cfg, { system, parts, json, signal });
    case 'gemini': return callGemini(cfg, { system, parts, json, signal });
    case 'mock': return callMock({ parts, json, signal });
    default: throw new ProviderError('Chưa chọn AI trong Cài đặt');
  }
}

function requireKey(cfg) {
  if (!cfg.apiKey) throw new ProviderError('Chưa nhập khoá API trong Cài đặt');
}

// ---------------- Claude ----------------
async function callClaude(cfg, { system, parts, json, maxTokens, signal, schema }) {
  requireKey(cfg);
  const client = new Anthropic({ apiKey: cfg.apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
  const content = parts.map((p) =>
    p.type === 'text'
      ? { type: 'text', text: p.text }
      : { type: 'image', source: { type: 'base64', media_type: p.mime || 'image/jpeg', data: p.base64 } }
  );
  const base = {
    model: cfg.model || PROVIDERS.claude.defaultModel,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content }],
    // Bị từ chối do bộ lọc an toàn thì máy chủ tự chạy lại trên model dự phòng
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  };
  const outputConfig = { effort: cfg.effort || 'high' };
  const withFormat = json ? { ...outputConfig, format: { type: 'json_schema', schema } } : outputConfig;

  const run = async (output_config) => {
    const stream = client.beta.messages.stream({ ...base, output_config }, { signal });
    return stream.finalMessage();
  };

  let msg;
  try {
    try {
      msg = await run(withFormat);
    } catch (e) {
      // Model không hỗ trợ ép cấu trúc JSON -> gửi lại, chỉ dựa vào lời dặn trong prompt
      if (json && e instanceof Anthropic.BadRequestError && /format|schema|output_config/i.test(e.message)) {
        msg = await run(outputConfig);
      } else throw e;
    }
  } catch (e) {
    throw mapAnthropicError(e);
  }
  if (msg.stop_reason === 'refusal') {
    throw new ProviderError('AI từ chối xử lý ảnh này (bộ lọc an toàn). Thử lại hoặc chấm thủ công trang này.');
  }
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { text, truncated: msg.stop_reason === 'max_tokens', usage: msg.usage };
}

function mapAnthropicError(e) {
  if (e instanceof ProviderError) return e;
  if (e instanceof Anthropic.APIUserAbortError) return new ProviderError('Đã dừng');
  if (e instanceof Anthropic.AuthenticationError) return new ProviderError('Khoá API Claude không đúng', { status: 401 });
  if (e instanceof Anthropic.PermissionDeniedError) return new ProviderError('Khoá API không có quyền dùng model này', { status: 403 });
  if (e instanceof Anthropic.NotFoundError) return new ProviderError('Không tìm thấy model — kiểm tra tên model', { status: 404 });
  if (e instanceof Anthropic.RateLimitError) return new ProviderError('Gửi quá nhanh / hết hạn mức, sẽ thử lại', { retryable: true, status: 429 });
  if (e instanceof Anthropic.BadRequestError) return new ProviderError('Yêu cầu không hợp lệ: ' + e.message, { status: 400 });
  if (e instanceof Anthropic.InternalServerError) return new ProviderError('Máy chủ AI lỗi, sẽ thử lại', { retryable: true, status: e.status });
  if (e instanceof Anthropic.APIConnectionError) return new ProviderError('Mất kết nối mạng, sẽ thử lại', { retryable: true });
  if (e instanceof Anthropic.APIError) return new ProviderError(e.message, { retryable: (e.status ?? 0) >= 500, status: e.status });
  return new ProviderError(e?.message || String(e), { retryable: true });
}

// ---------------- OpenAI và các dịch vụ tương thích ----------------
// Không đặt giới hạn token đầu ra: mỗi model có trần riêng, đặt quá trần là lỗi 400 ở mọi lô.
// Bị cắt vì quá dài thì bộ điều phối tự tách lô nhỏ hơn.
async function callOpenAI(cfg, { system, parts, json, signal }) {
  requireKey(cfg);
  if (!cfg.model) throw new ProviderError('Chưa nhập tên model (vd model có đọc ảnh của nhà cung cấp)');
  const url = (cfg.baseUrl || PROVIDERS.openai.defaultBaseUrl).replace(/\/+$/, '') + '/chat/completions';
  const content = parts.map((p) =>
    p.type === 'text'
      ? { type: 'text', text: p.text }
      : { type: 'image_url', image_url: { url: `data:${p.mime || 'image/jpeg'};base64,${p.base64}`, detail: 'high' } }
  );
  const body = {
    model: cfg.model,
    messages: [{ role: 'system', content: system }, { role: 'user', content }],
  };
  if (json) body.response_format = { type: 'json_object' };
  let data;
  try {
    data = await postJson(url, body, { Authorization: `Bearer ${cfg.apiKey}` }, signal);
  } catch (e) {
    // Một số dịch vụ không nhận response_format: gửi lại, chỉ dựa vào lời dặn trong prompt
    if (json && e.status === 400) {
      delete body.response_format;
      data = await postJson(url, body, { Authorization: `Bearer ${cfg.apiKey}` }, signal);
    } else throw e;
  }
  const choice = data.choices?.[0];
  const text = typeof choice?.message?.content === 'string'
    ? choice.message.content
    : (choice?.message?.content || []).map((c) => c.text || '').join('');
  return { text, truncated: choice?.finish_reason === 'length', usage: data.usage };
}

// ---------------- Gemini ----------------
async function callGemini(cfg, { system, parts, json, signal }) {
  requireKey(cfg);
  if (!cfg.model) throw new ProviderError('Chưa nhập tên model Gemini');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`;
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{
      role: 'user',
      parts: parts.map((p) =>
        p.type === 'text' ? { text: p.text } : { inline_data: { mime_type: p.mime || 'image/jpeg', data: p.base64 } }
      ),
    }],
    generationConfig: json ? { responseMimeType: 'application/json' } : {},
  };
  let data;
  try {
    data = await postJson(url, body, { 'x-goog-api-key': cfg.apiKey }, signal);
  } catch (e) {
    if (json && e.status === 400) {
      body.generationConfig = {};
      data = await postJson(url, body, { 'x-goog-api-key': cfg.apiKey }, signal);
    } else throw e;
  }
  const cand = data.candidates?.[0];
  if (!cand) throw new ProviderError('Gemini không trả kết quả: ' + (data.promptFeedback?.blockReason || 'không rõ lý do'));
  const text = (cand.content?.parts || []).map((p) => p.text || '').join('');
  return { text, truncated: cand.finishReason === 'MAX_TOKENS', usage: data.usageMetadata };
}

async function postJson(url, body, headers, signal) {
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw new ProviderError('Đã dừng');
    throw new ProviderError('Không kết nối được tới AI (mạng hoặc trình duyệt chặn)', { retryable: true });
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok) {
    const msg = data?.error?.message || data?.raw?.slice(0, 200) || res.statusText;
    const retryable = res.status === 429 || res.status >= 500;
    throw new ProviderError(`Lỗi ${res.status}: ${msg}`, { retryable, status: res.status });
  }
  return data;
}

// ---------------- Giả lập (để thử luồng làm việc không tốn tiền) ----------------
async function callMock({ parts, json, signal }) {
  await new Promise((r, j) => {
    const t = setTimeout(r, 600 + Math.random() * 600);
    signal?.addEventListener('abort', () => { clearTimeout(t); j(new ProviderError('Đã dừng')); });
  });
  const intro = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
  if (!json) return { text: 'Câu 1. (Đề giả lập)\nCâu 2. (Đề giả lập)' };
  const m = intro.match(/Trang (\d+)(?:–(\d+))?/);
  const p0 = m ? +m[1] : 1, p1 = m?.[2] ? +m[2] : p0;
  // Chỉ để kiểm thử: localStorage.mockTruncate = '1' -> lô nhiều trang giả vờ bị cắt câu trả lời
  if (p1 > p0 && globalThis.localStorage?.getItem('mockTruncate') === '1') {
    return { text: '{"items":[{"q":"1","page":' + p0 + ',"box":[100,80,200,900],"verdict":"dung","points":0.5,"max_points":0.5', truncated: true };
  }
  return { text: JSON.stringify(mockResponse(intro)) };
}

const hashOf = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

// Kết quả giả lập từ chữ của prompt (dùng cả khi thử chế độ thủ công). Bài làm "giống nhau"
// cho mọi học sinh (chỉ phụ thuộc số câu) để thấy khác mã đề thì khác điểm.
export function mockResponse(intro) {
  // Đọc thông tin đầu bài (tách file cả lớp): mỗi 2 trang một học sinh
  if (/ĐỌC THÔNG TIN ĐẦU BÀI/.test(intro)) {
    const n = Number(intro.match(/gồm (\d+) trang/)?.[1] || 2);
    const roster = [...intro.matchAll(/^- (.+?) \| mã đề (\S+)/gm)].map((x) => ({ name: x[1], code: x[2] }));
    const pages = [];
    for (let i = 1; i <= n; i++) {
      const k = Math.floor((i - 1) / 2);
      const r = roster[k] || { name: `Học sinh ${k + 1}`, code: '' };
      pages.push({ page: i, student_name: r.name, sbd: '', exam_code: r.code, page_of: `${((i - 1) % 2) + 1}/2`, first_page: (i - 1) % 2 === 0 });
    }
    return { pages };
  }
  const labels = intro.match(/Danh sách câu: (.+)/)?.[1].split(',').map((x) => x.trim()).filter(Boolean) || null;
  const students = [...intro.matchAll(/^- Trang (\d+)(?:–(\d+))?: (.+?)(?: – mã đề (\S+))?$/gm)]
    .map((x) => ({ from: +x[1], to: x[2] ? +x[2] : +x[1], name: x[3], code: x[4] || '' }));
  const m = intro.match(/Trang (\d+)(?:–(\d+))?/);
  if (!students.length) students.push({ from: m ? +m[1] : 1, to: m?.[2] ? +m[2] : (m ? +m[1] : 1), name: 'Học sinh thử', code: intro.match(/MÃ ĐỀ (\S+):/)?.[1] || '' });
  const items = [], papers = [];
  const verdicts = ['dung', 'dung', 'sai', 'mot_phan', 'dung', 'khong_doc_duoc'];
  for (const st of students) {
    const nPages = st.to - st.from + 1;
    const qs = labels || Array.from({ length: nPages * 4 }, (_, i) => String((st.from - 1) * 4 + i + 1));
    const per = Math.ceil(qs.length / nPages);
    qs.forEach((q, i) => {
      const page = Math.min(st.to, st.from + Math.floor(i / per));
      const k = i % per;
      const y = 150 + (k * 800) / per;
      const hgt = Math.min(140, 700 / per);
      const hq = hashOf(q);
      const kind = /^I\./.test(q) ? 'TN' : /^II\./.test(q) ? 'DS' : /^III\./.test(q) ? 'TLN' : 'TL';
      const v = kind === 'TL' || !labels ? verdicts[hq % verdicts.length] : 'dung';
      const sa = kind === 'TN' ? 'ABCD'[hq % 4] : kind === 'DS' ? ['a', 'b', 'c', 'd'].map((l, j) => `${l} ${(hq >> j) & 1 ? 'Đ' : 'S'}`).join(', ') : kind === 'TLN' ? ['11', '3', '1,5', '2'][hq % 4] : 'x = ' + (i + 1);
      const wrong = v === 'sai' || v === 'mot_phan';
      items.push({
        q, section: labels ? '' : (page - st.from) % 2 === 0 ? 'Đại số' : 'Hình học', page,
        box: [y, 90, y + hgt, 880],
        error_box: wrong ? [y + hgt * 0.35, 330, y + hgt * 0.7, 520] : [],
        strike_boxes: wrong ? [[y + hgt * 0.75, 120, y + hgt * 0.95, 700]] : [],
        error_text: v === 'sai' ? '2x = 4' : v === 'mot_phan' ? 'x = 3' : '',
        fix: v === 'sai' ? '2x = 6 − 2 = 4 ⇒ x = 2' : v === 'mot_phan' ? 'Thử lại x vào phương trình rồi kết luận' : '',
        verdict: v, points: v === 'dung' ? 1 : v === 'mot_phan' ? 0.5 : 0, max_points: 1,
        student_answer: sa, correct_answer: '',
        comment: v === 'sai' ? 'Sai dấu khi chuyển vế ở dòng 2' : v === 'mot_phan' ? 'Thiếu kết luận, chưa đối chiếu điều kiện' : v === 'khong_doc_duoc' ? 'Chữ bị nhoè, không đọc được' : '',
        needs_review: v === 'khong_doc_duoc', continues: false,
      });
    });
    papers.push({ page: st.from, student_name: st.name, exam_code: st.code, score_page: st.from, score_box: [98, 150, 128, 420], summary: `Bài của ${st.name}: trình bày rõ, cần cẩn thận khi chuyển vế.` });
  }
  return { items, papers, summary: 'Kết quả giả lập để thử ứng dụng.' };
}
