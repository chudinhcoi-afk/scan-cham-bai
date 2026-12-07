import { h, mount, header, toast, modal } from './dom.js';
import { kvGet, kvSet } from '../db.js';
import { PROVIDERS } from '../grading/providers.js';
import { DEFAULT_RULES, systemPrompt } from '../grading/prompt.js';
import { AI_SIDE } from '../scan/image.js';

export const DEFAULT_SETTINGS = {
  provider: 'mock',
  keys: { claude: '', openai: '', gemini: '' },
  models: { claude: PROVIDERS.claude.defaultModel, openai: '', gemini: '' },
  baseUrl: PROVIDERS.openai.defaultBaseUrl,
  effort: 'high',
  batchSize: 3,
  manualPagesPerFile: 0,
  concurrency: 2,
  aiImageSide: 2300,
  scale: 10,
  subject: 'Toán',
  rules: '',
  extraRules: '',
  teacher: '',
};

export async function loadSettings() {
  const s = await kvGet('settings', {});
  const out = {
    ...DEFAULT_SETTINGS, ...s,
    keys: { ...DEFAULT_SETTINGS.keys, ...(s.keys || {}) },
    models: { ...DEFAULT_SETTINGS.models, ...(s.models || {}) },
  };
  AI_SIDE.value = Number(out.aiImageSide) || DEFAULT_SETTINGS.aiImageSide;
  return out;
}

export function aiConfig(s) {
  return {
    provider: s.provider,
    apiKey: s.keys[s.provider] || '',
    model: s.models[s.provider] || PROVIDERS[s.provider]?.defaultModel || '',
    baseUrl: s.baseUrl,
    effort: s.effort,
  };
}

