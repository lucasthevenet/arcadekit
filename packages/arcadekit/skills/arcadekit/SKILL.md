---
name: arcadekit
description: Build, extend, test and debug TypeScript games with Arcadekit (the arcadekit package) and Effect 4. Use for gameplay modeling, scenes, nodes, input, messages, Story tests, browser controls and rendering, ECS, physics, saves, replay and multiplayer in an Arcadekit project.
---

# Build games with Arcadekit

A game is a tree of scenes. Each scene has three parts, usually in different files.

| Part | What it says | Who imports it |
| --- | --- | --- |
| **Contract** | `Scene.simulation(...)` or `Scene.local(...)`. The name, the model, the input it handles, the messages it accepts and emits, and what others may read. | Any scene that talks to it |
| **Logic** | `Contract.logic(...)`. How the model starts, what changes it, and which children exist. `on` handles what happens, and `step` runs every tick. | The parent that selects it, and tests |
| **View** | `Canvas.scene(logic).make(...)`, or `Browser`, `Pixi`, `Three` or `Vgpu`. How it looks. | The view that places it |

There are two tiers. A **simulation** holds the rules everybody must agree on. It is deterministic, and it can be tested, replayed, saved and shared over a network. A **local** scene belongs to one machine. Menus, pause, a HUD and requests to services go there. A local scene opens a simulation with `Session.local` or `Session.online`.

Start with the player's goal and one interaction they can perform. In an existing game, trace that interaction through the current contract, logic, view and tests. Keep the project's conventions and the requested game design.

For a new game, start with one simulation and a `Story` that exercises the interaction. Then add a local root that opens it, and a view for each.

## Workflow

Read only the references relevant to the change. Their TypeScript snippets come from **Beacon Run**, a coastal racing game. Paths in comments belong to this fictional project. Adapt the patterns to the game you're building.

1. [Model the game](./references/modeling.md). Define the player's choices, timing, feedback and win or loss conditions. Decide which values to store and which to derive.
2. [Lay out the project](./references/layout.md). Check package versions and separate rules from the renderer and services.
3. [Implement the scene](./references/building-blocks.md). Declare the contract, then handle what happens in `on` and what goes on all the time in `step`.
4. [Test the rules](./references/testing.md). Use `Story`, check exact tick boundaries, exercise real bindings and reproduce failures.
5. [Compose the game](./references/runtime.md). Select children from the model, react to what they emit, open sessions and call services.
6. [Make it playable](./references/browser.md). Bind devices, draw each scene, load assets, add sound or a HUD and clean up on unmount.

For more specific requirements, see the following references.

- [Nodes](./references/nodes.md) covers games in which each thing owns its behavior: a tree of cars, turrets and shells with their own state, signals, timers, bodies and views. Start here for anything larger than a small arcade game.
- [Worlds and physics](./references/worlds.md) covers entities, systems, maps, pathfinding, collisions and Rapier.
- [Saves and replay](./references/persistence.md) covers checkpoints, profile migrations, recording, verification and durable results.
- [Multiplayer](./references/multiplayer.md) covers local seats, prediction, rollback, server and client hosts, and per-player views.

## Choose a building block

| What the player needs | Where it belongs |
| --- | --- |
| Steering, braking or anything held | An axis or button in the contract's `input`, read as `$.input.Steer` in `step`. |
| One press that does something once | A button in `input` and a handler under `on`. |
| A request with data, such as buying an item | An `Input.choice` in `input` and a handler under `on`. The view raises it, as `.on("click", Shop.Buy({ item }))`. |
| An outcome other scenes need to know | A message in `emits`. Chain `.emit(message)` and handle it in the scene that cares, under `on` and the emitter's name. |
| One scene asking another for something | A message in the other scene's `accepts`. Chain `.send(Other, message)`. |
| Motion or progress over time | The scene's `step`, or a system in an ECS world. |
| Something that happens later | `$.after(key, ticks, message)`, with the message in the scene's own `accepts`. |
| A menu that takes over the controls | A local scene with `captures`. The scenes under it receive neutral input while it exists. |
| A pause | `frozen` on `Session.local`. The clock of that session stops. On `Session.online` it asks the host, which allows a pause with `pause: { seconds }`. |
| A save, a request or a sound | `$.run(effect)` in a local scene, from the handler of what the session emitted. |

## Preserve deterministic play

- Handlers are synchronous. In a simulation use `$.tick`, `$.dt` and `$.random()`. Keep wall time, device state, I/O, Promises and Effects in local scenes.
- Return the transition you built. `$.evolve(...)`, `$.set(...)`, `$.emit(...)` and the rest each return a new one, so chain them. A transition that is built and dropped fails the tick. Return `$` for no change.
- Describe every model with a synchronous Effect schema. Models are frozen after each handler.
- Read another scene through its contract with `$.get(Other)`. List it in `uses`. A scene reads only what the other one `shares`.
- Keep drawing independent of decisions. Frames can be skipped or repeated.

## Review a change

1. Follow one input through the rule, the observable outcome and the player's feedback. Check a repeated press, a boundary and a restart.
2. Run the project's type check and relevant tests. For browser changes, play with the intended controls and check focus, resizing and teardown.
3. For changes to saved state, rules or network messages, check compatibility and replay from a known starting point.

For exact signatures, follow the `exports` and `types` paths in the installed `node_modules/arcadekit/package.json`. Prefer that version's declarations over guidance for other releases. The [guides](https://arcadekit.dev/guides/) and [API reference](https://arcadekit.dev/api/) cover the full library.
