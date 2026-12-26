---
title: "Production validation"
---

Open [Production validation in GitHub Actions](https://github.com/lucasthevenet/arcadekit/actions/workflows/production-validation.yml), select the commit or pull request and read **Summary**. The browser table includes versions, compatibility and load outcomes, simulation ticks, dropped steps, FPS, timing percentiles and WebGL recovery. Failed checks include the error and any available measurements. A missing target fails the summary.

The [workflow](../../../../../../.github/workflows/production-validation.yml) runs on pull requests and pushes to `main`. Each browser runs for 60 seconds. Choose **Run workflow** to select a branch and either 60 or 300 seconds per target.

## What runs

- **Workspace and recovery** runs two commands. `pnpm test` builds the packages, checks types and runs the unit tests in Node. `pnpm run test:e2e` runs the browser and end-to-end tests in Chromium. Vitest Browser Mode checks keyboard input, five forced losses per Pixi, Three and vgpu renderer, and storage quota exhaustion. The end-to-end tests drive complete games with Playwright. They check room reconnection, matches hosted in a worker and over WebRTC, profiler overlays and export. A new test file runs in CI without a change to the workflow.
- **Browser compatibility and sustained load** runs on a separate Linux runner. It installs the Playwright browsers pinned by the lockfile. It runs the targets sequentially to limit timing interference. Firefox runs under Xvfb so it can exercise WebGL. CI requires context loss and successful redraw on every target.

The browser targets are `chromium`, `firefox`, `webkit`, `android-emulated` (Chromium with Pixel 5 settings) and `ios-emulated` (WebKit with iPhone 13 settings). The phone profiles exercise touch input and viewport changes between portrait and landscape. Physical desktop, Android Chrome and iOS Safari testing remains open. Hosted runners use software graphics.

### Investigate a failure

Download the **production-validation** artifact from the run. Actions retains it for 14 days. The runners write one row after each target, continue after a failure and return a nonzero exit code if any target fails. Upload and summary steps run after failures too.

| Report | Checks and measurements |
| --- | --- |
| `compatibility.json` | Verify a browser recording in Node, restore a paused match after reloading IndexedDB, reject a competing writer and match five checkpoint hashes during a 300-tick Rapier 3D run. The match restores at tick 120. |
| `performance-60.json` or `performance-300.json` | Verify a 96-tick Rapier 2D recording from Node, recover from a failed download and invalid digest, reject a damaged save, restore the prior revision, interrupt and remount the host, restore WebGL after a resize and drive the game with real browser input events. Includes totals and per-second samples. |

If setup fails before a report exists, inspect the first failed step in the job log. When a target exceeds a timing limit, check the slow windows and reproduce on an idle machine.

### Performance limits

The [load test](../../../../../../test/production/load.browser.ts) renders a physics simulation to a temporary canvas. It drops up to 20 marbles at a time roughly every 90 ticks. The runner checks that the host, frame history and profiler agree on committed ticks. Background intervals are excluded from foreground time.

| Metric | Limit |
| --- | --- |
| Committed ticks per foreground second | At least 57 |
| Dropped steps divided by committed plus dropped steps | At most 1% |
| 95th percentile simulation and CPU draw costs | Each at most 16.67 ms |
| 95th percentile display interval | At most 40 ms |
| Longest display interval | At most 1 second |

The [limits](../../../../../../test/production/metrics.ts) allow a 30 Hz display to drive the 60 Hz simulation. Full-run percentiles use individual samples. FPS measures animation callbacks. Draw timing excludes asynchronous GPU work. Peak world bytes cover ECS columns and serialized physics snapshots. Heap readings depend on browser support.

## Reproduce locally

Use Node 24 and pnpm 11 from the checkout root. The Vitest `validation` project bundles JavaScript in memory and serves it over loopback. No example build or manual interaction is required.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps --no-shell chromium firefox webkit
pnpm test
pnpm run test:e2e
pnpm run test:production
pnpm run test:soak
```

`test:production` runs compatibility and eight seconds of load per target. `test:soak` runs the one-minute load test. To print the same table as CI, run `node test/production/summary.ts 60` after both suites. Reports are written to `dist/validation/`. Repeating a command replaces its report.

To reproduce the browser job on Linux, use the same Chromium binary, display and WebGL requirements as CI.

```sh
export CHROMIUM_PATH="$(node -p "require('playwright').chromium.executablePath()")"
export HEADED=firefox LIBGL_ALWAYS_SOFTWARE=1 REQUIRE_WEBGL=1
xvfb-run -a pnpm run test:cross-browser
xvfb-run -a pnpm run test:soak
node test/production/summary.ts 60
```

Run `VALIDATION_TARGET=webkit pnpm run test:production` to isolate one target. Single-target runs have a separate filename. Use `VALIDATION_SECONDS=300 pnpm run test:soak` for five minutes per target. The runners accept `CHROMIUM_PATH`, `FIREFOX_PATH` and `WEBKIT_PATH` to select compatible executables. Locally, without `REQUIRE_WEBGL=1`, a browser without WebGL 2 or its loss extension reports that limitation and continues.

Local and online matches run the same tree of nodes. An online match needs every node to be made the same way on every machine.
