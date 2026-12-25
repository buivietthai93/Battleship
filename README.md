# DrakenGame — Cổng game trực tuyến nhiều trò chơi

Cổng trò chơi web thời gian thực với hệ thống tài khoản dùng chung (đăng ký / đăng nhập / Google OAuth / chơi thử khách), lưu thành tích, bảng xếp hạng và bạn bè.

## Các trò chơi hiện có

1. **Hải Chiến (Battleship 1v1)**
   - Đấu đối kháng 1v1 thời gian thực (ghép trận ngẫu nhiên, phòng riêng bằng mã 5 ký tự, mời bạn bè trực tuyến, hoặc luyện tập với AI).
   - Bố trí 5 tàu trên hải đồ 10×10, đồng hồ đếm ngược 30 giây/lượt, chat trong trận, hiệu ứng nổ/sóng nước và tua lại diễn biến trận đấu.
2. **2048 (Chơi đơn & Solo 1v1)**
   - Trò chơi ghép số cổ điển trên lưới 4×4 với hiệu ứng trượt & ghép ô mượt mà, không hoàn tác bước.
   - **Chế độ Solo 1v1 thời gian thực:** tạo phòng bằng mã 5 ký tự hoặc ghép trận ngẫu nhiên với 2 thể thức — **Đua điểm trong 1 phút** và **Đạt đến 2048 nhanh nhất** — kèm xem bàn cờ đối thủ trực tiếp, đếm ngược 3-2-1 và tái đấu.
   - Hỗ trợ bàn phím (`← ↑ → ↓` / `W A S D`), vuốt cảm ứng/chuột, tự động lưu ván chơi đơn, âm thanh bật/tắt và **Bảng xếp hạng Top DrakenGame**.

3. **Cờ Caro (Solo 1v1)**
   - Chỉ đấu Solo 1v1 trực tuyến trên bàn cờ 15×15 (tạo phòng riêng bằng mã 5 ký tự hoặc tìm trận ngẫu nhiên).
   - Xếp đủ 5 quân liên tiếp (ngang, dọc, chéo) để thắng, 30 giây/lượt, trò chuyện trong trận, lưu chiến tích thắng/thua và tái đấu đổi lượt đi trước.

4. **Cờ Vua (1v1 & AI)**
   - Chuẩn luật quốc tế FIDE: nhập thành (ngắn/dài), bắt tốt qua đường (en passant), phong cấp chọn quân, chiếu bí, hòa hết nước đi, hòa lặp thế cờ 3 lần, hòa không đủ lực lượng.
   - Đấu 1v1 trực tuyến (tìm trận hoặc tạo phòng riêng, tùy chọn tổng thời gian 8 / 10 / 15 / 20 phút/bên), đề nghị hòa, đầu hàng, tái đấu đổi quân, trò chuyện, hoặc luyện tập với AI (3 độ khó).

## Công nghệ sử dụng

- **Backend:** Node.js, Express, Socket.IO, lưu dữ liệu vĩnh viễn trên **PostgreSQL** qua `DATABASE_URL` (tự fallback về file `data.json` khi chạy cục bộ).
- **Xác thực:** JWT + `bcryptjs` + Google OAuth 2.0.
- **Frontend:** HTML/CSS/JavaScript thuần (không cần bước build).

## Chạy thử trên máy của bạn

Yêu cầu: [Node.js](https://nodejs.org) bản 18 trở lên.

```bash
cd drakengame
npm install
npm start
```

Mở trình duyệt vào `http://localhost:3000`.

## Deploy lên Render.com (tên miền `drakengames.onrender.com` hoặc tên miền riêng)

1. Đẩy mã nguồn lên GitHub.
2. Trên [render.com](https://render.com) → **New** → **Blueprint** (dùng sẵn `render.yaml` với tên service `drakengames`).
3. Trong tab **Environment**, thiết lập:
   - `JWT_SECRET`: chuỗi ngẫu nhiên dài.
   - `DATABASE_URL`: chuỗi kết nối PostgreSQL (Neon / Supabase).
   - `PUBLIC_BASE_URL`: `https://drakengames.onrender.com` (hoặc tên miền riêng của bạn, ví dụ `https://drakengame.com`).
   - `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` (nếu dùng đăng nhập Google; nhớ thêm Authorized redirect URI `<PUBLIC_BASE_URL>/api/auth/google/callback` trên Google Cloud Console).

## Cấu trúc thư mục

```
drakengame/
├── package.json
├── render.yaml
├── .env.example
├── server/
│   ├── index.js        # Express + Socket.IO + Battleship realtime + legal pages
│   ├── auth.js         # Đăng ký / đăng nhập / hồ sơ người chơi
│   ├── oauth.js        # Google OAuth 2.0
│   ├── friends.js      # Hệ thống bạn bè & trạng thái trực tuyến
│   ├── games.js        # API điểm kỷ lục & bảng xếp hạng (2048, ...)
│   ├── db.js           # Lớp lưu trữ PostgreSQL / JSON fallback
│   └── game.js         # Luật Battleship
└── public/
    ├── index.html      # Giao diện cổng DrakenGame (Auth, Kho game, Hải Chiến, 2048)
    ├── style.css       # Giao diện chính & Hải Chiến
    ├── app.js          # Điều hướng cổng game, tài khoản, bạn bè, Hải Chiến
    ├── game2048.css    # Giao diện trò chơi 2048
    └── game2048.js     # Logic & hoạt ảnh trò chơi 2048
```
