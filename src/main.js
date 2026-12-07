import './styles.css';
import { renderHome } from './ui/home.js';
import { renderProject } from './ui/project.js';
import { renderCropper } from './ui/cropper.js';
import { renderExam } from './ui/exam.js';
import { renderSettings } from './ui/settings.js';
import { requestPersist } from './db.js';
import { toast } from './ui/dom.js';

async function route() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query] = raw.split('?');
  const params = new URLSearchParams(query || '');
  const parts = path.split('/').filter(Boolean);
  try {
    if (parts[0] === 'p' && parts[2] === 'page') return await renderCropper(parts[1], parts[3]);
    if (parts[0] === 'p') return await renderProject(parts[1], parts[2] || 'pages');
    if (parts[0] === 'e') return await renderExam(parts[1], params.get('back') || '#/');
    if (parts[0] === 'settings') return await renderSettings();
    return await renderHome();
  } catch (e) {
    console.error(e);
    toast('Lỗi: ' + e.message, 'error');
  }
}

window.addEventListener('hashchange', route);
route();
requestPersist();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
