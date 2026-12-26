---
"arcadekit": minor
---

The game can play for a player. `Input.drive` works the controls of the player whose branch a node is in, and `fill` keeps players in a match that nobody controls.

```ts
class Bot extends Node.Service<Bot>()("Bot", {
  make: Input.drive(Pad, Effect.gen(function*() {
    if (yield* Player.here) return undefined
    const x = yield* (yield* Car).x
    return { Steer: -Math.sign(x), Boost: Math.abs(x) < 1 }
  }))
}) {}

Session.local(Race, { fill: 4 })
```

- The bot says what it does at the start of each tick. That takes the place of the whole group of actions, and `undefined` leaves them to the devices. In the bot, `Input.read` gives what the devices say.
- Presses, choices and captures work as they do for a person. What a bot holds down is part of the match, so saves, replays and rollback repeat it. Nothing is sent for a bot.
- `fill` of `Session.local` and of `Story.simulate` adds players with `Player.here` false. A seat that is added takes over one of them. `seats` can be zero beside it, for a match that plays itself.
- A host already keeps `seats` players in the match, and `Player.here` is false for those that nobody has taken. A bot plays them too.
- `match.seats` lists only the seats that play, after their number was lowered.
