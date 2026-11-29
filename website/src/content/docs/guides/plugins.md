---
title: "Plugins"
description: "A plugin bundles a feature into one value: its systems, action handlers, services and startup logic. A game is a plugin made of plugins."
---

A **plugin** bundles a feature into one value: its systems, its action handlers, the services it provides, and its startup logic. A game is a plugin made of plugins.

## Create a plugin

```ts
import {
  App,
  Commands,
  Component,
  Field,
  Plugin,
  Query,
  Resource,
  System,
  Time,
} from "arcadekit";
import { Effect } from "effect";

const Position = Component.define("physics/Position", { x: Field.f32 });
const Velocity = Component.define("physics/Velocity", { x: Field.f32 });

const Bounds = Resource.make("physics/Bounds", { width: 10 });

const Moving = Query.all(Position, Velocity).pipe(Query.writes(Position));

const Movement = System.tick("physics/Movement", function* () {
  const { width } = yield* Bounds;
  const { delta } = yield* Time;
  (yield* Query.View(Moving)).each((position, velocity) => {
    position.x = Math.min(width, position.x + velocity.x * delta);
  });
});

export const Physics = Plugin.make("physics/Physics", {
  systems: [Movement],
  setup: Effect.gen(function* () {
    // runs once, on a fresh start
    (yield* Commands.spawns(Position, Velocity)).spawn(
      Position.of({ x: 0 }),
      Velocity.of({ x: 1 })
    );
  }),
});

const Game = Plugin.make("game/Game", {
  plugins: [Physics], // installed first
});

const program = Effect.gen(function* () {
  const app = yield* App.make(App.define({ plugins: [Game] }));
  yield* app.tick(1 / 60);
});
```

| Option | Description | Default |
| --- | --- | --- |
| `plugins` | The plugins this one depends on. Each is installed once, however many plugins depend on it | None |
| `systems` | Its systems, which run after its dependencies' systems | None |
| `handlers` | Its action handlers, from which `app.dispatch` is typed | None |
| `layer` | Services for the whole app, built once. What it acquires is released when the app is closed | None |
| `setup` | An Effect that runs on a fresh start, but not on a load, because the save already holds what it spawned | None |

