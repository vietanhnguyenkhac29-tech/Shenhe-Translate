# ❄️ Shenhe Translate

<div align="center">

![Shenhe Translate](./assets/shenhe-avatar.jpg)

[![Live Demo](https://img.shields.io/badge/Demo-Shenhe_Translate-6EB6C7?style=for-the-badge&logo=google-translate&logoColor=white)](https://vietanhnguyenkhac29-tech.github.io/Shenhe-Translate/)
[![License: MIT](https://img.shields.io/badge/License-MIT-orange?style=for-the-badge)](./LICENSE)
[![PWA Ready](https://img.shields.io/badge/PWA-Ready-2E7D32?style=for-the-badge)](./manifest.json)
[![Stack](https://img.shields.io/badge/Stack-HTML5_•_CSS3_•_Vanilla_JS-1E2D3D?style=for-the-badge)](#công-nghệ-sử-dụng)

*Ứng dụng web dịch thuật đa ngôn ngữ lấy cảm hứng từ nhân vật **Shenhe** (Genshin Impact), xây dựng bằng HTML/CSS/JavaScript thuần với giao diện Glassmorphism nhẹ và hỗ trợ PWA.*

</div>

---

## ✨ Tính năng chính

- **Dịch văn bản 18 ngôn ngữ:** Tự động phát hiện ngôn ngữ nguồn cùng 17 ngôn ngữ phổ biến (Việt, Anh, Trung giản thể, Nhật, Hàn, Pháp, Đức, Tây Ban Nha, Nga, Thái, Ả Rập, Hindi, Indonesia, Malaysia, Bồ Đào Nha, Ý, Hà Lan).
- **Dự phòng nguồn dịch tự động:** Mặc định gọi endpoint Google Translate (`client=gtx`). Khi gặp lỗi mạng/giới hạn (`HTTP 429`), ứng dụng tự động chuyển sang **MyMemory API** (có thể bật/tắt trong Cài đặt) và hiển thị rõ nguồn dịch + thời gian phản hồi.
- **Quét chữ từ hình ảnh (OCR):** Hỗ trợ chọn tệp, kéo thả hoặc **dán ảnh trực tiếp bằng `Ctrl + V`** (tối đa 10 MB), sử dụng **Tesseract.js** kèm thanh tiến trình phần trăm và nút xóa ảnh. Đã hỗ trợ ánh xạ đầy đủ 17 mã ngôn ngữ OCR.
- **Dịch trang web:** Kiểm tra tính hợp lệ của URL (`http://`/`https://`) và mở bản dịch trên Google Translate ở tab mới.
- **Giọng nói (Speech-to-Text & Text-to-Speech):** Nhập bằng micro (trình duyệt hỗ trợ Web Speech API), đọc văn bản nguồn/đích kèm **tùy chỉnh tốc độ đọc (`0.75×` – `1.5×`)** và **nút dừng đọc**.
- **Quản lý lịch sử dịch:** Lưu cục bộ tối đa 50 mục trong `localStorage`, hỗ trợ **tìm kiếm**, **đánh dấu yêu thích (⭐)**, **lọc mục yêu thích**, **ghim bảng lịch sử**, **sao chép/xóa từng dòng**, và **xuất file `.txt`**.
- **Giao diện & Trải nghiệm (UI/UX):**
  - Chế độ **Sáng / Tối** (lần đầu tự nhận theo cài đặt hệ thống).
  - Hiệu ứng **tuyết rơi mượt bằng GPU transform** (có công tắc bật/tắt và tự ẩn khi bật `prefers-reduced-motion`).
  - Tùy chọn **Giảm hiệu ứng mờ** giúp mượt hơn trên máy yếu.
  - Responsive tốt trên Desktop, màn hình laptop thấp, Tablet và điện thoại (`360px`+).
- **PWA (Progressive Web App):** Cài đặt được như ứng dụng trên Desktop/Mobile, dùng đường dẫn tương đối tương thích GitHub Pages. *(Lưu ý: Service Worker cache giao diện tĩnh để mở nhanh khi mất mạng; việc dịch văn bản, OCR lần đầu và dịch web vẫn cần kết nối Internet).*

---

## 🛠️ Công nghệ sử dụng

| Thành phần | Công nghệ |
| --- | --- |
| Giao diện | HTML5, CSS3 (Grid, Flexbox, CSS Variables, Glassmorphism) |
| Logic | JavaScript (ES6+, Fetch API, `AbortController`) |
| Nguồn dịch | Google Translate endpoint (`client=gtx`) + fallback MyMemory API |
| OCR | [Tesseract.js v5](https://github.com/naptha/tesseract.js) |
| Giọng nói | Web Speech API (`SpeechRecognition` & `SpeechSynthesis`) |
| Lưu trữ | `localStorage` |
| PWA | Web App Manifest + Service Worker (`Network-First` cho code, `Stale-While-Revalidate` cho tài nguyên tĩnh) |
| Biểu tượng & Font | Font Awesome 6.4, Google Fonts (`Cinzel`, `Inter`) |

---

## 📂 Cấu trúc dự án

```text
Shenhe-Translate/
├── assets/
│   ├── shenhe-avatar.jpg     # Ảnh nền & avatar Shenhe
│   ├── icon-192.png          # PWA icon vuông 192×192
│   ├── icon-512.png          # PWA icon vuông 512×512 (any / maskable)
│   ├── apple-touch-icon.png  # Icon iOS 180×180
│   └── favicon-32.png        # Favicon 32×32
├── index.html                # Giao diện chính & Accessibility (ARIA)
├── style.css                 # Theme Sáng/Tối, tuyết rơi GPU & Responsive
├── script.js                 # Logic dịch, Fallback API, OCR, Voice & Lịch sử
├── pwa.js                    # Xử lý cài đặt PWA & đăng ký Service Worker
├── sw.js                     # Service Worker (cache chiến lược lai)
├── manifest.json             # Cấu hình PWA (đường dẫn tương đối)
├── README.md                 # Tài liệu dự án
├── LICENSE                   # Giấy phép MIT
└── TODO.md                   # Lộ trình & các hạng mục đã hoàn thiện
```

---

## 🚀 Cách chạy cục bộ

Vì dự án sử dụng Service Worker và Fetch API, bạn nên chạy qua máy chủ HTTP cục bộ (thay vì mở trực tiếp `file://`):

```bash
# 1. Clone repository
git clone https://github.com/vietanhnguyenkhac29-tech/Shenhe-Translate.git
cd Shenhe-Translate

# 2. Chạy server bằng Python 3
python -m http.server 8000

# 3. Mở trình duyệt tại
# http://localhost:8000
```

Hoặc dùng extension **Live Server** trên VS Code: chuột phải vào `index.html` → **Open with Live Server**.

---

## ⌨️ Phím tắt

| Phím tắt | Chức năng |
| --- | --- |
| `Ctrl + Enter` (`Cmd + Enter`) | Dịch nhanh văn bản |
| `Ctrl + V` (trong tab Hình ảnh) | Dán ảnh trực tiếp để quét OCR |
| `Escape` | Đóng bảng Cài đặt / Lịch sử (nếu chưa ghim) |

---

## ⚠️ Giới hạn & Lưu ý

- **API dịch không chính thức:** `translate.googleapis.com/translate_a/single?client=gtx` có thể gặp giới hạn tần suất (`HTTP 429`) hoặc chặn CORS tùy thời điểm/mạng. Khi đó ứng dụng tự chuyển sang **MyMemory API** (giới hạn hạn mức miễn phí theo IP/ngày và không hỗ trợ tốt tự nhận diện ngôn ngữ như Google, nên ứng dụng sẽ ước đoán nhanh theo bảng chữ cái).
- **Nhận dạng giọng nói (Mic):** Phụ thuộc vào trình duyệt (hoạt động ổn định nhất trên Chrome / Edge qua HTTPS hoặc `localhost`).
- **Bản quyền nhân vật:** Nhân vật Shenhe thuộc quyền sở hữu của HoYoverse (miHoYo).

---

## 🗺️ Hướng phát triển tiếp theo

- [ ] Hỗ trợ hiển thị phiên âm (Pinyin / Romaji) cho tiếng Trung và tiếng Nhật.
- [ ] Tích hợp tùy chọn API key riêng của người dùng (DeepL / Gemini) lưu cục bộ nếu muốn dịch chất lượng cao.
- [ ] Bổ sung thêm tùy chọn ngôn ngữ giao diện (Việt / Anh).

---

## 🤝 Đóng góp & Giấy phép

Mọi góp ý, báo lỗi (Issue) hoặc Pull Request đều được hoan nghênh tại [Shenhe-Translate](https://github.com/vietanhnguyenkhac29-tech/Shenhe-Translate).

Dự án được phát hành theo giấy phép [MIT License](./LICENSE).
