# 🥥 CoconutRPC

> Lightweight open-source web app to set and keep Discord Rich Presence alive 24/7 via OAuth2 — no user token required.

Ứng dụng web mã nguồn mở giúp đặt và duy trì **thẻ hoạt động Discord (Rich Presence)** trực tuyến — **không cần user token, không cần mật khẩu**, tắt máy thẻ vẫn tiếp tục hiển thị.

## Giao diện minh hoạ

### Chế độ Game (hỗ trợ chọn hệ máy PlayStation 5, Xbox, Meta Quest)
![Chế độ Game trên PS5](docs/preview-game.png)

### Chế độ Tự đặt hoạt động (Đang chơi / Đang nghe / Đang xem / Đang thi đấu)
![Chế độ Tự đặt hoạt động](docs/preview-custom.png)

## Tính năng nổi bật

- **An toàn, không cần user token**: Đăng nhập chính thống qua Discord OAuth2 (`identify openid sdk.social_layer_presence`). Hồ sơ và mã truy cập được mã hoá **AES-256-GCM** gắn AAD theo từng User ID.
- **Tắt máy vẫn chạy 24/7**: Máy chủ tự động gửi nhịp giữ thẻ (heartbeat) trước khi phiên Discord hết hạn (20 phút).
- **Kho ~25.000 game**: Tìm kiếm nhanh theo tên, không dấu hoặc gõ tắt (`lol`, `hsr`, ...), hỗ trợ Yêu thích và Gần đây.
- **Thẻ tự đặt đầy đủ**: Chọn loại hoạt động (*Đang chơi / Đang nghe / Đang xem / Đang thi đấu*), hai dòng mô tả, ảnh lớn/nhỏ kèm chú thích, đồng hồ đếm giờ và tối đa 2 nút liên kết.
- **Hỗ trợ chọn hệ máy**: Hiển thị đang chơi trên **PlayStation 5**, **Xbox**, hoặc **Meta Quest**.
- **Tiện ích quản lý**: Xem trước trực tiếp, lưu mẫu dùng lại, hẹn giờ tự tắt và tự đặt lại đồng hồ theo chu kỳ.
- **Bảo mật & quyền riêng tư**: Cookie `HttpOnly`, `SameSite=Lax` (tiền tố `__Host-` trên HTTPS), chống CSRF OAuth `state`, kiểm tra `Origin`/`Sec-Fetch-Site`, giới hạn tần suất (rate limit), và trang `/rieng-tu` cho phép người dùng thu hồi quyền + xoá toàn bộ dữ liệu chỉ với một nút bấm.
- **Siêu nhẹ**: Viết bằng Node.js 24 và HTML/CSS/JS thuần, chỉ có duy nhất một dependency là `@netlify/blobs`. Chạy được trên VPS riêng bằng **SQLite** tích hợp sẵn hoặc triển khai serverless lên **Netlify**.

> **Lưu ý quan trọng:** CoconutRPC sử dụng endpoint `headless-sessions` thuộc Discord Social SDK — API này hiện **chưa nằm trong tài liệu công khai chính thức** của Discord. Discord có thể thay đổi, giới hạn API hoặc khoá ứng dụng bất cứ lúc nào.

## Chạy thử không cần tài khoản Discord

