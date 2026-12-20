# Cài nhanh bản Tabby custom trên Linux

Bản này có thêm tính năng send delay (gửi chậm theo ký tự/dòng, chờ prompt, dừng khi gặp lỗi...).

## Cách 1: tải bản build sẵn (nhanh nhất, không cần build)

```bash
curl -fsSL https://raw.githubusercontent.com/gbao261205/tabby/claude/send-delay/scripts/setup-linux.sh | bash -s download
```

Script tự nhận distro và chọn gói phù hợp:

| Distro | Gói |
|---|---|
| Ubuntu, Debian, Mint, Pop!_OS | `.deb` |
| Fedora, RHEL, openSUSE | `.rpm` |
| Arch, Manjaro | `.pacman` |
| Distro khác | `.AppImage` (cài vào `~/.local/bin`, có biểu tượng trong menu) |

Muốn chọn định dạng khác thì thêm `--format`, ví dụ `bash -s download --format appimage`.

Bản build sẵn nằm ở release `linux-latest` của repo. Release này do GitHub Actions (workflow "Linux build (custom)") tự tạo lại mỗi lần push lên nhánh `claude/send-delay` hoặc `master`. Có cả bản x64 và arm64.

## Cách 2: tự build từ source

```bash
git clone -b claude/send-delay https://github.com/gbao261205/tabby
cd tabby
scripts/setup-linux.sh install
```

Script sẽ:

1. Cài các gói hệ thống cần để build (apt, dnf, zypper hoặc pacman).
2. Cài Node.js 22 qua nvm nếu máy chưa có đúng phiên bản, và cài yarn.
3. Build Tabby, đóng gói thành `.deb` / `.rpm` / `.pacman` / `.AppImage`.
4. Cài gói vừa build.

Lần đầu mất khoảng 10–20 phút tùy máy.

## Các lệnh khác

| Lệnh | Việc làm |
|---|---|
| `scripts/setup-linux.sh build` | Chỉ build gói vào `dist/`, không cài |
| `scripts/setup-linux.sh dev` | Build rồi chạy thẳng từ source (để sửa code) |
| `scripts/setup-linux.sh uninstall` | Gỡ bản đã cài (cài đặt của bạn trong `~/.config/tabby` vẫn được giữ) |

Tùy chọn: `--format deb|rpm|pacman|appimage`, `--skip-deps` (không cài gói hệ thống), `-y` (không hỏi xác nhận).

## Lưu ý

- Gói `.deb`/`.rpm` có cùng tên với Tabby chính chủ (`tabby-terminal`), nên cài bản này sẽ thay thế Tabby gốc nếu máy đang có.
- Nếu Tabby báo có bản cập nhật, đó là bản chính chủ, không có tính năng send delay. Có thể tắt kiểm tra cập nhật trong Settings → Application.

## Ghi log phiên làm việc

Chuột phải vào terminal → **Log session to file**, hoặc bấm nút **Log** trên toolbar của tab. Từ lúc bật, mọi lệnh bạn gõ và output của chúng được ghi liên tục ra một file `.txt` cho đến khi tắt hoặc đóng tab, nên output dài không bị mất dù đã trôi khỏi lịch sử của terminal.

- File mặc định nằm trong `~/tabby-logs/`, tên là tên tab kèm ngày giờ, ví dụ `noc@10.1.1.1_22_2026-12-20_10-12-01.txt`.
- Nội dung là chữ thuần: không có mã màu, các dấu `---(more)---` / `--More--` đã được bỏ.
- Settings → Terminal → **Session log**: đổi thư mục, tự ghi log mọi tab mới, thêm giờ vào đầu mỗi dòng.