export async function renderSettings() {
  const s = await loadSettings();
  const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('small', {}, hint) : null);

  const provider = h('select', {}, Object.entries(PROVIDERS).map(([k, p]) => h('option', { value: k, selected: k === s.provider }, p.label)));
  const providerBox = h('div', {});

  const drawProvider = () => {
    const p = provider.value;
    const info = PROVIDERS[p];
    providerBox.replaceChildren();
    if (p === 'mock') {
      providerBox.append(h('p', { class: 'muted' }, 'Chế độ chạy thử: tạo kết quả ngẫu nhiên để làm quen với ứng dụng, không tốn tiền. Muốn chấm thật, chọn một AI và nhập khoá API, hoặc dùng "Gửi thủ công" ở bước Chấm (không cần khoá).'));
      return;
    }
    const key = h('input', { type: 'password', value: s.keys[p] || '', placeholder: info.keyHint, autocomplete: 'off', oninput: (e) => (s.keys[p] = e.target.value.trim()) });
    const model = h('input', { value: s.models[p] || '', placeholder: info.defaultModel || 'tên model có đọc ảnh', oninput: (e) => (s.models[p] = e.target.value.trim()) });
    providerBox.append(
      field('Khoá API', key, h('span', {}, 'Lấy khoá tại ', h('a', { href: info.keyUrl, target: '_blank', rel: 'noopener' }, info.keyUrl.replace('https://', '')), '. Khoá chỉ lưu trên máy này.')),
      field('Model', model, p === 'claude' ? 'Mặc định claude-opus-5-5 (đọc chữ viết tay tốt nhất).' : 'Nhập đúng tên model của nhà cung cấp, phải là model đọc được ảnh.'),
    );
    if (info.needsBaseUrl) {
      providerBox.append(field('Địa chỉ API', h('input', { value: s.baseUrl, oninput: (e) => (s.baseUrl = e.target.value.trim()) }),
        'Dịch vụ tương thích OpenAI có model đọc ảnh và cho gọi từ trình duyệt (vd OpenRouter). Bị chặn thì dùng "Gửi thủ công".'));
    }
    if (p === 'claude') {
      providerBox.append(field('Mức suy nghĩ', h('select', { onchange: (e) => (s.effort = e.target.value) },
        [['low', 'Nhanh, rẻ'], ['medium', 'Vừa'], ['high', 'Kỹ (khuyên dùng)'], ['xhigh', 'Rất kỹ']].map(([v, t]) => h('option', { value: v, selected: s.effort === v }, t)))));
    }
  };
  provider.addEventListener('change', () => { s.provider = provider.value; drawProvider(); });
  drawProvider();

  const num = (k, min, max, step = 1) => h('input', { type: 'number', min, max, step, value: s[k], oninput: (e) => (s[k] = Number(e.target.value)) });
  const rules = h('textarea', { rows: 9, oninput: (e) => (s.rules = e.target.value) });
  rules.value = s.rules || DEFAULT_RULES;
  const extra = h('textarea', { rows: 4, placeholder: 'Vd: Không trừ điểm trình bày. Thiếu đơn vị trừ 0,25. Bài hình không vẽ hình không chấm...', oninput: (e) => (s.extraRules = e.target.value) });
  extra.value = s.extraRules || '';

  const save = async () => {
    if (rules.value.trim() === DEFAULT_RULES.trim()) s.rules = '';
    await kvSet('settings', s);
    toast('Đã lưu cài đặt');
  };

  mount(h('div', { class: 'page' },
    header('Cài đặt', { back: '#/' }),
    h('main', { class: 'content' },
      h('section', { class: 'card' }, h('h2', {}, 'AI chấm bài'), field('Dùng AI', provider), providerBox),
      h('section', { class: 'card' }, h('h2', {}, 'Cách chấm'),
        field('Môn', h('input', { value: s.subject, oninput: (e) => (s.subject = e.target.value) })),
        field('Thang điểm', num('scale', 1, 100)),
        field('Gửi thủ công: số trang mỗi file', num('manualPagesPerFile', 0, 200), '0 = cả bài một file (mặc định). Trang nào AI bỏ sót, ứng dụng sẽ nhắc gửi bổ sung.'),
        field('Chấm tự động: số trang mỗi lần gửi', num('batchSize', 1, 10), 'Bài dài (hàng trăm câu) được chia thành nhiều lần gửi. 2–4 trang là hợp lý; nếu AI bị cắt câu trả lời, ứng dụng tự tách nhỏ hơn.'),
        field('Ảnh gửi cho AI', h('select', { onchange: (e) => (s.aiImageSide = Number(e.target.value)) },
          [[2300, 'Nét nhất – 2300px (khuyên dùng)'], [1568, 'Tiết kiệm – 1568px']].map(([v, t]) => h('option', { value: v, selected: Number(s.aiImageSide) === v }, t))),
          'Ảnh nét giúp AI đọc chữ viết tay chính xác hơn. Khi chấm bằng khoá API, "Nét nhất" tốn khoảng gấp 3 lần token cho mỗi trang (Claude đời mới, ChatGPT, Gemini đều đọc được cỡ này). Gửi thủ công qua ô chat thì không tốn thêm.'),
        field('Số lần gửi cùng lúc', num('concurrency', 1, 6), 'Tăng để chấm nhanh hơn; giảm nếu bị báo "quá nhanh / hết hạn mức".'),
        field('Quy tắc chấm', rules, 'Sửa tuỳ ý. Xoá trắng rồi lưu để về mặc định.'),
        field('Yêu cầu riêng của thầy/cô', extra),
        h('button', { class: 'btn ghost', onclick: () => {
          const pre = h('pre', { class: 'prompt-view' }, systemPrompt({ ...s, rules: rules.value }));
          modal(pre, { title: 'Prompt gửi cho AI' });
        } }, 'Xem toàn bộ prompt')
      ),
      h('div', { class: 'sticky-actions' }, h('button', { class: 'btn primary', onclick: save }, 'Lưu cài đặt'))
    )
  ));
}
