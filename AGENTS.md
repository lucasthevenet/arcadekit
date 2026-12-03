arcadekit is a set of primitives for browser games on Effect 4 and Three.js, built as an entity component system with Effect around it. The repository publishes two packages. `arcadekit` (`packages/arcadekit`) draws nothing itself. `@arcadekit/three` (`packages/three`) is the plugin that draws a game with Three.js. arcadekit is alpha.

Run every command with `pnpm` from the repository root.

## Layout

- `packages/arcadekit/`: the `arcadekit` package.
  - A file is an entry when the package's `exports` names it by its `source` condition (`tooling/lint/entries.ts`). `src/<Module>.ts` is the entry `arcadekit/<Module>`.
  - `src/Net/` holds the modules of `arcadekit/Net`, for games that several machines play.
  - `src/Ecs/` is the storage core, in plain TypeScript with no Effect.
  - `src/Browser/` holds what only a page can use, the entry `arcadekit/Browser`. Each PascalCase module there is an entry `arcadekit/Browser/<Module>`.
  - `src/App/` is the app's runtime, beside `src/App.ts`. `src/Util/` holds what has no subject of its own. Neither has an `index.ts`, and neither is an entry.
  - `test/` and `bench/` sit beside `src/`.
- `packages/three/`: the `@arcadekit/three` package, with the same layout. Its one folder is `src/Util/`.
- `examples/`: the examples. Each one is a private workspace package with its code in `src/`. It imports `arcadekit` and `@arcadekit/three` by their entries, as a game does. The examples are `demo`, `duel`, `page`, `three`, `relay` and `relay-cloudflare`.
- `website/`: the docs site. Its pages are in `website/src/content/docs/`. The reference is generated from the packages' doc comments. `website/README.md` says how the site works.
- `tooling/lint/`: the Oxlint plugin `arcadekit` (`plugin.ts`), which `oxlint.config.ts` turns on, and the checks of the packed packages (`packages.sh`).
- `tooling/build/`: the files that the build and the tests run.
- `tooling/layout/`: the tool that moves the packages' files and rewrites what names them (`move.ts`), from a file of rows that `--moves` names, and the check that a move left the build the same (`same-build.ts`).
- `.changeset/`: pending release notes.

The packages' source is laid out as Alchemy lays out its own:

- A module is a PascalCase file at `src/`. A folder of modules, such as `src/Net/`, is PascalCase, and its `index.ts` is its entry.
- A file goes by its subject: the module whose types it implements or whose rules it enforces, however many modules import it. It sits beside that module, named after it (`src/ReplayLayout.ts`, `src/EventBus.ts`), or in that module's folder (`src/Net/peer.ts`).
- A module whose parts are many has a folder of its own beside its file, with no `index.ts`: `src/App/` beside `src/App.ts`. A file there carries no `App` prefix.
- A file with no subject of its own is in `src/Util/` of its package, which is flat.
- A file in a folder of `src/` that is no entry is PascalCase when it exports a type or a class of its own name (`src/App/Inbox.ts`), and camelCase otherwise (`src/App/build.ts`).
- A name no game writes, in an entry or in a file an entry re-exports from, is tagged `@internal` where it lives. The `exports` map keeps every other file out of a game's reach.
- No folder is named `internal`, no file is named `internal.ts`, and every folder of `src/` is PascalCase.

The Oxlint rule `arcadekit/layout` refuses a file that breaks the last rule, or the rule of a file's case in a folder.

