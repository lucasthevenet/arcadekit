---
"@arcadekit/net": minor
---

A game a host orders begins with no room, played alone, and is opened to others later without starting over. `Session.alone(game, { me, hz, ...startOptions })` begins it, and returns a `Session.Hosting`, the connection a driver steps. It opens no channel and says nothing: the host issues `Session.Joined` from itself on its first tick, and its player's actions go on its ticks, as with others. Its `open(room, { channel, alike, awayFor, entry, admit })` opens the game on a channel of `room`, and from then on peers come in with `Session.join` as into any game a host orders. The app goes on as it was, the same object with the same world, and `open` saves and loads nothing. A peer that asked before comes in as soon as it hears the channel open: over a hub whose frames take a tick, 3 ticks after `open`. Its `shut` closes the party: each peer in the game is told the host no longer counts it, and its tick fails with `Session.Dropped` when that reaches it, or with `Session.AwayTooLong` after its `awayFor` when it was cut off then; the host issues `Session.Left` from each, vanished, on its next tick, refuses each that asks and interrupts its `admit`, closes the channel, and goes on alone, to be opened again on the same room or another. Its `room` is the room the game is open on, or undefined while it is played alone. `open` and `shut` never wait for a tick: called from a handler, a system, or a page's button while a tick runs, a `shut` takes effect as that tick ends, after the tick has sent all it made, and an `open` asked after it opens then, so a handler moves the party in one tick.

```ts
const host = Effect.gen(function* () {
  const live = yield* Session.alone(Arena, { me: "ada", hz: 30 }).pipe(
    Seed.withSeed(1)
  );
  // later, from the page's "Invite a friend"
  yield* live.open(room, { channel: "arena" });
  // and from its "Close the party"
  yield* live.shut;
});
```

A room that closes for good while the game is open leaves a game begun alone alone, as `shut` does: the player plays on, each peer's game ends with `Session.AwayTooLong` after its `awayFor`, and `open` may be called again with another room. `Session.host(game, room, options)` keeps its parameters, and is `Session.alone` opened at once on `room`: it returns the same `Session.Hosting`, which may be shut, played alone and opened again. Made for its room, its tick fails with `Room.Closed` when a room it is open on closes for good, as before, and its type names only what a host's tick fails with: the app's errors, `Save.Refused` and `Room.Closed`, since a host waits for nobody and never drifts. A program typed with `Session.Connected` takes it as before; a catch of `Drift.Drifted`, `Drift.Unlike` or `Session.AwayTooLong` on its tick, which never caught anything, no longer type-checks. The room a game is open on must last until it is shut: a tick after the room is let go dies. `open` dies when `room.me` isn't the host's `me`, on a game that is open already, on a connection that was closed, on a game its player left, and on a channel's name or an `alike` too long, as `Session.host` does. A tick played alone runs all its player issued before it, of any size; once the game is open, what a turn can't carry goes on the next ticks, and its tick dies on an action too large for a turn, as a host's does, among them one issued alone that no tick ran before `open`.

What a game alone pays: a tick played alone makes no turn and measures nothing for one, and costs what the same game's tick costs under `App.make`, 2% more. In `bench/net.ts`, on the machine it was measured on, a game of 1,000 entities, two systems and an action from its player on each tick took 34.5 µs a tick alone (`hostAlone`), 33.7 µs under `App.make` (`appTick`), and 91 µs open with nobody in (`hostOpen`). A game that is never played with others is simpler with `Driver.run(game)`.

What changed beside it: closing a host's connection closes its channel before its app, so the others on the channel hear it go first. `Session.host` makes its app before it checks its channel's name and its `alike`, and closes it again when either is too long or its room has the channel open already, as it dies. An interruption that comes once a host's app is made waits until the connection holds the app's close, so the app closes with it. Closing a connection is for between ticks, as before: its doc now says so.
