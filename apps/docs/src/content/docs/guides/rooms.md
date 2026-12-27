---
title: "Rooms and matchmaking"
topics: [rooms]
---

Your server decides which players share a room, how to balance teams and when to start. Use `SessionAuth` to identify guests and [`Room`](/guides/server/) to run the match of each lobby that has started.

## Admission and team selection

Create a guest registry in the server's scope. Issue a ticket to each guest and send its credential only to that guest over a secure connection. Authenticate the credential when a player joins or reconnects.

```ts
import { Effect } from "effect"
import { SessionAuth } from "arcadekit/rooms"

const admission = Effect.scoped(Effect.gen(function*() {
  const guests = yield* SessionAuth.guests()
  const ticket = yield* guests.issue("Jade")
  const player = yield* guests.authenticate(ticket.credential)
  return player.id
}))
```

Guest credentials live in memory and expire after one hour by default. `guests.revoke(credential)` blocks future authentication. To end an active connection, close it separately. For account-backed play, implement `SessionAuth.Verify` with your own identity provider. Use the stable account ID on the server and share only display names and room-local IDs with clients.

Keep a list of open lobbies for each game mode. Match a player to the oldest lobby with a free seat on their requested team, or create a lobby if none fits. For private rooms, verify an invitation before revealing the roster. Reserve a seat for each player and check that everyone is connected and ready before starting.

## Start the match

Open a room in the scope of the lobby, and give it the keys of the people in the lobby. `reserve` has them by slot, so everybody gets the place that the lobby gave them, whoever connects first. This lobby of two uses `TrackGame` from [Multiplayer prediction and rollback](/guides/multiplayer/).

```ts
import { Room } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"

const start = Effect.fn(function*(lobby: string, accounts: readonly string[]) {
  const room = yield* Room.open(TrackGame, { name: lobby, fill: 2, reserve: accounts, grace: 30 })
  yield* Effect.forkScoped(Room.pace(room))
  return room
})

/** Run this for each link of a person whom the server has authenticated. It returns when the link ends. */
const play = Effect.fn(function*(room: Room.Room, account: string | null, link: Transport.Connection) {
  const caller = yield* Room.greet(link)
  // Somebody without a place in the lobby may watch.
  yield* account === null ? room.admit(caller, { players: 0 }) : room.admit(caller, { key: account, players: 1 })
})
```

1. The page opens the match with `Session.add("Match", TrackGame, { at: Session.room(lobby) })`. It greets the room on the link that its `Session.Transport` gives, which can be the one that the lobby has used so far.
2. When a link breaks, the players of that key wait for `grace`. Authenticate a person who returns, and call `play` again. They have the same player as before.
3. When the `grace` is over, the player leaves. With `fill`, a new one takes the place, and a bot of the game can play it. Decide in the lobby whether the match goes on.

Route each link to the process that runs its room. `room.save` and `resume` [move a match](/guides/server/#save-a-match-and-go-on-later) to another one. Close the scope of the room when the match ends, and everybody is told.
