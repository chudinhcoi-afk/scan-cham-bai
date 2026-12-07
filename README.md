# Chấm bài

Web app chạy trên điện thoại: **chụp bài làm → gửi cho AI chấm → nhận lại file PDF đã chấm** với dấu đúng/sai, điểm từng câu, gạch chân dòng sai và lời phê ngay trên bài làm, kèm bảng điểm chi tiết ở cuối file.

Không cần máy chủ: mọi thứ chạy trong trình duyệt, ảnh và khoá API chỉ lưu trên máy. Ảnh chỉ được gửi tới AI mà thầy/cô chọn khi bấm chấm.

## Chấm cả lớp (Kỳ kiểm tra)

1. **Đề**: chọn đề trong Kho đề. Đề có thể có **nhiều mã đề**; mỗi mã đề cần **chữ đề** (dán, hoặc ảnh/PDF rồi "Chép đề bằng AI") và **đáp án** — học sinh làm trên giấy riêng không chép lại đề nên AI phải được gửi đề, đáp án thôi là không chấm được. Nạp nhanh bằng file **MathBank (`.mbpde.json`)**: có sẵn đề, phương án, đáp án, lời giải, điểm từng câu và danh sách lớp kèm mã đề.
2. **Tách bài**: chọn **một file PDF scan cả lớp**. Tách theo học sinh bằng "Mỗi bài N trang", hoặc để AI đọc **họ tên, SBD, mã đề, số trang ghi trên tờ** (có khoá API; không có thì gửi file đầu trang cho ô chat). Tên được đối chiếu với danh sách lớp. Sửa tay: chạm một trang để tách thành bài mới, "Gộp vào bài trên", sửa tên, chọn mã đề. Bài thiếu mã đề không được chấm.
3. **Chấm**: mỗi em được gửi **đề + đáp án đúng mã đề của em**.
   - Tự động (API): chấm lần lượt cả lớp, dừng/chấm tiếp được.
   - Thủ công (ChatGPT, Gemini… bằng tài khoản sẵn có): mỗi file gồm bài của vài em (mặc định 4), prompt liệt kê trang của từng em và đề/đáp án từng mã; dán câu trả lời vào là ứng dụng tự chia kết quả về từng em, trang AI bỏ sót thì hiện "Gửi bổ sung".
   - Phần trắc nghiệm, đúng/sai, trả lời ngắn: **ứng dụng tự tính điểm theo đáp án** từ chữ AI đọc được trên bài (AI chỉ đọc). Câu đúng/sai tính mỗi ý 0,25 hoặc theo thang Bộ (0,1/0,25/0,5/1), chọn trong đề. Câu có trong đề mà AI không thấy được thêm vào dạng "bỏ trống – cần xem lại". Bài ghi mã đề khác mã đang chấm thì có cảnh báo.
4. **Kết quả**: bảng điểm lớp (điểm TB, cao/thấp, bài cần xem lại, em chưa có bài); chạm tên để xem/sửa bài từng em. Xuất **PDF cả lớp**, **PDF từng em (.zip)**, **bảng điểm lớp CSV** (từng câu, tổng, ghi chú).

Trang đã chấm trình bày như bút đỏ của giáo viên: điểm từng câu ở lề trái (✓ khi đủ điểm), khoanh chỗ bắt đầu sai, gạch các bước sai, điểm ghi vào ô "Điểm" trên tờ bài; khung bên phải có "ĐỀ x · TRANG i/n", điểm từng phần, nhận xét chung và lời phê/cách sửa từng câu đặt ngang hàng câu đó.

## Chấm một bài

1. **Trang**: chụp từng trang (hoặc chọn ảnh / PDF có sẵn). App tự tìm mép giấy, nắn thẳng, làm trắng nền. Bấm vào trang để kéo lại 4 góc, xoay, đổi bộ lọc.
   - Ảnh gốc giữ tới 3264px; trang được nắn ở đúng độ phân giải trong ảnh rồi thu nhỏ chất lượng cao về **A4 200 dpi (1654 × 2339)**.
   - Bộ lọc "Làm sạch": khử bóng và ánh sáng không đều, nền **trắng tuyệt đối**, nét chữ đậm và **làm sắc**, giữ màu mực xanh/đỏ, bỏ ám màu đèn. Nền trắng tinh giúp file JPEG nhỏ: khoảng 300 KB/trang.
   - Ảnh gửi AI mặc định 2300px (Cài đặt → "Ảnh gửi cho AI"; "Tiết kiệm" 1568px tốn ít token hơn khi chấm bằng API).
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
npm test        # kiểm thử: đọc/gộp kết quả, đáp án nhiều mã đề, tách bài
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
  grading/finalize.js  áp đáp án đúng mã đề, thêm câu bị sót, gom tên/mã đề/ô Điểm
  grading/classrun.js  kỳ kiểm tra: đọc đầu trang, chấm cả lớp, nhóm gửi thủ công
  exam/variants.js     đề nhiều mã đề, đọc file MathBank, tự tính điểm TN/ĐS/TLN
  exam/split.js        tách file cả lớp theo học sinh
  grading/parse.js     đọc JSON "dễ tính", gộp lô, tính tổng điểm
  render/annotate.js   vẽ dấu chấm, lời phê, bảng điểm
  render/pdf.js        ghép PDF (thêm từng trang), tải về, chia sẻ
  render/report.js     xuất PDF từng em / cả lớp
  ui/                  các màn hình
  db.js                lưu trữ IndexedDB
```

## Lưu ý

- Khoá API nằm trong bộ nhớ trình duyệt của chính máy đó. Không dùng app trên máy dùng chung nếu đã lưu khoá.
- AI có thể đọc nhầm chữ viết tay: luôn lướt các câu "Cần xem lại" trước khi gửi kết quả cho học sinh.
