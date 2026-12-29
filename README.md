# Arcadekit

Arcadekit is a TypeScript toolkit for web games built on Effect 4. This repository contains the 1.0 alpha. The core, three optional renderers and the physics adapters, Jolt for 2D and 3D and Rapier for 2D, ship as separate ESM packages.

For game development, see the [tutorial](apps/docs/src/content/docs/start.mdx) and [guides](apps/docs/src/content/docs/guides/). For upcoming work, see the [roadmap](ROADMAP.md).

The core package ships an [Arcadekit skill](packages/arcadekit/skills/arcadekit/SKILL.md) for coding agents. See [how to use it in a game project](packages/arcadekit/README.md#build-with-a-coding-agent).

## Set up the workspace

Use Node.js 24 and pnpm 11. The root [package.json](package.json) pins the pnpm version. Run commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm test
```

`pnpm test` builds all five library packages, checks the TypeScript contracts and runs the Vitest unit suite in Node. While you work, run only the tests that your edits can affect. The first run is a full one, because it records which files each test loads.

```sh
pnpm run test:affected
```

An edit to a module that most of the core imports still runs most of the tests. Run `pnpm test` before you push. To run a single test file, rebuild the core first.

```sh
pnpm run build:core
pnpm exec vitest run --project unit packages/arcadekit/test/race.test.ts
```

## Where to make changes

| Directory | Contents |
| --- | --- |
| [packages/arcadekit](packages/arcadekit/) | Core library, public entry points and optional integrations |
| [packages/pixi](packages/pixi/), [packages/three](packages/three/), [packages/vgpu](packages/vgpu/) | Renderer adapters and their peer dependencies |
| [packages/devtools](packages/devtools/) | The inspector panel, the profiler and the MCP server for agents |
| [packages/gpu](packages/gpu/) | Arcadekit's own WebGPU renderer |
| [packages/rapier](packages/rapier/) | The Rapier solver for 2D physics, as an Effect layer |
| [packages/jolt](packages/jolt/) | The Jolt solver for 2D and 3D physics, as Effect layers |
| [test](test/) | Type contracts, unit tests, browser tests and end-to-end tests |
| [bench](bench/) | Benchmarks for individual subsystems |
| [apps/docs](apps/docs/README.md) | Starlight site, guide sources, reference generator and Cloudflare deployment |

When changing a public API, check the package’s `exports` map, update the declaration’s JSDoc and add a regression test. The [documentation build](apps/docs/README.md) checks TypeScript examples in JSDoc against the built packages.

## Test in a browser

Install Chromium once. On Linux, add `--with-deps` to install the system libraries Playwright requires.

```sh
pnpm exec playwright install --no-shell chromium
pnpm run test:e2e
```

`pnpm run test:e2e` runs the browser and end-to-end tests. Some run inside Chromium with Vitest Browser Mode, and `pnpm run test:browser` runs those alone. The others drive complete games with Playwright. CI runs `pnpm test` and splits `pnpm run test:e2e` over several runners. Use focused scripts such as `pnpm run test:navigation` or `pnpm run bench:navigation` when working on a single subsystem. See [production validation](apps/docs/src/content/docs/guides/validation.md) for the cross-browser matrix, sustained load tests and CI results.

## Work on the documentation

`pnpm run docs:dev` starts the site locally. Edit a guide directly in [apps/docs/src/content/docs/guides](apps/docs/src/content/docs/guides/). The API reference is generated from package exports, declarations and JSDoc.

Use `pnpm run docs:build` to check links, symbols and packaged assets. Run `pnpm run docs:preview` to try the static site with search enabled.

## Try a pull request

The [PR snapshots workflow](.github/workflows/snapshot.yml) publishes the core and all adapters to [pkg.pr.new](https://pkg.pr.new/) when a PR opens, reopens or receives new commits. The [pkg.pr.new GitHub App](https://github.com/apps/pkg-pr-new) updates one PR comment with install links pinned to the latest successful commit. This requires no npm token or release.

In your game project, copy the core install command from the comment. If you use an adapter, install it with the core from the same commit. The workflow summary includes a command for each pair. For example, replace `COMMIT_SHA` with the PR head commit to try Three.js.

```sh
pnpm add https://pkg.pr.new/lucasthevenet/arcadekit/arcadekit@COMMIT_SHA \
  https://pkg.pr.new/lucasthevenet/arcadekit/@arcadekit/three@COMMIT_SHA
```

Snapshots use `0.0.0-preview-<short-sha>`. After another push, use the updated links to test the new commit.

For `@arcadekit/vgpu`, the summary uses `pnpm add --ignore-scripts` to skip the native Node WebGPU downloads in browser projects. For repeated installs with pnpm 11, see the `allowBuilds` settings in [pnpm-workspace.yaml](pnpm-workspace.yaml).

## Release to npm

For a change that should ship, run `pnpm changeset`, select the affected packages and commit the generated Markdown file with your code. Check the proposed versions with `pnpm changeset status --verbose`. Documentation and test changes can skip this step.

The [npm release workflow](.github/workflows/release.yml) opens or updates a **Release Arcadekit** pull request on `main`. Review its versions and changelogs. Merging it publishes the tested packages to npm. All published packages share a version and currently use the `alpha` distribution tag.

See the [release guide](.changeset/README.md) for publishing credentials, retries and the transition to stable releases.

## Build and pack

Use `pnpm run build` for all packages or `pnpm run build:core` for the core alone. To test the published package layout locally, run `pnpm --filter arcadekit pack` for one tarball or `pnpm --filter './packages/*' pack` for all packages. Each package builds before packing.
