arcadekit is primitives for browser games on Effect 4 and Three.js, as an ECS. Published packages live under `packages/` (`arcadekit`, `@arcadekit/three`, `@arcadekit/effect-ui`). Alpha.

Run every command with `bun` from the repository root. Scripts are named in root `package.json` (and package-local ones); Node runs the TypeScript under `tooling/`.

## Placement judgment

Layout casing, `internal`, Util flatness, companion-folder `index.ts`, folder-name prefixes, `@internal` leakage, and entry imports are enforced by Oxlint (`arcadekit/*`) and by `package.json` `exports`. What the linter cannot choose for you: **a file goes by its subject** — beside the module it serves (`src/ReplayLayout.ts`), in that module's companion folder (`src/App/Loop.ts`), or in `src/Util/` when it has no subject. The exports map, not a folder named `internal`, keeps plumbing out of a game's reach.

An export that can fail returns an `Effect`, or an `Exit` only where no Effect runs (wire callback, relay host, page button, sync save/load). Each package's `test/Entries.test.ts` lists every Exit return.

## Corpus of saves

A change that stops an old save from loading fails CI. Never rewrite or remove a `.save`. Each corpus game keeps saves beside it; tests state `CHANGES_ON_LOAD` and load via `Save.fit`. Write a new save with `bun run saves` when the kit or a corpus game changes what it saves. Prefer `CHANGES_ON_LOAD` / fit when the load can adapt; bump `KIT` in `SaveVersions.ts` and add a migration only when fit alone cannot. Give `packages/arcadekit/test/kitGame.ts` every new savable kit piece. Register a new corpus test in `READS` of `tooling/build/select.ts`.
