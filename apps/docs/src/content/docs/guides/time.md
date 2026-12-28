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

A timer belongs to its node and ends with it. It stands still while the match is [paused](/guides/page/#pause-a-match), it follows the [time scale](#slow-stop-or-speed-up-a-part-of-the-game) of its node, and a [checkpoint](/guides/save/) keeps it.

For something that changes all the time, such as a position, use `Node.process` and multiply a speed per second by `Node.delta`. The game then plays at the same speed with any `clock`.

`yield* Node.tick` is the number of this tick, and the first one is 1. Use it to remember when something happened, or to do something on every third tick. A page counts its own ticks.

`Clock` of Effect gives the time of the match too. `yield* Clock.currentTimeMillis` is the number of milliseconds the match has run. `Effect.sleep` does not work in a node of a game, because a tick has to end.

## Slow, stop or speed up a part of the game

`Node.timeScale` says how fast time goes for a node and all below it. At 0.5 it goes half as fast, at 0 it stands still, and at 2 it goes twice as fast. In this ring a hit stops both fighters for a tenth of a second, while the clock of the round goes on.

```ts
class Fighter extends Node.Service<Fighter>()("Fighter", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(Node.delta, seconds => x.update(x => x + 3 * seconds)))
    return { x: x.get }
  })
}) {}

class Ring extends Node.Service<Ring>()("Ring", {
  make: Effect.gen(function*() {
    const stop = yield* Node.timer("100 millis"), round = yield* Node.after("60 seconds", Effect.void)
    // Here the hit comes after half a second. In a game it is a signal of a fighter.
    yield* Node.after("500 millis", stop.start())

    const pace = Effect.map(stop.left, left => left > 0 ? 0 : 1)
    const [red, blue] = yield* Node.box("Stage", Node.timeScale(pace), Effect.all([Fighter.add("Red"), Fighter.add("Blue")]))
    return { red: red.x, blue: blue.x, left: round.left }
  })
}) {}

const second = Effect.gen(function*() {
  const story = yield* Story.simulate(Node.simulation(Ring))
  story.tick(60)
  return story.read(ring => Effect.all([ring.red, ring.left]))
})
// The fighter stood still for 6 of the 60 ticks.
console.log(Effect.runSync(second).map(n => n.toFixed(2))) // ["2.70", "59.00"]
```

Yield it in `make` for the node itself, or give it to [`Node.box`](/guides/nodes/#put-a-part-of-a-node-into-a-box) for a part of the node. The scale is a number, or an Effect that is asked once in each tick before anything else runs. A change counts from the next tick.

| To get | Write |
| --- | --- |
| A stop after a hit | A timer beside the box, as above |
| Slow motion | A state that a handler sets to 0.3 and a timer sets back to 1 |
| Time that slows down softly | The value of a [tween](/guides/timeline/) that is declared outside of what it slows down |
| A pause that the rules decide about | A state that is 0 or 1. To stop the whole match from a menu, use [`frozen`](/guides/page/#pause-a-match) |

**Keep what ends a stop outside of it.** A timer in a node that stands still does not run, so it can never start time again. The scale itself is asked while time stands still.

| Follows the scale | Goes on as before |
| --- | --- |
| `Node.delta`, `Node.frame`, timers, timelines and tweens | `Node.tick`, and `Clock` of Effect |
| Abilities, animations and behavior trees | Presses, messages and signals, and the handlers that hear them |
| Entity systems, by the seconds they get | Sound and particles |
| Kinematic bodies and `slide` | Dynamic bodies, since a world has one physics step for all |
| | Cameras, and a match that a page has below the node |

At 0, `Node.process` does not run. At any other scale it runs once in a tick, and `Node.delta` tells it how much time that is. Ask for `Node.delta` where you use it. In `make` it is always the one of normal speed. A timer that comes due more than once in a fast tick runs as often.

Scales in each other multiply. A box at 0.5 in a node at 0.5 goes at a quarter of the speed.

### Show it on the page

A node of the page has its own time. `Node.timeScale` gives an Effect that says how fast time goes for the node, with all scales above it counted in. Offer it from the game, and let the node that draws the fighter follow it. Then an animation that only the page knows stops with the fighter.

```ts
class Boxer extends Node.Service<Boxer>()("Boxer", {
  make: Effect.gen(function*() {
    const dazed = yield* Node.state(false)
    const pace = yield* Node.timeScale(Effect.map(dazed.get, dazed => dazed ? 0.25 : 1))
    return { pace, daze: dazed.set(true) }
  })
}) {}

export class BoxerView extends Node.Service<BoxerView>()("BoxerView", {
  make: Effect.fn(function*(boxer: Node.Observed<typeof Boxer>) {
    yield* Node.timeScale(boxer.pace)
    // Timelines, tweens and animations of this view now go as fast as the boxer.
  })
}) {}
```

`boxer.pace` can be a [prediction](/guides/multiplayer/#show-what-is-confirmed-or-predicted), and a prediction may not make a sound. If the view plays a cue from a timer or a marker of its own, let it follow what every machine agrees on:

```ts
const confirmedPace = (boxer: Node.Observed<typeof Boxer>) =>
  Node.timeScale(Effect.map(Node.confirmed(boxer.pace), pace => pace ?? 1))
```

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
