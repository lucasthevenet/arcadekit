---
name: arcadekit
description: Build, extend, test and debug TypeScript games with Arcadekit (the arcadekit package) and Effect 4. Use for gameplay modeling, scenes, messages, Story tests, browser input and rendering, ECS, physics, saves, replay and multiplayer in an Arcadekit project.
---

# Build games with Arcadekit

A scene advances one fixed tick at a time. It consumes the previous state, sampled controls and ordered messages, then produces a new state, events and receipts. A host drives the clock. A view draws the result. The same rules can run in a test, a browser or a server.

Start with the player's goal and one interaction they can perform. In an existing game, trace that interaction through the current scene, host and tests. Keep the project's conventions and the requested game design.

For a new game, start with one `Scene.define(...).logic(...)` and a `Story` that exercises the interaction. Complete a browser game with `Browser.scene(logic).make({ view })` and `BrowserHost.run`. Declare named children from the model on `Scene.define` and place them through `h.children` in the view. Add an entity world or persistence when the game needs them.

## Workflow

Read only the references relevant to the change. Their TypeScript snippets show parts of **Beacon Run**, a coastal racing game with solo and co-op play. Paths in comments belong to this fictional project. Adapt the patterns to the game you're building.

1. [Model the game](./references/modeling.md). Define the player's choices, timing, feedback and win or loss conditions. Decide which values to store and which to derive.
2. [Lay out the project](./references/layout.md). Check package versions and separate rules from the host, renderer and services.
3. [Implement the scene](./references/building-blocks.md). Define the model and fixed tick. Add typed messages, events, timers and seeded randomness as needed.
4. [Test the rules](./references/testing.md). Use `Story` with `@effect/vitest`, check exact tick boundaries, exercise real bindings and reproduce failures.
5. [Run the game](./references/runtime.md). Choose a clock owner, manage Effect scopes, compose scenes with separate lifetimes and run policies after confirmation.
6. [Make it playable](./references/browser.md). Connect input, render the scene, load assets, add sound or a HUD and clean up on unmount.

For more specific requirements, see the following references.

- [Worlds and physics](./references/worlds.md) covers entities, systems, maps, pathfinding, collisions and Rapier.
- [Saves and replay](./references/persistence.md) covers checkpoints, profile migrations, recording, verification and durable results.
- [Multiplayer](./references/multiplayer.md) covers local seats, prediction, rollback, command tickets, server and client hosts, and per-player views.

## Choose a building block

| What the player needs | Where it belongs |
| --- | --- |
| Continuous control such as steering or braking | A named `Input.axis()` or `Input.button()` sampled each tick. Bind devices in the host. |
| A discrete request that can succeed or fail | Declare one message and implement its tag in `update`. Return the new model or emit a fact with `$.emit(reason)`. |
| An outcome other rules or policies need to observe | Chain `.emit(event)` after changing the model. For navigation alone, update the model and derive children from it. |
| Motion, collisions or progress over time | The scene's `step` or a system in an ECS world. |
| A prompt when a message becomes available | A pure eligibility check shared by the decision and view. |
| A sound or notification once a result is final | A policy reacting to the confirmed event. |
| A menu that suspends play | A scene pushed onto a composed game. |

## Preserve deterministic play

- Keep simulation handlers synchronous. Use tick time and the scene's random streams. Keep wall time, device state, I/O, Promises and running Effects outside the simulation.
- Describe state with synchronous Effect schemas and JSON-compatible encodings. Treat committed snapshots as immutable. Pass `frame.state` into the next step.
- Give each session one clock. For Effect UI screens, the session advances and the browser draws committed frames. A manual session needs a step before a queued message can be confirmed.
- Keep drawing independent of decisions. Display frames can be skipped or repeated. Trigger external work from confirmed facts and release resources with their owning scope.

## Review a change

1. Follow one input through the rule, the observable outcome and the player's feedback. Check a repeated press, a boundary and a restart.
2. Run the project's type check and relevant tests. For browser changes, play with the intended controls and check focus, resizing and teardown.
3. For changes to saved state, rules or network messages, check compatibility and replay from a known starting point.

For exact signatures, follow the `exports` and `types` paths in the installed `node_modules/arcadekit/package.json`. Prefer that version's declarations over guidance for other releases. The [guides](https://arcadekit.dev/guides/) and [API reference](https://arcadekit.dev/api/) cover the full library.
