# One declaration for each child

A parent declares the children it owns in `Scene.define({ children: ({ model, props }) => ... })`. Actions and child events change the model. The same declaration reconstructs the tree, including parent handlers, from a checkpoint. HTML and renderer placement stay independent of simulation lifetime.

## Review order

1. [#812](https://github.com/lucasthevenet/arcadekit/pull/812) Add `status` to `Scene.child`. Preserve generations and descendants across pause, sleep and resume. Check input, visibility, save and replay.
2. [#813](https://github.com/lucasthevenet/arcadekit/pull/813) Prepare changed bindings in a scope while the installed children continue to play. Cancel obsolete work, preserve committed bindings across checkpoints and support renderer profiles for dynamically selected scenes.
3. [#814](https://github.com/lucasthevenet/arcadekit/pull/814) Migrate Wind Relay, the standalone examples and their tests to ordinary actions. Derive pause and results from model state. Move restart shortcuts to the scene that owns the run.
4. [#815](https://github.com/lucasthevenet/arcadekit/pull/815) Migrate remaining fixtures and remove the manual composition surface, imperative stack planner, renderer transition shortcuts and restoration callbacks. Keep scoped join, cancel and leave on bound children.
5. [Composition guide](apps/docs/src/content/docs/guides/composition.md) Align the guides, examples, skill references and migration notes. Verify the workspace, browser, standalone games and documentation.

## Semantics

- The binding name, scene and key determine identity. Changing status keeps that instance. Removing it ends its scope. Change the key to start again.
- A paused child stays visible and receives no local ticks or player input. A sleeping child is also hidden. Descendants inherit these restrictions. Independent network clocks keep running.
- Declare siblings in draw order. The last active child takes focus in a single-surface renderer. In an HTML layout, each active instance can own its controls.
- Save data describes committed state. Code, scopes and live connections come from the program. Replay checks recorded changes without running services.

## Migration

- For a screen change, set the parent model. For parallel play, declare siblings together. For a pause menu, keep the game child paused and select the menu alongside it. See [Wind Relay](examples/relay.ts).
- For a session change owned by a persistent child, use the child's `join`, `cancelJoin` and `leave` methods. See [Rally](examples/rally.ts).
- Start new composed saves and recordings. Match checkpoint format 3 and replay format 4 replace the alpha stack formats. Standalone scene checkpoints are unchanged.

## Verification

Run `pnpm test`, `pnpm exec vitest run --project browser`, `pnpm exec vitest run --project e2e` and `pnpm run docs:build` from the workspace root.

The migration passed both TypeScript projects, 492 unit tests, 17 browser tests and 45 end-to-end tests. The site build verified 183 pages, including 34 playable examples. The composition and save guide snippets ran directly against the local package. Both `examples/play-relay.ts` and `examples/play-save.ts` finished the race in 76 simulation ticks.
