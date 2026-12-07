---
"arcadekit": minor
"@arcadekit/effect-ui": minor
---

A `Signal` tells the views what happened in the simulation: the frame stage, the input stage, sound and a UI. The world never holds one. A save, the world's hash and a capture leave it out, so a tick can emit hundreds of damage numbers and sounds at no cost to them. An `Event` is still what a rule of the game reads, and the world holds it while it waits. Does a rule read it? Make it an event. Is it only for the views? Make it a signal.

```ts
const Struck = Event.define(
  "duel/Struck",
  Schema.Struct({ amount: Schema.Int })
);
const Sparked = Signal.define(
  "fx/Sparked",
  Schema.Struct({ x: Schema.Number })
);

const Strike = System.tick("duel/Strike", function* () {
  (yield* Event.Emitter(Struck)).emit({ amount: 3 });
  (yield* Signal.Emitter(Sparked)).emit({ x: 1 });
});

// A rule reads the event in the tick.
const Wound = System.tick("duel/Wound", function* () {
  for (const { amount } of (yield* Event.Reader(Struck)).read()) {
    /* … */
  }
});

// The frame stage hears both kinds.
const Draw = System.frame("fx/Draw", function* () {
  for (const { x } of (yield* Signal.Reader(Sparked)).read()) {
    /* … */
  }
});
```

A tick of 300 damage numbers and 300 sounds as signals, with the frame that reads them, takes about 24 µs, with a hash check every tick or with none. As events, it takes about 450 µs with a hash check every tick.

**Breaking**

- An `Event.Emitter` emits and has no `read`. A system that emits an event and reads it too asks for both, `Event.Emitter(Hit)` and `Event.Reader(Hit)`, which share where it has read to.
- The kit's definitions that only the views hear are signals: `Action.rejected(action)` and `Save.Asked`. A frame system reads a refusal with `Signal.Reader(Action.rejected(action))`, and the rules ask for a save with `Signal.Emitter(Save.Asked)`. The code of the tick that asks for a signal's reader throws, and the error says what to do.
- `Sound.on`, a bridge's `ui.events` and the `on` of an entry of `Arcade.make` take either kind.
