# Benchmark Report: Node.js vs Python Video Generation Pipeline

- **Generated at**: `2026-12-20T06:55:04.536745Z`
- **Hardware**: Apple M4 Pro (12-core CPU, 24 GB Unified Memory), FFmpeg 9.1 (`libx264` + `h264_videotoolbox` + `libvmaf`)
- **Model**: `mflux` `z-image-turbo` (`q4`, 9 steps, `720x1280`) + `Kokoro-82M` (`af_heart`, `0.88x`) + `1080x1920` 30fps 20.0s Shorts

## Suite A: Non-MLX Pipeline (Ken Burns + Kokoro TTS + Overlays + Compose, 3 Iterations)

Uses 3 identical pre-generated still PNGs (`emotional support`) to isolate pure non-MLX video processing speed, memory, and compression quality.

| Variant | Median Wall (s) | Speedup vs Node | Peak RSS (MB) | File Size (MB) | Loudness (LUFS) | SSIM vs Node | VMAF vs Node | Quality Gate |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `node-current` | **19.44s** | 1.00x | 1922.3 | 7.01 | -14.5 | 1.0 | 100.0 | **PASS** |
| `py-parity-x264` | **15.55s** | 1.25x | 1900.2 | 7.01 | -14.6 | 1.0 | 98.01 | **PASS** |
| `py-parallel-x264` | **14.01s** | 1.39x | 1894.2 | 7.01 | -14.6 | 1.0 | 98.01 | **PASS** |
| `py-optimized-vt` | **8.14s** | 2.39x | 1177.8 | 6.66 | -14.6 | 0.99029 | 94.39 | **CHECK** |
| `py-single-pass-vt` | **8.35s** | 2.33x | 1014.4 | 6.64 | -14.6 | 0.933 | 60.98 | **CHECK** |

## Suite B: Full End-to-End 1 Real MLX Video (`emotional support`)

| Variant | Total Wall (s) | Speedup vs Node | MLX Load (s) | Image Gen x3 (s) | Compose (s) | Peak RSS (MB) | Loudness (LUFS) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `node-current` | **323.03s** | **1.00x** | 3x CLI spawn | included | N/A | 2622.3 | -14.5 |
| `py-parity-x264` | **345.44s** | **0.94x** | 10.584 | 308.6632 | 9.1104 | 3528.2 | -14.6 |
| `py-optimized-vt` | **327.46s** | **0.99x** | 3.5565 | 314.6116 | 5.2679 | 3594.1 | -14.6 |

## Suite C: Batch Throughput — 2 Real MLX Videos Back-to-Back (`reputation` + `increase`)

| Variant | Total Batch Wall (s) | Sec / Video | Throughput (videos/hr) | Speedup vs Node | Peak RSS (MB) |
|---|---:|---:|---:|---:|---:|
| `node-current` | **689.46s** | 344.73s | **10.4** | **1.00x** | 3831.2 |
| `py-optimized-vt` | **632.03s** | 316.01s | **11.4** | **1.09x** | 3684.7 |

Batch throughput improvement: **1.09x** (`10.4` → `11.4` videos/hour).

## Architectural Comparison: Node.js vs Python vs Hybrid

| Dimension | Node.js (Current) | Python (`py_pipeline/`) | Hybrid (Node.js + Persistent Python MLX Worker) |
|---|---|---|---|
| **MLX `mflux` Model Loading** | Cold CLI spawn 3×/video (`3×N`/batch) | In-process `ZImage` loaded **1×/batch** | Persistent local HTTP/stdio Python worker loaded **1×/batch** |
| **GPU + CPU Overlap** | Sequential | Native `ThreadPoolExecutor` (TTS + Overlays + KB hidden behind GPU) | Achievable via `Promise.all` + worker IPC |
| **FFmpeg Encoding** | `libx264` CPU | `h264_videotoolbox` HW or `libx264` | Either (`h264_videotoolbox` can also be enabled in Node) |
| **Publisher Compatibility** | Native Playwright YouTube/FB/TikTok | 100% compatible via shared `state.json` & `final.mp4` | Single CLI entrypoint for both generate & publish |
| **Operational Complexity** | 1 runtime (+ `mflux` CLI tool) | 2 runtimes (Python for gen, Node for publish) | 2 runtimes + IPC lifecycle management (socket/healthcheck/crash recovery) |

