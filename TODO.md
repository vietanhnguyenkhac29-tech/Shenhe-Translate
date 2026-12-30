# TODO — Shenhe Translate

## ✅ Đã hoàn thành (v1.1.0 — Full User QA Fixes & Image Editor Polish)
- [x] Sửa lỗi nút **Đảo ngược ngôn ngữ** (`swapBtn`) tự dịch ngược sai và nhân đôi văn bản nguồn sang ô đích khi ô đích trống; chỉ hoán đổi và dịch lại khi ô đích thực sự có bản dịch hợp lệ.
- [x] Chặn gọi API lãng phí khi ngôn ngữ nguồn và đích trùng nhau (`Tiếng Việt → Tiếng Việt`) ở cả Dịch chính lẫn So sánh 2 nguồn; bổ sung cảnh báo thông minh khi chế độ Tự động phát hiện đúng ngôn ngữ đích.
- [x] Nâng cấp **So sánh 2 nguồn** → **Dùng bản này**: tự hiển thị `Phát hiện` ngôn ngữ, giữ đầy đủ hộp **Phiên âm (Pinyin/Romaji)**, tự lưu vào **Lịch sử dịch** (kèm phiên âm khi khôi phục) và đồng bộ khung **Song ngữ**.
- [x] Dừng giọng đọc (`speechSynthesis.cancel()`) khi nhấn **Xóa văn bản**, **Đóng Flashcard**, hoặc chuyển thẻ Flashcard; đồng bộ ẩn/hiện toàn bộ nút giọng nói (`Mic`, 2 nút `Loa`, nút `Nghe` Flashcard) theo công tắc **Giọng nói** trong Cài đặt.
- [x] Ghi nhớ cặp ngôn ngữ `sourceLang` / `targetLang` trong `localStorage`, hủy timer tự động dịch cũ khi bấm dịch tay/đảo chiều, phản hồi toast rõ ràng cho nút `Dán`, `Sao chép`, `Đọc` khi trống hoặc thiếu quyền.
- [x] Đánh dấu cảnh báo dữ liệu cũ (`insight-stale-banner`) trên khung **Kiểm chứng ngược / Song ngữ** khi người dùng sửa văn bản gốc hoặc đổi ngôn ngữ.
- [x] Thêm hộp thoại xác nhận **Glacial Cryo** trước khi **Xóa toàn bộ Lịch sử** / **Xóa hết Thuật ngữ**, cùng nút **Hoàn tác (Undo)** ngay trên Toast khi xóa từng mục đơn lẻ.
- [x] Khắc phục lỗi panel **Lịch sử ghim** đè lên **Cài đặt** trên mobile và che **Modal**; khóa cuộn nền khi mở modal; tăng độ đặc nền khi bật **Giảm hiệu ứng mờ** ở cả Light & Dark Mode để chữ nền không xuyên qua.
- [x] Nâng cấp lớn tab **Hình ảnh**: ẩn dropzone sau khi tải ảnh, thêm ô chọn **ngôn ngữ OCR** riêng (tự quét lại khi đổi), nút **Dịch lại**, nút **Đổi ảnh**, kéo-thả trực tiếp lên ảnh, tự dịch lại khi đổi ngôn ngữ đích, và **chỉnh sửa trực tiếp bản dịch từng cụm chữ** (cập nhật `<canvas>` tức thì trước khi tải PNG) kèm nút sao chép từng cụm.
- [x] Cải thiện tab **Tài liệu** (ghi rõ 16 định dạng hỗ trợ), mở rộng modal **Thuật ngữ** (hết cắt chữ placeholder, fix lỗi `$` trong `restore`, validate form bằng toast), sửa lỗi **A11y** (bỏ nút lồng trong thẻ Lịch sử, `aria-hidden` trên mặt sau Flashcard), nâng `sw.js` lên `shenhe-translate-v8`.

