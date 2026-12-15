---
title: "Production validation"
---

Open [Production validation in GitHub Actions](https://github.com/lucasthevenet/arcadekit/actions/workflows/production-validation.yml) and select a run. Its **Summary** compares compatibility, recovery and one minute of sustained load in Chromium, Firefox, WebKit and two emulated phone profiles. Download the **production-validation** artifact for per-second measurements and failure details.

For local reproduction, run `pnpm run test:production` for a short check or `pnpm run test:soak` for a minute per target. The [validation guide](../../../../../../VALIDATION.md) covers browser installation, thresholds and longer trials.

This alpha supports local scene stacks and networked single-scene simulations.
