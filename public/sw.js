// Service worker tối giản: ưu tiên mạng, mất mạng thì dùng bản đã lưu.
// Không bao giờ lưu đệm các lời gọi API AI.
const CACHE = 'cham-bai-v2';
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Trang chính luôn lấy bản mới nhất từ mạng (bỏ qua bộ nhớ đệm HTTP), để bản cập nhật hiện ngay
  const net = req.mode === 'navigate' ? fetch(req.url, { cache: 'no-store', credentials: 'same-origin' }) : fetch(req);
  e.respondWith(
    net
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((r) => r || caches.match('./')))
  );
});
