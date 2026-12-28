---
title: "Timers and random numbers"
topics: [core]
---

Every machine in a match and every replay has to see the same run. So a node takes time and chance from the match, not from the machine. Timers count ticks, and random numbers come from a seed.

## Do something later

This garden grows once a second until it is five high, and then blooms.

```ts
import { Effect, Random } from "effect"
import { Node } from "arcadekit"
import { Story } from "arcadekit/testing"

class Garden extends Node.Service<Garden>()("Garden", {
  make: Effect.gen(function*() {
    const height = yield* Node.state(0), blooming = yield* Node.state(false)
    const bloom = yield* Node.timer("2 seconds", blooming.set(true))
    const season: Node.Timer = yield* Node.every("1 second", Effect.gen(function*() {
      const grown = yield* Random.nextIntBetween(1, 3)
      yield* height.update(height => height + grown)
      if ((yield* height.get) < 5) return
      yield* season.stop
      yield* bloom.start()
    }))
    return { height: height.get, blooming: blooming.get, untilBloom: bloom.left }
  })
}) {}

const summer = Effect.gen(function*() {
  const story = yield* Story.simulate(Node.simulation(Garden), { seed: 7 })
  story.tick(8 * 60)
  return story.read(garden => Effect.all([garden.height, garden.blooming]))
})
console.log(Effect.runSync(summer)) // [6, true]
```

| Declare in `make` | What it does |
| --- | --- |
| `Node.after("3 seconds", effect)` | Runs once, that long after the node joined |
| `Node.every("1 second", effect)` | Runs again and again, that long apart. The first time is one such stretch after the node joined |
| `Node.timer("250 millis", effect)` | Waits until it is started. Leave the effect out for a timer you only ask how much is left |
| `Node.process(effect)` | Runs on every tick |

The first three return a timer.

- `timer.start()` starts it, or starts it over. `timer.start("5 seconds")` takes another time.
- `timer.stop` stops it.
- `timer.left` is the time that is left in seconds, and zero when it is stopped. A weapon that loads is a timer: it may fire while `left` is zero.

A timer that stops itself, like `season`, needs its type written out as `Node.Timer`. TypeScript cannot work out a type that depends on itself.

A time is rounded to whole ticks, and it is at least one tick. It counts from the tick after the one that started the timer. The game runs 60 ticks per second unless the page sets another `clock`. Timers run before `Node.process` in a tick.

