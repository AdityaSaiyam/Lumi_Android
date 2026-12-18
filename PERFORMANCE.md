# Lumi Android performance measurements

Compared with Android commit `6599ea0`. Android hardware was unavailable. The CPU measurements use Node 24 and the rendering measurements use Chrome with SwiftShader on Linux. Flutter, WebView composition, mobile drivers and device thermal behavior are outside those benchmarks.

## Startup and eye animation

Run `node tool/benchmark-renderer.mjs` from the repository root. The harness loads the original implementation from Git, checks every texture byte, and takes the median of seven runs. The eye case covers 3,600 updates at a simulated 60 Hz with the same Calm expression, gaze and seeded blinks.

| Measurement | Original | Optimized |
| --- | ---: | ---: |
| Generate noise or read packaged bytes from the host filesystem | 134.37 ms | 0.44 ms |
| CPU time for 3,600 updates of both eyes | 172.97 ms | 39.63 ms |
| Position buffer updates per eye | 3,600 | 435 |
| Normal buffer updates per eye | 3,600 | 435 |
| Packaged volume data, uncompressed | 0 | 524,288 bytes |

The filesystem measurement excludes APK decompression, WebView fetch and GPU upload. The two-channel volume has SHA-256 `35b0c46d7e6cb1e6dd566b1f125d2fc78823bf207501f21ab8a304c6e9de812f`. Gaze and eye transforms still update every frame. Only identical deformation inputs skip vertex and normal writes.

## Rendering and frame delivery

Headless Chrome used a 390 × 844 CSS viewport at DPR 1. Four navigations ran in original, optimized, optimized, original order in one browser process. Each run included 65 rendered frames. Frame intervals below are wall-clock intervals between callback starts for frames 6–65 with GPU synchronization instrumentation enabled. First-frame time starts in the page and excludes Android startup and the server probe. The optimized renderer additionally waits for a WebGL fence before reporting readiness.

| Run | First rendered frame | Median frame interval | 95th percentile interval | Estimated render targets |
| --- | ---: | ---: | ---: | ---: |
| Original 1 | 2,259 ms | 170.6 ms | 385.5 ms | 2.191 MiB |
| Optimized 1 | 2,527 ms | 167.7 ms | 295.3 ms | 2.143 MiB |
| Optimized 2 | 2,244 ms | 133.6 ms | 429.1 ms | 2.143 MiB |
| Original 2 | 1,202 ms | 164.1 ms | 335.7 ms | 2.191 MiB |

The software renderer missed the 16.7 ms target throughout these samples. Tail latency varied in both directions, and optimized first-frame times overlapped the original range. The measurements support a CPU saving in texture preparation and eye deformation. They do not establish faster end-to-end startup or stable 60 FPS on Android.

With sustained slow frames the volume changed from 160 × 160 and 32 march samples to 144 × 144 and 29 samples. Output stayed at 290 × 290 and the eye target at 363 × 363. The target estimate counts color attachments, multisampling and depth as modeled by the graph. It excludes the default framebuffer, drivers, compositor surfaces, textures, program storage, and process RAM. Bloom reuses its bright target for the vertical pass.

## Visual and lifecycle checks

- At full quality, the two implementations produced matching nonempty RGBA framebuffer hashes on the first and thirtieth draws with the same seed and animation clock.
- At the adaptive floor, a matched thirtieth frame had a mean absolute difference of 0.95 levels per RGB channel on an 8-bit scale, with a 95th percentile of 4 and a maximum of 32. This calculation includes pixels with alpha of at least 16 in either framebuffer. Device motion, OLED output and all expressions still need hardware visual review.
- With the Android startup gate enabled in the browser harness, the renderer drew once and stayed idle after the fence signaled until Emergence. Covering the view stopped frame delivery. Forcing WebGL context loss and restoration produced a second completed fence. A streaming caption append preserved the first page node.
- Flutter widget tests exercise onboarding at four sizes and multiple font scales, including reaching every action on a 320 × 480 screen at 2× text. The WebSocket test checks an unknown context, a subsequent location update, and the next turn.
- The matching server checkout at `70c86d4` accepts history-only WebSocket control frames. Its history sanitizer and LLM message builder preserved unknown, retrieved and revoked location fixtures. Location occupies one system message. Five complete conversation pairs fit alongside it under the server’s twelve-message limit. Location stays out of on-device conversation history.

## Android composition and device verification

Hybrid composition remains the default. Build the alternative with `--dart-define=LUMI_TEXTURE_COMPOSITION=true` to select Flutter’s texture-layer hybrid composition with its supported fallback. No Android device appeared in `adb devices -l`, and this machine had no configured emulator. A performance winner between the modes has not been measured.

For a paired device run, use the same Android/WebView versions, display refresh rate, brightness, server, and profile build for both modes. Alternate configurations and let the device return to the same thermal state. Capture cold launches, the complete Emergence interval, idle animation, touch, streaming captions, settings coverage, and background/resume. Compare Perfetto FrameTimeline and GPU tracks, missed vsyncs, and process PSS from `adb shell dumpsys meminfo dev.lumi.test_v1`. Include WebView renderer processes and use `adb shell dumpsys thermalservice` for sustained runs. Verify precise/approximate grants, revocation, opt-in IP fallback and touch hit testing on the same device.
