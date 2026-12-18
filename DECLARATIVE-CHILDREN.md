# One declaration for each child

A parent declares the children it owns in `Scene.define({ children: ({ model, props }) => ... })`. Actions and child events change the model. The same declaration reconstructs the tree, including parent handlers, from a checkpoint. HTML and renderer placement stay independent of simulation lifetime.

## Review order

1. Add `status` to `Scene.child`. Preserve generations and descendants across pause, sleep and resume. Check input, visibility, save and replay.
2. Prepare changed bindings in a scope while the installed children continue to play. Cancel obsolete work, preserve committed bindings across checkpoints and support renderer profiles for dynamically selected scenes.
3. Migrate Wind Relay, the standalone examples and their tests to ordinary actions. Derive pause and results from model state. Move restart shortcuts to the scene that owns the run.
4. Migrate remaining fixtures and remove the manual composition surface, imperative stack planner, renderer transition shortcuts and restoration callbacks. Keep scoped join, cancel and leave on bound children.
5. Align guides, examples, skill references and migration notes. Verify the workspace, browser, standalone games and documentation.

## Semantics

- The binding name, scene and key determine identity. Changing status keeps that instance. Removing it ends its scope. Change the key to start again.
- A paused child stays visible and receives no local ticks or player input. A sleeping child is also hidden. Descendants inherit these restrictions. Independent network clocks keep running.
- Declare siblings in draw order. The last active child takes focus in a single-surface renderer. In an HTML layout, each active instance can own its controls.
- Save data describes committed state. Code, scopes and live connections come from the program. Replay checks recorded changes without running services.

Run `pnpm test`, `pnpm exec vitest run --project browser`, `pnpm exec vitest run --project e2e` and `pnpm run docs:build` from the workspace root.
