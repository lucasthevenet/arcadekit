# Arcadekit

Arcadekit is a TypeScript toolkit for web games built on Effect 4. This repository contains the 1.0 alpha. The core and three optional renderers ship as separate ESM packages.

For game development, see the [tutorial](apps/docs/src/content/docs/start.mdx) and [guides](apps/docs/src/content/docs/guides/). For upcoming work, see the [roadmap](ROADMAP.md).

## Set up the workspace

Use Node.js 24 and pnpm 11. The root [package.json](package.json) pins the pnpm version. Run commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm test
```

`pnpm test` builds all four packages, checks the TypeScript contracts and runs the Vitest unit suite in Node. For a faster iteration on the core, rebuild it and run a single test file.

```sh
pnpm run build:core
pnpm exec vitest run --project unit test/race.test.ts
```

## Where to make changes

| Directory | Contents |
| --- | --- |
| [packages/arcadekit](packages/arcadekit/) | Core library, public entry points and optional integrations |
| [packages/pixi](packages/pixi/), [packages/three](packages/three/), [packages/vgpu](packages/vgpu/) | Renderer adapters and their peer dependencies |
| [test](test/) | Type contracts, unit tests, browser tests and end-to-end tests |
| [examples](examples/README.md) | Runnable fixtures and instructions for checking behavior manually |
| [bench](bench/) | Benchmarks for individual subsystems |
| [apps/docs](apps/docs/README.md) | Starlight site, guide sources, reference generator and Cloudflare deployment |

When changing a public API, check the package’s `exports` map, update the declaration’s JSDoc and add a regression test. The [documentation build](apps/docs/README.md) checks TypeScript examples in JSDoc against the built packages.

## Test in a browser

Install Chromium once. On Linux, add `--with-deps` to install the system libraries Playwright requires.

```sh
pnpm exec playwright install --no-shell chromium
pnpm run test:browser
pnpm run test:e2e
```

The browser suite uses Vitest Browser Mode. The end-to-end suite drives complete games with Playwright. Use focused scripts such as `pnpm run test:navigation` or `pnpm run bench:navigation` when working on a single subsystem. See [production validation](VALIDATION.md) for the cross-browser matrix, sustained load tests and CI results.

## Work on the documentation

`pnpm run docs:dev` starts the site locally. Edit a guide directly in [apps/docs/src/content/docs/guides](apps/docs/src/content/docs/guides/). The API reference is generated from package exports, declarations and JSDoc.

Use `pnpm run docs:build` to check links, symbols and packaged assets. Run `pnpm run docs:preview` to try the static site with search enabled.

## Build and pack

Use `pnpm run build` for all packages or `pnpm run build:core` for the core alone. To test the published package layout locally, run `pnpm --filter arcadekit pack` for one tarball or `pnpm --filter './packages/*' pack` for all four. Each package builds before packing.
