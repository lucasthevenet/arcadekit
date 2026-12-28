---
title: "Run the tests"
---

`pnpm test` builds all five library packages, checks the TypeScript contracts and runs the Vitest `unit` project in Node. Use `it.effect` from `@effect/vitest` for scoped tests with a test clock. Use `it.live` when the test depends on real timers or browser events. For a focused run after building, use `pnpm exec vitest run --project unit packages/arcadekit/test/race.test.ts`, or `packages/rapier` in place of the file for every unit test of that package.

A test lives in the `test` folder of the package whose behavior it checks. The root `test` folder holds only the tests that compare renderers and the validation that runs in every browser. Helpers and fixtures that several packages use live with the core, in `packages/arcadekit/test`.

Install Chromium once for the browser projects, and again when the version of Playwright changes. The tests of fields and HTML in a canvas need Chromium 157 or later. On Linux, Playwright can install its system dependencies with `--with-deps`.

```sh
pnpm exec playwright install --no-shell chromium
pnpm run test:e2e
```

The `browser` projects draw with SwiftShader, a graphics card in software that comes with Chromium, and their sound goes nowhere. So a test meets the same card on your computer and on CI. `browser-gpu-weak` runs the tests of `@arcadekit/gpu` once more on a card that offers no more than WebGPU promises. In a test, `offer` and `drag` of `packages/arcadekit/test/browser/cards.ts` give you a strong, a middle or a weak card. Set `CARD=real` to draw with the card of your computer.

`pnpm run test:e2e` runs two Vitest projects, `browser` and `e2e`. Use `pnpm run test:browser` for the first one alone.

- `browser` runs tests directly in Chromium with Vitest Browser Mode and the Playwright provider. It checks canvas input, IndexedDB and graphics recovery.
- `e2e` runs Vitest in Node and drives complete games with Playwright. Tests build their own HTML, open multiple pages and start local servers as needed. Use a focused command such as `pnpm run test:rooms` to run one game.
- `validation` runs the [cross-browser and sustained load checks](/guides/validation/). Its JSON reports feed the GitHub Actions summary.
