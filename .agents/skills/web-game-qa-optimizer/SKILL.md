---
name: web-game-qa-optimizer
description: >-
  Run an automated QA, responsive UI/UX review, and Desktop/Mobile controls
  optimization workflow for web games on DrakenGame (drakengames.onrender.com).
  Use this skill whenever the user adds a new game, updates a game feature, or
  asks to test, audit, or optimize game UI/UX and controls on Desktop and Mobile.
  Also proactively recommend running this skill after finishing any task that
  adds or integrates a new game into the portal.
---

# Web Game QA & UI/UX Optimizer (`drakengames.onrender.com`)

Quy trình kiểm thử, rà soát giao diện và tối ưu thao tác điều khiển trên cả **Desktop** và **Mobile** cho các trò chơi web thuộc cổng **DrakenGame**.

## 1. Điều kiện kích hoạt (Trigger)

Kích hoạt skill này khi:
- Người dùng báo vừa thêm game mới, cập nhật tính năng game, hoặc yêu cầu `"test game mới"`, `"rà soát UI/UX game"`, `"kiểm tra mobile/desktop"`.
- Sau khi hoàn thành tác vụ tạo mới hoặc tích hợp một trò chơi mới vào dự án, chủ động đề xuất chạy quy trình này.

## 2. Nguyên tắc an toàn

- **Không tạo dữ liệu rác trên production:** Chạy test trên server `localhost` với database cục bộ/tạm (`DATABASE_URL=" "` và `DB_PATH` tạm), chỉ kiểm tra bản deploy `https://drakengames.onrender.com` ở chế độ đọc nếu người dùng chỉ định rõ.
- **Không phá vỡ logic game:** Chỉ chỉnh sửa gọn nhẹ phần giao diện (HTML/CSS) và tầng điều khiển/input (JS), không tự ý thay đổi luật chơi, AI, tính điểm hay giao thức server trừ khi được người dùng đồng ý.
- **Giả lập cảm ứng thật khi test mobile:** Sử dụng trình duyệt thật (Playwright / browser subagent) với `hasTouch: true` và `isMobile: true`, không chỉ kéo nhỏ cửa sổ desktop.

## 3. Quy trình kiểm tra & tối ưu bắt buộc (Workflow)

### Bước 1: Kiểm tra chạy thực tế & Lỗi hệ thống (Functional & Runtime)
1. Khởi chạy ứng dụng trên môi trường local (hoặc mở URL deploy `https://drakengames.onrender.com` nếu được chỉ định).
2. Giám sát **Console** và **Network**:
   - Đảm bảo **0 lỗi JS runtime / uncaught exception**.
   - Đảm bảo **0 lỗi HTTP 404/500** thiếu asset (ảnh, SVG, âm thanh, font, script).
3. Kiểm tra trọn vẹn **vòng đời game (Game Loop)**:
   - Màn hình Start / Sảnh → Chơi game → Pause/Resume (nếu có) → Game Over / Kết quả → Play Again / Tái đấu → Quay về Sảnh.
   - Với game 1v1 online: mở 2 phiên trình duyệt riêng để kiểm tra tạo phòng, vào phòng bằng mã, đánh qua lại, đầu hàng (có xác nhận), và tái đấu.
   - Xác nhận reset sạch state, điểm số, timer; không bị rò rỉ bộ nhớ hoặc gắn nhân đôi event listener.

### Bước 2: Rà soát Giao diện & Responsive (Desktop & Mobile)
Kiểm tra hiển thị thực tế và chụp ảnh đối chiếu trên 5 khung hình chuẩn:
- **Desktop:** `1440×900` và `1280×720`.
- **Mobile dọc (Portrait):** `390×844` (iPhone) và `360×800` (Android; kiểm tra thêm `360×640` với máy màn ngắn).
- **Mobile ngang (Landscape):** `844×390`.

