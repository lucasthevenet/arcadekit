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

A timer belongs to its node and ends with it. It stands still while the match is [paused](/guides/page/#pause-a-match), and a [checkpoint](/guides/save/) keeps it.

For something that changes all the time, such as a position, use `Node.process` and multiply a speed per second by `Node.delta`. The game then plays at the same speed with any `clock`, and follows [slow motion](/guides/time-scale/).

`yield* Node.tick` is the number of this tick, and the first one is 1. Use it to remember when something happened, or to do something on every third tick. A page counts its own ticks.

`Clock` of Effect gives the time of the match too. `yield* Clock.currentTimeMillis` is the number of milliseconds the match has run. `Effect.sleep` does not work in a node of a game, because a tick has to end.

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

Each number has nothing to do with the one before. For ground or clouds, where near places are alike, draw one seed with `Random.nextInt` and use [noise](/guides/math/#smooth-random-numbers).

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
