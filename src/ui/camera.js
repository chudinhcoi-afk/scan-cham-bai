// Chụp liên tục nhiều trang ngay trong ứng dụng (như app máy scan): bấm nút chụp,
// trang được nối vào cuối bài và xử lý ngầm, chụp tiếp trang sau, xong thì bấm "Xong".
// Máy không cho dùng camera trong trang web (chưa cấp quyền, không phải HTTPS...) thì
// dùng máy ảnh của điện thoại, mỗi lần một tấm, sau mỗi tấm hỏi "Chụp trang tiếp?".
import { h, toast, pickFiles } from './dom.js';
import { canvasToBlob, makeCanvas, detectPaperQuad, blobToCanvas, alignToFrame, CAPTURE_SIDE, getScanFilter, setScanFilter } from '../scan/image.js';

// Màn hình chính bấm "Scan": tạo bài mới, sang màn Trang rồi mở camera ngay
export const cameraRequest = { id: null };

// onCapture(file, { corners }) -> Promise: thêm một trang (xử lý ảnh, lưu). Gọi lần lượt theo thứ tự chụp.
// corners: 4 góc tờ giấy dò được lúc bấm chụp (dùng khi dò trên ảnh lưu bị hụt).
// onDone(): sau khi đóng và mọi trang đã xử lý xong.
export async function captureMany({ title = 'Chụp bài', startCount = 0, onCapture, onDone }) {
  const can = !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;
  if (can) {
    try {
      await openLiveCamera({ title, startCount, onCapture, onDone });
      return;
    } catch (e) {
      console.warn('Camera trong app không mở được:', e);
      // Đã qua lần chạm (chờ hỏi quyền camera): điện thoại có thể chặn mở máy ảnh,
      // nên hỏi để thầy/cô chạm thêm một lần.
      return captureWithSystemCamera({ startCount, onCapture, onDone, askFirst: true });
    }
  }
  return captureWithSystemCamera({ startCount, onCapture, onDone });
}