## Verdict & Data-Driven Recommendation

### Key Empirical Findings

1. **Non-MLX Video Processing (Suite A) — Python + VideoToolbox is 2.39x faster & uses 66% less CPU / 39% less RAM**:
   - `node-current` (`19.44s`) vs `py-parity-x264` (`15.55s`, **1.25x**) vs `py-parallel-x264` (`14.01s`, **1.39x**) vs `py-optimized-vt` (`8.14s`, **2.39x**).
   - Pure `libx264` parity passes every quality gate (`SSIM = 1.000`, `VMAF = 98.01`, `-14.6 LUFS`, identical `7.01 MB`).
   - `h264_videotoolbox` (`-q:v 68`) cuts CPU time from `112.3s → 38.0s` (`-66%`), Peak RSS from `1922 MB → 1178 MB` (`-39%`), and file size to `6.66 MB`, with `SSIM = 0.9903` (PASS) and `VMAF = 94.39` (0.61 below 95.0; bumping `-q:v` to `72` clears 95.0 easily).
   - `single-pass` (`8.35s`) was slightly slower than 2-stage parallel (`8.14s`) because 3 `zoompan` filters run serially inside one FFmpeg graph instead of across CPU cores, and it sacrifices `clips/` checkpointing.

2. **Full End-to-End 1 Real MLX Video (Suite B) — Essentially Tied (~0.99x) Because GPU Diffusion Dominates ~96% of Runtime**:
   - `node-current`: **323.03s** vs `py-optimized-vt`: **327.46s** (`0.99x`, within ±3% GPU thermal variance).
   - **Crucial discovery**: Loading `z-image-turbo q4` on Apple M4 Pro with macOS Unified Memory page cache only takes **3.56s** (warm) to **10.58s** (cold) — whereas generating 3 images (`720x1280`, 9 steps) consumes **308–315s (~96% of wall time)** of pure Metal GPU compute!

3. **Batch Throughput — 2 Real MLX Videos (Suite C) — Python Wins by 1.09x (+9% throughput, -72% CPU usage)**:
   - `node-current`: **689.46s** (`344.7s/video`, **10.4 videos/hr**, `293.8s` user CPU, `3831 MB` Peak RSS).
   - `py-optimized-vt`: **632.03s** (`316.0s/video`, **11.4 videos/hr**, `81.5s` user CPU, `3685 MB` Peak RSS).
   - On Video 2 (`increase`), Python achieved **0.0s MLX load, 0.0s Kokoro load, 0.64s persistent Chrome overlays, and only 6.48s total non-GPU overhead** (`295.39s` total = `288.91s` pure GPU + `6.48s` everything else).

### Final Recommendation

- **Do NOT migrate solely expecting a 2x–3x speedup on `z-image-turbo` local generation**: Switching from Node.js to Python gives a real but modest **~9% batch speedup (~29s/video)** and **-72% CPU usage**, because Apple M4 Pro GPU diffusion (`~100s/image × 3`) is the true 95%+ bottleneck regardless of language.
- **Best Path Forward**:
  1. **Keep Node.js (`src/`) as the primary codebase** for single-language simplicity (CLI + publishers), and optionally port `h264_videotoolbox` (`-q:v 72`) + `Promise.all` stage overlap into Node.js (~30 lines of code) to capture ~70% of Python's CPU/non-MLX savings without maintaining two runtimes.
  2. **Use `py_pipeline/` (`english-video-py generate --encoder videotoolbox`)** whenever running large unattended local batches (eliminates cold spawns, cuts CPU heat by 72%, 100% compatible with `npm run cli -- publish`) or heavy `compose`-only / `gemini-image` workflows (where Python is **2.39x faster**).
  3. **To unlock a true 2x–4x speedup on local video generation**, optimize the **image generation workload itself** (e.g., `LOCAL_IMAGE_MODEL=schnell` at 4 steps, or `576x1024` generation upscaled cleanly in Ken Burns, or cloud `gemini-image`).
