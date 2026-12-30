---
title: "Slow motion, hit stop and pause"
topics: [core]
---

`Node.timeScale` says how fast time goes for a node and everything below it. At 1 it goes as in the match, at 0.5 half as fast, and at 0 it stands still. Timers, timelines, abilities, animations and bodies follow by themselves.

Your own `Node.process` follows when it multiplies by `Node.delta`. Code such as `x + 2` on every tick stops at 0, but at 0.5 it still moves at full speed.

## Stop the fighters when a hit lands

A punch stops both fighters for a tenth of a second. The rest of the match goes on.

```ts
import { Effect } from "effect"
import { Input, Node, Player } from "arcadekit"

const Pad = Input.actions("Pad", { Move: Input.axis(), Punch: Input.button() })

class Fighter extends Node.Service<Fighter>()("Fighter", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(0)
    const stop = yield* Node.unscaled(Node.timer("100 millis"))
    yield* Node.timeScale(Effect.map(stop.left, left => left > 0 ? 0 : 1))

    yield* Node.process(Effect.gen(function*() {
      const { Move } = yield* Input.read(Pad), dt = yield* Node.delta
      yield* x.update(x => x + 120 * Move * dt)
    }))
    return { x: x.get, hit: stop.start() }
  })
}) {}

class Ring extends Node.Service<Ring>()("Ring", {
  make: Effect.gen(function*() {
    const fighters = yield* Player.each("Fighters", Fighter)
    yield* Node.connect(Player.anyone.pressed(Pad.Punch), () => Effect.flatMap(fighters.all, Effect.forEach(fighter => fighter.hit)))
    return { fighters: fighters.all }
  })
}) {}
const Game = Node.simulation(Ring, { input: [Pad] })
```

You do not set the scale. You say what it is, and the game asks at the start of each tick. The whole tick then goes at that pace, so a hit lets its own tick finish, and the stop begins with the next one.

`Node.unscaled` declares something that the scale of this node does not reach. The timer needs it. Without it, the timer would stand still together with the fighter, and the stop would never end.

### Hold the knockback until the stop ends

A knockback hits harder when it starts with the first tick that moves. Keep it in a state, and push in the effect of the timer. That runs in the last tick that stands still. This fighter also stops for less on each further hit, until half a second goes by without one.

```ts
class Boxer extends Node.Service<Boxer>()("Boxer", {
  make: Effect.gen(function*() {
    const speed = yield* Node.state(0), knock = yield* Node.state(0), share = yield* Node.state(1)
    const calm = yield* Node.timer("500 millis", share.set(1))
    const stop = yield* Node.unscaled(Node.timer("130 millis", Effect.gen(function*() {
      const by = yield* knock.get
      yield* knock.set(0)
      yield* speed.update(speed => speed + by)
    })))
    yield* Node.timeScale(Effect.map(stop.left, left => left > 0 ? 0 : 1))
    return {
      speed: speed.get,
      struck: (by: number) => Effect.gen(function*() {
        const seconds = 0.13 * (yield* share.get)
        yield* share.update(share => share * 0.7)
        yield* calm.start()
        yield* knock.update(knock => knock + by)
        // A short hit does not cut a longer stop.
        if (seconds >= (yield* stop.left)) yield* stop.start(`${seconds * 1000} millis`)
      })
    }
  })
}) {}
```

Call `struck` on the target with the knockback, and on the attacker with 0. Both then stand still.

## Slow down and speed up again

A [tween](/guides/timeline/) eases the scale. It is `unscaled` too, so the way back takes as long as you say.

```ts
import { Tween } from "arcadekit/timeline"

class World extends Node.Service<World>()("World", {
  make: Effect.gen(function*() {
    const speed = yield* Node.unscaled(Tween.make(1))
    yield* Node.timeScale(speed.get)
    return {
      slowDown: speed.to(0.2, "300 millis", "outCubic"),
      goOn: speed.to(1, "500 millis")
    }
  })
}) {}
```

Scales multiply down the tree. A fighter at 0 in a world at 0.2 stands still, and goes on at 0.2 when its stop ends. So a hit stop, a slow motion and a pause need not know of each other. A scale above 1 makes time go faster.

## Let a part go on

Put what should stop into a box with a scale, and leave the rest outside. This menu goes on while the level stands still.

```ts
class Level extends Node.Service<Level>()("Level", { make: Effect.void }) {}
class Menu extends Node.Service<Menu>()("Menu", { make: Effect.void }) {}

class Match extends Node.Service<Match>()("Match", {
  make: Effect.gen(function*() {
    const paused = yield* Node.state(false)
    yield* Node.box("World", Node.timeScale(Effect.map(paused.get, paused => paused ? 0 : 1)), Level.add("Level"))
    yield* Menu.add("Menu")
    return { pause: paused.set(true), goOn: paused.set(false) }
  })
}) {}
```