## ✅ Đã hoàn thành (v6.0 — OCR Noise Filter & Mobile UX Polish)
- [x] Nâng cấp `image-translator.js`: tỉa từ rác theo `words` để `bbox` ôm khít chữ thật, bộ lọc chất lượng ký tự đa tầng (lọc ký tự `| \ / = - _`, từ Latin vô nghĩa, bbox quá rộng độ tin cậy thấp), khử chồng lấp bbox và vẽ `<canvas>` 2 lớp (nền trước → chữ sau, không bao giờ cắt cụt chữ dòng trên).
- [x] Thêm chọn **Mức lọc OCR** (`Chặt` / `Vừa` / `Tất cả`) và checkbox bật/tắt từng dòng chữ ngay bên dưới ảnh (vẽ lại canvas tức thì, không cần quét lại).
- [x] Sửa 3 điểm UX/CSS trên bản live: `.settings-btn` & `.history-toggle-btn` dùng `position: absolute` ở hàng trên cùng trên mobile `<= 768px` (không bao giờ đè `#targetLang` hay nút loa `#targetText` khi cuộn), toast nằm thoáng ở đáy; tăng tương phản `.chip-btn.active` ở Light Mode (`#0D6E8C → #1589AC`, chữ trắng); nâng `sw.js` lên `shenhe-translate-v6`.
- [x] Kiểm thử thực tế trên ảnh minh họa không chữ (`test-anime-no-text.jpg`: 0 hộp rác), ảnh comic nhiều nét nhiễu (`test-noisy-comic.png`: giữ đúng 2/2 câu 96%, checkbox bật/tắt tức thì, đổi lọc mượt), Light Mode contrast và cuộn mobile `360px`/`390px`.

## ✅ Đã hoàn thành (v5.0 — Glacial Cryo UI, In-Place Image & Document Translator)
- [x] Thiết kế lại toàn diện giao diện **Glacial Cryo** Sáng/Tối (**Ngọc Băng Ban Ngày** & **Đêm Băng Sơn**): bổ sung lớp cực quang `.aurora-layer`, viền sương `.frost-vignette`, kính mờ pha lê, 12 bông tuyết GPU có chiều sâu và điểm nhấn ấn đỏ Shenhe.
- [x] Tối ưu **Responsive** toàn diện từ `360px` đến `1440px+`: 4 tab nằm gọn trên 1 hàng, không tràn ngang, logo thoáng trên mobile, Toast nằm gọn trên nút Lịch sử.
- [x] Tách module `image-translator.js` — **Dịch trực tiếp trên ảnh (In-Place Canvas)**: OCR Tesseract.js có tọa độ `bbox`, gom lô dịch nhanh qua `ShenheApp.translateSmart`, lấy mẫu màu nền viền phủ kín (`PATCH_ALPHA = 1`, `PATCH_PAD = 5`, hết hẳn bóng mờ chữ gốc), tự chọn màu chữ tương phản WCAG, tự co giãn/ngắt dòng, chuyển đổi Ảnh gốc / Đã dịch, tải PNG, tóm tắt văn bản nội tuyến và nút **Gửi sang Văn bản**.
- [x] Tách module `doc-translator.js` — **Trình dịch Tài liệu** (tối đa 25 MB, hủy qua `AbortController`): hỗ trợ file đơn lẻ (`.txt`, `.md`, `.csv`, `.json`, `.srt`, `.vtt`, `.html`/`.xml`, `.yaml`/`.ini`, chú thích `.js`/`.ts`/`.py`/`.css`), **PDF** (PDF.js 3.11.174 + xem trước từng trang + tải `.txt` + **In / Lưu PDF**), và **ZIP** (JSZip 3.10.1 + danh sách checkbox chọn file + bảo toàn cấu trúc thư mục + đóng gói lại `-translated.zip`).
- [x] Tái cấu trúc `script.js`: xóa logic OCR cũ tránh xung đột, cập nhật `activateTab` cho đủ 4 tab (`text`/`image`/`document`/`website`), thêm helper dùng chung `translateSmart` và mở rộng contract `window.ShenheApp`.
- [x] Cập nhật `index.html` (4 tab, CDN PDF.js/JSZip, `#imageWorkspace`, `#docPanel`) và nâng `sw.js` lên `shenhe-translate-v5`.
- [x] Kiểm thử toàn diện End-to-End bằng Chrome CDP: **27/27 PASS**, 0 lỗi console, 0 cảnh báo, 0 lỗi HTTP >=400, kiểm tra ảnh chụp màn hình trên Light/Dark/Image/PDF/ZIP/`360×740`, đã xác nhận sửa sạch lỗi bóng mờ OCR.