// ---- Dự phòng: máy ảnh hệ thống, mỗi lần một tấm ----
async function captureWithSystemCamera({ startCount, onCapture, onDone, askFirst = false }) {
  let count = startCount;
  if (askFirst && !(await askNext(count, true))) { onDone?.(); return; }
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

function askNext(count, first = false) {
  return new Promise((resolve) => {
    const finish = (v) => { bg.remove(); resolve(v); };
    const bg = h('div', { class: 'modal-bg' },
      h('div', { class: 'modal' },
        h('div', { class: 'modal-body center' },
          first
            ? h('p', { class: 'small' }, 'Không mở được camera trong ứng dụng (chưa cho phép dùng camera?). Dùng máy ảnh của điện thoại: chụp từng trang, sau mỗi trang bấm "Chụp trang tiếp".')
            : h('p', { class: 'big-count' }, `✓ Đã có ${count} trang`),
          first ? null : h('p', { class: 'muted small' }, 'Lật sang trang sau rồi chụp tiếp. Trang mới được nối vào cuối.'),
          h('div', { class: 'col' },
            h('button', { class: 'btn primary big', onclick: () => finish(true) }, first ? '📷  Mở máy ảnh' : '📷  Chụp trang tiếp'),
            h('button', { class: 'btn big', onclick: () => finish(false) }, first ? 'Huỷ' : 'Xong')))));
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
  const pending = () => shot - done - failed;
  const MAX_PENDING = 3; // chụp nhanh hơn xử lý: chờ bớt, không dồn ảnh cỡ lớn trong bộ nhớ
  let wake = null;
  const keepAwake = async () => {
    try { if (!closing && document.visibilityState === 'visible') wake = await navigator.wakeLock?.request('screen'); } catch {}
  };
  document.addEventListener('visibilitychange', keepAwake);
  keepAwake();

  const video = h('video', { class: 'cam-video', autoplay: true, muted: true, playsinline: true });
  video.setAttribute('playsinline', '');
  video.srcObject = stream;
  const flash = h('div', { class: 'cam-flash' });
  const guide = h('div', { class: 'cam-guide' });
  // Khung xanh bám theo tờ giấy máy nhìn thấy
  const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  overlay.setAttribute('class', 'cam-overlay');
  const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
  overlay.append(poly);
  let seen = null; // tứ giác đang hiện (đã làm mượt), toạ độ chuẩn hoá trên khung hình
  let seenAt = 0;
  const counter = h('div', { class: 'cam-count' });
  const lastThumb = h('img', { class: 'cam-thumb', alt: '' });
  const status = h('div', { class: 'cam-status' });
  const shutter = h('button', { class: 'cam-shutter', 'aria-label': 'Chụp' });
  const doneBtn = h('button', { class: 'cam-done' }, 'Xong');
  const torchBtn = h('button', { class: 'cam-icon', 'aria-label': 'Đèn', style: { visibility: 'hidden' } }, '💡');

  // Chế độ màu cho các trang sắp chụp; hình xem trước đổi theo cho dễ hình dung
  const MODES = [['magic', 'Làm sạch'], ['color', 'Màu'], ['gray', 'Xám'], ['bw', 'Đen trắng']];
  const PREVIEW = { magic: 'contrast(1.15) brightness(1.08)', color: 'none', gray: 'grayscale(1) contrast(1.2) brightness(1.05)', bw: 'grayscale(1) contrast(2.2) brightness(1.1)' };
  const modeBtns = MODES.map(([k, label]) => h('button', { class: 'cam-mode', 'data-mode': k, onclick: () => setMode(k) }, label));
  const setMode = (k) => {
    setScanFilter(k);
    modeBtns.forEach((b) => b.classList.toggle('on', b.dataset.mode === k));
    video.style.filter = PREVIEW[k];
  };
  setMode(getScanFilter());

  let busyShot = false;
  const draw = () => {
    const total = startCount + shot;
    counter.textContent = total ? `${total} trang` : 'Chưa có trang';
    const n = pending();
    const found = seen && Date.now() - seenAt < 1200;
    status.textContent = n >= MAX_PENDING ? 'Chờ chút, đang xử lý các trang vừa chụp...'
      : !found ? 'Chưa thấy mép giấy: để cả tờ trong hình, đặt trên nền khác màu giấy'
      : n ? `✓ Đã thấy tờ giấy — bấm chụp (đang xử lý ${n} trang)` : '✓ Đã thấy tờ giấy — bấm chụp';
    status.classList.toggle('ok', !!found);
    doneBtn.textContent = n && closing ? 'Đang lưu...' : 'Xong';
    shutter.disabled = closing || busyShot || n >= MAX_PENDING;
  };

  const ui = h('div', { class: 'cam' },
    h('div', { class: 'cam-top' },
      h('button', { class: 'cam-icon', 'aria-label': 'Đóng', onclick: () => close() }, '×'),
      h('strong', {}, title),
      torchBtn),
    h('div', { class: 'cam-stage' }, video, guide, overlay, flash),
    h('div', { class: 'cam-hint' }, status),
    h('div', { class: 'cam-modes', role: 'group', 'aria-label': 'Màu trang' }, modeBtns),
    h('div', { class: 'cam-bottom' },
      h('div', { class: 'cam-side' }, lastThumb, counter),
      shutter,
      h('div', { class: 'cam-side' }, doneBtn)));
  document.body.append(ui);
  document.body.classList.add('no-scroll');
  await video.play().catch(() => {});

  // Dò tờ giấy trên hình xem trước ~3 lần mỗi giây, vẽ khung xanh
  let detectTimer = 0;
  const detectLoop = () => {
    if (closing) return;
    const t0 = performance.now();
    try {
      const res = video.videoWidth ? detectPaperQuad(video, 320) : null;
      if (res) {
        const q = res.quad;
        // làm mượt, đỡ rung khung
        seen = seen && Date.now() - seenAt < 600 && q.every(([x, y], i) => Math.hypot(x - seen[i][0], y - seen[i][1]) < 0.08)
          ? q.map(([x, y], i) => [seen[i][0] * 0.4 + x * 0.6, seen[i][1] * 0.4 + y * 0.6])
          : q;
        seenAt = Date.now();
      }
    } catch (e) { console.warn(e); }
    drawOverlay();
    draw();
    // dò mất bao lâu thì nghỉ gấp đôi chừng đó (máy yếu không bị nóng, giật)
    detectTimer = setTimeout(detectLoop, Math.max(250, (performance.now() - t0) * 2));
  };
  const drawOverlay = () => {
    const vw = video.videoWidth, vh = video.videoHeight;
    const bw = video.clientWidth, bh = video.clientHeight;
    const found = seen && Date.now() - seenAt < 1200;
    guide.style.display = found ? 'none' : '';
    if (!found || !vw || !bw) { poly.setAttribute('points', ''); return; }
    overlay.setAttribute('viewBox', `0 0 ${bw} ${bh}`);
    const k = Math.min(bw / vw, bh / vh), ox = (bw - vw * k) / 2, oy = (bh - vh * k) / 2;
    poly.setAttribute('points', seen.map(([x, y]) => `${ox + x * vw * k},${oy + y * vh * k}`).join(' '));
  };
  video.addEventListener('loadeddata', () => { clearTimeout(detectTimer); detectLoop(); }, { once: true });
  if (video.readyState >= 2) detectLoop();

  // Đèn flash (Android Chrome)
  try {
    const caps = track.getCapabilities?.() || {};
    // Tự lấy nét liên tục (chữ luôn nét khi đưa máy lại gần/ra xa), máy hỗ trợ thì bật
    if (caps.focusMode?.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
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

  // Chụp đúng cái đang thấy: lấy khung hình xem trước (và khung xanh trên đó) ngay lúc bấm;
  // máy chụp được ảnh độ phân giải cao thì xoay/cắt ảnh đó cho khớp hình xem trước rồi dùng.
  const grabFrame = async () => {
    const w = video.videoWidth, hgt = video.videoHeight;
    if (w < 200 || hgt < 200) throw new Error('Camera chưa sẵn sàng, thử lại');
    const frame = makeCanvas(w, hgt);
    frame.getContext('2d').drawImage(video, 0, 0, w, hgt);
    const found = detectPaperQuad(frame);
    // khung xanh vừa hiện (nếu lúc này dò hụt)
    const corners = found ? found.quad : (seen && Date.now() - seenAt < 1500 ? seen.map((p) => [...p]) : null);
    let out = frame;
    if (imageCapture?.takePhoto) {
      try {
        const photo = await blobToCanvas(await imageCapture.takePhoto(), CAPTURE_SIDE);
        const aligned = alignToFrame(photo, frame);
        // chỉ dùng ảnh lớn khi nét hơn khung hình xem trước
        if (aligned && aligned.width * aligned.height > w * hgt * 1.2) out = aligned;
      } catch (e) { console.warn('takePhoto:', e); }
    }
    const blob = await canvasToBlob(out, 'image/jpeg', 0.92);
    if (out !== frame) out.width = out.height = 1;
    frame.width = frame.height = 1;
    return { blob, corners };
  };

  shutter.onclick = async () => {
    if (busyShot || closing || pending() >= MAX_PENDING) return;
    busyShot = true;
    draw();
    flash.classList.remove('on'); void flash.offsetWidth; flash.classList.add('on');
    navigator.vibrate?.(30);
    try {
      const { blob, corners } = await grabFrame();
      shot++;
      const n = startCount + shot;
      if (lastThumb.src) URL.revokeObjectURL(lastThumb.src);
      lastThumb.src = URL.createObjectURL(blob);
      const file = new File([blob], `trang-${n}.jpg`, { type: 'image/jpeg' });
      queue = queue.then(() => onCapture(file, { corners })).then(() => { done++; draw(); }, (e) => { failed++; toast('Lỗi xử lý trang: ' + e.message, 'error'); draw(); });
      draw();
    } catch (e) {
      toast('Không chụp được: ' + e.message, 'error');
    } finally {
      busyShot = false;
      draw();
    }
  };

  const close = async () => {
    if (closing) return;
    closing = true;
    shutter.disabled = true;
    draw();
    clearTimeout(detectTimer);
    track.stop();
    stream.getTracks().forEach((t) => t.stop());
    await queue;
    document.removeEventListener('visibilitychange', keepAwake);
    wake?.release?.().catch(() => {});
    if (lastThumb.src) URL.revokeObjectURL(lastThumb.src);
    document.body.classList.remove('no-scroll');
    ui.remove();
    if (shot) toast(`Đã thêm ${done} trang`);
    onDone?.();
  };
  doneBtn.onclick = close;
  window.addEventListener('hashchange', close, { once: true });
  draw();
}
