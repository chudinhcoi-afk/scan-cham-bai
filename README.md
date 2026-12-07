# Scan & Chấm bài

Web app chạy trên điện thoại: **chụp bài làm → gửi cho AI chấm → nhận lại file PDF đã chấm** với dấu đúng/sai, điểm từng câu, gạch chân dòng sai và lời phê ngay trên bài làm, kèm bảng điểm chi tiết ở cuối file.

Không cần máy chủ: mọi thứ chạy trong trình duyệt, ảnh và khoá API chỉ lưu trên máy. Ảnh chỉ được gửi tới AI mà thầy/cô chọn khi bấm chấm.

## Quy trình

1. **Trang**: chụp từng trang (hoặc chọn ảnh / PDF có sẵn). App tự tìm mép giấy, nắn thẳng, làm trắng nền. Bấm vào trang để kéo lại 4 góc, xoay, đổi bộ lọc.
2. **Đề**: chọn "Không có đề riêng" nếu học sinh làm trên đề; hoặc chọn đề trong **Kho đề** (dùng chung cho cả lớp). Đề nhập được bằng chữ, ảnh chụp hoặc PDF, kèm đáp án/hướng dẫn chấm nếu có.
3. **Chấm**, hai cách:
   - **Tự động (API)**: Claude, Gemini, OpenAI và các dịch vụ tương thích OpenAI có model đọc ảnh và cho phép gọi thẳng từ trình duyệt (vd OpenRouter; dịch vụ nào chặn trình duyệt thì dùng cách thủ công). Nhập khoá trong Cài đặt.
   - **Thủ công cho AI bất kỳ**: không cần khoá. Mỗi lô bấm "Gửi PDF" (chia sẻ sang app ChatGPT / Gemini / Claude… hoặc tải về), "Chép prompt" rồi dán vào cùng ô chat, sau đó dán câu trả lời của AI vào app.
4. **Kết quả**: xem dấu chấm trên từng trang, sửa điểm, lời phê, đặt lại vị trí dấu; xuất **PDF đã chấm** (chia sẻ qua Zalo, Messenger…) và **bảng điểm CSV**.

## Bài dài (bài tập tháng hàng trăm câu)

- Bài được chia thành nhiều lần gửi (mặc định 3 trang/lần), chạy song song, tự thử lại khi mạng lỗi hoặc bị giới hạn tốc độ.
- Tiến độ lưu sau từng lô: tắt máy, mất mạng, tải lại trang thì bấm "Chấm tiếp" là chấm nốt các lô còn lại.
- Câu trả lời của AI bị cắt vì quá dài: app tự tách lô thành từng trang và chấm lại.
- Đề dài dạng ảnh (> 6 trang) được AI chép thành chữ **một lần**, lưu trong Kho đề, dùng lại cho mọi lô và mọi học sinh.
- Câu làm vắt qua hai lô được gộp lại và đánh dấu "cần xem lại". Đề đánh số lại theo phần (Phần I, II, III) được ghi dạng `I.1`, `II.3`.

## Vì sao AI trả JSON chứ không trả PDF

Không AI nào trả về PDF đã chấm một cách tin cậy. App yêu cầu AI trả về danh sách câu (trang, vị trí, đúng/sai, điểm, lời phê) dạng JSON, rồi **tự vẽ** lên ảnh scan. Nhờ vậy dùng được với bất kỳ AI nào, và thầy/cô sửa được kết quả trước khi xuất file. Vị trí AI báo có thể lệch; dấu luôn nằm cạnh phần bài làm và lời phê ở lề phải nên vẫn dễ đọc.

Prompt chấm (tiếng Việt) xem và sửa được trong **Cài đặt**: quy tắc trắc nghiệm, đúng/sai (0,1 / 0,25 / 0,5 / 1), trả lời ngắn, tự luận chấm theo bước, yêu cầu riêng của giáo viên. AI được dặn không đoán chữ không đọc được mà đánh dấu "cần xem lại".

## Chạy trên máy

```bash
npm install
npm run dev
```

`npm run dev` in ra địa chỉ mạng LAN (vd `http://192.168.1.5:5173`): mở trên điện thoại cùng Wi-Fi là chụp, chấm được. Riêng nút **Chia sẻ** (gửi sang Zalo, app AI…) cần HTTPS nên qua LAN chỉ có **Tải về**; bản đăng trên GitHub Pages (HTTPS) thì chia sẻ được.

```bash
npm test        # kiểm thử phần đọc/gộp kết quả
npm run build   # bản tĩnh trong dist/
```

## Đăng lên mạng (GitHub Pages)

Đẩy repo lên GitHub, vào **Settings → Pages → Source: GitHub Actions**. Workflow `.github/workflows/pages.yml` tự build và đăng mỗi lần đẩy lên nhánh `main`. Trên điện thoại mở link, bấm "Thêm vào Màn hình chính" để dùng như app.

> GitHub Pages bản miễn phí yêu cầu repo **công khai**. Mã nguồn công khai không sao (không chứa khoá hay bài làm), nhưng **không bao giờ** commit ảnh bài làm thật của học sinh hay khoá API.

## Cấu trúc

```
src/
  scan/image.js        đọc ảnh, tìm mép giấy, nắn phối cảnh, bộ lọc
  scan/pdfimport.js    PDF → ảnh / chữ (pdf.js)
  grading/prompt.js    prompt chấm + cấu trúc JSON kết quả
  grading/providers.js Claude (SDK), OpenAI-compatible, Gemini, giả lập
  grading/runner.js    chia lô, chạy song song, thử lại, chép đề
  grading/parse.js     đọc JSON "dễ tính", gộp lô, tính tổng điểm
  render/annotate.js   vẽ dấu chấm, lời phê, bảng điểm
  render/pdf.js        ghép PDF, tải về, chia sẻ
  ui/                  các màn hình
  db.js                lưu trữ IndexedDB
```

## Lưu ý

- Khoá API nằm trong bộ nhớ trình duyệt của chính máy đó. Không dùng app trên máy dùng chung nếu đã lưu khoá.
- AI có thể đọc nhầm chữ viết tay: luôn lướt các câu "Cần xem lại" trước khi gửi kết quả cho học sinh.