An export that can fail returns an `Effect`, or an `Exit` if called where no Effect runs, as by a wire's callback, a relay host, a page's button, or a synchronous save or load. The type test at the end of `test/Entries.test.ts` in each package lists every call that returns an `Exit`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm install` | Install dependencies, and the git hooks of `hk.pkl` when hk is installed (`mise install`) |
| `pnpm fix` | Format, and apply the lint fixes |
| `pnpm check` | Check formatting and lint with Oxlint |
| `pnpm typecheck` | Type-check the packages, their benchmarks, the examples, the docs site and `tooling/`, with `bun check` |
| `pnpm typecheck:code` | The same without the docs site, every project of `tsconfig.check.json` at once |
| `pnpm test` | Run all tests with Vitest, in a random order that the run prints as its seed |
| `pnpm test --sequence.seed <seed>` | Run them again in the order of that seed |
| `pnpm test <file>` | Run one test file |
| `pnpm test:times` | Write the times of `main`'s last CI run into `tooling/build/test-times.json`, which splits the test shards |
| `pnpm build` | Type-check, build the packages, and build the docs site |
| `pnpm build:packages` | Build `arcadekit` and `@arcadekit/three` into `dist/` |
| `pnpm lint:packages` | Check the packed packages, after `pnpm build:packages` |
| `pnpm dev:docs` | Serve the docs site |
| `pnpm build:docs` | Build the docs site, which fails on a dead link |
| `pnpm --filter @arcadekit/website typecheck` | Build the packages and compile the code on the site's pages |
| `pnpm changeset` | Add a release note |

Benchmarks:

| Command | What it measures |
| --- | --- |
| `pnpm --filter arcadekit bench` | The storage core and its accessors |
| `pnpm --filter arcadekit bench:compare <base checkout>` | The storage core against another checkout |
| `pnpm --filter arcadekit bench:compare <base checkout> --suite app` | The cost of an app's stages against another checkout |
| `pnpm --filter arcadekit bench:parallel` | Loops shared between workers |
| `pnpm --filter @arcadekit/three bench` | The loops of `@arcadekit/three` that draw |
| `pnpm --filter @arcadekit/three bench:compare <base checkout>` | Those loops against another checkout |

Examples:

| Command | What it runs |
| --- | --- |
| `pnpm --filter @arcadekit/example-<folder> start` | The example in `examples/<folder>` |
| `pnpm --filter @arcadekit/example-relay check <address>` | A check of a relay at that address |

## Git hooks

`hk.pkl` sets them, and `hk install` puts them in a checkout. Before a commit, hk formats and lints the staged files and stages its fixes. Before a push, it checks the format and lint of the changed files, runs `pnpm typecheck:code`, and runs the tests the changed files reach (`vitest run --changed`).

## CI

On a pull request, and on a push to `main` or `next`, `ci.yml` runs its jobs side by side, none waiting on another:

- `checks`: `oxfmt --check`, `effect-tsgo oxlint`, and `node tooling/build/shards.ts --check 3`, which proves the test shards run every test file once. Each step runs even when one before it fails, so the job lists every failure.
- `typecheck`: `pnpm typecheck:code`, then `pnpm build:packages` and `pnpm lint:packages`. Each step runs even when one before it fails.
- `test 1/3`, `test 2/3`, `test 3/3`: `pnpm build:packages`, then the shard's files, which `tooling/build/shards.ts` splits by the times in `tooling/build/test-times.json`. The packages are built first because some tests read their built declarations. On `main`, each shard uploads what its files took, and `pnpm test:times` writes the newest into `test-times.json`.
  - On a pull request, once the repository variable `MERGE_QUEUE` is `on`, the shards take only the test files the change can reach, as `tooling/build/select.ts` chooses them: those whose imports reach a changed file, and those its `READS` names as reading one. A change to any of these runs every test file: `pnpm-lock.yaml`, `pnpm-workspace.yaml`, any `package.json`, any `tsconfig*.json`, `vitest.config.ts`, `tooling/build/`, or `.github/`. A merge group and a push run every test file, so all of them run before anything reaches `main`.
  - A test that reads files its imports do not show is named in `READS` with what it reads, or in `READS_ONLY_WHAT_IT_IMPORTS` with why, or `tooling/build/select.test.ts` fails.
- `build`: `pnpm build:docs`, which builds the packages itself, then `pnpm --filter @arcadekit/website typecheck:built`, which types the site and compiles the code on its pages against the types its build wrote.

Each job sets up with `.github/actions/setup`, which restores every `node_modules` of the workspace from a cache keyed by the lockfile, the action, and the job's list in `.github/actions/setup/leave-out/` of the folders of `node_modules/.pnpm` it does not use: `lint` for `checks`, `types` for `typecheck` and `build`, `test` for the test shards. The job removes them whether it restored `node_modules` or installed it, so a job that needs one fails on every run. On a miss, every job installs, and one job for each list (`checks`, `typecheck`, `test 1/3`) saves what it installed, right after installing. A push to `main` saves it, and a pull request reads it. A new push to a pull request cancels its run before; a push to `main` or `next` is never cancelled, since a job cancelled while saving leaves the key reserved, and no later run could save it.

Each job ends with `.github/actions/budget`, which fails it when it took over 35 seconds with `node_modules` restored, and reports its setup against 15. A job that has grown slow is a failure to fix, not a budget to raise.

On a pull request only:

- `bench.yml` runs `bench:compare` for the storage core and for an app's stages when the source or the benchmarks of `arcadekit` change, and for the loops that draw when the source or the benchmarks of either package change. It compares each against the branch that the pull request targets, in shards of its variants (`--shard k/n`) on machines of their own, as the matrix in `bench.yml` sets.

On a pull request that targets `main`, and on a push to `main`:

- `snapshot.yml` builds and checks the packed packages, then publishes both to pkg.pr.new. `README.md` says how to install them. A pull request from a fork waits for a reviewer of the `fork` environment to approve it. The workflow needs the pkg.pr.new GitHub App on the repository.

## Issues

Issues are in this repository's GitHub Issues, labelled `bug`, `feature` or `docs`. The roadmap is [#173](https://github.com/lucasthevenet/arcadekit/issues/173).
