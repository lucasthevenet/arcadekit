---
title: "Build a game from entities"
topics: [core, ecs, physics/2d]
---

A kart, a shell and a crate each have a body, some rules and a moment they end. Give each one a scene, and everything about it is in one file. The scene of the match holds the world they share and the rules between them.

This guide builds a small derby. Karts drive and fire shells. A shell damages whatever it hits. A crate breaks after two hits.

## Share one world

The world is a file of its own. Every entity imports it, and none of them imports the match.

```ts
// space.ts
import { Schema } from "effect"
import { Input, Message, Player, Scene } from "arcadekit"
import { World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"

const physics = Physics2D.define({ gravity: { x: 0, y: 0 }, substeps: 2 })
const space = World.define(physics)

class Damage extends Message.make("Damage", { points: Schema.Int }) {}
```

## Give a scene a place in it

`within` names the world. `parts` lists the components this scene has there. The kernel spawns one entity with those components when the scene mounts, and removes it when the scene ends.

```ts
// shell.ts
const round = Body.dynamic({ shape: Shape.circle(0.1), ccd: true })

const Shell = Scene.simulation({
  name: "Shell",
  key: Schema.Int,
  props: Schema.Struct({ x: Schema.Finite, y: Schema.Finite, vx: Schema.Finite, vy: Schema.Finite }),
  model: Schema.Struct({ left: Schema.Int }),
  within: space,
  parts: Body.parts,
  accepts: [Physics2D.Contact]
})

const ShellLogic = Shell.logic({
  init: () => ({ left: 90 }),
  parts: ({ props }) => Body.at(round, props),
  on: {
    Contact: ($, { phase, b }) => phase === "begin" ? $.tell(b, new Damage({ points: 1 })).free() : $
  },
  step: $ => $.model.left === 0 ? $.free() : $.evolve({ left: left => left - 1 })
})
```

- `parts` in the logic says what the entity starts with. It runs after `init`.
- A handler reads its entity with `$.parts`, as in `$.parts.pose.x`, and changes it with `$.put`. `$.put({ velocity: { x: 0, y: 0, angular: 0 } })` replaces a part. A function gets the previous value, as with `evolve`.
- `$.world` reads the shared world, for a ray or a query. Only the scene that owns the world can write other entities.
- The scene that lives at an entity ends it. If a system or another scene despawns that entity, the tick fails and names the scene.

Keep a value in one place. What systems move, such as a pose, is a part. What only this scene uses, such as health, is in the model.

## Tell whatever you hit

A contact reaches the scenes of both bodies. Each hears it with itself as `a` and the other as `b`.

`$.tell(entity, message)` sends to the scene that lives at an entity. The shell does not ask what it hit. A kart and a crate both accept `Damage`, and each decides what it means. A wall has no scene, so nothing hears the message.

```ts
// crate.ts
class Broken extends Message.make("Broken") {}
const box = Body.dynamic({ shape: Shape.box(1, 1), linearDamping: 2 })

const Crate = Scene.simulation({
  name: "Crate",
  key: Schema.Int,
  props: Schema.Struct({ x: Schema.Finite, y: Schema.Finite }),
  model: Schema.Struct({ health: Schema.Int }),
  within: space,
  parts: Body.parts,
  accepts: [Damage],
  emits: [Broken]
})

const CrateLogic = Crate.logic({
  init: () => ({ health: 2 }),
  parts: ({ props }) => Body.at(box, props),
  on: {
    Damage($, { points }) {
      const health = $.model.health - points
      return health > 0 ? $.evolve({ health }) : $.emit(new Broken()).free()
    }
  }
})
```

## Drive an entity

The kart belongs to a player, because its key is a `Player.Id`. Its `$.input` is what that player does.

```ts
// kart.ts
const Wheel = Input.actions("Wheel", {
  Steer: Input.axis([Input.keys("KeyD", "KeyA")]),
  Gas: Input.button([Input.key("KeyW")]),
  Fire: Input.button([Input.key("Space")])
})
const chassis = Body.dynamic({ shape: Shape.box(1.6, 0.9), linearDamping: 1.5 })

const Kart = Scene.simulation({
  name: "Kart",
  key: Player.Id,
  props: Schema.Struct({ x: Schema.Finite, y: Schema.Finite, angle: Schema.Finite }),
  model: Schema.Struct({ health: Schema.Int }),
  within: space,
  parts: Body.parts,
  input: Wheel,
  accepts: [Damage],
  shares: ({ model, parts }) => ({ health: model.health, x: parts.pose.x, y: parts.pose.y })
})

const KartLogic = Kart.logic({
  uses: [Shell],
  init: () => ({ health: 3 }),
  parts: ({ props }) => Body.at(chassis, props),
  on: {
    Fire($) {
      const { x, y, angle } = $.parts.pose, dx = Math.cos(angle), dy = Math.sin(angle)
      return $.spawn(Shell, { x: x + dx * 1.3, y: y + dy * 1.3, vx: dx * 18, vy: dy * 18 })
    },
    Damage: ($, { points }) => $.evolve({ health: health => Math.max(0, health - points) })
  },
  step($) {
    const { angle } = $.parts.pose, push = $.input.Gas && $.model.health > 0 ? 14 * $.dt : 0
    return $.put({
      velocity: ({ x, y }) => ({
        x: x + Math.cos(angle) * push, y: y + Math.sin(angle) * push, angular: $.input.Steer * 2.6
      })
    })
  }
})
```

