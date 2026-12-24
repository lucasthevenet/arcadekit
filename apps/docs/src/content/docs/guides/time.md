---
title: "Schedule messages and use random numbers"
topics: [core]
---

A simulation reads no clock and calls no `Math.random`. It counts ticks and draws from a seeded stream, so every machine and every replay sees the same run.

## Schedule a message

`$.after(key, ticks, message)` delivers a message to the same scene later. A garden that grows once a second for five seconds:

```ts
import { Effect, Schema } from "effect"
import { Message, Scene } from "arcadekit"
import { Story } from "arcadekit/testing"

class Grew extends Message.make("Grew") {}
class Grow extends Message.make("Grow") {}

const Garden = Scene.simulation({
  name: "Garden", model: Schema.Struct({ height: Schema.Int }), accepts: [Grow], emits: [Grew]
})
const GardenLogic = Garden.logic({
  init: $ => {
    $.after("season", 60, new Grow())
    return { height: 0 }
  },
  on: {
    Grow: $ => {
      const height = $.model.height + 1 + Math.floor($.random() * 2)
      const grown = $.set({ height }).emit(new Grew())
      return height < 5 ? grown.after("season", 60, new Grow()) : grown
    }
  }
})

const season = Effect.gen(function*() {
  const story = yield* Story.simulate(GardenLogic, { seed: 7 })
  story.tick(60)
  return story.model(Garden)!.height
})
console.log(Effect.runSync(season) > 0) // true
```

- A delay is a whole number of ticks, at least one. Ticks run 60 times a second unless the host sets another `clock`. `$.dt` is the length of one tick in seconds.
- The key names one pending timer. Scheduling the same key again replaces it, and `$.cancel(key)` removes it.
- Outside `init`, `after` and `cancel` are part of the transition like `set`, so return the result. To repeat, let the handler schedule the next one.
- Due timers run at the start of a tick, before input, in the order of their keys.
- Timers belong to the scene. They end when it unmounts, stop while its session is frozen and are saved in its [checkpoint](/guides/save/).
- `$.tick` is the session's tick, not the scene's age. A scene that needs its own time counts `ticks` in its model.

## Draw random numbers

`$.random()` returns a number from zero up to one. Each scene has a stream of its own, derived from the session's seed and the scene's place in the tree. A draw in one scene never changes the numbers another scene gets, so put a rule that needs independent luck in a child scene. A cosmetic scene can draw as often as it likes without moving the enemies.

The seed is an option of the session, as in `Session.local(GardenLogic, { seed: 7 })`. A checkpoint keeps the position of every stream.

[Entity systems](/guides/ecs/) draw from the same stream with `random()`. They can also call `random.for("sparks")` for a stream derived from the seed, the scene, the tick and that name. It starts fresh on every tick.

The [star catcher in the tests](../../../../../../test/fixtures/timers/timers.ts) keeps its sky in a child scene. Repainting the sky draws random numbers and leaves every star where it was.
