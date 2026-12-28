---
name: arcadekit
description: Build, extend, test and debug TypeScript games with Arcadekit (the arcadekit package) and Effect 4. Use for gameplay modeling, nodes and scenes, input, messages, Story tests, browser controls and rendering, ECS, physics, saves, replay and multiplayer in an Arcadekit project.
---

# Build games with Arcadekit

A game is a tree of nodes, as in Godot. A car, a turret, a door and a match are nodes. Each one is an Effect service with its own state, children and behavior in one class. A scene is a node that adds other nodes.

| Part | What it says | Who imports it |
| --- | --- | --- |
| **Node** | `class Car extends Node.Service<Car>()("Car", { make })`. Its state, its children, what it does on a tick and on a signal, and what it offers to others. | The node that adds it, its view, and tests |
| **Game** | `Node.simulation(Match, { input, emits })`. The root node, with the controls it reads and the messages it announces. | The page, a server, a replay and tests |
| **View** | `class CarView`, a node of the page that follows a `Car` and draws it. `Browser.node` makes HTML. | The page |

There are two kinds of tree, built from the same nodes. A **game** holds the rules everybody must agree on. It is deterministic, and it can be tested, replayed, saved and shared over a network. The **page** belongs to one machine. Menus, pause, a HUD and requests to services go there. A node of the page opens a game with `Session.add`.

Start with the player's goal and one interaction they can perform. In an existing game, trace that interaction through the current nodes, views and tests. Keep the project's conventions and the requested game design.

For a new game, start with the root node of the game, one node for the player, and a `Story` that exercises the interaction. Then add views, and a page once there is a menu.

## Workflow

Read only the references relevant to the change. Their TypeScript snippets come from **Beacon Run**, a small game about a boat. Paths in comments belong to this fictional project. Adapt the patterns to the game you're building.

1. [Model the game](./references/modeling.md). Define the player's choices, timing, feedback and win or loss conditions. Decide which things are nodes and what each one stores.
2. [Lay out the project](./references/layout.md). Check package versions and separate rules from the renderer and services.
3. [Write the nodes](./references/nodes.md). Declare state, children and handlers in `make`.
4. [Test the rules](./references/testing.md). Use `Story`, check exact tick boundaries, exercise real bindings and reproduce failures.
5. [Build the page](./references/page.md). Open sessions, switch screens, pause, react to what a game announces and call services.
6. [Make it playable](./references/browser.md). Bind devices, draw each node, load assets, add sound or a HUD and clean up on unmount.

For more specific requirements, see the following references.

- [Worlds and physics](./references/worlds.md) covers bodies, areas, joints, crowds in an ECS world, maps, pathfinding and Rapier.
- [Saves and replay](./references/persistence.md) covers checkpoints, profile migrations, recording, verification and durable results.
- [Multiplayer](./references/multiplayer.md) covers local players, prediction, rollback, server and client hosts, and per-player views.

## Choose a building block

| What the player needs | Where it belongs |
| --- | --- |
| Something with a name and a behavior of its own | A node. Add it with `Car.add("Red", props)`, or with a `Node.group` when it comes and goes. |
| Something for each player, such as a car | `Player.each("Cars", Car)`. Every node in it belongs to that player, and `yield* Player.Me` gives their `id` and `slot`. |
| Steering, braking or anything held | `yield* Input.read(Group)` in `Node.process`, in the branch of a player or anywhere in a game with `players: 1`. |
| One press that does something once | `Node.connect(Input.pressed(Group.Jump), ...)`. |
| A request with data, such as buying an item | A `Message.player`, heard with `Node.told` in the branch of a player and listed in `accepts`. The view sends it, as `.on("click", new Buy({ item }))`. On a page, call a method of the node instead. |
| Motion or progress over time | `Node.process`. |
| Something that happens later | `Node.after`, `Node.every`, or `Node.timer` for a cooldown. |
| One node that wants something of another | Call what the other one offers. A child asks for a node above with `yield* Match`. |
| Something others may want to know | A `Node.signal`. The node that emits it does not know who listens. |
| An outcome the page or a policy needs | `Node.announce(message)`, with the message in `emits`. The page hears `match.heard(Message)`. |
| A menu that takes over the controls | A node of the page with `Seat.anyone.capture("all")`. Everything outside it reads neutral input while it exists. |
| A pause | `frozen` on `Session.add`. The clock of that session stops. In a room it asks the host, which allows a pause with `pause: { seconds }`. |
| Slow motion or a hit stop | `Node.timeScale(speed.get)` in the node that slows, or on a `Node.box` around the nodes that do. |
| A save or a request | `Node.fork(effect)` in a node of the page, from the handler of what the game announced. |
| A sound | `Audio.cue(match.heard(Message), clip)` for what happens, `Audio.Sound.add` for what goes on, both in a node of the page. |
| Hundreds of equal things | An ECS world inside a node, with `World.add`. A game does not need one otherwise. |

## Preserve deterministic play

- A node of a game cannot wait. Keep I/O, Promises and `Effect.sleep` in the page, inside `Node.fork`.
- `Random` and `Clock` from Effect are those of the match in a game, and give the same values on every machine. Never use `Math.random` or `Date.now`.
- Whatever a node remembers belongs in `Node.state`. A rollback cannot put a plain variable back.
- State is plain, frozen data. Set a new value instead of changing the old one.
- Keep drawing independent of decisions. Frames can be skipped or repeated, and what draws cannot change the game.

## Review a change

1. Follow one input through the rule, the observable outcome and the player's feedback. Check a repeated press, a boundary and a restart.
2. Run the project's type check and relevant tests. For browser changes, play with the intended controls and check focus, resizing and teardown.
3. For changes to saved state, rules or network messages, check compatibility and replay from a known starting point.

For exact signatures, follow the `exports` and `types` paths in the installed `node_modules/arcadekit/package.json`. Prefer that version's declarations over guidance for other releases. The [guides](https://arcadekit.dev/guides/) and [API reference](https://arcadekit.dev/api/) cover the full library.
