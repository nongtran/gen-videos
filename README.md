# English Video — Automated 9:16 20s Vocab Spotlight & YouTube Shorts Pipeline

Pipeline tự động bằng TypeScript giúp biến 478 từ vựng tiếng Anh từ `learn-english/src/data/generated` thành **video ngắn 9:16 (`1080x1920`), chuẩn 20 giây** — chạy **0đ cục bộ trên Apple Silicon (`mflux` Z-Image-Turbo + chuyển động camera Ken Burns FFmpeg)** mà **không cần Google Flow**, kèm **giọng đọc US Neural TTS**, **phụ đề song ngữ Anh–Việt + IPA sắc nét**, và **tự động lên lịch đăng lên YouTube Shorts qua YouTube Studio**.

Vẫn hỗ trợ chuyển đổi linh hoạt giữa các clip provider qua `--provider <local-image|gemini-image|flow|mock>`.

## Yêu cầu môi trường

- Node.js `>= 18.18` (khuyến nghị Node 20/22)
- `ffmpeg` & `ffprobe` trong `PATH`
- **Để chạy mặc định 0đ không cần Google Flow (Apple Silicon)**: `uv` + `mflux` (cài 1 lần):
  ```bash
  brew install uv
  uv tool install --python 3.12 mflux
  ```
- Google Chrome tại `/Applications/Google Chrome.app` (chỉ cần khi dùng `--publish` lên YouTube Studio hoặc `--provider flow`)

## Cài đặt nhanh

```bash
npm install
cp .env.example .env
```

Mở `.env` để tùy chỉnh (tuỳ chọn thêm `GEMINI_API_KEY` nếu muốn Gemini Flash tự viết 3 cảnh điện ảnh sinh động cho các từ trừu tượng B2/C1; để trống sẽ tự dùng Template 0 phí).

## Quy trình sử dụng

### 1. Kiểm thử toàn bộ luồng KHÔNG tốn credit Google Flow (`--mock-flow`)

```bash
# Xem danh sách từ vựng sẵn có
npm run cli -- list --level B2 --limit 10

# Tạo thử 1 video 20s hoàn chỉnh (Mock Flow clips + US Neural TTS thật + Overlay RGBA + FFmpeg)
npm run cli -- generate --word boundary --mock-flow

# Xem trước lịch đăng & metadata YouTube Shorts (không mở trình duyệt)
npm run cli -- publish --word boundary --dry-run
```

Video đầu ra nằm tại `output/<vocab-id>/final.mp4`.

### 2. Đăng nhập 1 lần cho cả Google Flow & YouTube Studio

```bash
npm run cli -- auth
```

Lệnh này mở Chrome với profile cục bộ `.chrome-profile/` (được gitignore). Bạn đăng nhập vào tài khoản Google AI Pro/Ultra trên tab Google Flow và kiểm tra đúng kênh ở tab YouTube Studio, sau đó nhấn **ENTER** ở terminal.

### 3. Hiệu chỉnh selector (nếu Google Flow / YouTube Studio đổi giao diện)

```bash
npm run cli -- inspect-flow
npm run cli -- inspect-youtube
```

File snapshot DOM và ảnh chụp màn hình được lưu trong `output/_debug/`. Cập nhật selector tương ứng trong `config/flow-selectors.json` hoặc `config/youtube-studio-selectors.json` mà không cần sửa code.

### 4. Tạo video 0đ cục bộ (Ảnh AI 9:16 + Ken Burns FFmpeg — không cần Google Flow)

```bash
# Kiểm tra môi trường mflux + FFmpeg đã sẵn sàng
npm run cli -- check-local-image

# Tạo 1 video 20s hoàn chỉnh (0đ, không mở Chrome)
npm run cli -- generate --word boundary

# Tạo hàng loạt 3 từ trình độ B2 và tự lên lịch đăng YouTube Shorts
npm run cli -- generate --level B2 --limit 3 --publish

# Chuyển đổi provider bất kỳ lúc nào (local-image | gemini-image | flow | mock)
npm run cli -- generate --word boundary --provider gemini-image
npm run cli -- generate --word boundary --provider flow

# Chỉ dựng lại phụ đề / FFmpeg từ 3 clip đã tạo sẵn
npm run cli -- compose --word boundary

# Đăng toàn bộ video đã dựng xong nhưng chưa publish
npm run cli -- publish --all-ready
```

## Cấu trúc đầu ra (`output/<vocab-id>/`)

- `storyboard.json` — Kịch bản chi tiết 3 cảnh, timing và metadata
- `prompts.txt` — Prompt cảnh + lời thoại TTS dễ đọc
- `metadata.json` — Tiêu đề song ngữ, mô tả, hashtags và Playlist theo Level
- `images/scene-{1,2,3}.png` — 3 ảnh dọc 9:16 sinh cục bộ (hoặc Gemini Image)
- `clips/scene-{1,2,3}.mp4` — 3 clip dọc 1080x1920 30fps (Ken Burns hoặc Google Flow, checkpoint từng cảnh)
- `tts/tts-{1,2,3}.mp3` — 3 đoạn giọng đọc US Neural TTS chuẩn xác
- `overlays/*.png` — 4 lớp overlay RGBA `1080x1920` (Safe-zone YouTube Shorts)
- `final.mp4` — Video thành phẩm `1080x1920`, `20.0s`, H.264 + AAC `-14 LUFS`
- `state.json` — Trạng thái checkpoint để tiếp tục (`resume`) không mất credit
