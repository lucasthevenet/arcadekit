# Write the nodes of a game

Import `Node`, `Input` and `Message` from `arcadekit` and `Effect` from `effect`. Let TypeScript infer the types.

## Shape of a node

```ts
// src/run/boat.ts
import { Effect } from "effect"
import { Node, Player } from "arcadekit"
import { Helm } from "./controls.ts"

export class Boat extends Node.Service<Boat>()("Boat", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(40)
    const moored = yield* Node.state(false)
    yield* Node.process(Effect.gen(function*() {
      if (yield* moored.get) return
      // The whole crew is at the helm, and whoever steers hardest wins.
      const { Steer } = yield* Player.anyone.read(Helm)
      const step = Steer * 120 * (yield* Node.delta)
      yield* x.update(now => Math.max(40, Math.min(280, now + step)))
    }))
    return { x: x.get, moor: moored.set(true) }
  })
}) {}
```

`make` runs when the node joins the tree, and again for the same node after a load, a join or a rollback. It declares and connects. Handlers act. What `make` returns is the public side of the node: Effects that read or change it. Keep the state itself private.

Write `make` as `Effect.gen` when the node has no props, handlers with an argument as `Effect.fn(function*(value) { ... })`, and methods as `Effect.fn("Boat.moor")(function*() { ... })`. Use `Effect.fnUntraced` only for a function that runs hundreds of times per tick.

A node with props takes them as the argument of `make`, which is then an `Effect.fn`. This one has no handler at all, and its scene switches it on.

```ts
// src/run/beacon.ts
import { Effect } from "effect"
import { Node } from "arcadekit"

export class Beacon extends Node.Service<Beacon>()("Beacon", {
  make: Effect.fn(function*({ x }: { readonly x: number }) {
    const lit = yield* Node.state(false)
    return { x, lit: lit.get, light: lit.set(true) }
  })
}) {}
```

## Name the actions

`Input.actions(group, { ... })` declares what a player can do. Write the names of groups and actions in PascalCase.

| Kind | Use |
| --- | --- |
| `Input.axis({ steps? })` | A value from -1 to 1, such as steering |
| `Input.vector({ steps?, deadZone? })` | A direction, read as `{ x, y }` and never longer than 1, such as where to walk. In `Input.bind` it has `{ x: [...], y: [...] }`. Do not make it of two axes |
| `Input.button({ repeat?, global? })` | Anything on or off |

What carries data, such as the item to buy, is a message of the player: `class Buy extends Message.player("Shop.Buy", { item: Schema.String }) {}`. A view sends `new Buy({ item })`. If a key could do it, it is an input. If it carries data, it is a message.

```ts
// src/run/controls.ts
import { Input } from "arcadekit"

export const Helm = Input.actions("Helm", {
  Steer: Input.axis(),
  Lamp: Input.button()
})
export const Menu = Input.actions("Menu", {
  Confirm: Input.button(),
  Switch: Input.button(),
  Pause: Input.button()
})
```

The rules name no device. Say beside the page which keys drive each action, and import that file only from the entry and the tests of the page.

```ts
// src/web/keys.ts
import { Input } from "arcadekit"
import { Helm, Menu } from "../run/controls.ts"

export const HelmKeys = Input.bind(Helm, {
  Steer: [Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX", { deadZone: 0.15 })],
  Lamp: [Input.key("Space"), Input.pad("South"), Input.pointerDown()]
})
export const MenuKeys = Input.bind(Menu, {
  Confirm: [Input.key("Enter"), Input.pad("South")],
  Switch: [Input.key("Tab"), Input.pad("Right")],
  Pause: [Input.key("Escape"), Input.pad("Start")]
})
```

