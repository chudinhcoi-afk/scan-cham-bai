// Chụp liên tục nhiều trang ngay trong ứng dụng (như app máy scan): bấm nút chụp,
// trang được nối vào cuối bài và xử lý ngầm, chụp tiếp trang sau, xong thì bấm "Xong".
// Máy không cho dùng camera trong trang web (chưa cấp quyền, không phải HTTPS...) thì
// dùng máy ảnh của điện thoại, mỗi lần một tấm, sau mỗi tấm hỏi "Chụp trang tiếp?".
import { h, toast, pickFiles } from './dom.js';
import { canvasToBlob, makeCanvas } from '../scan/image.js';

// onCapture(file) -> Promise: thêm một trang (xử lý ảnh, lưu). Gọi lần lượt theo thứ tự chụp.
// onDone(): sau khi đóng và mọi trang đã xử lý xong.
export async function captureMany({ title = 'Chụp bài', startCount = 0, onCapture, onDone }) {
  const can = !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;
  if (can) {
    try {
      await openLiveCamera({ title, startCount, onCapture, onDone });
      return;
    } catch (e) {
      console.warn('Camera trong app không mở được:', e);
      toast('Không mở được camera trong ứng dụng — dùng máy ảnh của điện thoại.', 'error');
    }
  }
  return captureWithSystemCamera({ startCount, onCapture, onDone });
}

// ---- Dự phòng: máy ảnh hệ thống, mỗi lần một tấm ----
async function captureWithSystemCamera({ startCount, onCapture, onDone }) {
  let count = startCount;
  for (;;) {
    const files = await pickFiles({ accept: 'image/*', multiple: false, capture: 'environment' });
    if (!files.length) break;
    await onCapture(files[0]);
    count++;
    const again = await askNext(count);
    if (!again) break;
  }
  onDone?.();
}

function askNext(count) {
  return new Promise((resolve) => {
    const finish = (v) => { bg.remove(); resolve(v); };
    const bg = h('div', { class: 'modal-bg' },
      h('div', { class: 'modal' },
        h('div', { class: 'modal-body center' },
          h('p', { class: 'big-count' }, `✓ Đã có ${count} trang`),
          h('p', { class: 'muted small' }, 'Lật sang trang sau rồi chụp tiếp. Trang mới được nối vào cuối bài.'),
          h('div', { class: 'col' },
            h('button', { class: 'btn primary big', onclick: () => finish(true) }, '📷  Chụp trang tiếp'),
            h('button', { class: 'btn big', onclick: () => finish(false) }, 'Xong')))));
    document.body.append(bg);
  });
}

// ---- Camera trong ứng dụng ----
async function openLiveCamera({ title, startCount, onCapture, onDone }) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 4096 } },
  });
  const track = stream.getVideoTracks()[0];
  const imageCapture = 'ImageCapture' in window ? new window.ImageCapture(track) : null;

  let shot = 0, done = 0, failed = 0, closing = false;
  let queue = Promise.resolve();

  const video = h('video', { class: 'cam-video', autoplay: true, muted: true, playsinline: true });
  video.setAttribute('playsinline', '');
  video.srcObject = stream;
  const flash = h('div', { class: 'cam-flash' });
  const counter = h('div', { class: 'cam-count' });
  const lastThumb = h('img', { class: 'cam-thumb', alt: '' });
  const status = h('div', { class: 'cam-status' });
  const shutter = h('button', { class: 'cam-shutter', 'aria-label': 'Chụp' });
  const doneBtn = h('button', { class: 'cam-done' }, 'Xong');
  const torchBtn = h('button', { class: 'cam-icon', 'aria-label': 'Đèn', style: { visibility: 'hidden' } }, '💡');

  const draw = () => {
    const total = startCount + shot;
    counter.textContent = total ? `${total} trang` : 'Chưa có trang';
    status.textContent = shot > done + failed ? `Đang xử lý ${shot - done - failed} trang...` : shot ? 'Lật trang, chụp tiếp' : 'Đặt cả tờ giấy trong khung, giữ máy thẳng';
    doneBtn.textContent = shot > done + failed && closing ? 'Đang lưu...' : 'Xong';
  };

  const ui = h('div', { class: 'cam' },
    h('div', { class: 'cam-top' },
      h('button', { class: 'cam-icon', 'aria-label': 'Đóng', onclick: () => close() }, '×'),
      h('strong', {}, title),
      torchBtn),
    h('div', { class: 'cam-stage' }, video, h('div', { class: 'cam-guide' }), flash),
    h('div', { class: 'cam-hint' }, status),
    h('div', { class: 'cam-bottom' },
      h('div', { class: 'cam-side' }, lastThumb, counter),
      shutter,
      h('div', { class: 'cam-side' }, doneBtn)));
  document.body.append(ui);
  document.body.classList.add('no-scroll');
  await video.play().catch(() => {});

  // Đèn flash (Android Chrome)
  try {
    const caps = track.getCapabilities?.() || {};
    if (caps.torch) {
      let on = false;
      torchBtn.style.visibility = 'visible';
      torchBtn.onclick = async () => {
        on = !on;
        await track.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {});
        torchBtn.classList.toggle('on', on);
      };
    }
  } catch {}

  const grabFrame = async () => {
    // Ảnh độ phân giải đầy đủ của cảm biến nếu máy hỗ trợ, không thì lấy khung hình video
    if (imageCapture?.takePhoto) {
      try { return await imageCapture.takePhoto(); } catch {}
    }
    const w = video.videoWidth, hgt = video.videoHeight;
    if (w < 200 || hgt < 200) throw new Error('Camera chưa sẵn sàng, thử lại');
    const c = makeCanvas(w, hgt);
    c.getContext('2d').drawImage(video, 0, 0, w, hgt);
    return canvasToBlob(c, 'image/jpeg', 0.92);
  };

  let busyShot = false;
  shutter.onclick = async () => {
    if (busyShot || closing) return;
    busyShot = true;
    shutter.disabled = true;
    flash.classList.remove('on'); void flash.offsetWidth; flash.classList.add('on');
    navigator.vibrate?.(30);
    try {
      const blob = await grabFrame();
      shot++;
      const n = startCount + shot;
      lastThumb.src = URL.createObjectURL(blob);
      const file = new File([blob], `trang-${n}.jpg`, { type: 'image/jpeg' });
      queue = queue.then(() => onCapture(file)).then(() => { done++; draw(); }, (e) => { failed++; toast('Lỗi xử lý trang: ' + e.message, 'error'); draw(); });
      draw();
    } catch (e) {
      toast('Không chụp được: ' + e.message, 'error');
    } finally {
      busyShot = false;
      shutter.disabled = false;
    }
  };

  const close = async () => {
    if (closing) return;
    closing = true;
    shutter.disabled = true;
    draw();
    track.stop();
    stream.getTracks().forEach((t) => t.stop());
    await queue;
    document.body.classList.remove('no-scroll');
    ui.remove();
    if (shot) toast(`Đã thêm ${done} trang`);
    onDone?.();
  };
  doneBtn.onclick = close;
  window.addEventListener('hashchange', close, { once: true });
  draw();
}