A timer belongs to its node and ends with it. It stands still while the match is [paused](/guides/page/#pause-a-match) and follows the [time scale](#slow-down-stop-or-speed-up-a-part-of-the-game) of its node. A [checkpoint](/guides/save/) keeps it.

For something that changes all the time, such as a position, use `Node.process` and multiply a speed per second by `Node.delta`. The game then plays at the same speed with any `clock`.

`yield* Node.tick` is the number of this tick, and the first one is 1. Use it to remember when something happened, or to do something on every third tick. A page counts its own ticks.

`Clock` of Effect gives the time of the match too. `yield* Clock.currentTimeMillis` is the number of milliseconds the match has run. `Effect.sleep` does not work in a node of a game, because a tick has to end.

## Slow down, stop or speed up a part of the game

`Node.timeScale` says how fast time goes for a node and everything below it. 1 is full speed, 0.5 is half of it, and at 0 the node stands still. It takes an Effect, so keep the number in a state and read it from there.

In this arena everything in the box `World` can go in slow motion. A fighter that was hit also stops for a few ticks by itself.

```ts
class Fighter extends Node.Service<Fighter>()("Fighter", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(0), until = yield* Node.state(0)
    yield* Node.timeScale(Effect.gen(function*() {
      return (yield* Node.tick) <= (yield* until.get) ? 0 : 1
    }))
    yield* Node.process(Effect.gen(function*() {
      const step = 60 * (yield* Node.delta)
      yield* x.update(x => x + step)
    }))
    return { x: x.get, stop: (ticks: number) => Effect.flatMap(Node.tick, now => until.set(now + ticks)) }
  })
}) {}

class Arena extends Node.Service<Arena>()("Arena", {
  make: Effect.gen(function*() {
    const speed = yield* Node.state(1)
    const [red, blue] = yield* Node.box("World", Node.timeScale(speed.get),
      Effect.all([Fighter.add("Red"), Fighter.add("Blue")]))
    // The box slows what is in it. This timer belongs to the arena, so it takes a full second.
    const normal = yield* Node.timer("1 second", speed.set(1))
    yield* Node.after("1 second", Effect.all([red.stop(10), speed.set(0.5), normal.start()]))
    return { red: red.x, blue: blue.x }
  })
}) {}

const fight = Effect.gen(function*() {
  const story = yield* Story.simulate(Node.simulation(Arena))
  story.tick(3 * 60)
  return story.read(arena => Effect.all([arena.red, arena.blue]))
})
console.log(Effect.runSync(fight)) // [145, 150]
```

Blue moves 60 in the first second, 30 in the slow one and 60 in the last one. Red stands still for ten ticks of the slow second, which costs it 5.

The scale is asked once, at the start of every tick, and when the node joins. A press that changes it counts from the next tick on. Scales multiply, so half speed inside half speed is a quarter.

| Follows the scale | Keeps going |
| --- | --- |
| `Node.delta`, and `Node.process`, which does not run at 0 | `Node.tick` and `Clock` |
| `Node.after`, `Node.every`, `Node.timer` and what is `left` of them | Handlers of presses, messages and signals |
| Timelines, tweens, animations, abilities and `Behavior` | Other nodes, the page, its sound, particles and cameras |
| Bodies, and the systems of an entity world | Motors and springs |

- Above 1 a process still runs once per tick, with a larger `Node.delta`. A short `Node.every` can run several times in one tick, and timelines and animations play several ticks in one.
- A handler that runs while its node stands still reads 0 from `Node.delta`.
- Under a scale, read `Node.delta` in a handler or a process. In `make` it fails, because `make` runs again after a rollback.
- The velocity of a body is counted in the time of its node. A hit takes effect in the time of the world, so a slowed body that is hit flies off faster when it is back at full speed. A push that a stopped body gets waits until it goes on.
- Several causes belong in one expression, such as `Effect.map(Effect.all([slow.get, hit.get]), ([slow, hit]) => slow * hit)`.

To pause a whole match, use [`frozen`](/guides/page/#pause-a-match). On a page `Node.timeScale` works in the same way, for a view that should slow down with the node it shows.

## Draw random numbers

Use `Random` of Effect. Every draw is part of the match, so a replay rolls the same dice.

| Write | Get |
| --- | --- |
| `yield* Random.next` | A number from 0 up to 1 |
| `yield* Random.nextBetween(2, 5)` | A number from 2 up to 5 |
| `yield* Random.nextIntBetween(1, 7)` | A whole number from 1 to 6 |
| `yield* Random.nextBoolean` | `true` or `false` |
| `yield* Random.choice(["fox", "hare"])` | One of a list |
| `yield* Random.shuffle(deck)` | The list in another order |

The seed is an option of the match, as in `at: Session.here({ seed: 7 })`. The same seed and the same input give the same game. Without one the seed is 1, so give every match its own if it should not repeat the last one.

All nodes of a match draw from one row of numbers. One more draw somewhere changes every number after it. Nothing is wrong with that, but a test that expects certain numbers has to be adjusted when you add a draw.

[Entity systems](/guides/ecs/) draw from the same numbers with `random()`. They can also call `random.for("sparks")`, which gives numbers that depend only on the seed, the node of the world, the tick and that name. It starts over on every tick and changes nobody else's numbers.

The page cannot draw from the match. Sparks and leaves that only decorate the picture belong to [particles](/guides/particles/), which have a seed of their own.

On a page, `Random` and `Clock` are those of the machine. That is the place to choose a new seed.

```ts
import { Session } from "arcadekit"

const GardenGame = Node.simulation(Garden)

export class Visit extends Node.Service<Visit>()("Visit", {
  make: Effect.gen(function*() {
    const seed = yield* Random.nextIntBetween(1, 1_000_000)
    return { match: yield* Session.add("Match", GardenGame, { at: Session.here({ seed }) }) }
  })
}) {}
```