What a scene puts in `step` moves it in the same tick. Every entity takes its turn first, then the systems and the solver run, then contacts arrive, and the scene that owns the world has its `step` last. All entities read the others as they were when the tick began, so their order does not matter.

## Hold what comes and goes

The match owns the world and selects its scenes. There are two ways to have many of one kind.

| The scenes exist because | Write | They end when |
| --- | --- | --- |
| The model or the roster says so, such as one kart per player | An array of `Scene.child` with keys | `children` leaves them out |
| Something happened, such as a shot | `Scene.many(ShellLogic)` | They call `$.free()` |

```ts
// derby.ts
const wall = Body.fixed({ shape: Shape.box(1, 24) })

const Derby = Scene.simulation({
  name: "Derby",
  model: Schema.Struct({ broken: Schema.Int }),
  world: space
})

const DerbyLogic = Derby.logic({
  uses: [Crate],
  init({ world }) {
    for (const x of [-16, 16]) world.spawn(Body.prefab, Body.at(wall, { x, y: 0 }))
    return { broken: 0 }
  },
  children: ({ players }) => ({
    karts: players.map((key, slot) => Scene.child(KartLogic, { key, props: { x: -10, y: slot * 2, angle: 0 } })),
    crates: Scene.many(CrateLogic, { start: [{ x: 0, y: 0 }, { x: 0, y: 6 }] }),
    shells: Scene.many(ShellLogic)
  }),
  on: { Crate: { Broken: $ => $.evolve({ broken: n => n + 1 }) } }
})
```

- `$.spawn(Shell, props)` adds to the nearest collection of that scene, in this scene or one above it. The shell belongs to the match, so it flies on when the kart that fired it is gone.
- A member needs `key: Schema.Int` in its contract. The kernel gives each member the next number, so a number never names two of them.
- `$.free()` ends a member when the tick is over. It hears nothing more until then, so two shells that hit in one tick break a crate once.
- `start` lists the members a collection has from the beginning, such as the crates of a level. It counts once.
- Members are saved, rolled back and replayed with the match.
- TypeScript checks the tree. A match without `shells` does not compile, because a kart fires them.

Talk down with `$.send` and `$.tell`, and up with `$.emit`. A crate announces that it broke and does not know who counts.

## Draw each entity

Each view draws one scene. `h.parts` holds the entity, and `h.lerp` passes the parts as a second argument.

```ts
import { Canvas } from "arcadekit/browser"

const KartView = Canvas.scene(KartLogic).make({
  view: (h, { health }) => h.rect("chassis", {
    x: 160 + h.lerp((_, { pose }) => pose.x) * 10 - 8, y: 90 - h.lerp((_, { pose }) => pose.y) * 10 - 4,
    width: 16, height: 9, fill: health > 0 ? "#7cedcf" : "#486581"
  })
})
const DerbyView = Canvas.scene(DerbyLogic).make({
  size: [320, 180], view: h => h.children.karts.each(KartView)
})
```

## Test one entity alone

`Story.ground` gives a scene a world to live in, so a kart needs no match. `Story.stub` stands in for a collection, and `spawned` says what was put there.

```ts
import { Effect } from "effect"
import { Story } from "arcadekit/testing"
import { Rapier2D } from "@arcadekit/rapier/2d"

const you = Player.Id.make("0")
const fires = Effect.gen(function*() {
  const story = yield* Story.scene(KartLogic, {
    key: you, props: { x: 0, y: 0, angle: 0 },
    stubs: [Story.ground(space), Story.stub(Shell, new Map<number, undefined>())]
  })
  story.hold(you, Wheel.Gas, true)
  story.press(you, Wheel.Fire)
  return { x: story.parts(Kart, you)?.pose.x, shells: story.spawned(Shell) }
}).pipe(Effect.provide(Rapier2D.layer))
```

## Know when to use rows

A scene per entity suits anything with rules of its own: players, enemies, vehicles, doors, projectiles. It costs a few microseconds for each entity on each tick, and an online session runs several ticks again when it corrects itself.

For hundreds of alike things, such as particles that matter to the rules, a flock or falling debris, spawn plain rows in the same world and move them with a [system](/guides/ecs/). A row costs a small fraction of a scene. Systems and scenes work on the same entities, so a game can use both.
