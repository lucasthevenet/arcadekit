---
title: "Schedule messages and split random streams"
topics: [core]
---

The `init`, `update` and `step` handlers can schedule typed scene messages. Delays are positive integer simulation ticks. Pausing the scene pauses its timers.

```ts
import { Schema } from "effect"
import { Message, Event, Scene, Tick } from "arcadekit"

class Grew extends Event.make("Grew") {}
class Grow extends Message.make("Grow") {}
const Garden = Scene.define({
  name: "Garden", clock: Tick.fixed(30), model: Schema.Int, messages: [Grow], events: [Grew]
}).logic({
  init($) {
    $.after("first", 1, new Grow())
    $.every("season", 30, new Grow())
    return 0
  },
  update: {
    Grow($) {
      const count = $.model
      if (count >= 5) $.cancel("season")
      return $.set(count + 1 + Math.floor($.random.for("growth")() * 2)).emit(new Grew())
    }
  }
})
```

- A key identifies one pending timer. Scheduling with that key replaces it. `cancel(key)` returns whether it removed a timer. A recurring timer schedules its next occurrence before dispatch, so it can cancel itself.
- At tick start the scene takes the complete due batch. It runs those messages in ascending key order before external messages. Handlers can only change future ticks. `frame.scheduled` pairs timer keys with receipts, and `frame.receipts` corresponds to external messages alone.
- `$.random()` keeps the original seeded sequence. `$.random.for(key)` returns a draw function for a separate stream derived from the initial seed. Reusing the same name continues that stream. Use stable keys, since the scene retains each used cursor. ECS systems can also use named streams. Keep all draw functions inside their callback.
- Checkpoints include future timers, message payloads and stream cursors. Replay compares scheduled receipts and regenerates them from simulation state. Old checkpoints without an original seed start new named streams from the saved default cursor.

Run `pnpm run test:timers` for a browser replay and `pnpm run bench:timers` for 512 recurring timers across 16 streams.
