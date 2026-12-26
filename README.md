# CSScanner Web

Ứng dụng web quét tài liệu giống CamScanner: chụp ảnh bằng camera (hoặc chọn ảnh từ thiết bị), căn thẳng 4 góc tài liệu, làm nét với bộ lọc **Magic Color / Đen trắng / Thang xám**, ghép nhiều trang và xuất file **PDF** để gửi trực tiếp sang các ứng dụng khác (Zalo, Messenger, Gmail, Telegram, Google Drive...).

Ứng dụng chạy **100% trên trình duyệt** (không cần server backend, không tải ảnh lên mạng) và sẵn sàng deploy miễn phí lên **GitHub Pages**.

## Tính năng chính
- **Quét bằng Camera trực tiếp:** Hỗ trợ camera sau trên điện thoại, bật đèn flash (nếu thiết bị hỗ trợ), khung căn giấy, và fallback sang camera máy / chọn ảnh từ thư viện.
- **Căn thẳng 4 góc (Perspective Correction):** Tự động ước lượng viền giấy, kéo 4 chấm tròn kèm **kính lúp phóng to** để căn chuẩn xác từng góc.
- **Bộ lọc tài liệu:** `Magic Color` (làm sáng nền giấy, giữ màu chữ/dấu mộc), `Đen trắng` (khử bóng mờ sắc nét như máy in), `Thang xám` và `Ảnh gốc`.
- **Quản lý nhiều trang:** Quét liên tục nhiều trang, xoay 90°, sắp xếp thứ tự, sửa lại góc/bộ lọc từng trang, tự động lưu tạm vào IndexedDB.
- **Xuất & Chia sẻ PDF:** Chọn khổ giấy `A4` hoặc `Vừa ảnh`, đặt tên file PDF, tải về hoặc bấm **Gửi sang app khác** (dùng Web Share API trên điện thoại/trình duyệt hỗ trợ).

## Chạy thử trên máy (Local)

```bash
npm install
npm run dev
```

## Đưa lên GitHub & chạy trên GitHub Pages

1. Tạo một repository mới trên GitHub (ví dụ `CSScanner`).
2. Push mã nguồn từ thư mục dự án lên nhánh `main`:
   ```bash
   git init
   git add .
   git commit -m "Initial CSScanner Web app"
   git branch -M main
   git remote add origin https://github.com/<ten-github-cua-ban>/CSScanner.git
   git push -u origin main
   ```
3. Trên GitHub, vào **Settings → Pages → Build and deployment → Source**, chọn **GitHub Actions**.
4. Sau khoảng 1 phút, GitHub Actions (`.github/workflows/deploy.yml`) sẽ tự build và phát hành trang web tại:
   `https://<ten-github-cua-ban>.github.io/CSScanner/`

> **Lưu ý:** Truy cập qua HTTPS (như GitHub Pages) là điều kiện bắt buộc để trình duyệt điện thoại cho phép mở camera trực tiếp và chia sẻ file PDF sang ứng dụng khác.
