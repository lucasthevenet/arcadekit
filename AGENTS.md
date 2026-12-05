arcadekit: Effect 4 + Three.js ECS primitives (alpha). Packages under `packages/`.

Run commands with `bun` from the repository root; scripts live in `package.json`. Node runs `tooling/`. Source layout, imports, `@internal`, and Exit-vs-Effect returns are enforced by Oxlint and type tests—read those when changing source.

A doc example is lines indented under a blank line or a markdown fence `ts import.meta.vitest`. The indented lines are a sketch. The reference page shows the sketch, and CI does not run it. The fence is a program with its own imports, and `bun run doctest` runs it. A trailing `// => value` checks the statement it follows. `name="..."` is the test's name. The runner config is `vitest.docs.ts`. Test shards read `vitest.config.ts` and do not list doc examples.