Yêu cầu [Node.js](https://nodejs.org) 24 trở lên:

```bash
npm install
npm run web:demo
```

Mở `http://localhost:4330`. Bản demo dùng máy chủ Discord giả lập (`tests/fake-discord-web.js`), không đụng tới tài khoản Discord thật nào.

## Cấu hình với ứng dụng Discord thật

1. Vào [Discord Developer Portal](https://discord.com/developers/applications) và bấm **New Application**.
2. Ở cột trái, dưới **Discord Social SDK**, mở **Getting Started**, điền mẫu giới thiệu ứng dụng rồi bấm **Submit**. Thiếu bước này Discord có thể từ chối cấp quyền `sdk.social_layer_presence`.
3. Trong mục **OAuth2**, thêm redirect URI `http://localhost:4320/callback`. **Không bật Public Client**, vì máy chủ sử dụng Client Secret.
4. Chép file `.env.example` thành `.env` rồi điền:
   - `DISCORD_CLIENT_ID` và `DISCORD_CLIENT_SECRET`
   - `DATA_KEY`: tạo khoá ngẫu nhiên 64 ký tự hex bằng lệnh:
     ```bash
     node -p "crypto.randomBytes(32).toString('hex')"
     ```
   - `CONTACT` (tuỳ chọn): email hoặc đường dẫn liên hệ hiển thị ở trang `/rieng-tu`.
5. Chạy:
   ```bash
   npm start
   ```
   Mở `http://localhost:4320` và đăng nhập bằng tài khoản Discord của bạn.

## Triển khai lên Netlify (miễn phí)

Trên Netlify, giao diện được build thành file tĩnh (`dist/`), phần OAuth2 & API chạy qua `netlify/functions/web.js`, dữ liệu lưu trong **Netlify Blobs**, và hàm hẹn giờ `netlify/functions/giu-the.js` chạy 5 phút một lần để giữ thẻ.

1. Đăng nhập Netlify CLI:
   ```bash
   npx netlify-cli login
   ```
2. Tạo trang mới:
   ```bash
   npx netlify-cli sites:create
   ```
   Địa chỉ sẽ có dạng `https://<ten>.netlify.app`.
3. Nhập biến môi trường lên Netlify (không có dấu `/` ở cuối `BASE_URL`):
   ```powershell
   npx netlify-cli env:import .env | Out-Null
   npx netlify-cli env:set BASE_URL https://<ten>.netlify.app
   ```
   *(Nên thêm `| Out-Null` trên PowerShell để không in Client Secret ra màn hình.)*
4. Trên Discord Developer Portal:
   - Mục **OAuth2**: thêm redirect `https://<ten>.netlify.app/callback`.
   - Mục **General Information**: đặt Privacy Policy URL là `https://<ten>.netlify.app/rieng-tu`.
5. Build & deploy:
   ```bash
   npx netlify-cli deploy --build --prod
   ```

**Giới hạn của gói miễn phí Netlify:**
- 300 credit/tháng; hết credit trang sẽ tạm dừng tới kỳ sau. Mỗi lần deploy tốn 15 credit.
- Giờ tự tắt và giờ đặt lại đồng hồ có thể trễ tới 5 phút.
- Danh sách game (`dist/games.json`) chỉ cập nhật khi deploy bản mới.

## Tự host trên máy chủ riêng (VPS / Node.js 24 + SQLite)

`web/server.js` chạy trên mọi máy chủ có Node.js 24, lưu dữ liệu trong một file SQLite (`data/web.db`).

- Đặt `BASE_URL` thành địa chỉ `https://` thật và thêm `<BASE_URL>/callback` vào OAuth2 Redirects trên Discord.
- Đặt `IP_HEADER` theo proxy phía trước (ví dụ Nginx/Railway: `x-real-ip`, Cloudflare: `cf-connecting-ip`). Để trống khi có proxy sẽ khiến mọi người dùng chung hạn mức; đặt khi không có proxy sẽ khiến hạn mức dễ bị vượt qua.
- Đặt `HOST=0.0.0.0` nếu nền tảng yêu cầu, và `DATA_DIR` trỏ tới thư mục lưu trữ bền vững.
- Chạy một tiến trình duy nhất.

> Dù triển khai ở đâu, hãy luôn giữ `DATA_KEY` tách biệt với dữ liệu sao lưu (`data/web.db` hoặc Netlify Blobs). Ai có cả hai có thể giải mã token của người dùng.

## Mục Ủng hộ (tuỳ chọn)

Bạn có thể chỉnh sửa `ung-ho.json` để điền lời nhắn, số tài khoản hoặc liên kết ủng hộ, và đặt ảnh mã QR tên `ung-ho.png` ở thư mục gốc. Các ô để trống sẽ không hiển thị.

## Kiểm thử

```bash
npm test
```

Toàn bộ bộ kiểm thử (xử lý activity/search dùng chung, SQLite, và Netlify Blobs) chạy trên Discord giả lập nên không chạm tới tài khoản thật.

## Giấy phép

Phát hành theo giấy phép [MIT](LICENSE).
