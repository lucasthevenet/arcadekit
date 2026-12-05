---
"arcadekit": minor
"@arcadekit/effect-ui": minor
---

What a game emits is of two kinds. A rule of the game reads a `Message`, which the world holds while it waits: a save, the world's hash, a capture and a rewind cover it, a refused action takes back what its handler read of it, and a migration renames it or changes its payloads. The views hear an `Event`, which never enters the world: the frame stage, the input stage, sound and a UI hear it once, as they did, and a save, the hash and a capture leave it out, so a tick can emit hundreds of damage numbers and sounds at no cost to them. Does a rule of the game read it? Make it a message. Is it for the views? Make it an event.

```ts
const Struck = Message.define(
  "duel/Struck",
  Schema.Struct({ amount: Schema.Int })
);
const Sparked = Event.define("fx/Sparked", Schema.Struct({ x: Schema.Number }));

const Strike = System.tick("duel/Strike", function* () {
  (yield* Message.Emitter(Struck)).emit({ amount: 3 });
  (yield* Event.Emitter(Sparked)).emit({ x: 1 });
});

// A rule reads the message in the tick.
const Wound = System.tick("duel/Wound", function* () {
  for (const { amount } of (yield* Message.Reader(Struck)).read()) {
    /* … */
  }
});

// The frame stage hears both kinds.
const Draw = System.frame("fx/Draw", function* () {
  for (const { x } of (yield* Event.Reader(Sparked)).read()) {
    /* … */
  }
});
```

A tick of 300 damage numbers and 300 sounds as events, and the frame that reads them, takes 34 µs with no hash check and 36 µs with one every tick. Kept in the world, as every event was, it took 474 µs with a hash check every tick.

`Sound.on`, a bridge's `ui.events` and an `Arcade.Canvas`'s `events` take either kind.

**Breaking**

- An event that a system of the tick or a handler reads is a message: `Message.define`, `Message.Emitter` and `Message.Reader`, where it was `Event.define`, `Event.Emitter` and `Event.Reader`. The code of the tick that asks for an `Event.Reader`, or for an event's handle from `yield* Events`, throws, and the error says what to do. `Message.Reader(anEvent)`, `Message.Emitter(anEvent)`, `Event.Reader(aMessage)`, `Event.Emitter(aMessage)` and `Migrate.to(anEvent, …)` don't compile.
- An emitter emits and has no `read`. A system that emits and reads asks for both, `Message.Emitter(Hit)` and `Message.Reader(Hit)`, which share where it has read to.
- `Action.Rejected` is a message. `Action.rejected(action)`, each action's refusals, is an event, which the frame stage reads with `Event.Reader(Action.rejected(action))`: a rule that answers a refusal reads `Action.Rejected`. `Save.Asked` is an event, as it was, and the save taken holds no ask.
- `Event.encode`, `Event.decode`, `Event.Invalid` and `Event.STORE` are `Message.encode`, `Message.decode`, `Message.Invalid` and `Message.STORE`. `Message.Invalid`, `"MessageInvalid"`, names the message in `of`, where `Event.Invalid` named it in `event`.
- An `Event.Event` has no `codec`: an event is never written down, so its schema gives the payload its type and nothing else. A `Message.Message` keeps its `codec`.
- The tag of `Net.Message.Invalid`, what a peer's message fails to encode or decode with, is `"NetMessageInvalid"`, where it was `"MessageInvalid"`, so `Effect.catchTag` tells it from `Message.Invalid`.
- A save's world holds the messages waiting to be read in the store `"arcadekit/messages"`, `Message.STORE`, where it held them in `"arcadekit/events"`, and a save holds the kit's version 1. A load and `Save.fit` run the kit's step first, which moves them to the new store in a save of an earlier release. `Migrate.migrate` runs the game's steps alone, so in such a save its steps find no message waiting. A save made by hand as `{ version, world }` reads as of the kit's version 0 and runs that step too, which changes nothing in a world of this release, so `Save.fit` gives back a new save with `kit: 1`.
- `Migrate.rename` and `Migrate.to` take a message, and no event: a save holds none.
- An app refuses an event and a message of one name, as it refuses two events of one name.
- `Save.Change`'s `EventDropped` is `MessageDropped`, and it and `PayloadsDropped` name the message in `message`, where they named it in `event`.
- A save of an earlier release loads without what waited under a name the program now defines as an event, and the load says nothing of it.
- The errors and warnings of a save, a load and the bus say "message" where they said "event".