## ✅ Đã hoàn thành (v4.0 — Signature Features & Full QA)
- [x] Tách module `features.js` sạch sẽ, bump Service Worker lên `shenhe-translate-v4`.
- [x] Phiên âm tự động (Pinyin / Romaji / Romanization) lấy từ `dt=rm` + nút sao chép riêng.
- [x] Từ điển thuật ngữ riêng (Custom Glossary): thêm/xóa/bật-tắt từng mục, bảo vệ token an toàn qua API dịch, kèm gói mẫu **Genshin Impact** 18 thuật ngữ.
- [x] So sánh song song 2 nguồn dịch (**Google vs MyMemory**) + nút *"Dùng bản này"*.
- [x] Kiểm chứng dịch ngược 1-click (**Back-Translation**).
- [x] Chế độ đọc **Song ngữ** tách cặp từng câu.
- [x] Ôn tập **Flashcard 3D** lật thẻ từ lịch sử / mục yêu thích (⭐) kèm nghe phát âm & phím tắt (`Space`, `←`, `→`).
- [x] Kiểm thử toàn diện 10/10 hạng mục trên `127.0.0.1:8767` (tất cả tính năng cũ + mới + Dark Mode + Responsive `360px`–`1280px+`).

## ✅ Đã hoàn thành (v3.0 — Audit, Fix & Upgrade)
- [x] Chuẩn hóa thư mục `assets/`: đổi tên ảnh sang `shenhe-avatar.jpg`, tạo icon PWA vuông `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`, `favicon-32.png`.
- [x] Xóa file trùng lặp `todo (1).md` và cập nhật `README.md` + `LICENSE` (MIT).
- [x] Sửa `manifest.json` dùng đường dẫn tương đối (`./index.html`, `./`) tương thích GitHub Pages.
- [x] Nâng cấp `sw.js`: tách tài nguyên local/CDN (`Promise.allSettled`), sửa bộ lọc host thay vì `includes('api')`, đổi sang `Network-First` cho code nội bộ để không kẹt bản cũ.
- [x] Chuyển đăng ký Service Worker vào `pwa.js`, tách riêng nút `#installAppBtn` sang góc trên-phải (hết lỗi xung đột `left: 15px`).
- [x] Sửa hiệu ứng tuyết rơi phân bố đều 12 bông bằng GPU `transform` + hỗ trợ `prefers-reduced-motion`.
- [x] Thêm nguồn dịch dự phòng **MyMemory API** (tự fallback khi Google GTX gặp lỗi `429`/CORS/mạng), chia chunk cho văn bản dài và `AbortController` chống race condition.
- [x] Bỏ toggle DeepL giả, thay bằng công tắc dự phòng MyMemory trung thực và hiển thị rõ nguồn dịch + thời gian.
- [x] Bổ sung đủ 18 ngôn ngữ cho OCR, Voice Input và TTS.
- [x] Sửa logic nút Đảo ngôn ngữ (`swapBtn`) khi `source = auto` (dùng ngôn ngữ vừa phát hiện, không đảo thông báo lỗi).
- [x] Cải thiện OCR: kiểm tra định dạng & dung lượng (<= 10 MB), dán ảnh bằng `Ctrl+V`, thanh tiến trình `%`, nút xóa ảnh và `URL.revokeObjectURL`.
- [x] Cải thiện Dịch web: kiểm tra URL hợp lệ (`http`/`https`), hỗ trợ phím `Enter`.
- [x] Cải thiện TTS: nút Dừng đọc, chọn tốc độ đọc (`0.75×` – `1.5×`), tự gọi `cancel()` tránh đọc chồng.
- [x] Nâng cấp Lịch sử dịch: tìm kiếm, đánh dấu yêu thích (⭐), lọc yêu thích, sao chép/xóa từng mục, xuất `.txt`, giữ bảng mở khi đang ghim.
- [x] Hoàn thiện Dark Mode (loading overlay, dropzone, `<select> option`, ô nhập URL, tương phản text/icons), bỏ dead CSS và sửa toàn bộ lỗi Responsive (`360px` – `1280px+`).
- [x] Thêm ARIA labels, `role="tablist"/"tab"/"tabpanel"/"dialog"`, `focus-visible` và tùy chọn Giảm hiệu ứng mờ.

## 🔜 Đề xuất tiếp theo
- [ ] Tùy chọn nhập API key riêng (DeepL / Gemini) lưu cục bộ nếu người dùng cần dịch AI chất lượng cao.
- [ ] Hỗ trợ đa ngôn ngữ cho chính giao diện web (Việt / Anh).
- [x] Cho phép sửa nhanh nội dung từng hộp chữ trực tiếp trên ảnh trước khi xuất PNG.
