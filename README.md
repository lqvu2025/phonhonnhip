# Phố Nhộn Nhịp

Game sandbox 3D thành phố kiểu hoạt hình: đi bộ, lái xe, bay trực thăng, nhặt xu, mua đồ vui và cắt đuôi cảnh sát. Three.js + Electron.

## Chơi

Bấm đúp `release/PhoNhonNhip-Portable-<phiên bản>.exe`, không cần cài đặt. Mỗi lần mở, file tự giải nén vào thư mục tạm nên cần chờ khoảng 15 giây. Muốn mở nhanh hơn thì chạy thẳng `release/win-unpacked/PhoNhonNhip.exe` (phải giữ nguyên cả thư mục).

Xu, đồ đã mua, nhân vật và cài đặt được lưu ở `%APPDATA%\pho-nhon-nhip\save.json`. Chép file exe sang máy khác thì tiến trình không đi theo.

## Cảnh sát

- **Đi vòng nhà:** người và xe cảnh sát tự tìm đường quanh công trình, đứng sau lưng một toà nhà không còn an toàn.
- **Lục chỗ mất dấu:** khuất mắt họ gần một giây là họ chỉ còn nhớ chỗ thấy bạn lần cuối. Hai người chạy tới đó, số còn lại lục các góc khuất quanh đấy, xe rảo các ngã tư gần nhất.
- **Trốn:** khi đang lục, họ chỉ nhìn được phía trước và phải thấy một lúc mới nhận ra bạn. Chạy nhanh hay lái xe sát bên thì họ nghe thấy. Khuất được 15 giây là hết sao.

Các con số (tầm nhìn, góc nhìn, trí nhớ) nằm ở đầu `src/entities/PoliceSystem.ts`; đổi xong thì chạy `npm run test:police` để xem tỉ lệ thoát.

## Phím

| Phím | Tác dụng |
|---|---|
| `W A S D` / mũi tên | Đi, lái xe |
| `Shift` | Chạy, tăng tốc |
| `Space` | Nhảy, drift, bay lên |
| `C` | Hạ trực thăng |
| Chuột trái / `J` | Đấm |
| `E` / `F` | Lên xuống xe, mở cửa hàng |
| `T` / `M` | Ngày đêm, âm thanh |
| `Esc` / `P` | Tạm dừng, chọn đồ hoạ |
| `F11` | Toàn màn hình |

## Phát triển

Sau khi clone: `npm install`, chép `.env.example` thành `.env`, điền token Sketchfab của bạn rồi chạy `npm run fetch-assets` để tải mô hình xe cảnh sát. Giấy phép của nó không cho để file gốc trên repo công khai; thiếu file này game vẫn chạy, xe cảnh sát hiện bằng khối hình đơn giản.

| Lệnh | Tác dụng |
|---|---|
| `npm run dev` | Chạy ở http://localhost:5173, thêm `?debug` để mở `window.__g` |
| `npm run build` | Kiểm tra kiểu và build ra `dist` |
| `npm run test:e2e` | Chơi thử tự động bản trong `dist` bằng Chrome |
| `npm run test:police` | Đo cảnh sát: đi vòng nhà, tỉ lệ thoát theo số sao |
| `npm run test:perf` | Đo khung hình ban ngày, lúc 5 sao và ban đêm |
| `npm run build:exe` | Build và đóng gói file portable vào `release` |
| `node tests/e2e/exe.mjs <file exe>` | Mở chính file exe, chơi thử và kiểm tra lưu |

Nguồn và giấy phép của mô hình: `public/ASSET_LICENSES.csv`. Khi đổi mô hình thì sửa cả file này và danh sách trong bảng tạm dừng (`src/ui/Hud.ts`).

Vài điều cần giữ để game không chậm lại:

- Không thêm hay bớt đèn (`PointLight`) giữa trận: Three.js phải dịch lại mọi shader và game đứng hình. Đèn còi hú dùng chung ở `src/render/SirenLights.ts`.
- Không dùng vật liệu có `transmission`: chỉ một tấm kính cũng bắt vẽ cả cảnh hai lần.
- Vật đứng yên của thành phố được gộp ở cuối hàm dựng `CityWorld`; vật chuyển động phải thêm vào danh sách `moving`.
