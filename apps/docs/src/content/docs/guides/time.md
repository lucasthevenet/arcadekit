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
| `Node.timeScale()` | Lets you [slow, stop or speed up](#slow-stop-or-speed-up-time) the node and all below it |

The first three return a timer.

- `timer.start()` starts it, or starts it over. `timer.start("5 seconds")` takes another time.
- `timer.stop` stops it.
- `timer.left` is the time that is left in seconds, and zero when it is stopped. A weapon that loads is a timer: it may fire while `left` is zero.

A timer that stops itself, like `season`, needs its type written out as `Node.Timer`. TypeScript cannot work out a type that depends on itself.

A time is rounded to whole ticks, and it is at least one tick. It counts from the tick after the one that started the timer. The game runs 60 ticks per second unless the page sets another `clock`. Timers run before `Node.process` in a tick.

A timer belongs to its node and ends with it. It goes by the [time of its node](#slow-stop-or-speed-up-time), and stands still while the match is [paused](/guides/page/#pause-a-match). A [checkpoint](/guides/save/) keeps it.

For something that changes all the time, such as a position, use `Node.process` and multiply a speed per second by `Node.delta`. The game then plays at the same speed with any `clock`, and a node that is slowed down moves slower. Ask for `Node.delta` in the handler and not in `make`, because it can be another number on each tick.

`yield* Node.tick` is the number of this tick, and the first one is 1. Use it to remember when something happened, or to do something on every third tick. A page counts its own ticks.

`Clock` of Effect gives the time of the match too. `yield* Clock.currentTimeMillis` is the number of milliseconds the match has run. `Effect.sleep` does not work in a node of a game, because a tick has to end.

## Slow, stop or speed up time

`Node.timeScale` gives a node a time of its own. Everything below the node goes by it. In this duel a hit stops the fighter for six ticks and then throws it back. The clock beside it goes on.

```ts
import { Effect } from "effect"
import { Input, Node, Player } from "arcadekit"
import { Story } from "arcadekit/testing"

const Moves = Input.actions("Moves", { Hit: Input.button(), Focus: Input.button() })

class Fighter extends Node.Service<Fighter>()("Fighter", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(0), speed = yield* Node.state(60)
    const time = yield* Node.timeScale()
    yield* Node.process(Effect.gen(function*() {
      const step = (yield* speed.get) * (yield* Node.delta)
      yield* x.update(x => x + step)
    }))
    yield* Node.connect(time.over, () => speed.set(-120))
    return { x: x.get, scale: time.get, time }
  })
}) {}

class Duel extends Node.Service<Duel>()("Duel", {
  make: Effect.gen(function*() {
    const fighter = yield* Fighter.add("Fighter"), seconds = yield* Node.state(0)
    yield* Node.every("1 second", seconds.update(seconds => seconds + 1))
    yield* Node.connect(Player.anyone.pressed(Moves.Hit), () => fighter.time.hold(0, "100 millis"))
    yield* Node.connect(Player.anyone.pressed(Moves.Focus), () => fighter.time.set(0.5))
    return { x: fighter.x, seconds: seconds.get }
  })
}) {}

const you = Player.Id.make("you")
const round = Effect.gen(function*() {
  const story = yield* Story.simulate(Node.simulation(Duel, { input: [Moves] }), { roster: [you] })
  story.tick(29)
  story.press(you, Moves.Focus)
  story.tick(29)
  story.press(you, Moves.Hit)
  story.tick(10)
  return story.read(duel => Effect.all([duel.x, duel.seconds]))
})
console.log(Effect.runSync(round)) // [40.5, 1]
```

| Member | Use |
| --- | --- |
| `time.set(0.5)` | Goes on at this scale until you change it. 1 is as usual, 0.5 is half as fast, 2 is twice as fast and 0 stands still. The highest scale is 100, also for all that multiply |
| `time.hold(0, "100 millis")` | Takes this scale for a while and then goes back to what was `set`. Another `hold` takes its place, and `set` ends it |
| `time.over` | A signal that a `hold` came to its end. A `hold` that was replaced or ended by `set` does not say so |
| `time.left` | The seconds until the `hold` is over, and zero without one |
| `time.get` | The scale that counts from the next tick on |

A change counts from the next tick, for every node alike.

The time around the node counts the `hold`, so it ends even when the scale is 0. It waits while a node above stands still.

Scales multiply. A fighter at 0.5 in a world at 0.5 goes a quarter as fast. For two reasons to slow one node, such as poison and a focus, call `Node.timeScale` twice. Each reason then starts and ends by itself.

### Know what follows and what goes on

These go by the time of their node:

- `Node.delta`. It is shorter or longer, and `Node.process` still runs once per tick. At 0 it does not run at all. A handler that adds the same amount on every tick and leaves out `Node.delta` does not slow down.
- Timers, [timelines, tweens](/guides/timeline/), [abilities](/guides/abilities/), [animations](/guides/animation/) and [behavior trees](/guides/ai/). A fast timer of `Node.every` can run several times in one tick, and none is lost. A behavior tree still goes to its next task at most once per tick.
- [Physics bodies](/guides/physics2d/#slow-a-body) and [entity systems](/guides/ecs/#how-a-tick-runs).

These do not:

- Presses, messages, signals and [bots](/guides/input/#let-a-bot-play). A fighter with a scale of 0 hears a button, so you can remember it for later.
- `Node.tick`, `Clock` and `Random`. They belong to the match.
- [Sounds](/guides/audio/), [particles](/guides/particles/), and the loading of [level sections](/guides/level/). They go on even below a scaled node of the page.
- The nodes of the page that follow a scaled node. Read [how a view follows](#slow-what-the-page-draws).

At 0 the `Node.process` of the node does not run, so it cannot start the node again. Use a `hold`, a press, a signal or a node above for that.

A node below a scaled one cannot leave its time. Add what has to go on beside it, as `Duel` does with its clock. Put `Node.timeScale` in a node for the world, and keep the score, the menu and the camera out of that node.

### Choose between stopping and pausing

A scale of 0 is a rule of the game. The match still ticks, players still press, and a checkpoint keeps it. [`frozen`](/guides/page/#pause-a-match) stops the whole match from the page. Use it for a pause menu, and the scale for a hit stop, a spell that stops time or a shop between two waves.

### Slow what the page draws

A node of the page that follows a node of the match shows where that node is, so it slows down with it. What the page moves on its own keeps its speed. Give an animation that is only seen the scale of the fighter:

```ts
class FighterView extends Node.Service<FighterView>()("FighterView", {
  make: Effect.fn(function*(fighter: Node.Observed<typeof Fighter>) {
    const image = yield* Node.load(Asset.texture("/bird.png"))
    const body = yield* Animation.add("Body", Bird, { speed: () => fighter.scale })
    yield* Draw2D.AnimatedSprite.add("Bird", { image, pose: body.pose, x: -16, y: -48, width: 32, height: 48 })
  })
}) {}
```

`Fighter` offers `scale: time.get` for this. A node of the page can also call `Node.timeScale` for itself and what is below it.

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
