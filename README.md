# Scan

Web app chạy trên điện thoại: **chụp tài liệu nhiều trang → một file PDF → tải về hoặc gửi đi** (Zalo, Messenger, Gmail, Drive…).

Mở: https://chudinhcoi-afk.github.io/scan-cham-bai/ (thêm vào màn hình chính để dùng như app). Không cần máy chủ, ảnh chỉ lưu trên máy.

## Cách dùng

1. Bấm **📷 Scan mới**. Camera mở trong app.
2. Đặt trang 1, chờ **khung xanh** bám quanh tờ giấy ("✓ Đã thấy tờ giấy") rồi bấm **nút tròn**. Lật trang, bấm tiếp… không cần chờ máy xử lý xong. Chụp hết bấm **Xong**.
3. **⬇ Tải PDF** hoặc **📤 Gửi**.

Sót trang: **📷 Chụp thêm** (nối vào cuối) hoặc **🖼 Thêm ảnh** từ thư viện. Đổi thứ tự bằng ‹ ›. Chạm vào trang để kéo lại 4 góc, xoay, đổi màu (Làm sạch / Màu gốc / Xám / Đen trắng), xoá trang, hoặc lấy **ảnh gốc**.

## Xử lý ảnh

- **Tìm mép giấy** (`src/scan/detect.js`): ghép ứng viên theo vùng và theo 4 đường thẳng dài (Hough), chấm theo độ chênh sáng hai bên mép, rồi nắn từng cạnh vào đúng mép thật. Nhận được giấy trên bàn tối, bàn sáng màu, bàn trắng, có bóng đổ, ngón tay che góc, chụp nghiêng hay xoay.
- **Không méo**: tỉ lệ trang tính theo phối cảnh (chụp nghiêng thì cạnh xa ngắn lại), gần A4 thì lấy đúng A4.
- **Ảnh lưu khớp hình xem trước**: ảnh độ phân giải cao của máy được xoay/cắt cho khớp khung hình lúc bấm (một số máy Android trả ảnh bị xoay hoặc rộng hơn); dò góc trên ảnh hụt thì dùng khung xanh lúc chụp.
- **Làm sạch**: khử bóng và ánh sáng không đều, nền trắng, nét chữ đậm và sắc, giữ màu mực. Trang A4 200 dpi (1654 × 2339), khoảng 250–300 KB/trang.
- **PDF**: nhúng thẳng ảnh JPEG đã lưu, không nén lại: 100 trang tạo trong vài phần mười giây.

## Phát triển

```bash
npm install
npm run dev      # chạy thử
npm test         # kiểm thử dò mép giấy (ảnh giả lập), đọc JPEG
npm run build    # bản đăng lên GitHub Pages (tự chạy khi đẩy lên main)
```

Bản chấm bài bằng AI trước đây vẫn còn trong lịch sử git (trước commit "Chỉ còn Scan").
