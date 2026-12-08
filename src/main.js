import './styles.css';
import { renderHome } from './ui/home.js';
import { renderDoc } from './ui/doc.js';
import { renderCropper } from './ui/cropper.js';
import { requestPersist } from './db.js';
import { toast } from './ui/dom.js';

async function route() {
  const path = (location.hash.replace(/^#/, '') || '/').split('?')[0];
  const parts = path.split('/').filter(Boolean);
  try {
    if (parts[0] === 'p' && parts[2] === 'page') return await renderCropper(parts[1], parts[3], `#/p/${parts[1]}`);
    if (parts[0] === 'p') return await renderDoc(parts[1]);
    return await renderHome();
  } catch (e) {
    console.error(e);
    toast('Lỗi: ' + e.message, 'error');
  }
}

// Luôn toàn màn hình. App đã thêm vào màn hình chính thì manifest lo (Android: toàn màn hình;
// iPhone không cho web app ẩn thanh trạng thái, chỉ tràn nền lên dưới thanh đó).
// Mở bằng trình duyệt trên điện thoại: xin toàn màn hình ở mỗi lần chạm nếu đang bị thoát
// (trình duyệt chỉ cho phép trong một lần chạm; mở camera/bảng chia sẻ có thể làm thoát).
function keepFullscreen() {
  const installed = matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || navigator.standalone;
  const touch = matchMedia('(pointer: coarse)').matches;
  const el = document.documentElement;
  const request = el.requestFullscreen || el.webkitRequestFullscreen;
  if (installed || !touch || !request) return;
  const enter = () => {
    if (document.fullscreenElement || document.webkitFullscreenElement) return;
    try {
      const p = request.call(el, { navigationUI: 'hide' });
      p?.catch?.(() => {});
    } catch {}
  };
  document.addEventListener('pointerup', enter, { passive: true });
}
keepFullscreen();

window.addEventListener('hashchange', route);
route();
requestPersist();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// App mở lại từ nền (đã thêm vào màn hình chính) không tự tải lại: kiểm tra có bản mới
// trên mạng không, có thì hiện nút "Cập nhật".
async function checkUpdate() {
  if (!import.meta.env.PROD || document.querySelector('.update-bar')) return;
  try {
    const html = await (await fetch('./?v=' + Date.now(), { cache: 'no-store' })).text();
    const latest = html.match(/assets\/index-[\w-]+\.js/)?.[0];
    const mine = [...document.scripts].map((s) => s.src.match(/assets\/index-[\w-]+\.js/)?.[0]).find(Boolean);
    if (!latest || !mine || latest === mine) return;
    const bar = document.createElement('button');
    bar.className = 'update-bar';
    bar.textContent = '⬆ Có bản mới của ứng dụng — chạm để cập nhật';
    bar.onclick = () => location.reload();
    document.body.append(bar);
  } catch {}
}
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && checkUpdate());
setTimeout(checkUpdate, 3000);
