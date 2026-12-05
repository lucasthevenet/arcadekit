---
"arcadekit": minor
---

Two games that are the same compare as the same. `world.hash({ time: false })`, on the world `app.read(World)` gives, covers everything `world.hash()` covers but the game's time, so a test of a game paused for 120 ticks compares the game before and after in one call. `world.hash()`, which checkpoints, replays, sessions and the lobby compare, is as it was.

A save holds whether the game asks for no tick: an app made from a save of a game that ticks when needed, taken while `app.settled` is true, with `App.make(game, { save })`, or that loads it with `Save.load(app, save)`, is settled, runs no tick before its first action, and goes on tick for tick, and hash for hash, as the game it was saved from. A game's snapshot holds it in the store of the actions queued for the next tick, `Action.INTAKE`, as `rests: true`, beside `queued`: its last tick changed nothing but its time, and no action was dispatched since. The app tells that only once `app.settled` was read, so a save of a game nothing asked holds no `rests`. The hash doesn't cover it.

Nothing breaks. A game loaded from such a save runs one tick fewer than it did, the tick that changed nothing but its time.