Every action needs a line. `[]` is for a button that only the page has. The [entry](./layout.md) gives the tables to `Input.layer`, and a page that lacks one does not compile. For touch, a button or a wheel that a player sees [holds its action](./browser.md). Read [Input and local players](https://arcadekit.dev/guides/input/).

## Put nodes together

The run is the scene. It adds the boat and the beacons, hears the lamp and decides what follows.

```ts
// src/run/run.ts
import { Clock, Effect, Schema } from "effect"
import { Message, Node, Player } from "arcadekit"
import { Beacon } from "./beacon.ts"
import { Boat } from "./boat.ts"
import { Helm } from "./controls.ts"
import { beacons, CourseId, fog, reach } from "./course.ts"

export class BeaconLit extends Message.make("BeaconLit", { index: Schema.Int }) {}
export class OutOfReach extends Message.make("OutOfReach", { targetX: Schema.Finite }) {}
export class RunEnded extends Message.make("RunEnded", {
  course: CourseId, millis: Schema.Finite, cleared: Schema.Boolean
}) {}

export class Run extends Node.Service<Run>()("Run", {
  make: Effect.fn(function*({ course }: { readonly course: CourseId }) {
    const over = yield* Node.state(false)
    const boat = yield* Boat.add("Boat")
    const lights = yield* Effect.forEach(beacons[course], (x, at) => Beacon.add(`Beacon ${at + 1}`, { x }))

    /** The beacon to light next, and whether the lamp reaches it. The hint on the screen asks this too. */
    const target = Effect.gen(function*() {
      if (yield* over.get) return undefined
      const boatX = yield* boat.x
      for (const [index, { x, lit }] of lights.entries()) {
        if (!(yield* lit)) return { index, x, inReach: Math.abs(boatX - x) <= reach }
      }
      return undefined
    })
    const end = Effect.fn("Run.end")(function*(cleared: boolean) {
      yield* over.set(true)
      yield* boat.moor
      yield* Node.announce(new RunEnded({ course, millis: yield* Clock.currentTimeMillis, cleared }))
    })

    yield* Node.after(`${fog} seconds`, Effect.gen(function*() {
      if (!(yield* over.get)) yield* end(false)
    }))
    yield* Node.connect(Player.anyone.pressed(Helm.Lamp), Effect.fn(function*() {
      const next = yield* target
      if (!next) return
      if (!next.inReach) return yield* Node.announce(new OutOfReach({ targetX: next.x }))
      yield* lights[next.index]!.light
      yield* Node.announce(new BeaconLit({ index: next.index }))
      if (next.index === lights.length - 1) yield* end(true)
    }))
    return {
      target, over: over.get, boat: boat.x,
      lit: Effect.map(Effect.filter(lights, ({ lit }) => lit), those => those.length)
    }
  })
}) {}

export const RunGame = Node.simulation(Run, {
  input: [Helm], emits: [BeaconLit, OutOfReach, RunEnded], players: 2
})
```

`Node.simulation` makes a class the root of a game. `input` lists every group its nodes read, `emits` every message they announce and `accepts` every `Message.player` and `Message.authority` they hear. A game that forgets one, or lacks a node that another one asks for, does not compile. The error names it. `players`, `rate` and `version` limit the players, set the ticks per second and name the rules. Every session of the game keeps to them.

## Choose the tool

| Need | Use |
| --- | --- |
| A value that lasts | `Node.state(initial)`. Never a plain variable. Pass `{ schema }` for a value JSON does not hold, such as an `Option`. |
| Something on every tick | `Node.process(effect)`, with `yield* Node.delta` for the seconds of a tick and `yield* Node.tick` for its number |
| A value that goes after a target, such as a speed, a lean or a turret | `value.update(x => Scalar.damp(x, target, 0.2, dt))` from `arcadekit/math`, with `dt` from `Node.delta`. `smoothDamp` also sets off gently, and `spring` goes past and comes back. Both keep a `Scalar.Motion`. `Vec2`, `Vec3` and `Quat` have the same three, and `Scalar.dampAngle` is for an angle. Never write `x + (target - x) * k`, which depends on the tick rate. The last argument is where the target was one step ago. Give it only for a target that moves on every step, and update it on every step. |
| Something that speeds up, brakes and turns, such as a hero or a car | `Scalar.accelerate(speed, Move, run, dt, grip)` or `Vec2.accelerate` from `arcadekit/math`, with `const run: Scalar.Handling = { speed: 6, accelerate: 0.2, brake: 0.1 }`. The times are seconds for the whole of `speed`. Pass the stick as it is, up to 1, never a velocity. `grip` is 1 on stone and 0.1 on ice, and the game says it, because `slide` does not know the `friction` of a body. For the air, use a second `Handling`. Keep the speed of falling out of it. For an even rate use `Scalar.moveTowards(value, target, rate * dt)`. |
| A shot that bounces, or the slope of the ground | `Vec2.reflect(velocity, hit.normal)` when `Vec2.dot(velocity, hit.normal) < 0`, and `Vec2.angleBetween(hit.normal, up)` in radians, where 0 is a floor. `Vec3` has the same, with `project` and `projectOnPlane`. A normal can have any length, and one of zero changes nothing. `grounded` of `slide` is true on slopes steeper than `maxSlope` too. |
| Something that aims or turns in space | `Quat.rotateTowards(rotation, Option.getOrElse(Quat.lookRotation(Vec3.subtract(to, at)), () => rotation), rate * dt)` from `arcadekit/math`. Ahead is -z, so give the opposite direction for a glTF model. `lookRotation` is `Option.none()` on the target, where no direction is left. `Quat.angleBetween` says how far off it is, and `Quat.fromTo` turns one direction to another. `Quat.toEuler` and `Quat.fromEuler` have `{ yaw, pitch, roll }`. For a turret keep yaw and pitch, and turn each with `Scalar.moveTowardsAngle`. |
| Ground, clouds, caves, or something that shakes | `Noise.simplex(seed, hills, x, z)` from `arcadekit/math`, with `const hills: Noise.Pattern = { size: 200, octaves: 5 }`. It gives -1 to 1, and the ends are rare. `size` is the distance from one hilltop to the next, in the units of the place. Give one, two or three coordinates. Time can be one of them. Keep the seed in `Node.state(yield* Random.nextInt)`, never the heights. What must not look alike needs another seed, such as `seed + 1`. `Noise.value` takes the same arguments and looks squarer. |
| Something later, or again and again | `Node.after("2 seconds", effect)`, `Node.every`, or `Node.timer` for a cooldown with `start`, `stop` and `left` |
| Hit stop, slow motion, or a pause of a part | `yield* Node.timeScale(effect)`, for this node and all below it. The Effect gives 0 to stand still and 1 for full speed. Everything timed follows, and your own code when it uses `Node.delta`. Declare what ends the stop in `Node.unscaled(Node.timer(...))`. |
| Doing different things at different times, such as calm and chasing | `Mode.make`. Each mode declares its own state, children, timers and handlers, which end with it |
| A child that is always there | `yield* Turret.add("Turret", props)` in `make`. It returns what the child offers. |
| Children that move, fade or hide together | `yield* Node.box("Turret", Node2D.place(at), inside)`. No class is needed. What `inside` declares is still of this node, `Node.free` too, and its result is what `box` gives. |
| Things that come and go | `yield* Node.group("Shells", Shell)`, then `spawn`, `all`, `find` and `free`. A third argument connects to the signals of each member, and can do nothing else: it runs again after a rollback. |
| Tell whoever listens | `yield* Node.signal<Data>()`, then `emit`. The parent connects to it. |
| Ask a node above | `yield* Match` in a handler |
| Two classes that need each other | `Node.Contract` for the one above, and `Node.implement` to say how it is made |
| A node of which each player may know something else | `Node.Contract` with a schema for each field, and `Replica.owner` or `Replica.visibleTo`. See [multiplayer](./multiplayer.md) |
| End this node, with all below it | `Node.free` |
| Remember another node | Store its `Node.self`. `Node.part(ref, Health)` finds what it offers, if it is still there. Do not keep what `spawn` returned in a handler: reading it fails once the member is gone. A `make` may keep what it spawned itself. |
| Every node of a class | `Node.all(Enemy)` |
| A place | `Node2D.place({ x, y })` or `Node3D.place`. Children go where their parent goes. `Node2D.pose` is where the node is in the game, and `Node2D.toLocal(point)` is where a point is from there. |
| Something for each player | `yield* Player.each("Cars", Car)`, then `all`, `of(id)` and `renew(id)`. `props` and `wire` go in its third argument. A node in there finds its player in `yield* Player.Me`. |
| Held controls | `yield* Input.read(Group)` in the branch of a player, `Player.of(id).read(Group)` for one you name, `Player.anyone.read(Group)` for all |
| A press | `Node.connect(Input.pressed(Group.Fire), ...)` in the branch of a player. `Player.anyone.pressed(Group.Fire)` hears everybody and brings `{ by }`. Both bring `ago`, the seconds from the press to the end of this tick, for a game that judges when it was. |
| A message of a player | `Node.connect(Node.told(Buy), ...)` in the branch of a player. `Player.anyone.told(Buy)` hears everybody and brings `{ by, data }`. List it in `accepts`. |
| Hear who comes and goes | `Node.connect(Player.joined, ({ id, slot }) => ...)`, and `Player.left`. The branches of the player are there in both. |
| Hold back controls | `Input.capture([Drive])` for the player of the branch, `Player.anyone.capture([Drive])` for all, for as long as the node lives. A node of the page uses `Seat.anyone.capture`. |
| A bot | `make: Input.drive(Drive, think)` in a node of the branch of a player. `think` gives `{ Steer: 1 }` in place of what the devices say, or `undefined` to leave them the controls. `Player.drive(think)` does the same with a list of messages. |
| Tell the page or a policy | `Node.announce(message)`, listed in `emits` |
| Hear an answer of the authority | `Node.connect(Node.told(Message), ...)`, listed in `accepts` |
| A physics body, or a trigger | [`Body2D.make` or `Body2D.area`](./worlds.md), with `entered` and `exited` |

Signals go up and calls go down. A child never imports its parent. It emits a signal, or asks for a contract.

## Follow a tick in order

1. Every `Node.timeScale` is asked for its pace, which then holds for the whole tick. Bots say what they do with their controls. `Player.left` is told, the branches of whoever left end, the branches of whoever joined are made, and `Player.joined` is told. Then comes what the authority sent.
2. Presses and messages, player by player in the order they were made.
3. Timers that are due.
4. `Node.process` of the nodes whose time does not stand still, each node before its children, and children in the order they were added. A node that joined in this tick waits for the next one.
5. The physics step, and the contacts it found.
6. The tick commits. Nodes that were freed leave the tree, and announcements leave the game once the tick is confirmed.

A signal is heard at once, before `emit` returns. A change is visible to every handler that runs later in the tick. Here a lamp pressed on the last tick lights the beacon, because presses come before timers.

A timer counts from the tick after the one that started it, and waits at least one tick. Durations are rounded to ticks, so `"250 millis"` is 15 ticks at 60 per second.

## Mistakes to avoid

- `Effect.sleep`, Promises and fibers in a game. A tick cannot wait.
- `Math.random`, `Date.now` and module variables. Use `Random` and `Clock` from Effect, and `Node.state`.
- Looking around in `make`: `yield* Match`, `Player.all`, `Player.here`, `Node.all`, `Node.part`, a pose or a raycast. They work in handlers. Pass what `make` needs as props.
- Reading or changing the state of another node in `make`, such as the `gun.power` of a node that was provided to it. It fails with `NodeStateError`. For the value at the spawn, read it in the handler that spawns and pass it as a prop: `shells.spawn({ power: yield* gun.power })`. Read the value of now in a handler. `make` may read its own state, its children and the members it spawns itself.
- One node with all the state of the game in it. Split it where the names are.
- Keeping what another node offers in state. Store its `Node.self`.
- Importing a renderer into the file of a game node. A [node of the page](./browser.md) draws it.

Read [Build bigger games with nodes](https://arcadekit.dev/guides/nodes/) and [Test gameplay](./testing.md).