The scale of a box reaches the nodes that you add in it. A timer or a process that you declare there belongs to the node around the box, and keeps the pace of that node.

To slow everything except one child, add the child with `Node.unscaled(Hero.add("Hero"))`. It goes with the time around the node, so a pause further up still stops it.

To stop a whole match from the page, use [`frozen`](/guides/page/#pause-a-match).

## Rest until a player comes near

A large level has many enemies that nobody meets for a while. `Node.active` says when a node and everything below it are active. The rest of the time they stand still, as at a scale of 0, and cost very little.

```ts
import { Node2D } from "arcadekit"
import { Spatial2D } from "arcadekit/spatial"

class Hero extends Node.Service<Hero>()("Hero", {
  make: Effect.andThen(Node2D.place({ x: 0, y: 0 }), Spatial2D.member())
}) {}

class Slime extends Node.Service<Slime>()("Slime", {
  make: Effect.fn(function*({ x }: { readonly x: number }) {
    yield* Node.active(Spatial2D.within(Hero, 1600))
    const place = yield* Node2D.place({ x, y: 0 })
    yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(at => ({ ...at, x: at.x + 40 * dt }))))
  })
}) {}
```

A slime rests until a hero is within 1600 units. Then it goes on from where it stopped, and nothing makes up for the time between. With several players, one that is near is enough. In space, use `Spatial3D.within`.

- **Choose a distance beyond the view.** A slime that rests in view stands still on the screen. Add how far it moves in a second or two.
- **Do not ask a camera.** Each player has another one, and the game has to be the same for all of them.
- **Keep out what has to go on**, such as a boat that the player waits for. A timer of the node can go on in `Node.unscaled`.
- **Any condition works.** `Node.active(open.get)` rests until a door is open. A condition of your own runs for each node in each tick, so it saves less than `within`.

### Update less often

A node can also take one long step in place of several short ones. Its speed stays right, and its timers are not lost.

```ts
class Fish extends Node.Service<Fish>()("Fish", {
  make: Node.timeScale(Effect.map(Node.tick, tick => tick % 8 === 0 ? 8 : 0))
}) {}
```

This fish moves in every eighth tick, by eight ticks at once. It hops on the screen, so do this only to what is small or far away. Bodies pass through walls in steps that long.

## Know what follows

| Follows the scale | Does not follow |
| --- | --- |
| `Node.delta` and `Node.process`, which does not run at 0 | `Node.tick` and `Clock` of Effect, which say where the match is |
| `Node.after`, `Node.every` and `Node.timer` | Presses, messages, signals and [bots](/guides/input/#let-a-bot-play) |
| [Timelines and tweens](/guides/timeline/) | Players who join or leave |
| Casts, cooldowns and charges of [abilities](/guides/abilities/) | [Sound](/guides/audio/) and [cameras](/guides/camera/) |
| [Behavior trees](/guides/ai/) and [animations](/guides/animation/) | `every` of an ECS system |
| Bodies, with their gravity, damping and impulses | Joints of bodies, with their motors and springs |
| `dt` of an [ECS world](/guides/ecs/) | The page, unless it has a scale of its own |

- **A stopped node still hears its player.** Use [`Input.capture`](/guides/input/#decide-who-receives-input) to hold presses back.
- **Ask for `Node.delta` where you use it.** One that you keep from `make` is always that of a whole tick. In a handler of a stopped node it is 0, so do not divide by it.
- **A stopped body is in the way like a wall.** It keeps its speed and its contacts, and a push waits until it goes on.
- **A push between bodies at different paces is not exact.** To the solver, a body in slow motion is one that moves slowly.
- **A fast body takes longer steps.** Above 1 it can pass through a thin wall.

## Let the page follow

A page has a tree of its own, so particles and other decoration go on while the game stands still. `Node.timeScale` gives back how fast time goes here, with every scale above it. Offer that, and use it as the scale on the page.

```ts
import { Browser, Draw2D } from "arcadekit/browser"

class Arena extends Node.Service<Arena>()("Arena", {
  make: Effect.gen(function*() {
    return { pace: yield* Node.timeScale(0.5) }
  })
}) {}

class Snow extends Node.Service<Snow>()("Snow", {
  make: Draw2D.Particles.add("Flakes", { capacity: 200, rate: 1, lifetime: [60, 120], speed: [0.5, 1], size: [3, 3], colors: [0xffffff] })
}) {}

class ArenaView extends Node.Service<ArenaView>()("ArenaView", {
  make: Effect.fn(function*({ pace }: Node.Observed<typeof Arena>) {
    yield* Node.box("Weather", Node.timeScale(pace), Snow.add("Snow"))
  })
}) {}
const ArenaGame = Browser.game(Node.simulation(Arena, { players: 1 }), ArenaView, { size: [320, 180] })
```

To lower the pitch of a sound in slow motion, use the pace for its [`rate`](/guides/audio/) in the same way.

Run `pnpm run bench:time-scale` for the cost of scaled nodes.
