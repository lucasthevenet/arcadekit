# Production validation

Milestone 25 exercises a minified game in three browser engines and on two emulated phones. Physical desktop, Android and iOS checks remain open. The [device procedure](#physical-devices) uses the same standalone page as the automated runs.

## Browser setup

Use Node 24 and the Playwright version pinned in this checkout. Run these commands from the repository root.

```sh
npm ci
node node_modules/playwright-core/cli.js install --with-deps chromium firefox webkit
npm test
npm run test:production
npm run test:soak
```

The new runners use Playwright's browsers and prefer `/usr/bin/chromium` when present. Set `CHROMIUM_PATH`, `FIREFOX_PATH` or `WEBKIT_PATH` to override an executable. Use Playwright-compatible Firefox and WebKit builds. Missing browsers fail the command. Set `HEADED=1` to run on a display. In headless environments WebGL 2 may be unavailable. The page marks that check as skipped. Set `REQUIRE_WEBGL=1` to turn a skip into a failure.

| Command | Coverage |
| --- | --- |
| `npm test` | Workspace builds, type checks, unit tests, profiler suspension, sample accounting and report validation. No browser installation needed. |
| `npm run test:cross-browser` | Browser recording verified in Node, IndexedDB reload, paused scene stack, competing writers and Rapier 3D checkpoints. |
| `npm run test:production` | Cross-browser suite plus an eight-second Field test on every target. Stops and remounts the host, then drives the board with keyboard and mouse or touch in portrait and landscape. |
| `npm run test:soak` | A one-minute Field test on each target, in sequence. |
| `npm run example:validation` | Builds `dist/validation.html` with its Node recording, game code, physics and artwork embedded. |

Targets are `chromium`, `firefox`, `webkit`, `android-emulated` (Chromium with Pixel 5 settings) and `ios-emulated` (WebKit with iPhone 13 settings). The last two exercise Playwright's viewport, pixel ratio, touch and mobile browser settings on the host OS. WebKit on Linux and Safari on iOS are separate test targets.

To isolate a failure or measure a longer run, build once and select a target.

```sh
npm run example:validation
node test/cross-browser.mjs --target webkit
node test/production.mjs --target chromium --seconds 300
HEADED=1 REQUIRE_WEBGL=1 node test/production.mjs --target firefox --seconds 60
```

The runners serve the built files over loopback, create a fresh browser for each target and write reports under `dist/validation/`. A failed target sets a nonzero exit code and the runner still attempts the others. A repeat of the same command replaces its report. Archive failures before repeating a run. Keep other workloads off the machine during timing tests.

## What the checks cover

- **Replay and physics.** The browser and Node each simulate 57 dominoes for 300 ticks. Checkpoint hashes must match every 60 ticks, including after a restore at tick 120. Field test independently verifies a 96-tick Rapier 2D recording created by Node.
- **Assets.** The actual loader receives a controlled HTTP 503, incorrect bytes on retry, then a valid response on a new acquisition. It must reject the bad digest and release every lease and resident entry.
- **Saves and input.** A temporary IndexedDB store holds two revisions. A stale writer must fail. The host must reject the damaged checkpoint, restore the previous one three times, release the canvas on stop and accept input after remounting. The page deletes its temporary database on scope exit.
- **Graphics.** A forced WebGL 2 context loss must suspend presentation. The check resizes the surface while lost, restores the context and reads back a drawn pixel. The live board uses Canvas 2D.
- **Suspension.** The simulation resets its display clock on visibility changes. The profiler discards the interval across a suspension even if the browser delivered no frames while hidden. Field test measures elapsed foreground time and records resumes.

For adapter and service coverage, run the existing Chromium suites separately. They use `/usr/bin/chromium` by default or `CHROMIUM_PATH`.

```sh
npm run test:renderers
npm run test:save
npm run test:rooms
npm run test:worker
npm run test:profiling
```

These exercise five forced losses per Pixi, Three and vgpu adapter, quota exhaustion, WebSocket reconnection, worker rendering with and without OffscreenCanvas, and profiler overlays and export.

## Reading the measurements

Peg Drop runs its 60 Hz simulation, spawns a burst of up to 20 marbles about every 90 ticks and scores them through the ECS and Rapier. The page records roughly one window per second. It checks for gaps and counts each committed tick and display frame once, including zero-step redraws and multiple steps on a single frame. The tick total must agree with both the host and the frame history.

| Metric | Limit for this workload |
| --- | --- |
| Committed ticks per foreground second | At least 57 |
| Dropped steps / (committed + dropped) | At most 1% |
| 95th percentile simulation and CPU draw costs | Each at most 16.67 ms |
| 95th percentile display interval | At most 40 ms |
| Longest display interval | At most 1 second |

The [limits](examples/validation/metrics.ts) allow a 30 Hz display to drive a 60 Hz simulation. They apply to this scene on the tested configuration. The overall percentiles use individual samples across the entire run. Frame rate reflects browser animation callbacks. Draw timing measures CPU work and excludes asynchronous GPU execution. Peak world bytes cover ECS columns and serialized physics snapshots. Heap samples are optional browser estimates. These figures cannot establish total device memory or the absence of leaks.

## Physical devices

Use a physical desktop with a mouse, a phone running Android Chrome and an iPhone running Safari. Record the device model, OS, browser version, power mode and any thermal throttling alongside each report.

1. Run `npm run example:validation` and serve that exact `dist/validation.html` over HTTPS. Localhost also works on the same machine. The page needs Web Crypto and IndexedDB. No telemetry is sent.
2. Choose **1 min** or **5 min** and press **Run checks**. When the marbles start moving, click or tap the board and confirm the input counter advances.
3. On each phone, rotate to landscape and back, switch to another app briefly, then return and tap the board again. Check that rendering and scoring resume without a catch-up burst.
4. Select **Export JSON** after the run. Keep reports for failed attempts too. Files include the script build ID, browser user agent, display sizes, pointer types, lifecycle counters and performance samples.
5. Run the following against the same local build, substituting the paths to the three exports.

```sh
npm run test:hardware -- --desktop desktop.json --android android.json --ios ios.json
```

The checker rejects missing reports, automation markers, mismatched builds, skipped recovery, incomplete measurements and budget failures. A phone report also needs touch input, an orientation change and a foreground resume. Supplying these files asserts that a reviewer used the named physical devices. Browser metadata alone cannot establish that fact.

## Validation record

On 15 December 2026 the Linux cloud workspace ran Node 24.22.3, Playwright 1.62.1 and Field test build `I9gLd1+lOxo`. The workspace had a four-CPU quota, 16 GiB memory limit and software graphics. All five targets matched the Node physics checkpoints and passed the save, replay and input checks.

| Target | Duration | Ticks | Dropped | FPS | Step p95 (ms) | Frame interval p95 (ms) | WebGL recovery |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| Chromium 156 | 1 min | 3,602 | 0 | 59.8 | 1.5 | 16.7 | Passed |
| Firefox 153 | 1 min | 3,605 | 0 | 59.9 | 2.0 | 17.2 | Unavailable headless |
| Firefox 153 on a virtual display | 1 min | 3,604 | 0 | 58.9 | 3.0 | 17.2 | Passed |
| WebKit 26.5 | 1 min | 3,604 | 0 | 55.9 | 1.0 | 30.0 | Passed |
| Pixel 5 emulation in Chromium 156 | 1 min | 3,603 | 0 | 59.9 | 1.0 | 16.7 | Passed |
| iPhone 13 emulation in WebKit 26.5 | 1 min | 3,603 | 0 | 61.7 | 1.0 | 17.0 | Passed |
| Chromium 156 | 5 min | 18,003 | 0 | 59.9 | 1.0 | 16.7 | Passed |

The five-minute run averaged 59.9 FPS in both the first and last minute. Its longest display interval was 50.1 ms. An earlier Firefox run on the virtual display overlapped with a separate browser job and exceeded the dropped-step limit (42 dropped, 1.17%). Its isolated repeat appears in the table. The WebGL test used a virtual display with software rendering. It gives no evidence of performance on a physical phone or a dedicated GPU.