Các tiêu chí bắt buộc đạt:
- **Không tràn khung hình:** `document.documentElement.scrollWidth <= window.innerWidth` ở mọi khung hình; không xuất hiện thanh cuộn ngang/dọc ngoài ý muốn khi đang chơi.
- **Tỷ lệ vùng chơi & độ sắc nét:** Bàn chơi/Canvas giữ đúng tỷ lệ khung hình (aspect ratio), tự co giãn theo cả chiều rộng và chiều cao (`min(..., 100dvh)` có fallback `100vh`); nếu dùng `<canvas>`, hỗ trợ `window.devicePixelRatio` để không bị mờ trên màn Retina/điện thoại.
- **HUD & Nút bấm rõ ràng:** Điểm số, đồng hồ, lượt đi, nút Pause/Mute/Restart luôn nhìn thấy rõ, không bị che khuất, không đè lên vùng chơi chính, không bị cắt bởi tai thỏ (notch) nhờ `viewport-fit=cover` + `env(safe-area-inset-*)` và không bị thanh địa chỉ trình duyệt mobile che (`100dvh` có fallback `100vh`).
- **Tích hợp đồng bộ với cổng DrakenGame:** Nút quay lại Kho game / trang chủ và thanh topbar luôn gọn gàng, dễ bấm, không tràn chiều ngang; popup/modal cuộn được phần thân và luôn giữ nút Đóng/Xác nhận trong tầm nhìn; ô nhập chữ `>= 16px` để iOS không tự zoom.

### Bước 3: Tối ưu Thao tác điều khiển (Controls & Input)
- **Trên Máy tính (Desktop):**
  - Hỗ trợ đầy đủ bàn phím (`Arrow keys` / `WASD` / `Space` / `Esc` tùy game) và chuột (`hover`, `click`, `drag`).
  - Gọi `e.preventDefault()` cho các phím điều khiển game (`Space`, phím mũi tên) khi đang chơi (trừ khi focus vào ô input/chat) để tránh làm cuộn trang web.
- **Trên Điện thoại (Mobile):**
  - Tự động hỗ trợ thao tác chạm/vuốt mượt mà (`tap`, `swipe`, `drag-and-drop`, hoặc cơ chế chạm xem trước + xác nhận với bàn ô nhỏ) hoặc hiển thị D-pad ảo / nút hành động nếu game gốc phụ thuộc bàn phím.
  - Kích thước vùng chạm (touch target) tối thiểu **`44×44px`**, khoảng cách giữa các nút đủ rộng; nút hủy/đầu hàng đặt tách biệt và có bước xác nhận.
  - Chống lỗi cảm ứng trên vùng chơi (chỉ khóa trong vùng chơi, không khóa zoom toàn trang): áp dụng `touch-action: none`, `user-select: none`, `-webkit-user-select: none`, `overscroll-behavior: contain` để chặn zoom khi chạm đúp, bôi đen chữ và kéo tụt trang (pull-to-refresh).
  - Đảm bảo 1 lần chạm chỉ kích hoạt 1 hành động (không bắn trùng `touch` + `click`).
  - Hỗ trợ đa điểm (multi-touch theo `pointerId`/`touch.identifier`) nếu game cần thao tác đồng thời (vừa di chuyển vừa bắn/nhảy).
  - **Âm thanh mobile:** Tự động mở khóa (`resume()`) `AudioContext` ngay ở lần chạm/nhấn đầu tiên để tránh mất tiếng trên iOS Safari và Chrome Mobile.

### Bước 4: Tự động sửa lỗi & Xác minh lại
1. Với mỗi vấn đề phát hiện ở Bước 1–3, nêu phương án ngắn gọn và **trực tiếp sửa code** (HTML/CSS/JS) theo hướng gọn nhẹ, không phá vỡ logic game hay giao diện desktop.
2. Chạy kiểm tra cú pháp (`node --check`) và kiểm thử lại trực tiếp trên trình duyệt thật ở cả **Desktop** và **Mobile** (dọc + ngang, cảm ứng thật) để xác nhận mọi lỗi đã được xử lý triệt để và không làm hỏng các game khác trong cổng.

## 4. Định dạng báo cáo đầu ra (Output Format)

Sau khi hoàn tất, xuất báo cáo ngắn gọn gồm đúng 3 phần:
1. **Tóm tắt trạng thái:** `Pass` / `Cần lưu ý` (kèm danh sách viewport và chế độ đã kiểm thử).
2. **Các vấn đề đã phát hiện & đã sửa:** Chia rõ 3 nhóm:
   - *Logic / Runtime*
   - *Giao diện Desktop / Mobile*
   - *Thao tác điều khiển (Controls & Input)*
3. **Gợi ý tối ưu thêm** *(nếu có — ví dụ: hiệu năng FPS, phản hồi rung/âm thanh, hoạt ảnh khi chạm/bấm)*.