Components, events and actions are plain values, exported from the plugin's module. A plugin doesn't list them, because a save finds each by its name. See [saving and loading](saving-and-loading.md#keep-a-game-savable).

## Provide a service

A service is how your game's code reaches the outside world, such as sound, storage or the network. A system asks for the service and never imports the module that does the work, so a test can swap it.

Only the systems of the [frame and input stages](../concepts/ticks-and-frames.md) can require a service of yours. The code of the tick is a system of the tick, a handler or a plugin's `setup`. It requires only the built-in services, queries, singletons, states, events and resources. Code of the tick that requires a service of yours doesn't compile, because what a service keeps is no part of the world, and no save, rewind or refused action would see it. Do one of these instead:

- Keep the game's state in the world, as a component or a singleton.
- Keep a cache that is rebuilt from the world, such as a spatial index, in a `Field.transient` field of a singleton. A save doesn't hold it and a rewind leaves it undefined, so the system that reads it rebuilds it when it finds it undefined. A refused action puts back the one it replaced.
- Make configuration a [`Resource`](#configure-a-plugin-with-a-resource), which the tick may read.
- Play, draw, log and call the network from `System.frame`, which hears what the tick's events said.

A plugin's `layer` builds its services. While it builds, it can read the built-in services and use whatever the plugin's dependencies provide. It is built again when a save is loaded, so a layer that changes the game, with `Commands`, `World.writes` or a query that writes, doesn't compile: spawn what a game starts with in `setup`. A layer that needs another plugin's service lists that plugin in `plugins`. Acquire what needs releasing with `Effect.acquireRelease` inside `Layer.effect`, and the app releases it when it is closed.

Anything your frame and input systems need that no plugin provides remains a requirement of `App.make`. Provide it the usual Effect way, and a missing one is the usual compile error:

```ts sketch
App.make(App.define({ plugins: [Sfx] })).pipe(Effect.provide(AudioLive));
```

If a layer or setup fails, `App.make` fails with that error.

## Require the plugin that keeps a component

Some components do nothing without their plugin: a velocity that only `PhysicsLive` moves, or [`Timer.Lifetime`](timers.md#despawn-an-entity-after-a-while), which only `Timer.plugin` counts down. A game that spawns one and leaves the plugin out runs, and the component never changes. Name the plugin with [`Plugin.define`](/reference/arcadekit/Plugin#define), then define such a component with the definition's `component`. The component is marked as one the plugin keeps, and that game doesn't compile:

```ts title="physics.ts"
import { Component, Field, Plugin, Query, System, Time } from "arcadekit";

export const Physics = Plugin.define("physics/Physics");

export const Position = Component.define("physics/Position", { x: Field.f32 });
export const Velocity = Physics.component("physics/Velocity", { x: Field.f32 });

const Moving = Query.all(Position, Velocity).pipe(Query.writes(Position));

const Movement = System.tick("physics/Movement", function* () {
  const { delta } = yield* Time;
  (yield* Query.View(Moving)).each((position, velocity) => {
    position.x += velocity.x * delta;
  });
});

export const PhysicsLive = Physics.make({ systems: [Movement] });
```

A game that spawns a velocity lists the plugin:

```ts title="game.ts"
import { Commands, Plugin } from "arcadekit";
import { Effect } from "effect";

import { PhysicsLive, Position, Velocity } from "./physics.ts";

export const Game = Plugin.make("game/Game", {
  plugins: [PhysicsLive],
  setup: Effect.gen(function* () {
    (yield* Commands.spawns(Position, Velocity)).spawn(
      Position.of({ x: 0 }),
      Velocity.of({ x: 1 })
    );
  }),
});
```

`Commands.spawns(Position, Velocity)` requires `Plugin.Installed<"physics/Physics">`, and every plugin provides `Plugin.Installed` of its own name. Without `PhysicsLive` among the game's plugins, nothing provides it, and the game doesn't compile where it is run, in `Browser.runMain` or `Effect.runPromise`. The error names the plugin:

```text
Type 'Installed<"physics/Physics">' is not assignable to type 'never'.
```

- A system, a handler or a setup that names the component in `Commands.spawns` requires the plugin, whether it spawns the component or adds it. The game lists the plugin itself, or through one of its plugins.
- A component that `requires` a marked one is marked too, whether it requires it bare or with a value, at any depth.
- Reading the component in a query doesn't require the plugin.
- The plugin's name is written once, in `Plugin.define`. The mark and the plugin that `Physics.make` makes both take it from there, so a typo can't mark the component with another plugin. A name typed `string` doesn't compile, since the mark would require no plugin.
- The mark is part of the component's type and nothing else: `Physics.component` is `Component.define`. The game runs as it would without the mark.
- A definition's `component` defines a component with data. Mark a tag, a relation or a component defined elsewhere with [`Plugin.KeptBy`](/reference/arcadekit/Plugin#keptby) and the plugin's name.

## Configure a plugin with a resource

A `Resource` is a value with a default that a layer can override. Nothing has to provide it:

```ts
import { Resource } from "arcadekit";

const Gravity = Resource.make("physics/Gravity", -9.81);
const OnTheMoon = Resource.layer(Gravity, -1.62);
```

A system reads it with `yield* Gravity`. It is configuration, not game state, and isn't saved. Game state that exists once belongs in a [singleton](singletons.md), which lives in the world and is therefore saved, hashed, and restored when an action is refused.

A resource's default is created once and shared by every app in the process, so its value is read-only. Its type says so all the way down, and a plain object or array is frozen, so a write to it throws. To change it for an app, provide another value with `Resource.layer`.

## Lay out a game's folders

Give each plugin its own folder, and make the app in a file at the root:

```
game/
  main.ts           your game's own plugin, and Driver.run
  physics/
    index.ts        the plugin, and what other plugins use from it
    loops.ts        its raw loops: plain functions with no imports
  look/
    index.ts        rendering, which the rules never import
```

- A plugin's `index.ts` exports `plugin`, and the components, queries, systems, events and actions other plugins build on. Other plugins import only that file, `import * as Physics from "../physics/index.ts"`, and list `Physics.plugin` in their `plugins`.
- Put a plugin's raw loops, the bodies of its `eachChunk` calls, in their own `loops.ts`. Each is a plain function of a range of rows, columns and numbers, with no imports and no closures, so it can be tested and run on its own. Such a loop doesn't read fields that hold objects, and uses sparse components only as filters, not as data. A plugin without such loops has no `loops.ts`.
- Rendering, sound and UI are plugins of their own, which the rules never import, so a server or a replay runs the rules alone.

The system itself stays in `index.ts`. It reads what the loop needs, such as the time, a resource or a singleton, and passes it in:

```ts title="physics/loops.ts"
export const fall = (
  start: number,
  end: number,
  py: Float32Array,
  vy: ArrayLike<number>, // a column the query only reads
  delta: number
): void => {
  for (let i = start; i < end; i++) {
    py[i]! += vy[i]! * delta;
  }
};
```

```ts title="physics/index.ts"
import { Component, Field, Plugin, Query, System, Time } from "arcadekit";

import { fall } from "./loops.ts";

export const Position = Component.define("physics/Position", { y: Field.f32 });
export const Velocity = Component.define("physics/Velocity", { y: Field.f32 });
export const Falling = Query.all(Position, Velocity).pipe(
  Query.writes(Position)
);

export const Fall = System.tick("physics/Fall", function* () {
  const { delta } = yield* Time;
  (yield* Query.View(Falling)).eachChunk((start, end, position, velocity) =>
    fall(start, end, position.y, velocity.y, delta)
  );
});

export const plugin = Plugin.make("physics/Physics", {
  systems: [Fall],
});
```

A loop that draws from `Random`, spawns or despawns through `Commands`, emits an event, or reads a `json` or `transient` field doesn't belong in `loops.ts`. Keep it in its system.

[`examples/demo`](../../../../../examples/demo) follows this layout.

## Read more

- [`Plugin`](/reference/arcadekit/Plugin) and [`Resource`](/reference/arcadekit/Resource) in the API reference.
