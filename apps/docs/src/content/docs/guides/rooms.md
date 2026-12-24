---
title: "Rooms and matchmaking"
topics: [rooms]
---

Your server decides which players share a room, how to balance teams and when to start. Use `SessionAuth` to identify guests and [`SessionHost`](/guides/server/) to run one authoritative session per active room.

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

## Match handoff and recovery

Open the host in the room's scope. Keep the seats there too, so disconnecting a socket leaves its seat available for the same player. This two-player room uses `TrackLogic` from [Multiplayer prediction and rollback](/guides/multiplayer/).

```ts
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"

const startRoom = (room: string) => Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(TrackLogic, { room, seats: 2 }), {
    match: room, signature: "race/1", dt: 1 / 30, authority: "server"
  })
  const first = yield* host.admit({ player: "0" })
  const second = yield* host.admit({ player: "1" })
  yield* Effect.forkScoped(Effect.orDie(SessionHost.pace(host)))
  return { host, first, second }
})
```

1. Associate each authenticated account with its seat on the server. Send the client the room ID and its assigned `seat.player`. Keep the seat handle private.
2. Attach the player's connection with `yield* seat.serve(connection)`. The start packet carries the current checkpoint. For a spectator, use `yield* host.serve(null, connection)` without assigning a seat.
3. On disconnect, keep the seat for a grace period of your choice. Reauthenticate a returning player and attach the new connection to that same seat. Decide how the match should handle a player who never returns.

Route each room's connections to the process that owns its host. Close the room scope when the match ends to release the clock, seats and connections.
